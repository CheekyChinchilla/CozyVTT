/**
 * Reading a character's sheet of an installed game system for the screen.
 *
 * A sheet is stored flat, one key for each field or section by its id. It
 * and the package are both written by a stranger, so each object of the
 * sheet is read through a Map of its own keys, as the shared rules read it
 * (utils/rules/packageSheet.ts): an id never reaches a member every object
 * has. What a formula works out is the shared rules' reading; everything
 * else is shown as stored. The server decides what is stored and who is
 * sent what; this only draws it.
 */

import type { FormulaValue } from '@/utils/formula';
import type { PackageFixedRow, PackageOption, PackageSection, PackageTableSection, SystemPackage } from '@/utils/rules/packageDefinition';
import type { PackageRowRef, PackageSheetValues } from '@/utils/rules/packageSheet';
import type { PackageSheetRoll } from './rolls';
import type { RollNumbers } from './rollNumbers';

/** What the sheet shows where a number comes to nothing. */
export const NO_NUMBER = '—';

const NOTHING: ReadonlyMap<string, unknown> = new Map();

/** Whether `value` is a plain object: a stored sheet, a resource, a row. */
export function isSheetObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** An object of the sheet as a Map of its own keys; an empty one for anything else. */
export function ownKeys(value: unknown): ReadonlyMap<string, unknown> {
  if (!isSheetObject(value)) return NOTHING;
  try {
    return new Map(Object.entries(value));
  } catch {
    return NOTHING;
  }
}

/** A stored text, or the empty text for anything else. */
export function storedText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** A stored number, or null for anything else. */
export function storedNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** A number as the sheet writes it: whole, or to two places at most. */
export function numberText(value: number | null): string {
  if (value === null) return NO_NUMBER;
  return String(Number.isInteger(value) ? value : Math.round(value * 100) / 100);
}

/** What a formula came to, as the sheet writes it: "—" for nothing. */
export function formulaText(value: FormulaValue): string {
  if (value === null) return NO_NUMBER;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return typeof value === 'number' ? numberText(value) : value;
}

/** The label of the option a select stores by its id; the empty text for an id it does not offer. */
export function optionLabel(options: readonly PackageOption[], stored: unknown): string {
  if (typeof stored !== 'string') return '';
  for (const option of options) if (option.id === stored) return option.label;
  return '';
}

/** What a row the package fixes in a table is called: the texts of its label columns, or the table's title where they are empty. */
export function fixedRowName(section: PackageTableSection, row: PackageFixedRow): string {
  const labels = ownKeys(row.labels);
  const name = section.columns
    .filter((column) => column.type === 'label')
    .map((column) => storedText(labels.get(column.id)))
    .filter((text) => text.trim() !== '')
    .join(' ');
  return name || section.title;
}

/** What a row a player added to a table is called: the text of its first text column, or the table's title and the row's place. */
export function freeRowName(section: PackageTableSection, cells: ReadonlyMap<string, unknown>, index: number): string {
  const firstText = section.columns.find((column) => column.type === 'text');
  const text = firstText ? storedText(cells.get(firstText.id)).trim() : '';
  return text || `${section.title} ${index + 1}`;
}

/** A row of a table as the sheet draws and rolls it. */
export interface TableRow {
  readonly key: string;
  /** The row's stored cells, by column id. */
  readonly cells: ReadonlyMap<string, unknown>;
  /** A fixed row's labels, by column id. */
  readonly labels: ReadonlyMap<string, unknown>;
  /** What the row is called in the dice log. */
  readonly name: string;
  /** The row as the shared rules find it for a roll; null where it cannot be found. */
  readonly ref: PackageRowRef | null;
}

/**
 * A table's rows: the package's fixed rows with their labels, or the rows
 * a player added. A row a player added is found by its id, so one whose id
 * is missing, or is an earlier row's, has no `ref` and so no roll: it
 * would roll the other row's numbers.
 */
export function tableRows(section: PackageTableSection, stored: ReadonlyMap<string, unknown>): TableRow[] {
  if (section.rows === 'fixed') {
    const rows = ownKeys(stored.get(section.id));
    return (section.fixedRows ?? []).map((row) => ({
      key: row.id,
      cells: ownKeys(rows.get(row.id)),
      labels: ownKeys(row.labels),
      name: fixedRowName(section, row),
      ref: { table: section.id, row: row.id },
    }));
  }
  const entries = stored.get(section.id);
  if (!Array.isArray(entries)) return [];
  const seen = new Set<string>();
  return entries.map((entry: unknown, index) => {
    const cells = ownKeys(entry);
    const id = cells.get('id');
    const ref = typeof id === 'string' && !seen.has(id) ? { table: section.id, row: id } : null;
    if (typeof id === 'string') seen.add(id);
    return { key: String(index), cells, labels: NOTHING, name: freeRowName(section, cells, index), ref };
  });
}

/** A part of a sheet: a field, or a section that is no group. Either may be marked for the GM alone. */
export interface SheetPart {
  id: string;
  type: string;
  gmOnly?: boolean;
}

/** The ids of the stored parts a package marks for the GM alone: those the server sends to the GM only. */
function gmOnlyStored(definition: SystemPackage): string[] {
  const parts: SheetPart[] = definition.sheet.sections.flatMap((section: PackageSection): SheetPart[] =>
    section.type === 'group' ? section.fields : [section]);
  return parts.filter((part) => part.gmOnly === true && part.type !== 'computed').map((part) => part.id);
}

/**
 * Which parts are drawn for the reader the sheet was sent to. The server
 * sends a part for the GM alone to the GM of the character's campaign only,
 * and sends it as stored, so one nothing is written in yet is not in the
 * sheet. The host says when the reader is that GM (`readerIsGm`, from the
 * campaign role): every part for the GM is then drawn, written or not.
 * Otherwise a part for the GM is drawn when its key is in the sheet, and a
 * worked-out value for the GM, which is never stored, when the sheet holds
 * any part that is the GM's.
 */
export function partsShown(definition: SystemPackage, stored: ReadonlyMap<string, unknown>, readerIsGm: boolean): (part: SheetPart) => boolean {
  if (readerIsGm) return () => true;
  const heldForGm = gmOnlyStored(definition).some((id) => stored.has(id));
  return (part) => {
    if (part.gmOnly !== true) return true;
    return part.type === 'computed' ? heldForGm : stored.has(part.id);
  };
}

/** The sections a reader is shown, in order: a group is drawn when any of its fields is, any other section when it is. */
export function sectionsDrawn(sections: readonly PackageSection[], shown: (part: SheetPart) => boolean): PackageSection[] {
  return sections.filter((section) => (section.type === 'group' ? section.fields.some(shown) : shown(section)));
}

/** A sheet as its parts are drawn from it. */
export interface SheetReading {
  /** The stored sheet, by its own keys. */
  readonly stored: ReadonlyMap<string, unknown>;
  /** The shared rules' reading of it: what each formula comes to, and what each placeholder stands for. */
  readonly values: PackageSheetValues;
  /** Whether a part is drawn for this reader. */
  readonly shown: (part: SheetPart) => boolean;
  /**
   * Rolls a roll of the sheet at the table: as a secret roll where it is
   * one, and in the reader's roll mode where it takes one. Null where the
   * sheet does not roll.
   */
  readonly roll: ((roll: PackageSheetRoll) => void) | null;
  /**
   * The numbers that go back after a roll the reader may change in place
   * (useRollNumbers on a character's sheet, useCreatureRollNumbers on a
   * creature's stat block); absent or null where the sheet offers none, and
   * the number is shown as it is.
   */
  readonly numbers?: RollNumbers | null;
}
