/**
 * Values a package sheet no longer has a place for: where they go when the
 * package changes, where they come back from, and how the record of them
 * is kept from a request and from a reader who is not the GM.
 *
 * A package character's sheet, and a character template's, keeps under
 * `retired` (utils/rules/packageRetired.ts, which the page reads too) every
 * value an update or a restore of its package gave no place: a part taken
 * away, a part of another type (but for a text made a long text, whose
 * every value fits, and a long text made a text, which keeps what fits and
 * whose whole value goes to the record where any is cut), a number outside
 * its new bounds or no longer whole, a choice no longer offered, a table's cell or row the new
 * version has no place for (a fixed row taken away, a column taken away or
 * of another type), a resource's maximum or temporary points it no longer
 * stores, a list's tick it no longer keeps; and on a character, every value
 * of a part only the GM read that the new version opens to everyone, whole,
 * as the GM's, though it fits. The field, or the piece of it, starts empty,
 * and every other value that fits stays where it is, the same value.
 *
 * `retireForDefinition` decides it for one sheet, and nothing else does:
 * the administrator's update and restore run it over every character and
 * character template on the package in their transaction
 * (services/retiredSheetValues.ts), so a stored sheet is valid under the
 * new version at once. A value the record keeps comes back to its part
 * when a later update or restore gives that part again with the same type,
 * the value fits it and its place is empty; a value only the GM was sent
 * comes back only to a part that is the GM's.
 *
 * Only the server writes the record. A save keeps the record as stored,
 * whatever the request sent (`sheetKeepingRetired`), and a value the GM
 * alone reads is taken out of the copy anyone else is sent
 * (`sheetWithoutGmOnlyRetired`, which utils/gmNotes.ts applies wherever a
 * GM-only part is left out or cleared).
 *
 * Ids are looked up in Maps, and each object of the sheet is read through
 * its own keys: the sheet and the package are both a stranger's.
 */

import type { z } from 'zod';
import type { PackageColumn, PackageField, PackageSection, PackageTableSection, SystemPackage } from '../utils/rules/packageDefinition';
import {
  buildPackageSheet, packageColumnStored, packageNumberFits, packageResourcePartBounds, packageResourceStores, type PackageSheet,
} from '../utils/rules/packageSheet';
import {
  PACKAGE_RETIRED_KEY, packageRetiredEntry, packageRetiredValues,
  type PackageRetiredColumn, type PackageRetiredName, type PackageRetiredValue,
} from '../utils/rules/packageRetired';
import { SHEET_CHROME } from '../validators/game-systems/sheetChrome';
import { currentOrMaximum } from '../utils/rules/hitPoints';
import { FLEXIBLE_MAX_ROWS, SHEET_LIST_MAX, SHEET_NAME_MAX, SHEET_SHORT_TEXT_MAX } from '../validators/game-systems/sheetLimits';
import { cutText } from '../utils/cutText';
import { sheetShortTextSchema } from '../validators/game-systems/sheetText';
import { PACKAGE_ROW_ID, buildSheetSchema, packageCell, packagePiece } from './packageSchema';

/**
 * The most the record of one sheet may hold, as JSON text in UTF-8: 1 MB,
 * the most a sheet sent in one request may be, so the values of the
 * largest sheet can all leave it in one update. An update that would make a
 * sheet's record larger is held back, and nothing is dropped from it.
 */
export const PACKAGE_RETIRED_MAX_BYTES = 1024 * 1024;

type Sheet = Record<string, unknown>;
/** A part of a sheet with an id of its own: a group's field, or a section that is no group. */
export type SheetPart = PackageField | Exclude<PackageSection, { type: 'group' }>;

/** The keys CozyVTT keeps on every sheet, which no package's change touches. */
const CHROME: ReadonlySet<string> = new Set(Object.keys(SHEET_CHROME));

function isObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Whether the object holds the key itself: a key named as a member of every object is one only where it has it. */
const holds = (value: Readonly<Record<string, unknown>>, key: string): boolean => Object.prototype.hasOwnProperty.call(value, key);

/** An object made of these entries, each a key of its own: `__proto__` is written as any other key. */
const objectOf = (entries: Iterable<[string, unknown]>): Sheet => Object.fromEntries(entries);

/** A value that holds nothing to keep: none, an empty text, an empty list or an object with no keys. */
export function isEmpty(value: unknown): boolean {
  if (value === undefined || value === null || value === '') return true;
  if (Array.isArray(value)) return value.length === 0;
  return isObject(value) && Object.keys(value).length === 0;
}

