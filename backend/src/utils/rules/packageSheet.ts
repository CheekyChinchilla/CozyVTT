/**
 * rules/packageSheet.ts
 * The formulas of a game system package, read once, and what they come to
 * over a character's sheet: every computed field, every maximum a formula
 * gives, what a computed column comes to in each row, the number each roll
 * is held against (a table's rows may have several rolls) and the number a
 * placeholder in a roll's dice stands for;
 * and how a roll's dice text writes its
 * placeholders and where each stands (a number added, a number of dice or
 * the size of a die), which the server's package reader and the page both
 * find by this file.
 *
 * ---------------------------------------------------------------------------
 * DUPLICATED FILE — these two copies must stay byte-for-byte identical:
 *   frontend/src/utils/rules/packageSheet.ts
 *   backend/src/utils/rules/packageSheet.ts
 * ---------------------------------------------------------------------------
 * The server works a sheet's values out by this file and the page shows them
 * by it, so the two cannot disagree. It imports the formula language
 * (../formula), the package's type and the rule a current value is read by
 * (./hitPoints), by paths that are the same in both projects, and nothing
 * else. keepInStep.test.ts compares the two copies.
 *
 * A package's formulas and a sheet's values are both written by a stranger.
 * A name from either is looked up in a Map and nowhere else: the parts of
 * the package are put into Maps as it is read, and each object of a sheet
 * is read through a Map of its own keys, so no name reaches a member every
 * object has. A formula is kept as the file wrote it and read again each
 * time a sheet is built; what is read is held here in memory and never
 * stored.
 *
 * A value a formula reads is the stored value when it is of the right kind
 * and within its field's bounds, and null otherwise; a formula over null
 * comes to null. A number that goes back after a roll (`afterRoll`) whose
 * box holds nothing (no key, or null) reads as the value it goes back to,
 * its default or 0, as on a sheet made before the package gave it the
 * field: nothing is stored for it. A resource's current value that holds no number reads as
 * its maximum, or 0 for one that starts empty (currentOrMaximum in
 * ./hitPoints, the rule the server's hit points read it by), so a formula
 * reading it is worked out after that maximum.
 *
 * A computed column is worked out for a row when that row is asked about,
 * after every value of the sheet's own, and remembered for the sheet being
 * read: it reads its own row and the sheet, and nothing outside its table
 * reads it, so the sheet's values never wait on a row. Each cell is worked
 * out once for each sheet, so the work a sheet costs is bounded by its rows
 * times its columns.
 */

import { FORMULA_WORDS, evaluateFormula, formulaMayBeNumber, formulaMayBeText, formulaReferences, orderFormulas, parseFormula } from '../formula';
import type { Formula, FormulaNumberSources, FormulaScope, FormulaTextSources, FormulaValue } from '../formula';
import { currentOrMaximum } from './hitPoints';
import type {
  PackageColumn, PackageField, PackageLookupRow, PackageNumberField, PackageResourceMax, PackageRoll, PackageSection, PackageTableSection, SystemPackage,
} from './packageDefinition';

/**
 * A number a package writes, and so the furthest from zero a number field
 * with no bound of its own may hold. The same number as PACKAGE_NUMBER_MAX
 * in the sheet limits, which this file cannot import; a test holds the two
 * together.
 */
export const PACKAGE_SHEET_NUMBER_MAX = 999_999_999;

/** The most issues a refused package is answered with, as the package reader's own limit. */
export const PACKAGE_SHEET_ISSUES_LISTED = 50;

/** The longest an id of a package can be, and so the longest name a reason repeats. */
export const PACKAGE_SHEET_ID_MAX = 40;

/** The parts of a resource. */
export const PACKAGE_RESOURCE_PARTS = ['current', 'maximum', 'temporary'] as const;

/** What a number may be: its lowest and highest value, and whether it is whole. */
export interface PackageNumberBounds {
  readonly min: number;
  readonly max: number;
  readonly integer: boolean;
}

/**
 * The bounds of a number field or column: its own, or the package limit
 * either side of zero; whole numbers only unless it says `integer: false`.
 * The server's reader writes `integer` into every number of a package it
 * accepts, so a package installed when a number took fractions by default
 * says so too.
 */
export function packageNumberBounds(part: { min?: number; max?: number; integer?: boolean }): PackageNumberBounds {
  return {
    min: part.min ?? -PACKAGE_SHEET_NUMBER_MAX,
    max: part.max ?? PACKAGE_SHEET_NUMBER_MAX,
    integer: part.integer !== false,
  };
}

/**
 * What each part of a resource may hold: a whole number from 0 up, as the
 * hit points of the sheets CozyVTT ships are whole. A maximum a formula
 * gives is rounded down to one.
 */
export const PACKAGE_RESOURCE_NUMBER: PackageNumberBounds = Object.freeze({ min: 0, max: PACKAGE_SHEET_NUMBER_MAX, integer: true });

/**
 * What one part of a resource may hold (PACKAGE_RESOURCE_NUMBER), but for
 * the current value of a resource that says `belowZero`, which may be a
 * whole number as far below zero as the package limit.
 */
export function packageResourcePartBounds(resource: { belowZero?: boolean }, part: string): PackageNumberBounds {
  return part === 'current' && resource.belowZero === true ? PACKAGE_RESOURCE_BELOW_ZERO : PACKAGE_RESOURCE_NUMBER;
}

const PACKAGE_RESOURCE_BELOW_ZERO: PackageNumberBounds = Object.freeze({ min: -PACKAGE_SHEET_NUMBER_MAX, max: PACKAGE_SHEET_NUMBER_MAX, integer: true });

/**
 * What an empty box of a number field reads as: for one that goes back
 * after a roll (`afterRoll`), the value it goes back to, its default or 0;
 * null, a box with no number, for any other. A formula, a roll and the
 * sheet's read view all read it by this, and it is never stored.
 */
export function packageNumberWhenEmpty(field: Pick<PackageNumberField, 'afterRoll' | 'default'>): number | null {
  return field.afterRoll === 'reset' ? field.default ?? 0 : null;
}

/** A number field's stored value, or what its empty box reads as (packageNumberWhenEmpty) where the box holds nothing: no key, or null. */
export function packageNumberStoredOr(value: unknown, whenEmpty: number | null): unknown {
  return value === undefined || value === null ? whenEmpty : value;
}

/** Whether `value` is a number those bounds take. */
export function packageNumberFits(value: unknown, bounds: PackageNumberBounds): value is number {
  return typeof value === 'number'
    && Number.isFinite(value)
    && value >= bounds.min
    && value <= bounds.max
    && (!bounds.integer || Number.isInteger(value));
}

/**
 * The parts of a resource a formula or a roll may read: its current value
 * and its maximum always, its temporary points when it has them. The
 * maximum is the package's number, what the package's formula comes to, or,
 * when the package gives none, the one the sheet stores.
 */
export function packageResourceReads(resource: { max?: PackageResourceMax; temporary?: boolean }): ReadonlySet<string> {
  const reads = new Set<string>(['current', 'maximum']);
  if (resource.temporary === true) reads.add('temporary');
  return reads;
}

/**
 * The parts of a resource a sheet stores: its current value always, its
 * maximum when the package gives none and the player writes it, its
 * temporary points when it has them. A maximum the package gives is the
 * package's, or worked out, and is never stored.
 */
export function packageResourceStores(resource: { max?: PackageResourceMax; temporary?: boolean }): ReadonlySet<string> {
  const stores = new Set<string>(['current']);
  if (resource.max === undefined) stores.add('maximum');
  if (resource.temporary === true) stores.add('temporary');
  return stores;
}

/**
 * Whether a sheet stores a column's cells: every type but a label column,
 * whose text is the package's, and a computed column, which is worked out
 * for each row from the rest. The sheet's schema stores a cell for each
 * column this answers true for and no other (packageCell on the server); an
 * update, a removal and a creature's notes ask it the same.
 */
export function packageColumnStored(column: PackageColumn): boolean {
  return column.type !== 'label' && column.type !== 'computed';
}

