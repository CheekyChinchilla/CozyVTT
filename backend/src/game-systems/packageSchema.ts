/**
 * The schema a character's sheet of a game system package is checked by,
 * built from the package. It decides what is stored, as the hand-written
 * schema of a built-in system does.
 *
 * A package character's sheet is one object keyed by the ids of the
 * package's parts, beside the keys CozyVTT keeps on every sheet
 * (validators/game-systems/sheetChrome.ts):
 *
 *   text, longtext        text, within the sheet's text limits, counted as
 *                         every sheet counts it; the name is not empty
 *   number                a number within the field's bounds
 *   boolean               true or false
 *   select                the id of one of its options
 *   computed              nothing: worked out, never stored
 *   resource              { current, maximum?, temporary? }, whole numbers
 *   list                  [{ id, text, checked? }]
 *   table, free rows      [{ id, <column id>: value }]
 *   table, fixed rows     { <row id>: { <column id>: value } }
 *
 * Every key is optional, and a key the package gives no place for is
 * dropped: a computed field's value, a label column's cell, a resource's
 * maximum where the package gives one. Every limit is one the other sheets
 * have (sheetLimits.ts), so a package cannot widen what a sheet may hold.
 * A number is stored exactly when a formula would read it
 * (utils/rules/packageSheet.ts gives the bounds to both).
 *
 * A creature of the package keeps its values in its stat block under
 * `values`, checked here the same way part by part: only its own parts, no
 * keys CozyVTT keeps on a sheet, and at most PACKAGE_MAX_CREATURE_ROWS rows
 * in a table whose rows the GM adds.
 */

import { z } from 'zod';
import { FLEXIBLE_MAX_ROWS, PACKAGE_MAX_CREATURE_ROWS, SHEET_ID_MAX, SHEET_LIST_MAX } from '../validators/game-systems/sheetLimits';
import { SHEET_CHROME } from '../validators/game-systems/sheetChrome';
import { definitionChecksum } from '../validators/systemPackage/canonical';
import { sheetList } from '../validators/game-systems/sheetLists';
import { sheetCharacterNameSchema, sheetLongTextSchema, sheetShortTextSchema } from '../validators/game-systems/sheetText';
import {
  packageNumberBounds, packageResourcePartBounds, packageResourceStores, type PackageNumberBounds,
} from '../utils/rules/packageSheet';
import type {
  PackageColumn, PackageField, PackageOption, PackageResourceMax, PackageSection, PackageTableSection, SystemPackage,
} from '../utils/rules/packageDefinition';

/**
 * How one key of a stored sheet is checked. A list and the rows of a table
 * can be checked an entry at a time (`row`), which is how a package's
 * starting sheets are, so that a long one full of wrong values is given up
 * on early.
 */
export type SheetPiece =
  | { readonly kind: 'value'; readonly schema: z.ZodType }
  /** A list of entries, each checked by `row`: a list section, or a table whose rows the player adds. */
  | { readonly kind: 'rows'; readonly schema: z.ZodType; readonly row: z.ZodType; readonly most: number }
  /** An object of rows by id, each checked by `row`: a table whose rows the package fixes. */
  | { readonly kind: 'fixed'; readonly schema: z.ZodType; readonly row: z.ZodType; readonly rows: ReadonlySet<string> };

export interface PackageSheetSchema {
  /** The whole sheet's schema. */
  readonly schema: z.ZodType;
  /** How each key of a sheet is checked, by the key. A key that is not here is dropped. */
  readonly pieces: ReadonlyMap<string, SheetPiece>;
}

/** The id a sheet gives a row or a list entry. */
export const PACKAGE_ROW_ID = z.string().min(1).max(SHEET_ID_MAX);
const rowId = PACKAGE_ROW_ID;


const boolean = z.boolean();

function numberWithin(bounds: PackageNumberBounds): z.ZodType {
  const number = z.number().min(bounds.min).max(bounds.max);
  return bounds.integer ? number.int() : number;
}


/** One of a select's option ids. The ids are looked up in a Set, never as the keys of an object. */
function oneOf(options: readonly PackageOption[]): z.ZodType {
  const ids = new Set(options.map((option) => option.id));
  return z.string().refine((value) => ids.has(value), { message: 'This is not one of the choices.' });
}

