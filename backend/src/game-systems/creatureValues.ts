/**
 * A creature's values held to another version of their package: what of a
 * stat block's `values` the version keeps, and what it has no place for,
 * written into the stat block's notes and further traits so that nothing
 * is lost.
 *
 * One split, wherever a stat block's values meet a version of their package
 * other than the one they were stored under: a campaign archive imported
 * onto the version installed here (services/campaignImportContent.ts), and
 * an update or a restore of the package, which brings every creature
 * template, token template and token labelled with it to the new version
 * (services/storedCreatureValues.ts).
 *
 * The split is a character sheet's (splitValue in game-systems/retiredValues.ts),
 * part by part and cell by cell, held to a creature's limit of rows: a part
 * taken away, a column or fixed row taken away, a part or column of another
 * type, a number outside its new bounds or no longer whole, and a choice no
 * longer offered leave; everything else stays, the same value. Where the
 * version it was stored under is not known (an installed package that cannot
 * be read), a part of another type cannot be told, and only what the new
 * version refuses or has no place for leaves.
 *
 * What leaves is written as lines (creatureValuesText): under the labels of
 * the version it was stored under, as an archive's carried package or the
 * version an update replaced gives them, and anything that version cannot
 * label by its stored key. A stat block's values are a stranger's: each
 * object is read through its own keys.
 */

import { creatureSheetDefinition } from '../utils/rules/packageCreatures';
import type { PackageColumn, PackageField, SystemPackage } from '../utils/rules/packageDefinition';
import { PACKAGE_MAX_CREATURE_ROWS } from '../validators/game-systems/sheetLimits';
import { MAX_STAT_BLOCK_LENGTH } from '../validators/statBlock';
import { isEmpty, partsById, sameJson, splitValue, type SheetPart } from './retiredValues';
import { buildCreatureValuesSchema } from './packageSchema';
import { statBlockWithText, valueAsText } from './packageConversion';

type Values = Record<string, unknown>;

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const own = (value: Readonly<Record<string, unknown>>, key: string): boolean => Object.prototype.hasOwnProperty.call(value, key);

/** The parts of each definition's creature, by id, read once for every stat block. */
const creatureParts = new WeakMap<SystemPackage, ReadonlyMap<string, SheetPart>>();

/** A package's creature parts by id; none for a package without creatures. */
function partsOf(definition: SystemPackage | null): ReadonlyMap<string, SheetPart> {
  if (definition === null) return new Map();
  let parts = creatureParts.get(definition);
  if (parts === undefined) {
    const creature = creatureSheetDefinition(definition);
    parts = creature === null ? new Map() : partsById(creature);
    creatureParts.set(definition, parts);
  }
  return parts;
}

/** What of a creature's values a version keeps, and what it has no place for; either may be empty. */
export interface CreatureValuesSplit {
  /** What the version keeps, each value that fits whole the same value as stored. */
  readonly kept: Values;
  /** What it has no place for: a value under a key it has no part for, or the piece of one it refuses. */
  readonly left: Values;
}

/**
 * A creature's values split against `after`, the version they are to be
 * held to, as they were stored under `before` (null where that is not
 * known). Pure, and never throws.
 */
export function splitCreatureValues(values: Readonly<Record<string, unknown>>, after: SystemPackage, before: SystemPackage | null): CreatureValuesSplit {
  const afterParts = partsOf(after);
  const beforeParts = partsOf(before);
  const kept: [string, unknown][] = [];
  const left: [string, unknown][] = [];
  for (const [key, value] of Object.entries(values)) {
    const split = splitValue(value, beforeParts.get(key), afterParts.get(key), false, PACKAGE_MAX_CREATURE_ROWS);
    // A value that fits stays as it is, an empty one too; what is left of one that did not, if anything.
    if (split.kept === value || (split.kept !== undefined && !isEmpty(split.kept))) kept.push([key, split.kept]);
    if (split.retired !== undefined && !isEmpty(split.retired)) left.push([key, split.retired]);
  }
  return { kept: Object.fromEntries(kept), left: Object.fromEntries(left) };
}

// ── Values as lines ─────────────────────────────────────────────────────────

/** A value as a line of notes shows it: text, a finite number, Yes or No; null for anything else. */
function shownValue(value: unknown): string | null {
  if (typeof value === 'string') return value === '' ? null : value;
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : null;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return null;
}

/** A cell as text: text, a number, Yes or No, and anything deeper as valueAsText writes it; empty for what holds nothing. */
const cellText = (cell: unknown): string => shownValue(cell) ?? (typeof cell === 'object' && cell !== null ? valueAsText(cell) : '');