/** Whether two JSON values hold the same, an object's keys in any order. */
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((item, at) => sameJson(item, b[at]));
  if (isObject(a) && isObject(b)) {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((key) => holds(b, key) && sameJson(a[key], b[key]));
  }
  return false;
}

const fits = (schema: z.ZodType | null, value: unknown): boolean => schema !== null && schema.safeParse(value).success;

/** Every part of the sheet with an id of its own, by that id. The first of an id is the one a sheet holds. */
export function partsById(definition: SystemPackage): Map<string, SheetPart> {
  const parts = new Map<string, SheetPart>();
  for (const section of definition.sheet.sections) {
    for (const part of section.type === 'group' ? section.fields : [section]) if (!parts.has(part.id)) parts.set(part.id, part);
  }
  return parts;
}

/** The columns of a table whose cells a sheet stores, by id: every column but a label and a computed one (packageColumnStored). */
function storedColumns(table: PackageTableSection): Map<string, PackageColumn> {
  const columns = new Map<string, PackageColumn>();
  for (const column of table.columns) if (packageColumnStored(column) && !columns.has(column.id)) columns.set(column.id, column);
  return columns;
}

/**
 * The columns of a table that give a cell a value, by id: every column but a
 * label, a computed one included. A cell under a computed column is a value
 * worked out, which no column of another type takes as its own, as a computed
 * field's value is (typeKeepsValues).
 */
function valueColumns(table: PackageTableSection): Map<string, PackageColumn> {
  const columns = new Map<string, PackageColumn>();
  for (const column of table.columns) if (column.type !== 'label' && !columns.has(column.id)) columns.set(column.id, column);
  return columns;
}

/**
 * Whether a value stored under a part of type `from` may be held by a part
 * of type `to`, where it fits it: the same type, or a text made a long text.
 * Any other change of type moves the value to the record, and keeps it there.
 */
const typeKeepsValues = (from: SheetPart['type'], to: SheetPart['type']): boolean => from === to || (from === 'text' && to === 'longtext');

/** What a part is called on the sheet: a field's label, a section's title. */
const labelOf = (part: SheetPart): string => ('title' in part ? part.title : part.label);

/** A value split between what stays on the sheet and what leaves it; either is undefined for none. */
export interface Split {
  readonly kept: unknown;
  readonly retired: unknown;
}

const KEPT = (value: unknown): Split => ({ kept: value, retired: undefined });
const RETIRED = (value: unknown): Split => ({ kept: undefined, retired: value });

/**
 * A resource: each stored number it still stores and takes stays; each other
 * leaves. A current value below zero the resource no longer takes (it no
 * longer says belowZero) leaves, and the current value becomes 0: the sheet
 * shows what is nearest to it, never the maximum a current nothing wrote
 * reads as.
 */
function splitResource(value: unknown, part: Extract<SheetPart, { type: 'resource' }>): Split {
  if (!isObject(value)) return RETIRED(value);
  const stores = packageResourceStores(part);
  const kept: [string, unknown][] = [];
  const retired: [string, unknown][] = [];
  for (const [key, number] of Object.entries(value)) {
    if (stores.has(key) && packageNumberFits(number, packageResourcePartBounds(part, key))) {
      kept.push([key, number]);
      continue;
    }
    retired.push([key, number]);
    if (key === 'current' && stores.has(key) && typeof number === 'number' && number < 0) kept.push([key, 0]);
  }
  return retired.length === 0 ? KEPT(value) : { kept: objectOf(kept), retired: objectOf(retired) };
}

/**
 * Rows of a list or of a table whose rows the player adds: a row with no
 * usable id, or one past the most rows, leaves whole; of any other, each
 * key the new version has no place for, or whose value it refuses, leaves
 * with the row's id. `cellFits` says whether a key other than the id stays.
 * A row that cannot stay without a key that leaves (a list entry's text)
 * leaves whole.
 */
function splitRows(value: unknown, most: number, cellFits: (key: string, cell: unknown) => boolean, needed: readonly string[]): Split {
  if (!Array.isArray(value)) return RETIRED(value);
  const kept: unknown[] = [];
  const retired: unknown[] = [];
  let changed = false;
  value.forEach((row: unknown, at) => {
    if (at >= most || !isObject(row) || !fits(PACKAGE_ROW_ID, row.id)) {
      retired.push(row);
      changed = true;
      return;
    }
    const stays: [string, unknown][] = [];
    const leaves: [string, unknown][] = [];
    for (const [key, cell] of Object.entries(row)) {
      if (key === 'id') stays.push([key, cell]);
      else (cellFits(key, cell) ? stays : leaves).push([key, cell]);
    }
    if (needed.some((key) => !stays.some(([kept]) => kept === key))) {
      retired.push(row);
      changed = true;
    } else if (leaves.length === 0) {
      kept.push(row);
    } else {
      kept.push(objectOf(stays));
      retired.push(objectOf([['id', row.id], ...leaves]));
      changed = true;
    }
  });
  return changed ? { kept, retired } : KEPT(value);
}