/**
 * The rolls a table gives each row, in order: its `rowRoll` as a list of
 * one, its `rowRolls`, or none. The package reader refuses a table with
 * both; one given both anyway answers its `rowRolls`. The sheet's buttons,
 * the roll pickers and the place of each roll's target are all found by
 * this, so a roll's place in the list means one roll everywhere.
 */
export function packageRowRolls(table: PackageTableSection): readonly PackageRoll[] {
  return rowRollPlaces(table).map(({ roll }) => roll);
}

/** The rolls of a table's rows with the keys that lead to each from the table: `rowRolls` and its place, or `rowRoll`. */
function rowRollPlaces(table: PackageTableSection): { readonly at: readonly (string | number)[]; readonly roll: PackageRoll }[] {
  if (table.rowRolls !== undefined) return table.rowRolls.map((roll, index) => ({ at: ['rowRolls', index], roll }));
  return table.rowRoll === undefined ? [] : [{ at: ['rowRoll'], roll: table.rowRoll }];
}

/** A placeholder in a roll's dice text: braces around what it names, with nothing inside them that is a brace. */
const PLACEHOLDER = /\{([^{}]*)\}/g;

/** What the placeholders of a dice text name, each once, in the order they are written. */
export function dicePlaceholders(source: string): string[] {
  return [...new Set([...source.matchAll(PLACEHOLDER)].map((match) => match[1]))];
}

/** How a placeholder stands in a dice text: a number added, a number of dice, or the size of a die. */
export type DicePlaceholderUse = 'number' | 'count' | 'size';

/** One placeholder as a dice text writes it: where it starts and ends, what it names, and how it stands; null where it stands in none of the three places. */
interface PlacedPlaceholder {
  readonly start: number;
  readonly end: number;
  readonly placeholder: string;
  readonly use: DicePlaceholderUse | null;
}

const isLetter = (character: string | undefined): boolean => character !== undefined && /^[A-Za-z]$/.test(character);

const isD = (character: string | undefined): boolean => character === 'd' || character === 'D';

