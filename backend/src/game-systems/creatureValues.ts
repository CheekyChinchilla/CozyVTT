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

import { creatureSheetDefinition, creatureValuesAsText } from '../utils/rules/packageCreatures';
import type { PackageColumn, PackageField, SystemPackage } from '../utils/rules/packageDefinition';
import { PACKAGE_MAX_CREATURE_ROWS } from '../validators/game-systems/sheetLimits';
import { MAX_STAT_BLOCK_LENGTH } from '../validators/statBlock';
import { partsById, splitValue, type SheetPart } from './retiredValues';
import { statBlockWithText, valueAsText } from './packageConversion';

type Values = Record<string, unknown>;

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const own = (value: Readonly<Record<string, unknown>>, key: string): boolean => Object.prototype.hasOwnProperty.call(value, key);

/** A value that holds nothing to keep: none, an empty text, an empty list or an object with no keys. */
function isEmpty(value: unknown): boolean {
  if (value === undefined || value === null || value === '') return true;
  if (Array.isArray(value)) return value.length === 0;
  return isRecord(value) && Object.keys(value).length === 0;
}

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

/**
 * Whether creatureValuesAsText writes `value` under `part`: a text that is
 * not empty, a finite number, true or false, a choice the part offers.
 * creatureValues.test.ts holds the two together.
 */
function labelled(part: PackageField | PackageColumn, value: unknown): boolean {
  switch (part.type) {
    case 'text': return typeof value === 'string' && value !== '';
    case 'number': return typeof value === 'number' && Number.isFinite(value);
    case 'boolean': return typeof value === 'boolean';
    case 'select': return typeof value === 'string' && part.options.some((option) => option.id === value);
    default: return false;
  }
}

/** The cells of a row that its table's columns cannot label, the row's id left out; null for none. */
function unlabelledCells(row: unknown, columns: ReadonlyMap<string, PackageColumn>): Values | null {
  if (!isRecord(row)) return isEmpty(row) ? null : { value: row };
  const cells = Object.entries(row).filter(([key, cell]) => {
    if (key === 'id' || isEmpty(cell)) return false;
    const column = columns.get(key);
    return column === undefined || !labelled(column, cell);
  });
  return cells.length === 0 ? null : Object.fromEntries(cells);
}

/** What of `values` creatureValuesAsText leaves out under `definition`'s creature: each piece it cannot label, by its stored key. */
function unlabelledValues(values: Readonly<Record<string, unknown>>, parts: ReadonlyMap<string, SheetPart>): Values {
  const rest: [string, unknown][] = [];
  for (const [key, value] of Object.entries(values)) {
    if (isEmpty(value)) continue;
    const part = parts.get(key);
    if (part === undefined || part.type === 'computed') {
      rest.push([key, value]);
      continue;
    }
    if (part.type !== 'table') {
      if (part.type === 'text' || part.type === 'number' || part.type === 'boolean' || part.type === 'select') {
        if (!labelled(part, value)) rest.push([key, value]);
      } else {
        rest.push([key, value]);
      }
      continue;
    }
    const columns = new Map(part.columns.filter((column) => column.type !== 'label').map((column) => [column.id, column]));
    if (part.rows === 'fixed' && isRecord(value)) {
      const fixed = new Set((part.fixedRows ?? []).map((row) => row.id));
      const rows = Object.entries(value).flatMap(([rowId, row]): [string, unknown][] => {
        if (!fixed.has(rowId)) return isEmpty(row) ? [] : [[rowId, row]];
        const cells = unlabelledCells(row, columns);
        return cells === null ? [] : [[rowId, cells]];
      });
      if (rows.length > 0) rest.push([key, Object.fromEntries(rows)]);
    } else if (part.rows !== 'fixed' && Array.isArray(value)) {
      const rows = value.flatMap((row: unknown) => {
        const cells = unlabelledCells(row, columns);
        return cells === null ? [] : [cells];
      });
      if (rows.length > 0) rest.push([key, rows]);
    } else {
      rest.push([key, value]);
    }
  }
  return Object.fromEntries(rest);
}

/**
 * A creature's values as lines of text: each under the label `definition`
 * gives its part, as creatureValuesAsText writes them ("Grit: 60", "Knacks:
 * Knack Climb, Value 70", a choice by its option's label), and each piece
 * it cannot label (a key it has no part for, a column or fixed row its
 * table does not have, a value of a kind its part does not hold) after
 * them by its stored key (storedValuesAsText), so none is left out. With no
 * `definition`, every value by its stored key.
 */
export function creatureValuesText(values: Readonly<Record<string, unknown>>, definition: SystemPackage | null): string {
  if (definition === null || definition.creatures === undefined) return storedValuesAsText(values);
  const named = creatureValuesAsText(definition, { values });
  const rest = storedValuesAsText(unlabelledValues(values, partsOf(definition)));
  return [named, rest].filter((part) => part !== '').join('\n');
}

// ── A stat block brought to a new version ───────────────────────────────────

export type CreatureForVersion =
  /** Every value fits the new version: the stat block stays as stored. */
  | { readonly kind: 'unchanged' }
  /** The stat block to store, its values that fit kept and the rest written into its notes and traits; `cut` when it could not hold them all. */
  | { readonly kind: 'changed'; readonly statBlock: Record<string, unknown>; readonly cut: boolean };

/**
 * A stat block labelled with a package, brought from `before` (the version
 * it was stored under; null where that cannot be read) to `after`: the
 * values the new version keeps stay; the rest are written after its notes
 * and into further traits past them (statBlockWithText), under `before`'s
 * labels. Its label stays, and `values` goes where it keeps none. Its most
 * hit points are left as they are: the creature editor works them out again
 * when the creature is next changed. Pure, and never throws.
 */
export function creatureForVersion(statBlock: Readonly<Record<string, unknown>>, after: SystemPackage, before: SystemPackage | null): CreatureForVersion {
  if (!own(statBlock, 'values')) return { kind: 'unchanged' };
  const stored = statBlock.values;
  const { kept, left } = isRecord(stored) ? splitCreatureValues(stored, after, before) : { kept: {}, left: isEmpty(stored) ? {} : { values: stored } };
  if (Object.keys(left).length === 0) return { kind: 'unchanged' };
  const rest = Object.fromEntries(Object.entries(statBlock).filter(([key]) => key !== 'values'));
  const holding = Object.keys(kept).length > 0 ? { ...rest, values: kept } : rest;
  const written = statBlockWithText(holding, creatureValuesText(left, before));
  return { kind: 'changed', statBlock: written.statBlock, cut: written.cut };
}