/** Whether a cell stays in a column of `after`: stored there, of the type it was (never one worked out), and a value the column takes. */
function cellStays(after: PackageTableSection, before: PackageTableSection | null): (key: string, cell: unknown) => boolean {
  const columns = storedColumns(after);
  const was = before === null ? null : valueColumns(before);
  return (key, cell) => {
    const column = columns.get(key);
    if (column === undefined) return false;
    const old = was?.get(key);
    if (old !== undefined && old.type !== column.type) return false;
    return fits(packageCell(column), cell);
  };
}

/** A table: its rows split as rows a player adds are, at most `mostRows` of them, or by the rows the package fixes and their cells. */
function splitTable(value: unknown, after: PackageTableSection, before: PackageTableSection | null, mostRows: number): Split {
  const stays = cellStays(after, before);
  if (after.rows === 'free') return splitRows(value, mostRows, stays, []);
  if (!isObject(value)) return RETIRED(value);
  const fixed = new Set((after.fixedRows ?? []).map((row) => row.id));
  const kept: [string, unknown][] = [];
  const retired: [string, unknown][] = [];
  for (const [rowId, row] of Object.entries(value)) {
    if (!fixed.has(rowId) || !isObject(row)) {
      retired.push([rowId, row]);
      continue;
    }
    const keptCells: [string, unknown][] = [];
    const leaving: [string, unknown][] = [];
    for (const [key, cell] of Object.entries(row)) (stays(key, cell) ? keptCells : leaving).push([key, cell]);
    if (leaving.length === 0) kept.push([rowId, row]);
    else {
      kept.push([rowId, objectOf(keptCells)]);
      retired.push([rowId, objectOf(leaving)]);
    }
  }
  return retired.length === 0 ? KEPT(value) : { kept: objectOf(kept), retired: objectOf(retired) };
}

/**
 * A long text made a text, which is one line: a text of one line that fits
 * stays as it is; any other keeps its first line, cut to what the text
 * takes, and the whole of it leaves for the record, so nothing is lost.
 */
function splitLongText(value: unknown, after: SheetPart, isName: boolean): Split {
  const piece = packagePiece(after, isName);
  if (typeof value !== 'string' || piece === null) return RETIRED(value);
  const firstLine = value.split(/\r\n|\r|\n/, 1)[0] ?? '';
  const kept = cutText(firstLine, isName ? SHEET_NAME_MAX : SHEET_SHORT_TEXT_MAX);
  if (kept === value) return fits(piece.schema, value) ? KEPT(value) : RETIRED(value);
  return kept !== '' && fits(piece.schema, kept) ? { kept, retired: value } : RETIRED(value);
}

/**
 * What of a stored value stays under `after`'s part of its id, and what
 * leaves; `before` is the part it was stored under, where that is known. A
 * table whose rows are added keeps at most `mostRows`: a sheet's limit, or
 * a creature's (splitCreatureValues in game-systems/creatureValues.ts,
 * which splits a stat block's values by this).
 */
export function splitValue(value: unknown, before: SheetPart | undefined, after: SheetPart | undefined, isName: boolean, mostRows = FLEXIBLE_MAX_ROWS): Split {
  if (after === undefined || after.type === 'computed') return RETIRED(value);
  if (before?.type === 'longtext' && after.type === 'text') return splitLongText(value, after, isName);
  if (before !== undefined && !typeKeepsValues(before.type, after.type)) return RETIRED(value);
  switch (after.type) {
    case 'resource':
      return splitResource(value, after);
    case 'list': {
      const checkable = after.checkable === true;
      return splitRows(value, SHEET_LIST_MAX, (key, cell) => (key === 'text' ? fits(sheetShortTextSchema, cell) : key === 'checked' && checkable && typeof cell === 'boolean'), ['text']);
    }
    case 'table':
      return splitTable(value, after, before?.type === 'table' ? before : null, mostRows);
    default: {
      const piece = packagePiece(after, isName);
      return piece !== null && fits(piece.schema, value) ? KEPT(value) : RETIRED(value);
    }
  }
}

/** The keys of the cells a table value holds, the row's id left out. */
function cellKeysOf(value: unknown): Set<string> {
  const keys = new Set<string>();
  const rows: unknown[] = Array.isArray(value) ? value : isObject(value) ? Object.values(value) : [];
  for (const row of rows) if (isObject(row)) for (const key of Object.keys(row)) if (key !== 'id') keys.add(key);
  return keys;
}