/** What may follow the d of a dice term: a die's size, the percentile sign, or a placeholder for the size. */
const isSizeStart = (character: string | undefined): boolean => character !== undefined && /^[0-9%{]$/.test(character);

const isSpace = (character: string | undefined): boolean => character !== undefined && /^\s$/.test(character);

/** The four operators the dice roller reads between terms. */
const isOperator = (character: string | undefined): boolean => character === '+' || character === '-' || character === '*' || character === '/';

const isSign = (character: string | undefined): boolean => character === '+' || character === '-';

/**
 * A character only a count of successes writes: a comparison (`<`, `>` or
 * `=`), the comma between its faces, or the x before a face counted twice.
 */
const isCountMark = (character: string | undefined): boolean =>
  character === '<' || character === '>' || character === '=' || character === ',' || character === 'x' || character === 'X';

/**
 * Whether one side of a placeholder is open, walking from `at` by `step`
 * (-1 before it, 1 after it): past any spaces the text ends there or an
 * operator stands there, and past any spaces and signs no count's mark
 * does. A run of spaces and signs is walked from the placeholder on each
 * side of it at most, so the text is still read in a time that grows with
 * its length.
 */
function openSide(source: string, at: number, step: 1 | -1): boolean {
  let place = at;
  while (isSpace(source[place])) place += step;
  const next = source[place];
  if (next !== undefined && !isOperator(next)) return false;
  while (isSpace(source[place]) || isSign(source[place])) place += step;
  return !isCountMark(source[place]);
}

/**
 * Each placeholder of a dice text, in order, with how it stands. Straight
 * after the d of a dice term (a d with no letter before it) it is the size
 * of the die; straight before a d that a die's size follows, the number of
 * dice; with only an operator or the text's edge on each side, past any
 * spaces, a number added. Anything else next to it leaves it in none of
 * the three places, and so does a mark of a count of successes (a
 * comparison, a comma between faces or the x of a face counted twice) on
 * either side, even past spaces and a sign: `6d6>={a}`, `6d6 >= {a}`,
 * `6d6>=-{a}`, `{a}<=3`, `1d{a}>=3`, `6d6=2,-{a}` and `{a} - x2` stand
 * nowhere, so a placeholder can never become what a roll is compared with,
 * a face, nor the size of a die that is compared. A percent sign is no
 * operator, so `1d%{a}` stands nowhere either. The dice roller splits a
 * roll into terms at spaces and at the four operators, so what stands next
 * to a placeholder, and past it across spaces and signs, is all that can
 * join it to a term.
 */
function placedPlaceholders(source: string): PlacedPlaceholder[] {
  return [...source.matchAll(PLACEHOLDER)].map((match) => {
    const start = match.index;
    const end = start + match[0].length;
    const before = source[start - 1];
    const after = source[end];
    const left = isD(before) && !isLetter(source[start - 2]) ? 'd' : openSide(source, start - 1, -1) ? 'open' : 'touching';
    const right = isD(after) && isSizeStart(source[end + 1]) ? 'd' : openSide(source, end, 1) ? 'open' : 'touching';
    let use: DicePlaceholderUse | null = null;
    if (left === 'open' && right === 'open') use = 'number';
    else if (left === 'open' && right === 'd') use = 'count';
    else if (left === 'd' && right === 'open') use = 'size';
    return { start, end, placeholder: match[1], use };
  });
}

/**
 * Each placeholder of a dice text as it is written, in order, with how it
 * stands: a number added, a number of dice, or the size of a die. Null
 * where any placeholder stands in none of those places, as in `2{a}d6`,
 * `{a}{b}d6` or `4d6kh{a}`. The server's package reader and the sheet's
 * rolls both ask this, so the two cannot disagree on what a roll means.
 */
export function dicePlaceholderUses(source: string): { placeholder: string; use: DicePlaceholderUse }[] | null {
  const uses: { placeholder: string; use: DicePlaceholderUse }[] = [];
  for (const { placeholder, use } of placedPlaceholders(source)) {
    if (use === null) return null;
    uses.push({ placeholder, use });
  }
  return uses;
}

/**
 * A dice text with what `valueFor` gives each use in place of its
 * placeholders: the package reader's question to the dice roller. A
 * placeholder that stands in none of the three places is written over as a
 * number added.
 */
export function diceWithUses(source: string, valueFor: (use: DicePlaceholderUse) => string): string {
  let written = '';
  let from = 0;
  for (const place of placedPlaceholders(source)) {
    written += `${source.slice(from, place.start)}${valueFor(place.use ?? 'number')}`;
    from = place.end;
  }
  return `${written}${source.slice(from)}`;
}

/** Where the sign before a placeholder is, across any spaces, and no further back than `from`; -1 where there is none. */
function signBefore(source: string, start: number, from: number): number {
  let at = start - 1;
  while (at >= from && /^\s$/.test(source[at])) at -= 1;
  return at >= from && (source[at] === '+' || source[at] === '-') ? at : -1;
}

function writtenWithValues(source: string, places: readonly PlacedPlaceholder[], valueOf: (placeholder: string) => number): string {
  let written = '';
  let from = 0;
  for (const place of places) {
    const value = valueOf(place.placeholder);
    if (place.use === 'count' || place.use === 'size') {
      // A number of dice below zero rolls none, and is never taken away.
      const text = place.use === 'count' && value < 0 ? '0' : String(value);
      written += `${source.slice(from, place.start)}${text}`;
    } else {
      const sign = value < 0 ? signBefore(source, place.start, from) : -1;
      written += sign === -1
        ? `${source.slice(from, place.start)}${String(value)}`
        : `${source.slice(from, sign)}${source[sign] === '+' ? '-' : '+'}${source.slice(sign + 1, place.start)}${String(-value)}`;
    }
    from = place.end;
  }
  return `${written}${source.slice(from)}`;
}

/**
 * A dice text with the number `valueOf` gives for each placeholder in its
 * place. A number added that is below zero, after a sign, is written as the
 * other sign and the number, `1d10 - 3` for `1d10 + {low}` and `1d10 + 3`
 * for `1d10 - {low}`: the dice roller reads a sign before a number ahead of
 * anything else, so the two come to the same total, and the first reads
 * better in the dice log. A number of dice below zero is written as 0, so
 * `1d20 + {extra}d6` rolls `1d20 + 0d6` and never takes dice away; a die's
 * size is written as it is. A placeholder that stands in none of the three
 * places is written as a number added.
 */
export function diceWithValues(source: string, valueOf: (placeholder: string) => number): string {
  return writtenWithValues(source, placedPlaceholders(source), valueOf);
}

/**
 * A dice text with the number `valueOf` gives for each placeholder in its
 * place (diceWithValues), or null where one stands for no number, a die's
 * size is below 1, or a placeholder stands in none of the three places:
 * the sheet's roll buttons and initiative fill a roll by this, so a roll
 * that needs a number the sheet does not have is none, in both. A number
 * of dice or a die's size past what the dice roller takes is written as it
 * is, for the roller to refuse.
 */
export function diceFilled(source: string, valueOf: (placeholder: string) => number | null): string | null {
  const places = placedPlaceholders(source);
  const numbers = new Map<string, number>();
  for (const place of places) {
    if (place.use === null) return null;
    let value = numbers.get(place.placeholder);
    if (value === undefined) {
      const read = valueOf(place.placeholder);
      if (read === null) return null;
      value = read;
      numbers.set(place.placeholder, value);
    }
    if (place.use === 'size' && !(value >= 1)) return null;
  }
  return writtenWithValues(source, places, (placeholder) => numbers.get(placeholder) ?? 0);
}

/**
 * A roll's dice as the dice roller is asked them: its `zeroPool` filled
 * where `dice` takes a number of dice from the sheet and every one comes to
 * 0 or less, `dice` filled otherwise (diceFilled); null where a number of
 * dice, or a placeholder of the text rolled, has no number. The sheet's
 * roll buttons fill a roll by this.
 */
export function rollFilled(roll: { dice: string; zeroPool?: string }, valueOf: (placeholder: string) => number | null): string | null {
  if (roll.zeroPool === undefined) return diceFilled(roll.dice, valueOf);
  const places = placedPlaceholders(roll.dice);
  if (places.some((place) => place.use === null)) return null;
  const counts = places.filter((place) => place.use === 'count');
  let empty = counts.length > 0;
  for (const { placeholder } of counts) {
    const value = valueOf(placeholder);
    if (value === null) return null;
    if (value > 0) empty = false;
  }
  return diceFilled(empty ? roll.zeroPool : roll.dice, valueOf);
}

/** A character's sheet as stored: one object keyed by the ids of the package's parts. */
export type PackageSheetData = Readonly<Record<string, unknown>>;

/** A place in a package: the keys and list positions that lead to it. */
export type PackageSheetPath = readonly (string | number)[];

/** Why a package's formulas are refused, and where. The reason repeats nothing of the package but an id. */
export interface PackageSheetIssue {
  path: PackageSheetPath;
  reason: string;
}

/** A row of a table: the table's id, and the row's id. */
export interface PackageRowRef {
  table: string;
  row: string;
}

/**
 * One sheet's values, worked out once from the sheet as it was then. Each
 * question after that costs only its own reading, so code that asks several
 * (a roll with its placeholders and its target) asks them of one of these.
 */
export interface PackageSheetValues {
  /** Every computed field and every maximum a formula gives, by the keys of `order`. A maximum is a number or null. */
  readonly computed: ReadonlyMap<string, FormulaValue>;
  /**
   * The number a roll is held against: the roll of the field `part`, or of
   * the row `row` of the table `part`; for a table, the roll at `at` in its
   * list of rolls (packageRowRolls), the first where `at` is left out, which
   * is a table's one `rowRoll`. A field's roll is at 0. Null when that roll
   * has no target, there is no roll at `at`, the row is not on the sheet or
   * the target comes to no number. Each asking works the target out once.
   */
  rollTarget(part: string, row?: string, at?: number): number | null;
  /**
   * The number a placeholder of a roll's dice stands for, by what is written
   * between its braces; `row` names the row being rolled, whose number
   * columns it may read. A whole number: a number with a fraction rounded
   * down, as `floor` does, so the sheet's roll buttons and initiative read
   * one number; null where there is none. It names what the package
   * reader lets a placeholder name: a number or computed field, a part of
   * a resource, or a number or computed column of the row; never a cell of
   * a table.
   */
  placeholder(reference: string, row?: PackageRowRef): number | null;
  /**
   * What a formula that named `reference` would read from the sheet: a
   * number, true or false, a text a computed field or column came to, or
   * null. Null also for a reference no formula could name.
   */
  value(reference: string, row?: PackageRowRef): FormulaValue;
  /**
   * What the computed column `column` of the table `table` comes to in the
   * row `row`: a row of a table with free rows by its id, the first with it
   * where two rows have one. Null where the table, the row or the column is
   * not found, the row holds no id of its own, the column is no computed
   * column, or the formula comes to nothing; a row the package fixes that
   * the sheet holds nothing for is not found, as for its roll's target.
   */
  cell(table: string, row: string, column: string): FormulaValue;
  /** How many cells of computed columns this has worked out: each at most once, however often it is asked. */
  cellsWorked(): number;
  /**
   * The maximum of the resource `resource`, however it is given: the
   * package's number, what its formula comes to, or the number the sheet
   * stores when the package gives none. Null when there is none, and for
   * what is no resource.
   */
  maximum(resource: string): number | null;
}

/** The formulas of one package, read. Built once for a package and used for every sheet of it. */
export interface PackageSheet {
  /**
   * The key of every value a formula gives, each after the ones it reads: a
   * computed field by its id, a resource's maximum as `<id>.maximum`.
   */
  readonly order: readonly string[];
  /** A sheet's values, worked out once. It never throws: a value that is no sheet is an empty one. */
  over(data: PackageSheetData): PackageSheetValues;
  /** `over(data).computed`. */
  compute(data: PackageSheetData): ReadonlyMap<string, FormulaValue>;
  /** `over(data).rollTarget(part, row, at)`. */
  rollTarget(part: string, data: PackageSheetData, row?: string, at?: number): number | null;
  /** `over(data).placeholder(reference, row)`. */
  placeholder(reference: string, data: PackageSheetData, row?: PackageRowRef): number | null;
  /** `over(data).value(reference, row)`. */
  value(reference: string, data: PackageSheetData, row?: PackageRowRef): FormulaValue;
  /** `over(data).maximum(resource)`. */
  maximum(resource: string, data: PackageSheetData): number | null;
  /**
   * Whether the value under a key of `order` can be a text; with `table`,
   * the id of a table, a computed column of that table's row first, as a
   * row's roll reads one.
   */
  mayBeText(reference: string, table?: string): boolean;
  /**
   * Whether the value under a key of `order` can be a number: false for a
   * formula that can only come to true or false, or only to text. With
   * `table`, a computed column of that table's row first. True for any
   * other name.
   */
  mayBeNumber(reference: string, table?: string): boolean;
  /**
   * How many references this holds the reading of: those the package's own
   * formulas name, and no other, whatever it has been asked since.
   */
  remembered(): number;
  /**
   * The number fields that go back after a roll (`afterRoll`) which a roll
   * reads: the roll of the field `part`, or the roll at `at` of the table
   * `part`'s rolls for each row (packageRowRolls), as rollTarget names a
   * roll. A roll reads a field by a placeholder of its dice or its
   * zeroPool, or by its target, directly or through any computed field,
   * maximum or computed column that reads it, each reference read as the
   * roll reads it (a column of the row first). Each field once, in the
   * order the package lists them, with the value it goes back to. Found
   * once when the package is read; none for a roll that reads none, and for
   * a part or a place that has no roll.
   */
  resets(part: string, at?: number): readonly PackageReset[];
}

/** A number field that goes back after a roll: its id, and the value it goes back to, its default or 0. */
export interface PackageReset {
  readonly field: string;
  readonly value: number;
}

export type PackageSheetResult =
  | { ok: true; sheet: PackageSheet }
  | { ok: false; issues: PackageSheetIssue[] };

type Step = string | number;

type Column =
  | { readonly kind: 'number'; readonly bounds: PackageNumberBounds }
  | { readonly kind: 'boolean' }
  /** Worked out for each row by its formula; what a sheet stores under its id is never read. */
  | { readonly kind: 'computed' }
  | { readonly kind: 'other' };

interface TablePart {
  readonly kind: 'table';
  readonly gmOnly: boolean;
  /** Whether the package fixes the rows. */
  readonly fixed: boolean;
  readonly rows: ReadonlySet<string>;
  readonly columns: ReadonlyMap<string, Column>;
  /** The formula of each computed column, by the column's id. */
  readonly cells: Map<string, Site>;
  /** The computed columns that can come to text, and those that can come to no number. */
  readonly text: Set<string>;
  readonly noNumber: Set<string>;
}

/** A part of the sheet, as far as a formula is concerned. */
type Part =
  | {
    readonly kind: 'number';
    readonly gmOnly: boolean;
    readonly bounds: PackageNumberBounds;
    /** What an empty box reads as: the starting value of a number that goes back after a roll, or null. */
    readonly whenEmpty: number | null;
  }
  | { readonly kind: 'boolean'; readonly gmOnly: boolean }
  | { readonly kind: 'computed'; readonly gmOnly: boolean }
  | {
    readonly kind: 'resource';
    readonly gmOnly: boolean;
    readonly belowZero: boolean;
    readonly starts: 'full' | 'empty';
    readonly reads: ReadonlySet<string>;
    /** How its maximum is given: the package's number, the package's formula, or the number the sheet stores. */
    readonly maximum: 'fixed' | 'formula' | 'stored';
    /** The package's number, when that is how. */
    readonly fixed: number;
  }
  | TablePart
  /** A text, a choice or a list: nothing a formula reads. */
  | { readonly kind: 'other'; readonly gmOnly: boolean };

/** A row of a table, as a Map of its own keys. */
type Row = ReadonlyMap<string, unknown>;

/** One sheet being worked out. */
interface Sheet {
  /** The sheet's own keys. */
  top: ReadonlyMap<string, unknown>;
  /** What the formulas worked out so far come to, by key. */
  readonly computed: Map<string, FormulaValue>;
  /** Each object of the sheet that was read, as a Map of its own keys; null for one that cannot be read. */
  readonly maps: Map<object, Row | null>;
  /** The row being rolled or worked out, when there is one. */
  row: Row | null;
  /** The rows of each table with free rows that was asked about, by the table's id and then the row's: the first row with an id. */
  readonly rowsById: Map<string, ReadonlyMap<string, Row>>;
  /** What each computed column came to in each row it was worked out for. */
  readonly cells: Map<Row, Map<Site, FormulaValue>>;
  /** How many cells of computed columns were worked out. */
  worked: number;
}

type Read = (sheet: Sheet) => FormulaValue;

type Resolved =
  | { readonly ok: true; readonly read: Read; readonly gmOnly: boolean }
  | { readonly ok: false; readonly reason: string };

/** A formula of the package: where it is written, what it is for and whose it is. */
interface Site {
  readonly path: Step[];
  readonly source: string;
  /** A computed field's, a maximum, a field's target, a row's target, or a computed column's (a cell of each row). */
  readonly kind: 'computed' | 'maximum' | 'target' | 'rowTarget' | 'cell';
  /**
   * The reference other formulas read its value by: a computed column's
   * id, for the formulas of its own table. Null for a target, which nothing
   * reads.
   */
  readonly key: string | null;
  /** The id of the part it belongs to: for a computed column, its table. */
  readonly owner: string;
  readonly gmOnly: boolean;
  /** The table whose rows it is worked out for, when it is a row's target or a computed column. */
  readonly table: TablePart | null;
  formula: Formula | null;
  /** What each of its references reads, by the reference. */
  readonly readers: Map<string, Read>;
  /** The references of it that read a part for the GM only. */
  readonly gmReads: string[];
}

const NO_VALUES: ReadonlyMap<string, unknown> = new Map();

const REASONS = {
  unreadable: 'The package could not be read.',
  word: 'A formula reads and, or and not as words of its own, so no section, field, column, fixed row or lookup can have one as its id.',
  long: 'A name in this formula is longer than an id can be, so it names nothing.',
  itself: 'This formula reads its own value.',
  ownCurrent: 'A maximum cannot read its own resource\'s current value, which reads as the maximum until one is written.',
  ownCurrentCircle: (formulas: readonly string[]) =>
    `A maximum cannot read its own resource's current value, which reads as the maximum until one is written; these do, through each other: ${namedFew(formulas)}.`,
  targetText: 'This formula can come to text, and a target is a number.',
  maximumText: 'This formula can come to text, and a maximum is a number.',
  targetBoolean: 'This formula can only come to true or false, and a target is a number.',
  maximumBoolean: 'This formula can only come to true or false, and a maximum is a number.',
  unknown: (reference: string) => `"${reference}" names no part of the sheet.`,
  kind: (reference: string) => `"${reference}" is no number, checkbox or computed field, so a formula cannot read it.`,
  resource: (reference: string) => `"${reference}" is a resource, which a formula reads by a part, such as ${reference}.current.`,
  part: (reference: string) => `"${reference}" names no part of a resource.`,
  cell: (reference: string) => `"${reference}" names no number or checkbox cell of a table with fixed rows.`,
  lookup: (table: string) => `"${table}" names no lookup of the package.`,
  gmOnly: (reference: string) => `This reads "${reference}", which is for the GM only, from a part that is not.`,
} as const;

/** The most formulas of a circle a reason names. */
const CIRCLE_NAMED = 6;

/** The first few of `keys`, and how many more. */
function namedFew(keys: readonly string[]): string {
  const more = keys.length - CIRCLE_NAMED;
  return `${keys.slice(0, CIRCLE_NAMED).join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
}

function circleReason(cycle: readonly string[]): string {
  if (cycle.length === 1) return REASONS.itself;
  return `These formulas read each other in a circle: ${namedFew(cycle)}.`;
}

/**
 * An object of a sheet as a Map of its own keys, made once for each object;
 * null for what is no plain object, or cannot be read.
 */
function mapOf(sheet: Sheet, value: unknown): ReadonlyMap<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const known = sheet.maps.get(value);
  if (known !== undefined) return known;
  let made: ReadonlyMap<string, unknown> | null;
  try {
    made = new Map(Object.entries(value));
  } catch {
    made = null;
  }
  sheet.maps.set(value, made);
  return made;
}

const numberOrNull = (value: unknown, bounds: PackageNumberBounds): number | null => (packageNumberFits(value, bounds) ? value + 0 : null);

/** A checkbox as a formula reads it: unticked where nothing is stored for it, as the sheet draws it, and nothing where something else is. */
const booleanOrNull = (value: unknown): boolean | null => (value === undefined || value === null ? false : typeof value === 'boolean' ? value : null);

function cellValue(value: unknown, column: Column): FormulaValue {
  if (column.kind === 'number') return numberOrNull(value, column.bounds);
  return column.kind === 'boolean' ? booleanOrNull(value) : null;
}

function columnOf(column: PackageColumn): Column {
  if (column.type === 'number') return { kind: 'number', bounds: packageNumberBounds(column) };
  if (column.type === 'computed') return { kind: 'computed' };
  return column.type === 'boolean' ? { kind: 'boolean' } : { kind: 'other' };
}

/** Whether a column holds a stored number or checkbox, which a formula reads as it is: a cell of a table with fixed rows, or a column of the row. */
const isReadCell = (column: Column | undefined): column is Extract<Column, { kind: 'number' | 'boolean' }> =>
  column?.kind === 'number' || column?.kind === 'boolean';

function tableOf(table: PackageTableSection): TablePart {
  const columns = new Map<string, Column>();
  for (const column of table.columns) if (!columns.has(column.id)) columns.set(column.id, columnOf(column));
  const rows = new Set<string>();
  if (table.rows === 'fixed') for (const row of table.fixedRows ?? []) rows.add(row.id);
  return {
    kind: 'table', gmOnly: table.gmOnly === true, fixed: table.rows === 'fixed', rows, columns, cells: new Map(), text: new Set(), noNumber: new Set(),
  };
}

type SheetPart = PackageField | Exclude<PackageSection, { type: 'group' }>;

function partOf(part: SheetPart): Part {
  const gmOnly = part.gmOnly === true;
  switch (part.type) {
    case 'number':
      return { kind: 'number', gmOnly, bounds: packageNumberBounds(part), whenEmpty: packageNumberWhenEmpty(part) };
    case 'boolean':
      return { kind: 'boolean', gmOnly };
    case 'computed':
      return { kind: 'computed', gmOnly };
    case 'resource':
      return {
        kind: 'resource',
        gmOnly,
        belowZero: part.belowZero === true,
        starts: part.starts === 'empty' ? 'empty' : 'full',
        reads: packageResourceReads(part),
        maximum: typeof part.max === 'number' ? 'fixed' : part.max === undefined ? 'stored' : 'formula',
        fixed: typeof part.max === 'number' ? part.max : 0,
      };
    case 'table':
      return tableOf(part);
    default:
      return { kind: 'other', gmOnly };
  }
}

/**
 * The row of a table that a roll or a question names, as a Map of its own
 * keys; null when the sheet has no such row. A row of a table with free rows
 * is the first that holds the id as its own; the rows are read through once
 * for each table of a sheet, so asking about every row costs no more than
 * reading them.
 */
function rowOf(sheet: Sheet, id: string, table: TablePart, row: unknown): Row | null {
  if (typeof row !== 'string') return null;
  const stored = sheet.top.get(id);
  if (table.fixed) return table.rows.has(row) ? mapOf(sheet, mapOf(sheet, stored)?.get(row)) : null;
  let byId = sheet.rowsById.get(id);
  if (byId === undefined) {
    const found = new Map<string, Row>();
    if (Array.isArray(stored)) {
      for (const entry of stored) {
        const cells = mapOf(sheet, entry);
        const own = cells?.get('id');
        if (cells !== null && typeof own === 'string' && !found.has(own)) found.set(own, cells);
      }
    }
    byId = found;
    sheet.rowsById.set(id, byId);
  }
  return byId.get(row) ?? null;
}

/** How a package is read: as a file is when it is imported or updated, or as an installed one is. */
export interface PackageSheetOptions {
  /** The most issues a refusal lists. */
  issues?: number;
  /**
   * Read as a package already installed (the server's readStoredPackage
   * says why), which none of these refuses: a maximum that reads its own
   * resource's current value, or maximums that read each other's, read
   * the current value as stored; and a maximum or a target that can only
   * come to true or false comes to no number.
   */
  stored?: boolean;
}

function build(definition: SystemPackage, limit: number, stored: boolean): PackageSheetResult {
  const issues: PackageSheetIssue[] = [];
  const add = (path: PackageSheetPath, reason: string): void => {
    if (issues.length < limit) issues.push({ path, reason });
  };
  const refuseWord = (id: string, path: PackageSheetPath): void => {
    if (FORMULA_WORDS.includes(id)) add(path, REASONS.word);
  };

  // ── The parts of the package, by id, and its formulas in the order the file writes them ──
  const parts = new Map<string, Part>();
  const sites: Site[] = [];
  /** The target of each roll of a part, by the part's id and the roll's place (packageRowRolls); null for a roll with none. The first part of an id is the one asked. */
  const targets = new Map<string, readonly (Site | null)[]>();
  const site = (path: Step[], source: string, kind: Site['kind'], owner: string, part: Part, column = ''): Site => {
    const made: Site = {
      path,
      source,
      kind,
      key: kind === 'computed' ? owner : kind === 'maximum' ? `${owner}.maximum` : kind === 'cell' ? column : null,
      owner,
      gmOnly: part.gmOnly,
      table: (kind === 'rowTarget' || kind === 'cell') && part.kind === 'table' ? part : null,
      formula: null,
      readers: new Map(),
      gmReads: [],
    };
    sites.push(made);
    return made;
  };
  /** Each number field that goes back after a roll, in the order the package lists them, and its place among them, by its id. */
  const resetFields: PackageReset[] = [];
  const resetPlace = new Map<string, number>();
  /** Each roll of a part, by the part's id, as `targets` holds their targets: its dice texts, and the table whose row it reads. */
  const rollTexts = new Map<string, readonly { readonly texts: readonly string[]; readonly table: TablePart | null }[]>();
  const take = (given: SheetPart, path: Step[]): void => {
    const part = partOf(given);
    // The first of an id is the one a formula reads.
    const first = !parts.has(given.id);
    if (first) parts.set(given.id, part);
    const resetTo = first && given.type === 'number' ? packageNumberWhenEmpty(given) : null;
    if (resetTo !== null) {
      resetPlace.set(given.id, resetFields.length);
      resetFields.push(Object.freeze({ field: given.id, value: resetTo }));
    }
    const rolls: (Site | null)[] = [];
    const texts: { texts: string[]; table: TablePart | null }[] = [];
    const textsOf = (roll: PackageRoll): string[] => (roll.zeroPool === undefined ? [roll.dice] : [roll.dice, roll.zeroPool]);
    if (given.type === 'computed') site([...path, 'formula'], given.formula, 'computed', given.id, part);
    if (given.type === 'resource' && typeof given.max === 'object') site([...path, 'max', 'formula'], given.max.formula, 'maximum', given.id, part);
    if ((given.type === 'number' || given.type === 'computed') && given.roll !== undefined) {
      rolls.push(given.roll.target === undefined ? null : site([...path, 'roll', 'target'], given.roll.target, 'target', given.id, part));
      texts.push({ texts: textsOf(given.roll), table: null });
    }
    if (given.type === 'table' && part.kind === 'table') {
      given.columns.forEach((column, index) => {
        refuseWord(column.id, [...path, 'columns', index, 'id']);
        if (column.type !== 'computed') return;
        const made = site([...path, 'columns', index, 'formula'], column.formula, 'cell', given.id, part, column.id);
        // The first column of an id is the one its row's formulas read (tableOf).
        if (given.columns.findIndex((other) => other.id === column.id) === index) part.cells.set(column.id, made);
      });
      (given.fixedRows ?? []).forEach((row, index) => refuseWord(row.id, [...path, 'fixedRows', index, 'id']));
      for (const { at, roll } of rowRollPlaces(given)) {
        rolls.push(roll.target === undefined ? null : site([...path, ...at, 'target'], roll.target, 'rowTarget', given.id, part));
        texts.push({ texts: textsOf(roll), table: part });
      }
    }
    if (!targets.has(given.id)) targets.set(given.id, rolls);
    if (!rollTexts.has(given.id)) rollTexts.set(given.id, texts);
  };

  definition.sheet.sections.forEach((section, at) => {
    const path: Step[] = ['sheet', 'sections', at];
    refuseWord(section.id, [...path, 'id']);
    if (section.type !== 'group') {
      take(section, path);
      return;
    }
    section.fields.forEach((field, index) => {
      refuseWord(field.id, [...path, 'fields', index, 'id']);
      take(field, [...path, 'fields', index]);
    });
  });

  const lookups = new Map<string, readonly PackageLookupRow[]>();
  const textLookups = new Set<string>();
  for (const [id, rows] of Object.entries(definition.lookups ?? {})) {
    refuseWord(id, ['lookups', id]);
    lookups.set(id, rows);
    if (rows.some((row) => typeof row[2] === 'string')) textLookups.add(id);
  }

  const lookup = (table: string, value: number): FormulaValue => {
    for (const [lowest, highest, result] of lookups.get(table) ?? []) {
      if (value >= lowest && value <= highest) return result;
    }
    return null;
  };

  /** What a formula comes to over a sheet, reading each reference as it was found to read. */
  const valueOf = (each: Site, sheet: Sheet): FormulaValue => {
    if (each.formula === null) return null;
    const scope: FormulaScope = {
      value: (reference) => each.readers.get(reference)?.(sheet) ?? null,
      lookup,
    };
    return evaluateFormula(each.formula, scope);
  };

  /**
   * What a computed column comes to in the row being read, worked out the
   * first time it is asked for that row and remembered for the sheet. It is
   * remembered as nothing before it is worked out, so columns that read each
   * other in a circle, which are refused, could never be worked out forever.
   */
  const workedCell = (sheet: Sheet, each: Site): FormulaValue => {
    const row = sheet.row;
    if (row === null) return null;
    let cells = sheet.cells.get(row);
    if (cells === undefined) {
      cells = new Map();
      sheet.cells.set(row, cells);
    }
    const known = cells.get(each);
    if (known !== undefined) return known;
    cells.set(each, null);
    sheet.worked += 1;
    const value = valueOf(each, sheet);
    cells.set(each, value);
    return value;
  };

  // ── What a reference reads ──
  /**
   * What `reference` reads: a number or checkbox field, a computed field, a
   * part of a resource or a cell of a table with fixed rows that is a number
   * or a checkbox; for a row's roll or a computed column, a number, checkbox
   * or computed column of `own`, the table whose row is read, before any of
   * those.
   */
  const resolve = (reference: string, own: TablePart | null): Resolved => {
    const names = reference.split('.');
    if (names.some((name) => name.length > PACKAGE_SHEET_ID_MAX)) return { ok: false, reason: REASONS.long };
    const [first, second, third] = names;
    const part = parts.get(first);

    if (names.length === 1) {
      const column = own?.columns.get(first);
      const worked = own?.cells.get(first);
      if (column?.kind === 'computed' && worked !== undefined) return { ok: true, gmOnly: false, read: (sheet) => workedCell(sheet, worked) };
      if (isReadCell(column)) return { ok: true, gmOnly: false, read: (sheet) => cellValue(sheet.row?.get(first), column) };
      if (part === undefined) return { ok: false, reason: REASONS.unknown(reference) };
      if (part.kind === 'number') return { ok: true, gmOnly: part.gmOnly, read: (sheet) => numberOrNull(packageNumberStoredOr(sheet.top.get(first), part.whenEmpty), part.bounds) };
      if (part.kind === 'boolean') return { ok: true, gmOnly: part.gmOnly, read: (sheet) => booleanOrNull(sheet.top.get(first)) };
      if (part.kind === 'computed') return { ok: true, gmOnly: part.gmOnly, read: (sheet) => sheet.computed.get(first) ?? null };
      return { ok: false, reason: part.kind === 'resource' ? REASONS.resource(reference) : REASONS.kind(reference) };
    }

    if (names.length === 2) {
      if (part?.kind !== 'resource' || !part.reads.has(second)) return { ok: false, reason: REASONS.part(reference) };
      const stored = (sheet: Sheet, name: string): unknown => mapOf(sheet, sheet.top.get(first))?.get(name);
      const { fixed } = part;
      const maximumKey = `${first}.maximum`;
      const maximum: (sheet: Sheet) => number | null = part.maximum === 'fixed'
        ? () => fixed
        : part.maximum === 'formula'
          ? (sheet) => {
            const value = sheet.computed.get(maximumKey);
            return typeof value === 'number' ? value : null;
          }
          : (sheet) => numberOrNull(stored(sheet, 'maximum'), PACKAGE_RESOURCE_NUMBER);
      const read: Read = second === 'maximum'
        ? maximum
        // The current value, as written, or the maximum where none is.
        : second === 'current'
          ? (sheet) => numberOrNull(currentOrMaximum(stored(sheet, 'current'), maximum(sheet), part.starts), packageResourcePartBounds(part, 'current'))
          : (sheet) => numberOrNull(stored(sheet, second), PACKAGE_RESOURCE_NUMBER);
      return { ok: true, gmOnly: part.gmOnly, read };
    }

    // A computed column is read only by its own row, so no formula names a cell of one.
    const column = names.length === 3 && part?.kind === 'table' && part.fixed && part.rows.has(second) ? part.columns.get(third) : undefined;
    if (!isReadCell(column)) return { ok: false, reason: REASONS.cell(reference) };
    return {
      ok: true,
      gmOnly: part?.gmOnly === true,
      read: (sheet) => cellValue(mapOf(sheet, mapOf(sheet, sheet.top.get(first))?.get(second))?.get(third), column),
    };
  };

  /**
   * What each reference the package's own formulas name reads anywhere but
   * a row's roll, found once while the package is read (`keep`). A reference
   * asked for afterwards that is not among them is found again each time
   * and kept nowhere, so what is held is bounded by the package and never
   * grows with what a caller asks.
   */
  const shared = new Map<string, Resolved>();
  const resolved = (reference: string, own: TablePart | null, keep = false): Resolved => {
    if (own !== null) return resolve(reference, own);
    const known = shared.get(reference);
    if (known !== undefined) return known;
    const found = resolve(reference, null);
    if (keep) shared.set(reference, found);
    return found;
  };

  // ── Each formula read, and each thing it names found ──
  for (const each of sites) {
    if (issues.length >= limit) break;
    const parse = parseFormula(each.source);
    if (!parse.ok) {
      add(each.path, `${parse.reason}, at character ${parse.position + 1}.`);
      continue;
    }
    each.formula = parse.formula;
    const references = formulaReferences(parse.formula);
    for (const reference of references.fields) {
      const found = resolved(reference, each.table, true);
      if (!found.ok) {
        add(each.path, found.reason);
        continue;
      }
      each.readers.set(reference, found.read);
      if (found.gmOnly) each.gmReads.push(reference);
    }
    for (const table of references.lookups) {
      if (!lookups.has(table)) add(each.path, table.length > PACKAGE_SHEET_ID_MAX ? REASONS.long : REASONS.lookup(table));
    }
  }

  // ── The order to work them out in, or the circle that leaves none ──
  const keyed = new Map<string, Formula>();
  const siteOf = new Map<string, Site>();
  for (const each of sites) {
    // A computed column is worked out for a row, and ordered among its own table's below.
    if (each.kind === 'cell' || each.key === null || each.formula === null || keyed.has(each.key)) continue;
    keyed.set(each.key, each.formula);
    siteOf.set(each.key, each);
  }
  // The computed columns of each table, each after the columns of its row it
  // reads. Nothing outside a table reads its columns, so a circle among them
  // is among them alone, and is refused as an installed package too.
  const columnOrders = new Map<TablePart, string[]>();
  const columnFormulas = new Map<TablePart, Map<string, Formula>>();
  for (const each of sites) {
    if (each.kind !== 'cell' || each.table === null || each.key === null || each.formula === null || each.table.cells.get(each.key) !== each) continue;
    const formulas = columnFormulas.get(each.table) ?? new Map<string, Formula>();
    formulas.set(each.key, each.formula);
    columnFormulas.set(each.table, formulas);
  }
  for (const [table, formulas] of columnFormulas) {
    const columns = orderFormulas(formulas);
    if (columns.ok) columnOrders.set(table, columns.order.filter((key) => formulas.has(key)));
    else add(table.cells.get(columns.cycle[0] ?? '')?.path ?? [], circleReason(columns.cycle));
  }
  // A current value nothing is written in reads as its maximum, so whatever
  // reads it is worked out after a maximum a formula gives: it is ordered
  // as a formula of its own that reads the maximum, and worked out by none.
  const ownFormulas = new Map(keyed);
  for (const each of sites) {
    if (each.kind !== 'maximum' || each.formula === null || keyed.has(`${each.owner}.current`)) continue;
    if (each.readers.has(`${each.owner}.current`)) {
      if (!stored) add(each.path, REASONS.ownCurrent);
      continue;
    }
    const current = parseFormula(`${each.owner}.maximum`);
    if (current.ok) keyed.set(`${each.owner}.current`, current.formula);
  }
  let ordered = orderFormulas(keyed);
  // An installed package whose maximums read each other's current values is
  // ordered by its own formulas alone, as when it was installed.
  if (!ordered.ok && stored) ordered = orderFormulas(ownFormulas);
  if (!ordered.ok) {
    const named = ordered.cycle.filter((key) => siteOf.has(key));
    const first = named[0];
    // A circle closed only by a current value that reads as its maximum names the formulas the package wrote.
    const reason = named.length < ordered.cycle.length ? REASONS.ownCurrentCircle(named) : circleReason(ordered.cycle);
    add(siteOf.get(first ?? '')?.path ?? [], reason);
  }
  if (issues.length > 0 || !ordered.ok) return { ok: false, issues };
  const order: readonly string[] = Object.freeze(ordered.order.filter((key) => siteOf.has(key)));

  // ── What may come to text, and what reads what is the GM's ──
  // The sheet's own values first, then each table's columns, which may read them.
  const text = new Set<string>();
  const textSources = (own: TablePart | null): FormulaTextSources => ({
    field: (reference) => {
      const column = own?.columns.get(reference);
      if (column?.kind === 'computed') return own?.text.has(reference) === true;
      return !isReadCell(column) && text.has(reference);
    },
    lookup: (table) => textLookups.has(table),
  });
  for (const key of order) {
    const formula = keyed.get(key);
    if (formula !== undefined && formulaMayBeText(formula, textSources(null))) text.add(key);
  }
  for (const [table, columns] of columnOrders) {
    for (const key of columns) {
      const formula = table.cells.get(key)?.formula;
      if (formula !== null && formula !== undefined && formulaMayBeText(formula, textSources(table))) table.text.add(key);
    }
  }
  // The computed fields and columns that can come to no number: only to true or false, or only to text.
  const noNumber = new Set<string>();
  const numberSources = (own: TablePart | null): FormulaNumberSources => ({
    field: (reference) => {
      const names = reference.split('.');
      const part = parts.get(names[0]);
      if (names.length === 1) {
        const column = own?.columns.get(names[0]);
        if (column?.kind === 'computed') return own?.noNumber.has(names[0]) !== true;
        if (isReadCell(column)) return column.kind === 'number';
        if (part?.kind === 'boolean') return false;
        return part?.kind !== 'computed' || !noNumber.has(names[0]);
      }
      // A cell of a table with fixed rows; a part of a resource is always a number.
      return names.length !== 3 || part?.kind !== 'table' || part.columns.get(names[2])?.kind !== 'boolean';
    },
    lookup: (table) => (lookups.get(table) ?? []).some((row) => typeof row[2] === 'number'),
  });
  for (const key of order) {
    const formula = keyed.get(key);
    if (formula !== undefined && !formulaMayBeNumber(formula, numberSources(null))) noNumber.add(key);
  }
  for (const [table, columns] of columnOrders) {
    for (const key of columns) {
      const formula = table.cells.get(key)?.formula;
      if (formula !== null && formula !== undefined && !formulaMayBeNumber(formula, numberSources(table))) table.noNumber.add(key);
    }
  }
  for (const each of sites) {
    if (!each.gmOnly) for (const reference of each.gmReads) add(each.path, REASONS.gmOnly(reference));
    if (each.formula === null) continue;
    const isTarget = each.kind === 'target' || each.kind === 'rowTarget';
    if (each.kind === 'maximum' && formulaMayBeText(each.formula, textSources(null))) add(each.path, REASONS.maximumText);
    else if (!stored && each.kind === 'maximum' && !formulaMayBeNumber(each.formula, numberSources(null))) add(each.path, REASONS.maximumBoolean);
    if (isTarget && formulaMayBeText(each.formula, textSources(each.table))) add(each.path, REASONS.targetText);
    else if (!stored && isTarget && !formulaMayBeNumber(each.formula, numberSources(each.table))) add(each.path, REASONS.targetBoolean);
  }
  if (issues.length > 0) return { ok: false, issues };

  // ── Which number fields that go back after a roll each roll reads ──
  // Each set is a row of bits, one for each such field, so joining two costs
  // a word for every 32 fields, and every reference of the package is
  // joined once: what a computed field or a maximum reads is found in the
  // order they are worked out in, what a computed column reads in its
  // table's order, and what a roll reads last. Nothing is walked twice and
  // nothing walks back, so no circle can keep it going.
  const words = Math.ceil(resetFields.length / 32);
  const keyResets = new Map<string, Uint32Array>();
  const cellResets = new Map<Site, Uint32Array>();
  /** What `reference` reads of those fields, found as `resolve` finds what it reads; null for none. */
  const resetsRead = (reference: string, own: TablePart | null): Uint32Array | null => {
    const names = reference.split('.');
    if (names.some((name) => name.length > PACKAGE_SHEET_ID_MAX)) return null;
    const [first, second] = names;
    const part = parts.get(first);
    if (names.length === 1) {
      const column = own?.columns.get(first);
      const each = own?.cells.get(first);
      if (column?.kind === 'computed' && each !== undefined) return cellResets.get(each) ?? null;
      if (isReadCell(column)) return null;
      if (part?.kind === 'computed') return keyResets.get(first) ?? null;
      const place = part?.kind === 'number' ? resetPlace.get(first) : undefined;
      if (place === undefined) return null;
      const one = new Uint32Array(words);
      one[place >>> 5] = 1 << (place & 31);
      return one;
    }
    // A resource's current value reads as its maximum until one is written.
    if (names.length === 2 && part?.kind === 'resource' && part.maximum === 'formula' && (second === 'maximum' || second === 'current')) {
      return keyResets.get(`${first}.maximum`) ?? null;
    }
    return null;
  };
  /** What the references of `named` read of those fields, joined; null for none. */
  const resetsOfAll = (named: Iterable<string>, own: TablePart | null): Uint32Array | null => {
    let joined: Uint32Array | null = null;
    for (const reference of named) {
      const read = resetsRead(reference, own);
      if (read === null) continue;
      joined ??= new Uint32Array(words);
      for (let word = 0; word < words; word += 1) joined[word] |= read[word];
    }
    return joined;
  };
  const formulaResets = (formula: Formula | null, own: TablePart | null): Uint32Array | null =>
    (formula === null ? null : resetsOfAll(formulaReferences(formula).fields, own));
  /** What each roll reads of those fields, by its part's id and its place, as `targets` holds them. */
  const rollResets = new Map<string, readonly (Uint32Array | null)[]>();
  if (words > 0) {
    for (const key of order) {
      const read = formulaResets(siteOf.get(key)?.formula ?? null, null);
      if (read !== null) keyResets.set(key, read);
    }
    for (const [table, columns] of columnOrders) {
      for (const key of columns) {
        const each = table.cells.get(key);
        const read = each === undefined ? null : formulaResets(each.formula, table);
        if (each !== undefined && read !== null) cellResets.set(each, read);
      }
    }
    for (const [id, rolls] of rollTexts) {
      const sites = targets.get(id) ?? [];
      rollResets.set(id, rolls.map(({ texts, table }, at) => {
        const placeholders = resetsOfAll(texts.flatMap((text) => dicePlaceholders(text)), table);
        const target = formulaResets(sites[at]?.formula ?? null, table);
        if (placeholders === null || target === null) return placeholders ?? target;
        for (let word = 0; word < words; word += 1) placeholders[word] |= target[word];
        return placeholders;
      }));
    }
  }
  /** Each roll's fields as a list, made the first time it is asked and kept: at most one for each roll of the package. */
  const resetLists = new Map<Uint32Array, readonly PackageReset[]>();
  const NO_RESETS: readonly PackageReset[] = Object.freeze([]);
  const resetsOf = (part: unknown, at: unknown): readonly PackageReset[] => {
    if (typeof part !== 'string' || typeof at !== 'number' || !Number.isInteger(at) || at < 0) return NO_RESETS;
    const read = rollResets.get(part)?.[at];
    if (read === undefined || read === null) return NO_RESETS;
    const known = resetLists.get(read);
    if (known !== undefined) return known;
    const list = Object.freeze(resetFields.filter((_, place) => (read[place >>> 5] & (1 << (place & 31))) !== 0));
    resetLists.set(read, list);
    return list;
  };

  // ── The sheet ──
  const worked: Site[] = [];
  for (const key of order) {
    const each = siteOf.get(key);
    if (each !== undefined) worked.push(each);
  }

  /** A sheet opened: its own keys read, nothing worked out. */
  const opened = (data: unknown): Sheet => {
    const sheet: Sheet = { top: NO_VALUES, computed: new Map(), maps: new Map(), row: null, rowsById: new Map(), cells: new Map(), worked: 0 };
    sheet.top = mapOf(sheet, data) ?? NO_VALUES;
    return sheet;
  };

  /** A sheet with every computed value worked out, in order. */
  const workedOut = (data: unknown): Sheet => {
    const sheet = opened(data);
    for (const each of worked) {
      if (each.key === null) continue;
      const value = valueOf(each, sheet);
      // A maximum is a whole number a resource may hold: what the formula gives, rounded down, or nothing.
      sheet.computed.set(each.key, each.kind === 'maximum' ? numberOrNull(typeof value === 'number' ? Math.floor(value) : null, PACKAGE_RESOURCE_NUMBER) : value);
    }
    return sheet;
  };

  /** One sheet's values, worked out now and asked as often as needed. */
  const over = (data: unknown): PackageSheetValues => {
    let sheet: Sheet;
    try {
      sheet = workedOut(data);
    } catch {
      sheet = { top: NO_VALUES, computed: new Map(order.map((key) => [key, null])), maps: new Map(), row: null, rowsById: new Map(), cells: new Map(), worked: 0 };
    }

    /** What `reference` reads, for the row `row` when one is being rolled. */
    const valueAt = (reference: unknown, row: PackageRowRef | undefined): FormulaValue => {
      if (typeof reference !== 'string') return null;
      const tableId: unknown = typeof row === 'object' && row !== null ? row.table : undefined;
      const part = typeof tableId === 'string' ? parts.get(tableId) : undefined;
      const table = part?.kind === 'table' ? part : null;
      const found = resolved(reference, table);
      if (!found.ok) return null;
      // Set for every question, so one never reads the row of the last.
      sheet.row = table !== null && typeof tableId === 'string' ? rowOf(sheet, tableId, table, row?.row) : null;
      return found.read(sheet);
    };

    const values: PackageSheetValues = {
      computed: sheet.computed,
      rollTarget(part, row, at = 0) {
        try {
          if (!Number.isInteger(at) || at < 0) return null;
          const target = targets.get(part)?.[at];
          if (target === undefined || target === null) return null;
          sheet.row = target.table === null ? null : rowOf(sheet, target.owner, target.table, row);
          if (target.table !== null && sheet.row === null) return null;
          const value = valueOf(target, sheet);
          return typeof value === 'number' ? value : null;
        } catch {
          return null;
        }
      },
      placeholder(reference, row) {
        try {
          // A placeholder names a field, a part of a resource or a column of its row; a cell of a table is a formula's to read.
          if (typeof reference !== 'string' || reference.split('.').length > 2) return null;
          const value = valueAt(reference, row);
          // Rounded down, and a zero below zero is plain zero.
          return typeof value === 'number' ? Math.floor(value) + 0 : null;
        } catch {
          return null;
        }
      },
      value(reference, row) {
        try {
          return valueAt(reference, row);
        } catch {
          return null;
        }
      },
      cell(table, row, column) {
        try {
          if (typeof table !== 'string' || typeof column !== 'string') return null;
          const part = parts.get(table);
          const each = part?.kind === 'table' ? part.cells.get(column) : undefined;
          if (part?.kind !== 'table' || each === undefined) return null;
          sheet.row = rowOf(sheet, table, part, row);
          return workedCell(sheet, each);
        } catch {
          return null;
        }
      },
      cellsWorked: () => sheet.worked,
      maximum(resource) {
        try {
          const part = parts.get(resource);
          if (part?.kind !== 'resource') return null;
          if (part.maximum === 'fixed') return part.fixed;
          if (part.maximum === 'formula') {
            const value = sheet.computed.get(`${resource}.maximum`);
            return typeof value === 'number' ? value : null;
          }
          return numberOrNull(mapOf(sheet, sheet.top.get(resource))?.get('maximum'), PACKAGE_RESOURCE_NUMBER);
        } catch {
          return null;
        }
      },
    };
    return Object.freeze(values);
  };

  const made: PackageSheet = {
    order,
    over,
    compute: (data) => over(data).computed,
    rollTarget: (part, data, row, at) => over(data).rollTarget(part, row, at),
    placeholder: (reference, data, row) => over(data).placeholder(reference, row),
    value: (reference, data, row) => over(data).value(reference, row),
    maximum: (resource, data) => over(data).maximum(resource),
    mayBeText: (reference, table) => {
      const own = typeof table === 'string' ? parts.get(table) : undefined;
      return textSources(own?.kind === 'table' ? own : null).field(reference);
    },
    mayBeNumber: (reference, table) => {
      const own = typeof table === 'string' ? parts.get(table) : undefined;
      if (own?.kind === 'table' && own.columns.get(reference)?.kind === 'computed') return !own.noNumber.has(reference);
      return !noNumber.has(reference);
    },
    remembered: () => shared.size,
    resets: (part, at = 0) => resetsOf(part, at),
  };
  return { ok: true, sheet: Object.freeze(made) };
}

/**
 * Reads every formula of a package: the formula stage of accepting one, and
 * the way to a sheet's computed values afterwards.
 *
 * It refuses, each with the place and a reason: a formula the formula
 * language refuses, with its reason and place passed on; a reference that
 * names nothing a formula can read; a lookup the package does not have; a
 * section, field, column, fixed row or lookup named `and`, `or` or `not`;
 * formulas that read each other in a circle; a formula that reads a part
 * for the GM only from a part that is not; and a target or a maximum that
 * can come to text, or can only come to true or false. At most `issues`
 * are listed, and never fewer than one. Read as an installed package
 * (`stored`), it refuses none of the rules PackageSheetOptions names.
 *
 * It never throws: a value that is no package is answered as one that could
 * not be read.
 */
export function buildPackageSheet(definition: SystemPackage, options: PackageSheetOptions = {}): PackageSheetResult {
  try {
    // A limit below one, or that is no number, is one: a refused formula is never passed for want of room to list it.
    const { issues } = options;
    const limit = issues === undefined ? PACKAGE_SHEET_ISSUES_LISTED : typeof issues === 'number' && issues >= 1 ? Math.floor(issues) : 1;
    return build(definition, limit, options.stored === true);
  } catch {
    return { ok: false, issues: [{ path: [], reason: REASONS.unreadable }] };
  }
}

/** Whether `value` can be a sheet: an object that is no list. */
const isSheetData = (value: unknown): value is PackageSheetData => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * A package's hit points as a system's rules give them (`hitPoints` and
 * `hitPointMaximum` of SystemRules in rules/systemRules.ts, which this file
 * does not import): the server's entry and the page's hitPointRules take
 * this where they take those, so the compiler holds the two shapes together.
 */
export interface PackageHitPoints {
  readonly hitPoints: { readonly field: string; readonly temporary: boolean; readonly stopsAtZero: boolean } | null;
  hitPointMaximum(data: unknown): number | null;
}

/**
 * Where a package's sheet keeps the character's hit points, and the most it
 * has: the resource `table.hitPoints` names, which keeps them under its own
 * id, has temporary points where the package gives it them, and stops at 0
 * as every resource does unless it says `belowZero`; its maximum is the one `sheet` works out
 * (`maximum`), when that is above 0. A maximum of 0 leaves nothing to
 * damage or heal, so it is none, as a sheet with no hit points has. No rule,
 * and no maximum, where the package names no resource. The server's entry
 * and the page both read a package's hit points by this.
 */
export function packageHitPoints(definition: SystemPackage, sheet: PackageSheet): PackageHitPoints {
  const named = definition.table?.hitPoints;
  const resource = named === undefined
    ? undefined
    : definition.sheet.sections
      .flatMap((section): SheetPart[] => (section.type === 'group' ? section.fields : [section]))
      .find((part) => part.id === named && part.type === 'resource');
  if (resource?.type !== 'resource') return { hitPoints: null, hitPointMaximum: () => null };
  const field = resource.id;
  return {
    hitPoints: { field, temporary: resource.temporary === true, stopsAtZero: resource.belowZero !== true },
    hitPointMaximum: (data) => {
      const maximum = sheet.maximum(field, isSheetData(data) ? data : {});
      return maximum !== null && maximum > 0 ? maximum : null;
    },
  };
}
