/**
 * rules/packageRetired.ts
 * The values a package character's sheet, or a character template's, no
 * longer has a place for: the sheet's `retired` record, what each of its
 * entries holds, and how a record is read from a stored sheet.
 *
 * ---------------------------------------------------------------------------
 * DUPLICATED FILE — these two copies must stay byte-for-byte identical:
 *   frontend/src/utils/rules/packageRetired.ts
 *   backend/src/utils/rules/packageRetired.ts
 * ---------------------------------------------------------------------------
 * Only the server writes the record (backend/src/game-systems/retiredValues.ts):
 * an update or a restore of the package moves a value the new version has no
 * place for into it, and brings one back where the new version has its place
 * again. A request's `retired` is never stored. The page reads the record to
 * show "Values no longer on the sheet". keepInStep.test.ts compares the two
 * copies.
 *
 * The record is keyed by the id of the part each value was stored under. Its
 * entry is the latest value of that part to leave the sheet; one that left
 * at an earlier update is kept in `earlier`, the latest first. A value is
 * kept as the sheet stored it: a whole value, or for a resource, a list or a
 * table the pieces of it the new version had no place for.
 *
 * The record and the package are both a stranger's. Each object is read
 * through its own keys, and an entry not shaped as written here is left out.
 */

import type { PackageColumn, PackageField, PackageSection } from './packageDefinition';

/** The key of a package sheet the record is kept under, which no part of a package may take. */
export const PACKAGE_RETIRED_KEY = 'retired';

type SheetPart = PackageField | Exclude<PackageSection, { type: 'group' }>;

/** The type of the part a value was stored under. */
export type PackageRetiredPartType = SheetPart['type'];

/** Every type a part may have, by the package's own union: a type added there fails to compile until it is listed here. */
const PART_TYPES: Readonly<Record<PackageRetiredPartType, true>> = {
  text: true, longtext: true, number: true, boolean: true, select: true, computed: true, resource: true, list: true, table: true,
};

/** Every type a column may have, the same way. */
const COLUMN_TYPES: Readonly<Record<PackageColumn['type'], true>> = { label: true, text: true, number: true, boolean: true, select: true, computed: true };

const isPartType = (value: unknown): value is PackageRetiredPartType =>
  typeof value === 'string' && Object.prototype.hasOwnProperty.call(PART_TYPES, value);
const isColumnType = (value: unknown): value is PackageColumn['type'] =>
  typeof value === 'string' && Object.prototype.hasOwnProperty.call(COLUMN_TYPES, value);

/** An option, a column or a fixed row a value names, with what that version called it. */
export interface PackageRetiredName {
  id: string;
  label: string;
}

/** A column a table's value holds cells of: what that version called it, its type, and the options of its cells' choices. */
export interface PackageRetiredColumn extends PackageRetiredName {
  type: PackageColumn['type'];
  options?: PackageRetiredName[];
}

/** One value that left the sheet. */
export interface PackageRetiredValue {
  /** The part's label in the version the value was stored under, or its id where that version has no part of the id. */
  label: string;
  /** The value as the sheet stored it. */
  value: unknown;
  /** The version of the package the value was stored under. */
  version: string;
  /** When it left the sheet, as an ISO 8601 date and time. */
  retiredAt: string;
  /** Only the GM of the character's campaign is sent it. */
  gmOnly?: true;
  /** The part's type in that version; absent where that version has no part of the id. */
  type?: PackageRetiredPartType;
  /** A select's: the choice it holds, with its label. */
  options?: PackageRetiredName[];
  /** A table's: the columns it holds cells of. */
  columns?: PackageRetiredColumn[];
  /** A table with fixed rows: the rows it holds, each with the texts of its label columns. */
  rows?: PackageRetiredName[];
}

/** The values of one part that left the sheet: the latest, and in `earlier` the ones before it, the latest first. */
export interface PackageRetiredEntry extends PackageRetiredValue {
  earlier?: PackageRetiredValue[];
}

function isObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** An object's own keys and values, as a Map; an empty one for anything else. */
function ownOf(value: unknown): ReadonlyMap<string, unknown> {
  return isObject(value) ? new Map(Object.entries(value)) : new Map();
}

const isText = (value: unknown): value is string => typeof value === 'string';