/** The ids of a select's choices a value or a table's cells hold. */
function choicesIn(values: readonly unknown[]): Set<string> {
  return new Set(values.filter((value): value is string => typeof value === 'string'));
}

const named = (options: readonly { id: string; label: string }[], ids: Set<string>): PackageRetiredName[] =>
  options.filter((option) => ids.has(option.id)).map(({ id, label }) => ({ id, label }));

/** What a value that leaves is kept as: the value, and what the version it was stored under called it and the ids it names. */
function retiredValue(id: string, value: unknown, part: SheetPart | undefined, gmOnly: boolean, at: { version: string; retiredAt: string }): PackageRetiredValue {
  const kept: PackageRetiredValue = {
    label: part === undefined ? id : labelOf(part),
    value,
    version: at.version,
    retiredAt: at.retiredAt,
    ...(gmOnly ? { gmOnly: true } : {}),
    ...(part === undefined ? {} : { type: part.type }),
  };
  if (part?.type === 'select') {
    const options = named(part.options, choicesIn([value]));
    return options.length === 0 ? kept : { ...kept, options };
  }
  if (part?.type !== 'table') return kept;
  const cellKeys = cellKeysOf(value);
  const rows: unknown[] = Array.isArray(value) ? value : isObject(value) ? Object.values(value) : [];
  const cellsOf = (key: string): unknown[] => rows.flatMap((row) => (isObject(row) && holds(row, key) ? [row[key]] : []));
  const columns = part.columns
    // A computed column is named too, so its cell never comes back to a column of another type (valueBack).
    .filter((column) => column.type !== 'label' && cellKeys.has(column.id))
    .map((column): PackageRetiredColumn => {
      const base: PackageRetiredColumn = { id: column.id, label: column.label, type: column.type };
      if (column.type !== 'select') return base;
      const options = named(column.options, choicesIn(cellsOf(column.id)));
      return options.length === 0 ? base : { ...base, options };
    });
  const rowIds = new Set(part.rows === 'fixed' && isObject(value) ? Object.keys(value) : []);
  const labelColumns = part.columns.filter((column) => column.type === 'label');
  const fixedRows = (part.fixedRows ?? []).filter((row) => rowIds.has(row.id)).map((row): PackageRetiredName => {
    const labels = new Map(Object.entries(row.labels));
    const text = labelColumns.map((column) => labels.get(column.id) ?? '').filter((label) => label.trim() !== '').join(' ');
    return { id: row.id, label: text === '' ? row.id : text };
  });
  return {
    ...kept,
    ...(columns.length === 0 ? {} : { columns }),
    ...(fixedRows.length === 0 ? {} : { rows: fixedRows }),
  };
}

/** What of a kept value comes back to its part, and what stays in the record; either is undefined for none. */
interface Return {
  readonly placed: unknown;
  readonly remaining: unknown;
}

const NOT_BACK = (value: unknown): Return => ({ placed: undefined, remaining: value });

/** A resource's numbers come back one by one, each where the resource stores it and holds none. */
function resourceBack(value: unknown, current: unknown, part: Extract<SheetPart, { type: 'resource' }>): Return {
  if (!isObject(value) || (!isEmpty(current) && !isObject(current))) return NOT_BACK(value);
  const now = isObject(current) ? current : {};
  const stores = packageResourceStores(part);
  const back: [string, unknown][] = [];
  const left: [string, unknown][] = [];
  for (const [key, number] of Object.entries(value)) {
    (stores.has(key) && !holds(now, key) && packageNumberFits(number, packageResourcePartBounds(part, key)) ? back : left).push([key, number]);
  }
  if (back.length === 0) return NOT_BACK(value);
  return { placed: objectOf([...Object.entries(now), ...back]), remaining: left.length === 0 ? undefined : objectOf(left) };
}

/**
 * Rows of a list or of a table whose rows the player adds. Into a part
 * that holds no rows, every row comes back where each is one the part takes
 * whole; otherwise each piece of a row comes back to the row of its id,
 * where that row holds none of it and the piece fits.
 */