/**
 * Values as lines of text, read from their stored keys alone: a value as
 * "grit: 60", a row of a table as "knacks: knack_name Climb, value 70" (a
 * row of fixed rows as "trades, caulk: value 30"), an entry of a list that
 * is no row as a line of its own. Text, numbers and true or false are
 * written as they are, anything deeper as valueAsText writes it. Stops once
 * the lines pass `limit` characters, so values cost no more than a stat
 * block can keep.
 */
export function storedValuesAsText(values: Readonly<Record<string, unknown>>, limit: number = MAX_STAT_BLOCK_LENGTH): string {
  const lines: string[] = [];
  let length = 0;
  const cells = (row: unknown): string => (isRecord(row)
    ? Object.entries(row).flatMap(([column, cell]) => {
      const shown = column === 'id' ? '' : cellText(cell);
      return shown === '' ? [] : [`${column} ${shown}`];
    }).join(', ')
    : cellText(row));
  // Each line a value or a table's row gives, in the order they are stored, read one at a time.
  function* linesOf(): Generator<string> {
    for (const [key, value] of Object.entries(values)) {
      const shown = shownValue(value);
      if (shown !== null) {
        yield `${key}: ${shown}`;
      } else if (Array.isArray(value)) {
        for (const row of value) {
          const text = cells(row);
          if (text !== '') yield `${key}: ${text}`;
        }
      } else if (isRecord(value)) {
        for (const rowId in value) {
          if (!own(value, rowId)) continue;
          const text = cells(value[rowId]);
          if (text !== '') yield `${key}, ${rowId}: ${text}`;
        }
      }
    }
  }
  for (const line of linesOf()) {
    lines.push(line);
    length += line.length + 1;
    if (length > limit) break;
  }
  return lines.join('\n');
}

/** A value of a field or a column as a line shows it, where it is of the kind its part stores: text, a number, Yes or No, a choice by its option's label; null for anything else. */
function shownText(part: PackageField | PackageColumn, value: unknown): string | null {
  switch (part.type) {
    case 'text': return typeof value === 'string' && value !== '' ? value : null;
    case 'number': return typeof value === 'number' && Number.isFinite(value) ? String(value) : null;
    case 'boolean': return typeof value === 'boolean' ? (value ? 'Yes' : 'No') : null;
    case 'select': return part.options.find((option) => option.id === value)?.label ?? null;
    default: return null;
  }
}

/** A row's cells its table's columns label, in the columns' order, as "Label value"; and the cells they cannot label, the row's id left out (null for none). */
function rowCells(row: unknown, columns: readonly PackageColumn[]): { shown: string[]; rest: Values | null } {
  if (!isRecord(row)) return { shown: [], rest: isEmpty(row) ? null : { value: row } };
  const shown: string[] = [];
  const labelledKeys = new Set<string>();
  for (const column of columns) {
    if (!own(row, column.id)) continue;
    const text = shownText(column, row[column.id]);
    if (text === null) continue;
    shown.push(`${column.label} ${text}`);
    labelledKeys.add(column.id);
  }
  const rest = Object.entries(row).filter(([key, cell]) => key !== 'id' && !labelledKeys.has(key) && !isEmpty(cell));
  return { shown, rest: rest.length === 0 ? null : Object.fromEntries(rest) };
}

/**
 * The text a free row is known by, as a sheet's row is (rowTextOnSheet in
 * game-systems/packageConversion.ts): its first text column's, from the
 * row of its id in `original`, the values the row was part of; empty where
 * there is none.
 */
function rowText(table: Extract<SheetPart, { type: 'table' }>, row: unknown, original: unknown): string {
  const firstText = table.columns.find((column) => column.type === 'text');
  if (firstText === undefined || !isRecord(row)) return '';
  const rows = isRecord(original) && own(original, table.id) ? original[table.id] : undefined;
  const whole: unknown = Array.isArray(rows) ? rows.find((each: unknown) => isRecord(each) && each.id === row.id) : undefined;
  const text = isRecord(whole) && own(whole, firstText.id) ? whole[firstText.id] : undefined;
  return typeof text === 'string' ? text : '';
}