function namesOf(value: unknown): PackageRetiredName[] | null {
  if (!Array.isArray(value)) return null;
  const names: PackageRetiredName[] = [];
  for (const item of value) {
    const own = ownOf(item);
    const id = own.get('id');
    const label = own.get('label');
    if (!isText(id) || !isText(label)) return null;
    names.push({ id, label });
  }
  return names;
}

function columnsOf(value: unknown): PackageRetiredColumn[] | null {
  if (!Array.isArray(value)) return null;
  const columns: PackageRetiredColumn[] = [];
  for (const item of value) {
    const own = ownOf(item);
    const id = own.get('id');
    const label = own.get('label');
    const type = own.get('type');
    if (!isText(id) || !isText(label) || !isColumnType(type)) return null;
    const options = own.has('options') ? namesOf(own.get('options')) : undefined;
    if (options === null) return null;
    columns.push({ id, label, type, ...(options === undefined ? {} : { options }) });
  }
  return columns;
}

/** One value as an entry stores it; null where it is not shaped as one. */
export function packageRetiredValue(value: unknown): PackageRetiredValue | null {
  const own = ownOf(value);
  const label = own.get('label');
  const version = own.get('version');
  const retiredAt = own.get('retiredAt');
  if (!isText(label) || !isText(version) || !isText(retiredAt) || !own.has('value')) return null;
  const gmOnly = own.get('gmOnly');
  if (own.has('gmOnly') && gmOnly !== true) return null;
  const type = own.get('type');
  if (own.has('type') && !isPartType(type)) return null;
  const options = own.has('options') ? namesOf(own.get('options')) : undefined;
  const columns = own.has('columns') ? columnsOf(own.get('columns')) : undefined;
  const rows = own.has('rows') ? namesOf(own.get('rows')) : undefined;
  if (options === null || columns === null || rows === null) return null;
  return {
    label,
    value: own.get('value'),
    version,
    retiredAt,
    ...(gmOnly === true ? { gmOnly: true } : {}),
    ...(isPartType(type) ? { type } : {}),
    ...(options === undefined ? {} : { options }),
    ...(columns === undefined ? {} : { columns }),
    ...(rows === undefined ? {} : { rows }),
  };
}

/** An entry of the record; null where it, or a value it keeps in `earlier`, is not shaped as one. */
export function packageRetiredEntry(value: unknown): PackageRetiredEntry | null {
  const latest = packageRetiredValue(value);
  if (latest === null) return null;
  const own = ownOf(value);
  if (!own.has('earlier')) return latest;
  const earlier = own.get('earlier');
  if (!Array.isArray(earlier)) return null;
  const values: PackageRetiredValue[] = [];
  for (const item of earlier) {
    const one = packageRetiredValue(item);
    if (one === null) return null;
    values.push(one);
  }
  return values.length === 0 ? latest : { ...latest, earlier: values };
}

/**
 * The sheet without its record, as a request sends it: the server keeps the
 * stored record whatever a save sends, and a new sheet takes none, so the
 * record would only make the request larger. Anything that holds no record
 * is given back as it is, the same value.
 */
export function packageSheetWithoutRetired<T>(sheet: T): T {
  if (!isObject(sheet) || !Object.prototype.hasOwnProperty.call(sheet, PACKAGE_RETIRED_KEY)) return sheet;
  // Built as the sheet was: a plain object of its own keys.
  return Object.fromEntries(Object.entries(sheet).filter(([key]) => key !== PACKAGE_RETIRED_KEY)) as T;
}

/** Every value of an entry, the latest first. */
export function packageRetiredValues(entry: PackageRetiredEntry): PackageRetiredValue[] {
  const { earlier, ...latest } = entry;
  return [latest, ...(earlier ?? [])];
}

/**
 * The record a stored sheet keeps, by part id in the order it is stored:
 * every entry shaped as written here. One that is not is left out.
 */
export function packageRetiredEntries(sheet: unknown): [string, PackageRetiredEntry][] {
  const record = ownOf(ownOf(sheet).get(PACKAGE_RETIRED_KEY));
  const entries: [string, PackageRetiredEntry][] = [];
  for (const [id, value] of record) {
    const entry = packageRetiredEntry(value);
    if (entry !== null) entries.push([id, entry]);
  }
  return entries;
}