function rowsBack(value: unknown, current: unknown, rowFits: (row: unknown) => boolean, cellFits: (key: string, cell: unknown) => boolean): Return {
  if (!Array.isArray(value)) return NOT_BACK(value);
  if (isEmpty(current)) return value.every(rowFits) ? { placed: value, remaining: undefined } : NOT_BACK(value);
  if (!Array.isArray(current)) return NOT_BACK(value);
  const rows: unknown[] = [...current];
  const left: unknown[] = [];
  let any = false;
  for (const retired of value) {
    const at = isObject(retired) && typeof retired.id === 'string' ? rows.findIndex((row) => isObject(row) && row.id === retired.id) : -1;
    const row = at < 0 ? undefined : rows[at];
    if (!isObject(retired) || !isObject(row)) {
      left.push(retired);
      continue;
    }
    const back: [string, unknown][] = [];
    const stays: [string, unknown][] = [];
    for (const [key, cell] of Object.entries(retired)) {
      if (key === 'id') continue;
      (!holds(row, key) && cellFits(key, cell) ? back : stays).push([key, cell]);
    }
    if (back.length > 0) {
      rows[at] = objectOf([...Object.entries(row), ...back]);
      any = true;
    }
    if (stays.length > 0) left.push(objectOf([['id', retired.id], ...stays]));
  }
  return any ? { placed: rows, remaining: left.length === 0 ? undefined : left } : NOT_BACK(value);
}

/** A table whose rows the package fixes: each cell comes back to its row and column where that cell is empty and fits. */
function fixedRowsBack(value: unknown, current: unknown, part: PackageTableSection, cellFits: (key: string, cell: unknown) => boolean): Return {
  if (!isObject(value) || (!isEmpty(current) && !isObject(current))) return NOT_BACK(value);
  const now = new Map(Object.entries(isObject(current) ? current : {}));
  const fixed = new Set((part.fixedRows ?? []).map((row) => row.id));
  const left: [string, unknown][] = [];
  let any = false;
  for (const [rowId, retired] of Object.entries(value)) {
    const row = now.get(rowId);
    if (!fixed.has(rowId) || !isObject(retired) || (row !== undefined && !isObject(row))) {
      left.push([rowId, retired]);
      continue;
    }
    const cells = isObject(row) ? row : {};
    const back: [string, unknown][] = [];
    const stays: [string, unknown][] = [];
    for (const [key, cell] of Object.entries(retired)) (!holds(cells, key) && cellFits(key, cell) ? back : stays).push([key, cell]);
    if (back.length > 0) {
      now.set(rowId, objectOf([...Object.entries(cells), ...back]));
      any = true;
    }
    if (stays.length > 0) left.push([rowId, objectOf(stays)]);
  }
  return any ? { placed: objectOf(now), remaining: left.length === 0 ? undefined : objectOf(left) } : NOT_BACK(value);
}

/** What of a value the record keeps comes back to `part`, whose place on the sheet holds `current`. */
function valueBack(kept: PackageRetiredValue, current: unknown, part: SheetPart | undefined, isName: boolean): Return {
  if (part === undefined || part.type === 'computed') return NOT_BACK(kept.value);
  // Like to like: a value only the GM was sent to a part only the GM reads, an open one to an open part.
  if ((kept.gmOnly === true) !== (part.gmOnly === true)) return NOT_BACK(kept.value);
  if (kept.type !== undefined && !typeKeepsValues(kept.type, part.type)) return NOT_BACK(kept.value);
  switch (part.type) {
    case 'resource':
      return resourceBack(kept.value, current, part);
    case 'list': {
      const checkable = part.checkable === true;
      const cellFits = (key: string, cell: unknown): boolean => (key === 'text' ? fits(sheetShortTextSchema, cell) : key === 'checked' && checkable && typeof cell === 'boolean');
      return rowsBack(kept.value, current, (row) => splitRows([row], 1, cellFits, ['text']).retired === undefined, cellFits);
    }
    case 'table': {
      // A cell comes back to a column of the type it was stored under; one recorded under a computed column, to none.
      const recorded = new Map((kept.columns ?? []).map((column) => [column.id, column.type]));
      const columns = storedColumns(part);
      const cellFits = (key: string, cell: unknown): boolean => {
        const column = columns.get(key);
        if (column === undefined) return false;
        const was = recorded.get(key);
        return (was === undefined || was === column.type) && fits(packageCell(column), cell);
      };
      if (part.rows === 'fixed') return fixedRowsBack(kept.value, current, part, cellFits);
      return rowsBack(kept.value, current, (row) => splitRows([row], 1, cellFits, []).retired === undefined, cellFits);
    }
    default: {
      const piece = packagePiece(part, isName);
      return isEmpty(current) && piece !== null && fits(piece.schema, kept.value) ? { placed: kept.value, remaining: undefined } : NOT_BACK(kept.value);
    }
  }
}

/** The formulas of each definition a sheet was stored under, read once for every sheet of it. */
const sheetsRead = new WeakMap<SystemPackage, PackageSheet | null>();