/**
 * A creature's values as lines of text: each under the label `definition`
 * gives its part, in the order of its sections ("Grit: 60", a choice by its
 * option's label, a table's row as "Knacks: Knack Climb, Value 70" and a
 * fixed row as "Senses, Smell: Keenness 38"), a row that has lost the cell
 * it is known by named by that cell's text in `original` ("Knacks, Climb:
 * Value 906"); and each piece `definition` cannot label (a key it has no
 * part for, a column or fixed row its table does not have, a value of a
 * kind its part does not hold) after them by its stored key
 * (storedValuesAsText), so none is left out. With no `definition`, every
 * value by its stored key. `original` is the values `values` were taken
 * from; `values` itself where omitted.
 */
export function creatureValuesText(values: Readonly<Record<string, unknown>>, definition: SystemPackage | null, original: Readonly<Record<string, unknown>> = values): string {
  const sections = definition?.creatures?.sections;
  if (sections === undefined) return storedValuesAsText(values);
  const lines: string[] = [];
  const rest: [string, unknown][] = [];
  const named = new Set<string>();
  for (const section of sections) {
    const parts: SheetPart[] = section.type === 'group' ? section.fields : [section];
    for (const part of parts) {
      if (named.has(part.id)) continue;
      named.add(part.id);
      if (!own(values, part.id) || isEmpty(values[part.id])) continue;
      const value = values[part.id];
      if (part.type !== 'table') {
        const text = part.type === 'text' || part.type === 'number' || part.type === 'boolean' || part.type === 'select' ? shownText(part, value) : null;
        if (text === null) rest.push([part.id, value]);
        else lines.push(`${'title' in part ? part.title : part.label}: ${text}`);
        continue;
      }
      const columns = part.columns.filter((column) => column.type !== 'label');
      if (part.rows === 'fixed' && isRecord(value)) {
        const left: [string, unknown][] = [];
        const fixed = new Map((part.fixedRows ?? []).map((row) => [row.id, row]));
        for (const [rowId, row] of Object.entries(value)) {
          const fixedRow = fixed.get(rowId);
          if (fixedRow === undefined) {
            if (!isEmpty(row)) left.push([rowId, row]);
            continue;
          }
          const cells = rowCells(row, columns);
          const name = part.columns.flatMap((column) => (column.type === 'label' ? [fixedRow.labels[column.id]] : []))
            .filter((label): label is string => typeof label === 'string').join(' ');
          if (cells.shown.length > 0) lines.push(`${part.title}, ${name}: ${cells.shown.join(', ')}`);
          if (cells.rest !== null) left.push([rowId, cells.rest]);
        }
        if (left.length > 0) rest.push([part.id, Object.fromEntries(left)]);
      } else if (part.rows !== 'fixed' && Array.isArray(value)) {
        const left: unknown[] = [];
        for (const row of value) {
          const cells = rowCells(row, columns);
          if (cells.shown.length > 0) {
            const firstText = part.columns.find((column) => column.type === 'text');
            const known = firstText !== undefined && isRecord(row) && own(row, firstText.id) ? '' : rowText(part, row, original);
            lines.push(`${part.title}${known === '' ? '' : `, ${known}`}: ${cells.shown.join(', ')}`);
          }
          if (cells.rest !== null) left.push(cells.rest);
        }
        if (left.length > 0) rest.push([part.id, left]);
      } else {
        rest.push([part.id, value]);
      }
    }
  }
  for (const [key, value] of Object.entries(values)) if (!named.has(key) && !isEmpty(value)) rest.push([key, value]);
  const stored = storedValuesAsText(Object.fromEntries(rest));
  return [...lines, ...(stored === '' ? [] : [stored])].join('\n');
}

// ── A stat block brought to a new version ───────────────────────────────────

export type CreatureForVersion =
  /** Every value fits the new version: the stat block stays as stored. */
  | { readonly kind: 'unchanged' }
  /** The stat block to store, its values that fit kept and the rest written into its notes and traits; `cut` when it could not hold them all. */
  | { readonly kind: 'changed'; readonly statBlock: Record<string, unknown>; readonly cut: boolean }
  /** What it would keep is still not values the new version takes, so it is not stored. */
  | { readonly kind: 'failed' };

/** When and from which version a change is made, for the line that begins what it writes into a creature's notes. */
export interface CreatureChangeMade {
  /** The version the values were stored under, as its row has it. */
  readonly beforeVersion: string;
  /** When, as an ISO 8601 date and time. */
  readonly at: string;
}

/**
 * The line that begins what a change of version writes into a creature's
 * notes, or an import of one stored under another version: where the lines
 * come from. `beforeVersion` is null where that version is not known, and
 * left unsaid where it has the new one's number.
 */