function resource(part: { max?: PackageResourceMax; temporary?: boolean; belowZero?: boolean }): z.ZodType {
  return z.object(Object.fromEntries([...packageResourceStores(part)].map((name) => [name, numberWithin(packageResourcePartBounds(part, name)).optional()])));
}

/**
 * Schemas built for a part or a column, kept by the part's object: a
 * package's definition is read once and its parts are the same objects for
 * as long as it is held, and a sheet's values are checked against them one
 * at a time, so each is built once per definition and not once per value.
 */
const cellsBuilt = new WeakMap<PackageColumn, z.ZodType | null>();
const piecesBuilt = new WeakMap<object, Map<string, SheetPiece | null>>();

/** What a cell of a column stores; null for a label column, whose text is the package's, and a computed column, which is worked out. */
export function packageCell(column: PackageColumn): z.ZodType | null {
  const known = cellsBuilt.get(column);
  if (known !== undefined) return known;
  const built = cellOf(column);
  cellsBuilt.set(column, built);
  return built;
}

function cellOf(column: PackageColumn): z.ZodType | null {
  switch (column.type) {
    case 'label': return null;
    case 'text': return sheetShortTextSchema;
    case 'number': return numberWithin(packageNumberBounds(column));
    case 'boolean': return boolean;
    case 'select': return oneOf(column.options);
    // Worked out for each row from the rest, as a computed field is, and never stored.
    case 'computed': return null;
  }
}

function table(part: PackageTableSection, mostRows: number): SheetPiece {
  const cells: [string, z.ZodType][] = [];
  for (const column of part.columns) {
    const stored = packageCell(column);
    if (stored !== null) cells.push([column.id, stored.optional()]);
  }
  if (part.rows === 'free') {
    const row = z.object({ id: rowId, ...Object.fromEntries(cells) });
    return { kind: 'rows', schema: sheetList(row, mostRows), row, most: mostRows };
  }
  const row = z.object(Object.fromEntries(cells));
  const rows = new Set((part.fixedRows ?? []).map((fixed) => fixed.id));
  const optionalRow = row.optional();
  return { kind: 'fixed', schema: z.object(Object.fromEntries([...rows].map((id) => [id, optionalRow]))), row, rows };
}

const value = (schema: z.ZodType): SheetPiece => ({ kind: 'value', schema });

/**
 * How a part's key is checked; null for a computed field, which is never
 * stored. A table whose rows are added holds at most `mostRows`.
 */
export function packagePiece(part: PackageField | Exclude<PackageSection, { type: 'group' }>, isName: boolean, mostRows = FLEXIBLE_MAX_ROWS): SheetPiece | null {
  let byUse = piecesBuilt.get(part);
  if (byUse === undefined) {
    byUse = new Map();
    piecesBuilt.set(part, byUse);
  }
  const use = `${isName ? 'name' : 'part'}:${mostRows}`;
  const known = byUse.get(use);
  if (known !== undefined) return known;
  const built = pieceOf(part, isName, mostRows);
  byUse.set(use, built);
  return built;
}

function pieceOf(part: PackageField | Exclude<PackageSection, { type: 'group' }>, isName: boolean, mostRows: number): SheetPiece | null {
  switch (part.type) {
    // The name is held as every sheet's is: it is copied to the character's own name column.
    case 'text': return value(isName ? sheetCharacterNameSchema : sheetShortTextSchema);
    case 'longtext': return value(sheetLongTextSchema);
    case 'number': return value(numberWithin(packageNumberBounds(part)));
    case 'boolean': return value(boolean);
    case 'select': return value(oneOf(part.options));
    case 'computed': return null;
    case 'resource': return value(resource(part));
    case 'list': {
      const row = z.object({ id: rowId, text: sheetShortTextSchema, ...(part.checkable === true ? { checked: boolean.optional() } : {}) });
      return { kind: 'rows', schema: sheetList(row, SHEET_LIST_MAX), row, most: SHEET_LIST_MAX };
    }
    case 'table': return table(part, mostRows);
  }
}