function formulasOf(definition: SystemPackage): PackageSheet | null {
  if (!sheetsRead.has(definition)) {
    const built = buildPackageSheet(definition, { stored: true });
    sheetsRead.set(definition, built.ok ? built.sheet : null);
  }
  return sheetsRead.get(definition) ?? null;
}

/** How a resource starts: full unless it says empty. */
const startsOf = (part: Extract<SheetPart, { type: 'resource' }>): 'full' | 'empty' => (part.starts === 'empty' ? 'empty' : 'full');

/** What a sheet showed for resources whose current value nothing wrote, and where it goes now. */
interface ShownCurrents {
  /** Where the new version takes the resource away or has the player type a maximum the package gave: kept in the record. */
  readonly kept: Map<string, number>;
  /** Where the new version keeps the resource but starts it otherwise: written into the sheet, so it shows what it showed. */
  readonly written: Map<string, number>;
}

/**
 * The current value a sheet showed for each resource whose current value
 * nothing wrote (currentOrMaximum: the maximum, or 0 where it started
 * empty), where the new version would show another, by the id of the
 * resource. Where the new version takes away a resource whose maximum the
 * package gave, or has the player type it, it goes to the record as the
 * current value, as a removal of the package keeps it; where the new version
 * keeps the resource and only starts it otherwise, it is written into the
 * sheet. Nothing the sheet showed is lost.
 */
function shownCurrents(sheet: Readonly<Record<string, unknown>>, before: Map<string, SheetPart>, after: Map<string, SheetPart>, definition: SystemPackage): ShownCurrents {
  const shown: ShownCurrents = { kept: new Map(), written: new Map() };
  let formulas: PackageSheet | null | undefined;
  for (const [id, part] of before) {
    if (part.type !== 'resource') continue;
    const next = after.get(id);
    const kept = next?.type === 'resource';
    let into: Map<string, number>;
    if (kept && startsOf(next) !== startsOf(part)) into = shown.written;
    else if (part.max !== undefined && !(kept && next.max !== undefined)) into = shown.kept;
    else continue;
    const stored = holds(sheet, id) ? sheet[id] : undefined;
    if (stored !== undefined && !isObject(stored)) continue;
    if (stored !== undefined && holds(stored, 'current') && stored.current !== undefined) continue;
    formulas ??= formulasOf(definition);
    const current = currentOrMaximum(undefined, formulas?.maximum(id, sheet) ?? null, startsOf(part));
    // A typed maximum under a resource that starts empty shows 0 either way.
    if (current === null || (into === shown.kept && kept && startsOf(next) === 'empty' && current === 0)) continue;
    into.set(id, current);
  }
  return shown;
}

/** What one sheet is to hold under a package's new version. */
export interface RetirementInput {
  /** The sheet as stored. */
  readonly sheet: unknown;
  /** The definition the sheet was stored under, where the server has it: its labels name what leaves. */
  readonly before: SystemPackage | null;
  /**
   * With no `before` because the stored definition cannot be read: the parts
   * it proves open (provenOpenPartIds in game-systems/gmOnlyMarks.ts). A
   * character's value of any other key is the GM's: it leaves as the GM's,
   * and leaves whole where the new version would let everyone read it.
   */
  readonly openBefore?: ReadonlySet<string>;
  /** The definition the sheet is to be held to. */
  readonly after: SystemPackage;
  /** The version the sheet was stored under. */
  readonly version: string;
  /** When the change is made, as an ISO 8601 date and time. */
  readonly retiredAt: string;
  /**
   * What the sheet is. A template's values are never marked as the GM's:
   * everyone reads a template and its editors discard what it keeps, and a
   * template holds no GM's text (a template takes no GM-only part when it
   * is saved), so a value it kept is one written while its part was open.
   */
  readonly kind?: 'character' | 'characterTemplate';
}

export type RetirementResult =
  /** Every value fits, and nothing the record keeps comes back: the sheet stays as stored. */
  | { readonly kind: 'unchanged' }
  /** The sheet to store. `moved` when a value left it for the record, `back` when one came back from there. */
  | { readonly kind: 'changed'; readonly sheet: Sheet; readonly moved: boolean; readonly back: boolean }
  /** The record would hold more than PACKAGE_RETIRED_MAX_BYTES. */
  | { readonly kind: 'overLimit' }
  /** What this would store is still not a sheet the new version takes, so it is not stored. */
  | { readonly kind: 'failed' };

/**
 * The sheet `input.sheet` becomes under `input.after`: each value the new
 * version has no place for moved into the record, each the record keeps
 * that fits again brought back, everything else as it was. Pure: it reads
 * nothing but its input and never throws.
 */