export const valuesMovedLine = (beforeVersion: string | null, afterVersion: string, at: string): string =>
  `Values ${beforeVersion === null || beforeVersion === afterVersion ? '' : `from version ${beforeVersion} `}that version ${afterVersion} has no place for (${at.slice(0, 10)}):`;

/**
 * A stat block labelled with a package, brought from `before` (the version
 * it was stored under; null where that cannot be read) to `after`: the
 * values the new version keeps stay, and must be values it takes, or
 * nothing is stored (`failed`); the rest are written after its notes, under
 * a line saying where they come from (valuesMovedLine), and into further
 * traits past them (statBlockWithText), under `before`'s labels. Its label
 * stays, and `values` goes where it keeps none. Its most hit points are
 * left as they are: the creature editor works them out again when the
 * creature is next changed. Pure, and never throws.
 */
export function creatureForVersion(statBlock: Readonly<Record<string, unknown>>, after: SystemPackage, before: SystemPackage | null, made: CreatureChangeMade): CreatureForVersion {
  if (!own(statBlock, 'values')) return { kind: 'unchanged' };
  const stored = statBlock.values;
  const { kept, left } = isRecord(stored) ? splitCreatureValues(stored, after, before) : { kept: {}, left: isEmpty(stored) ? {} : { values: stored } };
  if (Object.keys(left).length === 0) return { kind: 'unchanged' };
  if (Object.keys(kept).length > 0) {
    const schema = buildCreatureValuesSchema(after);
    const checked = schema?.safeParse(kept);
    if (checked === undefined || !checked.success || !sameJson(checked.data, kept)) return { kind: 'failed' };
  }
  const rest = Object.fromEntries(Object.entries(statBlock).filter(([key]) => key !== 'values'));
  const holding = Object.keys(kept).length > 0 ? { ...rest, values: kept } : rest;
  const lines = creatureValuesText(left, before, isRecord(stored) ? stored : {});
  const written = statBlockWithText(holding, `${valuesMovedLine(made.beforeVersion, after.version, made.at)}\n${lines}`);
  return { kind: 'changed', statBlock: written.statBlock, cut: written.cut };
}

// ── A stat block whose package is removed ───────────────────────────────────

/**
 * A stat block labelled with the package as one of no game system, when
 * the package is removed: every value it keeps written as lines
 * (creatureValuesText: under the package's labels where `definition` is
 * read, and by its stored key anything that cannot label, or every value
 * where it cannot be read) after its notes, and into further traits past
 * them (statBlockWithText), and its values and label taken away. `cut`
 * says whether the stat block could not hold them all.
 */
export function creatureAsNoSystem(definition: SystemPackage | null, statBlock: Readonly<Record<string, unknown>>): { statBlock: Record<string, unknown>; cut: boolean } {
  const rest = Object.fromEntries(Object.entries(statBlock).filter(([key]) => key !== 'values' && key !== 'gameSystem'));
  const values = own(statBlock, 'values') ? statBlock.values : undefined;
  const text = isRecord(values) ? creatureValuesText(values, definition) : isEmpty(values) ? '' : storedValuesAsText({ values });
  return statBlockWithText(rest, text);
}

/**
 * Whether checking `values` against `definition`'s creature would drop any
 * of them with no word (the values schema keeps only what a part stores): a
 * value under a key the creature has no part for, a cell under a column its
 * table does not store, or a row its table does not fix. A save holding one
 * was made on an earlier version (refuseDrawnEarlier in
 * services/statBlockInCampaign.ts). A value under a part the version works
 * out (`computed`) is not one: it is worked out again from the rest.
 */
export function droppedBy(values: Readonly<Record<string, unknown>>, definition: SystemPackage): boolean {
  const parts = partsOf(definition);
  for (const [key, value] of Object.entries(values)) {
    const part = parts.get(key);
    if (part === undefined) return true;
    if (part.type !== 'table') continue;
    const columns = new Set(part.columns.filter((column) => column.type !== 'label').map((column) => column.id));
    const cellsKept = (row: unknown): boolean => !isRecord(row) || Object.keys(row).every((cell) => cell === 'id' || columns.has(cell));
    if (part.rows === 'fixed' && isRecord(value)) {
      const fixed = new Set((part.fixedRows ?? []).map((row) => row.id));
      if (Object.entries(value).some(([rowId, row]) => !fixed.has(rowId) || !cellsKept(row))) return true;
    } else if (part.rows !== 'fixed' && Array.isArray(value)) {
      if (!value.every(cellsKept)) return true;
    }
  }
  return false;
}