/** The schema of a package's sheets, built anew. */
export function sheetSchemaOf(definition: SystemPackage): PackageSheetSchema {
  const pieces = new Map<string, SheetPiece>();
  for (const [key, schema] of Object.entries(SHEET_CHROME)) pieces.set(key, value(schema));
  const take = (part: PackageField | Exclude<PackageSection, { type: 'group' }>): void => {
    const made = packagePiece(part, part.id === definition.sheet.nameField);
    // The first of an id is the one a sheet holds; a package that is read has each once.
    if (made !== null && !pieces.has(part.id)) pieces.set(part.id, made);
  };
  for (const section of definition.sheet.sections) {
    if (section.type === 'group') section.fields.forEach(take);
    else take(section);
  }
  const shape = Object.fromEntries([...pieces].map(([key, made]) => [key, made.schema.optional()]));
  return { schema: z.object(shape), pieces };
}

/** The most schemas kept of each kind. Each is a few hundred small objects for a usual package, and a sheet's worth for the largest. */
export const SHEET_SCHEMA_CACHE_MAX = 32;

/** The schemas built, by the checksum of their package; the one asked for longest ago is first. */
const cache = new Map<string, z.ZodType>();

/** The creature values schemas built, kept the same way. */
const creatureCache = new Map<string, z.ZodType>();

/** How many sheet schemas are kept now. */
export const sheetSchemaCacheSize = (): number => cache.size;

/** How many creature values schemas are kept now. */
export const creatureValuesSchemaCacheSize = (): number => creatureCache.size;

/**
 * The schema `build` makes for a package, kept in `kept` by the checksum of
 * the package's canonical text, which is worked out here from the package
 * (and remembered for the object): equal packages share one schema, and no
 * caller can name a checksum that belongs to another. The same package
 * gives the same schema object until SHEET_SCHEMA_CACHE_MAX others have
 * been asked for since. A value with no canonical text is built for and not
 * kept.
 */
function keptByChecksum(kept: Map<string, z.ZodType>, definition: SystemPackage, build: () => z.ZodType): z.ZodType {
  let checksum: string;
  try {
    checksum = definitionChecksum(definition);
  } catch {
    return build();
  }
  const known = kept.get(checksum);
  if (known !== undefined) {
    // Asked for again, so it is the last to go.
    kept.delete(checksum);
    kept.set(checksum, known);
    return known;
  }
  const schema = build();
  if (kept.size >= SHEET_SCHEMA_CACHE_MAX) {
    for (const oldest of kept.keys()) {
      kept.delete(oldest);
      break;
    }
  }
  kept.set(checksum, schema);
  return schema;
}

/** The schema of a package's sheets, kept by the checksum of the package (keptByChecksum). */
export function buildSheetSchema(definition: SystemPackage): z.ZodType {
  return keptByChecksum(cache, definition, () => sheetSchemaOf(definition).schema);
}

/**
 * The schema of the values a creature of a package keeps in its stat block,
 * built anew: an object of the creature's parts by id, each optional and
 * checked as a sheet's part is, everything else dropped. Null for a package
 * without creatures.
 */
export function creatureValuesSchemaOf(definition: SystemPackage): z.ZodType | null {
  const sections = definition.creatures?.sections;
  if (sections === undefined) return null;
  const pieces = new Map<string, SheetPiece>();
  const take = (part: PackageField | Exclude<PackageSection, { type: 'group' }>): void => {
    const made = packagePiece(part, false, PACKAGE_MAX_CREATURE_ROWS);
    // The first of an id is the one a creature holds; a package that is read has each once.
    if (made !== null && !pieces.has(part.id)) pieces.set(part.id, made);
  };
  for (const section of sections) {
    if (section.type === 'group') section.fields.forEach(take);
    else take(section);
  }
  return z.object(Object.fromEntries([...pieces].map(([key, made]) => [key, made.schema.optional()])));
}

/** The schema of a package's creature values, kept by the checksum of the package (keptByChecksum); null without creatures. */
export function buildCreatureValuesSchema(definition: SystemPackage): z.ZodType | null {
  if (definition.creatures === undefined) return null;
  return keptByChecksum(creatureCache, definition, () => creatureValuesSchemaOf(definition) ?? z.never());
}