export function retireForDefinition(input: RetirementInput): RetirementResult {
  const { sheet, before, after } = input;
  if (!isObject(sheet)) return { kind: 'unchanged' };
  const afterParts = partsById(after);
  const beforeParts = before === null ? new Map<string, SheetPart>() : partsById(before);
  const nameField = after.sheet.nameField;

  // The sheet's keys, in their order, each as it is to be stored.
  const stays = new Map<string, unknown>();
  const moved = new Map<string, PackageRetiredValue>();
  let dropped = false;
  for (const [key, value] of Object.entries(sheet)) {
    if (key === PACKAGE_RETIRED_KEY || CHROME.has(key)) {
      stays.set(key, value);
      continue;
    }
    const was = beforeParts.get(key);
    const part = afterParts.get(key);
    // A value nothing proves open is the GM's, and never stays under a part everyone reads.
    const unproven = before === null && input.openBefore !== undefined && input.kind !== 'characterTemplate' && !input.openBefore.has(key);
    // Nor does a value of a part only the GM read, which the new version opens: it leaves whole, though it fits.
    const opened = input.kind !== 'characterTemplate' && was?.gmOnly === true;
    const { kept, retired } = (unproven || opened) && part !== undefined && part.gmOnly !== true ? RETIRED(value) : splitValue(value, was, part, key === nameField);
    // A value that fits stays as it is, the same value, an empty one too; what is left of one that did not, if anything.
    if (kept === value || (kept !== undefined && !isEmpty(kept))) stays.set(key, kept);
    else dropped = true;
    if (retired === undefined) continue;
    if (isEmpty(retired)) {
      dropped = true;
      continue;
    }
    // Only the GM was sent it where the part was the GM's, or, with no definition to say, where the new one's is.
    const gmOnly = input.kind !== 'characterTemplate'
      && (was !== undefined ? was.gmOnly === true : before === null && (part?.gmOnly === true || unproven));
    moved.set(key, retiredValue(key, retired, was, gmOnly, input));
  }
  // What a resource whose current value nothing wrote showed, where it no longer would.
  let written = false;
  if (before !== null) {
    const shown = shownCurrents(sheet, beforeParts, afterParts, before);
    for (const [id, current] of shown.kept) {
      const was = beforeParts.get(id);
      const kept = moved.get(id);
      const gmOnly = input.kind !== 'characterTemplate' && was?.gmOnly === true;
      if (kept === undefined) moved.set(id, retiredValue(id, { current }, was, gmOnly, input));
      else if (isObject(kept.value)) moved.set(id, { ...kept, value: { ...kept.value, current } });
    }
    for (const [id, current] of shown.written) {
      const now = stays.get(id);
      if (now !== undefined && !isObject(now)) continue;
      stays.set(id, objectOf([...Object.entries(now ?? {}), ['current', current]]));
      written = true;
    }
  }

  // What the record kept before this change comes back where it fits again.
  const record = isObject(sheet[PACKAGE_RETIRED_KEY]) ? Object.entries(sheet[PACKAGE_RETIRED_KEY]) : [];
  const left = new Map<string, unknown>();
  let back = false;
  for (const [id, stored] of record) {
    const entry = packageRetiredEntry(stored);
    // An entry not shaped as the server writes one is kept as it is, unless a new value of its part takes its place.
    if (entry === null) {
      left.set(id, stored);
      continue;
    }
    const remaining: PackageRetiredValue[] = [];
    for (const value of packageRetiredValues(entry)) {
      const returned = valueBack(value, stays.get(id), afterParts.get(id), id === nameField);
      if (returned.placed !== undefined) {
        stays.set(id, returned.placed);
        back = true;
      }
      if (returned.remaining !== undefined) remaining.push(returned.remaining === value.value ? value : { ...value, value: returned.remaining });
    }
    if (remaining.length > 0) {
      const [latest, ...earlier] = remaining;
      left.set(id, earlier.length === 0 ? latest : { ...latest, earlier });
    }
  }

  if (moved.size === 0 && !back && !dropped && !written) return { kind: 'unchanged' };

  // A value that left now is the latest of its part; what the record kept of the part goes under `earlier`.
  const next = new Map(left);
  for (const [id, value] of moved) {
    const previous = packageRetiredEntry(left.get(id));
    const earlier = previous === null ? [] : packageRetiredValues(previous);
    next.set(id, earlier.length === 0 ? value : { ...value, earlier });
  }
  const nextRecord = objectOf(next);
  if (moved.size > 0 && Buffer.byteLength(JSON.stringify(nextRecord), 'utf8') > PACKAGE_RETIRED_MAX_BYTES) return { kind: 'overLimit' };

  const result = new Map(stays);
  if (next.size > 0) result.set(PACKAGE_RETIRED_KEY, nextRecord);
  else result.delete(PACKAGE_RETIRED_KEY);
  const stored = objectOf(result);

  // The parts of what is stored are a sheet the new version takes as it is; anything else is not stored.
  const parts = objectOf([...result].filter(([key]) => key !== PACKAGE_RETIRED_KEY && !CHROME.has(key)));
  const checked = buildSheetSchema(after).safeParse(parts);
  if (!checked.success || !sameJson(checked.data, parts)) return { kind: 'failed' };
  return { kind: 'changed', sheet: stored, moved: moved.size > 0, back };
}

/**
 * The sheet with the entry of `partId` discarded from its record: the whole
 * entry, its earlier values included, for a reader who reads every value
 * (`everyValue`: the GM of a character's campaign, an editor of a
 * template); for anyone else only the values they are sent, those only the
 * GM read staying. `found` is false where the record holds nothing of
 * `partId` that the reader is sent, and the sheet is then as it was.
 */
export function sheetWithoutRetiredEntry(sheet: unknown, partId: string, everyValue: boolean): { found: boolean; sheet: unknown } {
  if (!isObject(sheet) || !isObject(sheet[PACKAGE_RETIRED_KEY])) return { found: false, sheet };
  const record = sheet[PACKAGE_RETIRED_KEY];
  if (!holds(record, partId)) return { found: false, sheet };
  const entry = packageRetiredEntry(record[partId]);
  // An entry not shaped as the server writes one is sent to nobody but a reader of every value.
  const values = entry === null ? [] : packageRetiredValues(entry);
  const staying = everyValue ? [] : values.filter((value) => value.gmOnly === true);
  if (!everyValue && staying.length === values.length) return { found: false, sheet };
  const others = Object.entries(record).filter(([id]) => id !== partId);
  const [latest, ...earlier] = staying;
  const kept: [string, unknown][] = latest === undefined ? others : [...others, [partId, earlier.length === 0 ? latest : { ...latest, earlier }]];
  const rest = Object.entries(sheet).filter(([key]) => key !== PACKAGE_RETIRED_KEY);
  return { found: true, sheet: objectOf(kept.length === 0 ? rest : [...rest, [PACKAGE_RETIRED_KEY, objectOf(kept)]]) };
}

/**
 * The sheet a save stores, given what the request sent (`incoming`, as its
 * schema parsed it) and the sheet stored at the moment of the write: with
 * the stored record, whatever the request sent under its key, and with none
 * where the stored sheet keeps none.
 */
export function sheetKeepingRetired(incoming: unknown, stored: unknown): unknown {
  if (!isObject(incoming)) return incoming;
  const without = Object.entries(incoming).filter(([key]) => key !== PACKAGE_RETIRED_KEY);
  const kept: [string, unknown][] = isObject(stored) && holds(stored, PACKAGE_RETIRED_KEY) ? [[PACKAGE_RETIRED_KEY, stored[PACKAGE_RETIRED_KEY]]] : [];
  if (kept.length === 0 && without.length === Object.keys(incoming).length) return incoming;
  return objectOf([...without, ...kept]);
}

/**
 * The sheet as someone other than the GM is sent it: its record without a
 * value only the GM was sent, and without an entry not shaped as the server
 * writes one, since nothing says whose it is. The same sheet, the same
 * value, when there is nothing to take out.
 */
export function sheetWithoutGmOnlyRetired<T>(sheet: T): T {
  if (!isObject(sheet) || !holds(sheet, PACKAGE_RETIRED_KEY)) return sheet;
  const record = sheet[PACKAGE_RETIRED_KEY];
  const entries = isObject(record) ? Object.entries(record) : [];
  const open: [string, unknown][] = [];
  let changed = !isObject(record);
  for (const [id, stored] of entries) {
    const entry = packageRetiredEntry(stored);
    const all = entry === null ? [] : packageRetiredValues(entry);
    const values = all.filter((value) => value.gmOnly !== true);
    if (entry !== null && values.length === all.length) {
      open.push([id, stored]);
      continue;
    }
    changed = true;
    if (values.length === 0) continue;
    const [latest, ...earlier] = values;
    open.push([id, earlier.length === 0 ? latest : { ...latest, earlier }]);
  }
  if (!changed) return sheet;
  const rest = Object.entries(sheet).filter(([key]) => key !== PACKAGE_RETIRED_KEY);
  // Built as the sheet was: a plain object of its own keys.
  return objectOf(open.length === 0 ? rest : [...rest, [PACKAGE_RETIRED_KEY, objectOf(open)]]) as T;
}
