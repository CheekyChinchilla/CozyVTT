/**
 * What a character's or template's sheet of a game system package becomes
 * when an administrator removes the package while it is in use
 * (services/gameSystemRemoval.ts): a Flexible sheet, the sheet of no game
 * system, holding every value the sheet held. Its owner reads and edits it
 * as any other Flexible sheet.
 *
 *   number                  a stat
 *   resource                a stat for its current value, one for its
 *                           maximum (the package's number, what its formula
 *                           comes to, or the sheet's own) and one for its
 *                           temporary points
 *   text, longtext,         a line of text, "Label: value": a choice by its
 *   select, boolean         option's label, a checkbox as Yes or No
 *   a group                 a stats section of its numbers and resources,
 *                           then a text section of the rest, each under the
 *                           group's title
 *   table                   a table, each column under its label, each cell
 *                           as text; where the package fixes the rows, every
 *                           row with its labels written in
 *   list                    a list
 *   longtext section        a text section
 *   resource section        a stats section: Current, Maximum, Temporary
 *   computed                nothing: worked out, never stored; its formula
 *                           goes with the package, as rolls do
 *
 * What the sheet holds nothing for is left out, and so is a section with
 * nothing in it. A value of a kind its part does not store, and a key the
 * package has no part for, is kept as text. The values of the `retired`
 * record a package update writes are a text section of their own.
 *
 * Parts for the GM alone are never written to the Flexible sheet, which
 * its owner reads: they are answered as text for the campaign GM's notes
 * (gmNotesFor), and so are the retired values that were the GM's.
 *
 * A Flexible sheet has limits of its own (validators/game-systems/
 * sheetLimits.ts), and a converted sheet is kept within what a save may
 * send (CONVERTED_SHEET_BYTES_MAX), so its owner can save it again; the
 * conversion keeps within both without dropping anything. A section holding
 * more than one may is written as several. Past either limit, the text
 * sections are written together, each part under its title; then the stats
 * are written into that text as lines; then the lists are written together;
 * then as few tables as it takes, from the last, are written into the text
 * as lines; then the lists too. A request stores at most 1 MB, and the
 * largest sheet of the largest package that fits in one converts
 * (src/__tests__/helpers/largestPackageSheet.ts); a sheet whose values sit
 * under labels much longer than what it stores (a choice is stored as its
 * option's id and written as its label) can still need more. Then the
 * sheet, written all as text, keeps as many text sections as fit, and the
 * rest (`rest`) goes elsewhere, whole: for a character in a campaign to a
 * note of the campaign's GM (restNotesFor), for any other sheet onto
 * further sheets of the same owner (furtherSheets). A section at the end
 * of the sheet says where. Nothing is cut.
 *
 * A sheet whose package's stored definition the server cannot read
 * (UnreadSource), or that its definition fails to convert, is converted by
 * the sheet alone: each stored key is the label of its value, written as
 * text. Which values were the GM's alone is not told by the sheet, so a
 * character in a campaign keeps none of them: every one goes to the
 * campaign GM's note, and the sheet says so. Any other sheet keeps as text
 * only the values of parts the definition proves open (provenOpenPartIds,
 * openPartIds); every other value is the GM's, and is dropped there as a
 * GM-only value is.
 *
 * A stored sheet is a stranger's: each object is read through its own keys,
 * and nothing here throws.
 */

import { cutText } from '../utils/cutText';
import { creatureValuesAsText } from '../utils/rules/packageCreatures';
import type { PackageSheetValues } from '../utils/rules/packageSheet';
import { currentOrMaximum } from '../utils/rules/hitPoints';
import {
  PACKAGE_RETIRED_KEY, packageRetiredEntry, packageRetiredValues, type PackageRetiredColumn, type PackageRetiredName, type PackageRetiredValue,
} from '../utils/rules/packageRetired';
import type {
  PackageColumn, PackageField, PackageListSection, PackageResourceMax, PackageSection, PackageTableSection, SystemPackage,
} from '../utils/rules/packageDefinition';
import {
  FLEXIBLE_MAX_FIELDS, FLEXIBLE_MAX_ROWS, FLEXIBLE_MAX_SECTIONS, SHEET_ID_MAX, SHEET_LONG_TEXT_MAX, SHEET_NAME_MAX, SHEET_SHORT_TEXT_MAX,
} from '../validators/game-systems/sheetLimits';
import { themeColorSchema } from '../validators/game-systems/sheetChrome';
import { openPartIds } from './gmOnlyMarks';
import {
  flexibleConversionRecordSchema, type FlexibleCharacterData, type FlexibleConversionRecord, type FlexibleSection,
} from '../validators/game-systems/flexible.schema';
import { MAX_NOTE_CONTENT_LENGTH, MAX_NOTE_TITLE_LENGTH } from '../validators/personalNotes';
import { STAT_BLOCK_LIMITS } from '../validators/statBlockLimits';
import { MAX_STAT_BLOCK_LENGTH } from '../validators/statBlock';
import { MAX_REQUEST_BODY_BYTES } from '../middleware/bodyParsers';
import type { PackageSystemEntry } from './registry';

/**
 * Room a save of a sheet leaves for everything else it sends: the
 * template's name and description (2,000 characters, each up to six bytes
 * written as JSON), the version it was loaded at, a picture.
 */
const SAVE_ROOM_BYTES = 16 * 1024;

/**
 * The most a converted sheet may be, written as JSON: what a save may send
 * (MAX_REQUEST_BODY_BYTES in middleware/bodyParsers.ts), less the room the
 * rest of the save takes, so its owner can always save it again.
 */
export const CONVERTED_SHEET_BYTES_MAX = MAX_REQUEST_BODY_BYTES - SAVE_ROOM_BYTES;

/** What a converted sheet records of its conversion: the package, its name and version, and when. */
export type ConvertedRecord = FlexibleConversionRecord;

/** The key of a Flexible sheet that holds the record. */
const RECORD_KEY = 'converted';

/** The values of the parts for the GM alone, as text, and how many parts held one. */
export interface GmOnlyValues {
  text: string;
  values: number;
}

export interface FlexibleConversion {
  sheet: FlexibleCharacterData;
  /**
   * The GM's text. With `every`, it is every value of the sheet: a
   * character in a campaign converted by the sheet alone, whose GM-only
   * values cannot be told from the rest.
   */
  gmOnly: GmOnlyValues;
  every: boolean;
  /** The open values the Flexible sheet could not hold, as text, to go where the sheet says; empty when it holds them all. */
  rest: string;
}

/**
 * What a sheet is converted by when its package's stored definition cannot
 * be read: the sheet alone, and the ids of the parts that definition proves
 * open (provenOpenPartIds); every other value is the GM's.
 */
export interface UnreadSource {
  definition: null;
  openIds: ReadonlySet<string>;
}

/** What a sheet is converted by: its package's definition and formulas, or, where that cannot be read, the sheet alone. */
export type ConversionSource = Pick<PackageSystemEntry, 'definition' | 'sheet'> | UnreadSource;

export interface ConversionOptions {
  /** Keep the player's name the server writes on a character; a template keeps none. */
  keepPlayerName: boolean;
  /**
   * A character in a campaign: what its sheet cannot hold goes to the
   * campaign GM's note. For any other sheet it goes onto further sheets.
   */
  inCampaign: boolean;
}

type StatsSection = Extract<FlexibleSection, { type: 'stats' }>;
type ListSection = Extract<FlexibleSection, { type: 'list' }>;
type TextSection = Extract<FlexibleSection, { type: 'text' }>;
type TableSection = Extract<FlexibleSection, { type: 'table' }>;
type Stat = StatsSection['fields'][number];
type ListItem = ListSection['items'][number];
type TableRow = TableSection['rows'][number];

/** A section before it is held to the limits: one may become several. */
type Block =
  | { kind: 'stats'; id: string; title: string; fields: Stat[] }
  | { kind: 'text'; id: string; title: string; text: string }
  | { kind: 'list'; id: string; title: string; items: ListItem[] }
  | { kind: 'table'; id: string; title: string; columns: TableSection['columns']; rows: TableRow[] };

/** How deep a value is followed when it is written as text: deeper than any sheet a schema stores. */
const TEXT_DEPTH = 32;

/** The keys every sheet keeps beside a package's parts (validators/game-systems/sheetChrome.ts), and the record of retired values. */
const THEME_COLOR = 'themeColor';
const PLAYER_NAME = 'playerName';
const RETIRED = PACKAGE_RETIRED_KEY;

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The value under one of an object's own keys; undefined for any other. */
function own(value: unknown, key: string): unknown {
  return isRecord(value) && Object.prototype.hasOwnProperty.call(value, key) ? value[key] : undefined;
}

/** An object's own keys and values; none for what is no object. */
function entriesOf(value: unknown): [string, unknown][] {
  if (!isRecord(value)) return [];
  try {
    return Object.entries(value);
  } catch {
    return [];
  }
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/**
 * Any stored value as text: a text as it is, a number, Yes or No, a list
 * one entry a line, an object as "key value" pairs. A row's own id is left
 * out of a list's entries, as it says nothing. Empty for what holds nothing.
 */
export function valueAsText(value: unknown, depth = 0, inList = false): string {
  if (typeof value === 'string') return value;
  if (finite(value)) return String(value);
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (depth >= TEXT_DEPTH) return '';
  if (Array.isArray(value)) return value.map((entry) => valueAsText(entry, depth + 1, true)).filter((text) => text !== '').join('\n');
  return entriesOf(value)
    .filter(([key]) => !(inList && key === 'id'))
    .flatMap(([key, inner]) => {
      const text = valueAsText(inner, depth + 1);
      return text === '' ? [] : [`${key} ${text}`];
    })
    .join(', ');
}

/** A value under its label, as a line, or as a label over the lines of a value that has several. */
const entry = (label: string, text: string): string => (text.includes('\n') ? `${label}:\n${text}` : `${label}: ${text}`);

/** Entries one after another: a line between two of one line each, a blank line where either has several. */
function joinEntries(entries: readonly string[]): string {
  let joined = '';
  entries.forEach((each, at) => {
    if (at > 0) joined += entries[at - 1].includes('\n') || each.includes('\n') ? '\n\n' : '\n';
    joined += each;
  });
  return joined;
}

/** A choice by its option's label; one no option has, as stored. */
function optionText(options: readonly { id: string; label: string }[], value: unknown): string {
  if (typeof value !== 'string') return valueAsText(value);
  return options.find((option) => option.id === value)?.label ?? value;
}

/** A choice as `into` writes choices: by its option's label, or by its id with the label kept in the legend under `where`. */
function choiceText(into: Converting, where: string, gm: boolean, options: readonly { id: string; label: string }[], value: unknown): string {
  if (into.choices === null || typeof value !== 'string') return optionText(options, value);
  const option = options.find((each) => each.id === value);
  if (option === undefined) return value;
  let kept = into.choices.get(where);
  if (kept === undefined) {
    kept = { gm, labels: new Map() };
    into.choices.set(where, kept);
  }
  kept.labels.set(option.id, option.label);
  return option.id;
}

/** A value of a field or a column as its part shows it, a choice as `into` writes choices; empty for what holds nothing. */
function partText(part: PackageField | PackageColumn, value: unknown, into: Converting, where: string, gm: boolean): string {
  switch (part.type) {
    case 'boolean': return typeof value === 'boolean' ? (value ? 'Yes' : 'No') : valueAsText(value);
    case 'select': return choiceText(into, where, gm, part.options, value);
    case 'computed': case 'label': return '';
    default: return valueAsText(value);
  }
}

/** A resource's numbers: what it holds now, its maximum, its temporary points; null for each it has none of. */
interface ResourceNumbers {
  current: number | null;
  maximum: number | null;
  temporary: number | null;
}

/**
 * The numbers of the resource `id` on the sheet, or null when it has none:
 * a current value nothing wrote is its maximum, or 0 where it starts empty
 * (currentOrMaximum), as the sheet shows it.
 */
function resourceNumbers(id: string, part: { max?: PackageResourceMax; starts?: 'full' | 'empty' }, value: unknown, worked: PackageSheetValues): ResourceNumbers | null {
  const temporary = own(value, 'temporary');
  const storedMaximum = own(value, 'maximum');
  // The package's number or what its formula comes to; the sheet's own where the package gives none.
  const maximum = part.max === undefined ? (finite(storedMaximum) ? storedMaximum : null) : worked.maximum(id);
  const current = currentOrMaximum(own(value, 'current'), maximum, part.starts);
  if (current === null && !finite(temporary) && maximum === null) return null;
  return { current, maximum, temporary: finite(temporary) ? temporary : null };
}

function resourceText({ current, maximum, temporary }: ResourceNumbers): string {
  const held = current === null ? (maximum === null ? '' : `maximum ${maximum}`) : maximum === null ? String(current) : `${current} of ${maximum}`;
  return temporary === null ? held : `${held}${held === '' ? '' : ', '}temporary ${temporary}`;
}

/** A name with a few words after it, the name cut so the whole stays within a stat's or a section's name. */
const named = (name: string, after: string): string => `${cutText(name, SHEET_NAME_MAX - after.length)}${after}`;

/** An id with a few characters after it, within an id's limit. */
const idWith = (id: string, after: string): string => `${cutText(id, SHEET_ID_MAX - after.length)}${after}`;

/** A resource's numbers as stats, under its id and label, or under Current, Maximum and Temporary when it is a section of its own. */
function resourceStats(id: string | null, label: string | null, numbers: ResourceNumbers): Stat[] {
  const stats: Stat[] = [];
  const stat = (part: 'current' | 'maximum' | 'temporary', value: number | null, alone: string, after: string): void => {
    if (value === null) return;
    stats.push({
      id: id === null ? part : part === 'current' ? id : idWith(id, `-${part}`),
      name: label === null ? alone : part === 'current' ? cutText(label, SHEET_NAME_MAX) : named(label, after),
      value,
    });
  };
  stat('current', numbers.current, 'Current', '');
  stat('maximum', numbers.maximum, 'Maximum', ', maximum');
  stat('temporary', numbers.temporary, 'Temporary', ', temporary');
  return stats;
}

/** A row or entry's id: its own where it is one a Flexible sheet takes and no earlier one has, else one made from its place. */
function uniqueId(value: unknown, made: string, seen: Set<string>): string {
  const id = typeof value === 'string' && value.length > 0 && value.length <= SHEET_ID_MAX && !seen.has(value) ? value : made;
  seen.add(id);
  return id;
}

/** What a sheet's parts become: the open sections, the GM's text, and the lines with no part of their own. */
interface Converting {
  blocks: Block[];
  gmOnly: string[];
  other: string[];
  /**
   * Null where a choice is written as its option's label. Otherwise each
   * choice is written as its option's id, and the label each id stands for
   * is kept here once, by where the choice is ("Title, Label") and whether
   * that part is the GM's: a sheet whose labels are much longer than its ids
   * then takes about what it stores (choiceLegend).
   */
  choices: Map<string, { gm: boolean; labels: Map<string, string> }> | null;
}

function convertTable(part: PackageTableSection, stored: unknown, into: Converting): void {
  const valueColumns = part.columns.filter((column) => column.type !== 'label');
  const labelColumns = part.columns.filter((column) => column.type === 'label');
  /** A row's value cells as text, a column each, written out once a row. */
  const textsOf = (row: unknown): string[] =>
    valueColumns.map((column) => partText(column, own(row, column.id), into, `${part.title}, ${column.label}`, part.gmOnly === true));
  const holds = (texts: readonly string[]): boolean => texts.some((text) => text !== '');
  /** A row's cells as the Flexible table keeps them; a text too long for a cell goes to the other values. */
  const cellsOf = (texts: readonly string[], rowName: string): Record<string, string> => {
    const cells: Record<string, string> = {};
    texts.forEach((text, at) => {
      if (text === '') return;
      const column = valueColumns[at];
      if (text.length <= SHEET_SHORT_TEXT_MAX) cells[column.id] = text;
      else into.other.push(entry(`${part.title}, ${rowName}, ${column.label}`, text));
    });
    return cells;
  };
  const cellLine = (texts: readonly string[]): string =>
    texts.flatMap((text, at) => (text === '' ? [] : [`${valueColumns[at].label} ${text}`])).join(', ');

  if (part.rows === 'fixed') {
    const fixedRows = part.fixedRows ?? [];
    const labelsOf = (labels: Record<string, string>): string[] =>
      labelColumns.flatMap((column) => {
        const label = own(labels, column.id);
        return typeof label === 'string' ? [label] : [];
      });
    if (part.gmOnly === true) {
      const lines = fixedRows.flatMap((fixed) => {
        const line = cellLine(textsOf(own(stored, fixed.id)));
        return line === '' ? [] : [`${labelsOf(fixed.labels).join(' ') || fixed.id}: ${line}`];
      });
      if (lines.length > 0) into.gmOnly.push(entry(part.title, lines.join('\n')));
      return;
    }
    let anyHeld = false;
    const rows: TableRow[] = fixedRows.map((fixed) => {
      const labels: Record<string, string> = {};
      for (const column of labelColumns) {
        const label = own(fixed.labels, column.id);
        if (typeof label === 'string') labels[column.id] = label;
      }
      const texts = textsOf(own(stored, fixed.id));
      if (holds(texts)) anyHeld = true;
      return { id: fixed.id, cells: { ...labels, ...cellsOf(texts, labelsOf(fixed.labels).join(' ') || fixed.id) } };
    });
    if (anyHeld) into.blocks.push({ kind: 'table', id: part.id, title: part.title, columns: part.columns.map((column) => ({ id: column.id, name: column.label })), rows });
    return;
  }

  const storedRows = Array.isArray(stored) ? stored : [];
  if (part.gmOnly === true) {
    const lines = storedRows.map((row) => cellLine(textsOf(row))).filter((line) => line !== '');
    if (lines.length > 0) into.gmOnly.push(entry(part.title, lines.join('\n')));
    return;
  }
  const seen = new Set<string>();
  const rows: TableRow[] = [];
  storedRows.forEach((row, at) => {
    const texts = textsOf(row);
    if (!holds(texts)) return;
    const id = uniqueId(own(row, 'id'), `row-${at + 1}`, seen);
    rows.push({ id, cells: cellsOf(texts, `row ${at + 1}`) });
  });
  if (rows.length > 0) into.blocks.push({ kind: 'table', id: part.id, title: part.title, columns: valueColumns.map((column) => ({ id: column.id, name: column.label })), rows });
}

function convertList(part: PackageListSection, stored: unknown, into: Converting): void {
  const entries = Array.isArray(stored) ? stored : [];
  const textOf = (item: unknown): string => {
    const text = own(item, 'text');
    return typeof text === 'string' ? text : valueAsText(item, 1, true);
  };
  if (part.gmOnly === true) {
    const lines = entries.flatMap((item) => {
      const text = textOf(item);
      if (text === '') return [];
      const checked = own(item, 'checked');
      return [typeof checked === 'boolean' ? `[${checked ? 'x' : ' '}] ${text}` : text];
    });
    if (lines.length > 0) into.gmOnly.push(entry(part.title, lines.join('\n')));
    return;
  }
  const seen = new Set<string>();
  const items: ListItem[] = [];
  entries.forEach((item, at) => {
    const text = textOf(item);
    if (text === '') return;
    if (text.length > SHEET_SHORT_TEXT_MAX) {
      into.other.push(entry(part.title, text));
      return;
    }
    const checked = own(item, 'checked');
    items.push({ id: uniqueId(own(item, 'id'), `item-${at + 1}`, seen), text, ...(typeof checked === 'boolean' ? { checked } : {}) });
  });
  if (items.length > 0) into.blocks.push({ kind: 'list', id: part.id, title: part.title, items });
}

/** The parts of a group: its numbers and resources as stats, the rest as lines, the GM's to the GM's text. */
function convertGroup(section: Extract<PackageSection, { type: 'group' }>, values: unknown, worked: PackageSheetValues, into: Converting): void {
  const stats: Stat[] = [];
  const lines: string[] = [];
  for (const field of section.fields) {
    if (field.type === 'computed') continue;
    const value = own(values, field.id);
    // An open resource nothing is written in still has its maximum; a GM-only one holds nothing of the GM's.
    if (value === undefined && (field.type !== 'resource' || field.gmOnly === true)) continue;
    if (field.type === 'resource') {
      const numbers = resourceNumbers(field.id, field, value, worked);
      if (numbers !== null) {
        if (field.gmOnly === true) into.gmOnly.push(entry(field.label, resourceText(numbers)));
        else stats.push(...resourceStats(field.id, field.label, numbers));
        continue;
      }
    } else if (field.type === 'number' && finite(value) && field.gmOnly !== true) {
      stats.push({ id: field.id, name: field.label, value });
      continue;
    }
    const text = partText(field, value, into, `${section.title}, ${field.label}`, field.gmOnly === true);
    if (text === '') continue;
    (field.gmOnly === true ? into.gmOnly : lines).push(entry(field.label, text));
  }
  if (stats.length > 0) into.blocks.push({ kind: 'stats', id: `${section.id}-stats`, title: section.title, fields: stats });
  if (lines.length > 0) into.blocks.push({ kind: 'text', id: `${section.id}-text`, title: section.title, text: joinEntries(lines) });
}

function convertPart(part: Exclude<PackageSection, { type: 'group' }>, values: unknown, worked: PackageSheetValues, into: Converting): void {
  const value = own(values, part.id);
  // An open resource nothing is written in still has its maximum; a GM-only one holds nothing of the GM's.
  if (value === undefined && (part.type !== 'resource' || part.gmOnly === true)) return;
  switch (part.type) {
    case 'table': convertTable(part, value, into); return;
    case 'list': convertList(part, value, into); return;
    case 'longtext': {
      const text = valueAsText(value);
      if (text === '') return;
      if (part.gmOnly === true) into.gmOnly.push(entry(part.title, text));
      else into.blocks.push({ kind: 'text', id: part.id, title: part.title, text });
      return;
    }
    case 'resource': {
      const numbers = resourceNumbers(part.id, part, value, worked);
      if (numbers === null) {
        const text = valueAsText(value);
        if (text !== '') (part.gmOnly === true ? into.gmOnly : into.other).push(entry(part.title, text));
      } else if (part.gmOnly === true) {
        into.gmOnly.push(entry(part.title, resourceText(numbers)));
      } else {
        into.blocks.push({ kind: 'stats', id: part.id, title: part.title, fields: resourceStats(null, null, numbers) });
      }
    }
  }
}

/** What a value the record keeps names an id: a choice's, a column's or a fixed row's label, or the id. */
const keptName = (names: readonly PackageRetiredName[] | undefined, id: string): string => names?.find((name) => name.id === id)?.label ?? id;

/** A kept cell or single value as text: a choice by its label where `options` names it. */
const keptText = (value: unknown, options: readonly PackageRetiredName[] | undefined): string =>
  options === undefined ? valueAsText(value) : optionText(options, value);

/** A kept row's cells, each as its column's label and the cell's value. */
function keptCells(cells: unknown, columns: readonly PackageRetiredColumn[] | undefined): string {
  return entriesOf(cells)
    .filter(([key]) => key !== 'id')
    .map(([key, cell]) => {
      const column = columns?.find((each) => each.id === key);
      return `${column?.label ?? key}: ${keptText(cell, column?.options)}`;
    })
    .join(', ');
}

/**
 * A value the record keeps, as text, named as the record names it: a
 * choice by its option's label, a table's rows a line each, by the fixed
 * row's label or the text the sheet still holds for a row a player added,
 * and each cell by its column's label.
 */
function retiredText(kept: PackageRetiredValue, rowText: (id: unknown) => string): string {
  const { value } = kept;
  if (kept.type === 'select') return keptText(value, kept.options);
  if (kept.type !== 'table') return valueAsText(value);
  if (Array.isArray(value)) {
    return value.map((row: unknown, index) => `${rowText(own(row, 'id')) || `Row ${index + 1}`}: ${keptCells(row, kept.columns)}`).join('\n');
  }
  return entriesOf(value).map(([rowId, row]) => `${keptName(kept.rows, rowId)}: ${keptCells(row, kept.columns)}`).join('\n');
}

/** The text the sheet still holds for the row of `id` of the table `partId`: its first text column's. None with no definition to say which. */
function rowTextOnSheet(definition: SystemPackage | null, values: Readonly<Record<string, unknown>>, partId: string, id: unknown): string {
  const rows = own(values, partId);
  const table = definition?.sheet.sections.find((section) => section.type === 'table' && section.id === partId);
  const firstText = table?.type === 'table' ? table.columns.find((column) => column.type === 'text') : undefined;
  if (!Array.isArray(rows) || firstText === undefined) return '';
  const row: unknown = rows.find((each: unknown) => own(each, 'id') === id);
  const text = own(row, firstText.id);
  return typeof text === 'string' ? text : '';
}

/**
 * The values the sheet's record of values no longer on the sheet keeps
 * (utils/rules/packageRetired.ts): every value of each part, the latest
 * first, under the label and the version it was stored under. Each goes to
 * the GM's text or to a section of its own by its own mark, as a part may
 * have been the GM's in one version and not in another. An entry not shaped
 * as the server writes one goes to the GM's text whole.
 */
function convertRetired(definition: SystemPackage | null, values: Readonly<Record<string, unknown>>, into: Converting): void {
  const lines: string[] = [];
  for (const [partId, stored] of entriesOf(own(values, RETIRED))) {
    const kept = packageRetiredEntry(stored);
    if (kept === null) {
      const text = valueAsText(stored);
      if (text !== '') into.gmOnly.push(entry(partId, text));
      continue;
    }
    for (const value of packageRetiredValues(kept)) {
      const text = retiredText(value, (id) => rowTextOnSheet(definition, values, partId, id));
      if (text === '') continue;
      const line = entry(`${value.label.trim() === '' ? partId : value.label} (version ${value.version})`, text);
      (value.gmOnly === true ? into.gmOnly : lines).push(line);
    }
  }
  if (lines.length > 0) into.blocks.push({ kind: 'text', id: 'retired-values', title: 'Values no longer on the sheet', text: joinEntries(lines) });
}

// ── Holding the sections to the Flexible sheet's limits ─────────────────────

/** A title with its place among the sections it was split into, from the second. */
const numberedTitle = (title: string, place: number): string => (place === 1 ? title : named(title, ` (${place})`));
const numberedId = (id: string, place: number): string => (place === 1 ? id : idWith(id, `-${place}`));

function chunks<T>(list: readonly T[], size: number): T[][] {
  const made: T[][] = [];
  for (let at = 0; at < list.length; at += size) made.push(list.slice(at, at + size));
  return made;
}

/**
 * A text in pieces of at most `max` characters, each with where it starts:
 * cut at a line break in a piece's second half where there is one, never
 * inside a character that takes two. The line break a piece is cut at is
 * not kept.
 */
function textPieces(text: string, max: number): { value: string; from: number }[] {
  const pieces: { value: string; from: number }[] = [];
  let from = 0;
  while (text.length - from > max) {
    const head = cutText(text.slice(from, from + max), max);
    const at = head.lastIndexOf('\n');
    if (at >= max / 2) {
      pieces.push({ value: head.slice(0, at), from });
      from += at + 1;
    } else {
      pieces.push({ value: head, from });
      from += head.length;
    }
  }
  pieces.push({ value: text.slice(from), from });
  return pieces;
}

/** A block as sections within the limits of each kind. */
function sectionsOf(block: Block): FlexibleSection[] {
  const each = <T>(list: T[][], make: (part: T[], id: string, title: string) => FlexibleSection): FlexibleSection[] =>
    list.map((part, at) => make(part, numberedId(block.id, at + 1), numberedTitle(block.title, at + 1)));
  switch (block.kind) {
    case 'stats': return each(chunks(block.fields, FLEXIBLE_MAX_FIELDS), (fields, id, title) => ({ id, title, type: 'stats', fields }));
    case 'list': return each(chunks(block.items, FLEXIBLE_MAX_ROWS), (items, id, title) => ({ id, title, type: 'list', items }));
    case 'table': return each(chunks(block.rows, FLEXIBLE_MAX_ROWS), (rows, id, title) => ({ id, title, type: 'table', columns: block.columns, rows }));
    case 'text': return textPieces(block.text, SHEET_LONG_TEXT_MAX).map(({ value }, at): TextSection => ({
      id: numberedId(block.id, at + 1), title: numberedTitle(block.title, at + 1), type: 'text', value,
    }));
  }
}

/** Titles one after another, within a section title's limit. */
const joinedTitles = (titles: readonly string[]): string => cutText([...new Set(titles)].join(', '), SHEET_NAME_MAX);

/**
 * A table as lines, whichever is shorter: a grid (its columns' names, then
 * a row a line, the cells parted by " | " and the empty ones at a row's end
 * left off), or a row a line of the cells that hold something, each as
 * "Column: value". The grid suits a full table, the other a sparse one.
 */
function tableLines(block: Extract<Block, { kind: 'table' }>): string[] {
  const cell = (row: TableRow, id: string): string => {
    const text = own(row.cells, id);
    return typeof text === 'string' ? text : '';
  };
  const grid = [block.columns.map((column) => column.name).join(' | '), ...block.rows.map((row) => {
    const cells = block.columns.map((column) => cell(row, column.id));
    let last = cells.length;
    while (last > 0 && cells[last - 1] === '') last--;
    return cells.slice(0, last).join(' | ');
  })];
  const pairs = block.rows.map((row) => block.columns.flatMap((column) => {
    const text = cell(row, column.id);
    return text === '' ? [] : [`${column.name}: ${text}`];
  }).join('; '));
  const length = (lines: string[]): number => lines.reduce((sum, line) => sum + line.length + 1, 0);
  return length(pairs) < length(grid) ? pairs : grid;
}

/** A list's entries as lines, a tick box written as [x] or [ ] where an entry has one. */
const listLines = (block: Extract<Block, { kind: 'list' }>): string[] =>
  block.items.map((item) => (item.checked === undefined ? item.text : `[${item.checked ? 'x' : ' '}] ${item.text}`));

/** A block as text under its title: a text as it is, a stat, a list's entry or a table's row a line. */
function asText(block: Block): string {
  switch (block.kind) {
    case 'text': return `${block.title}\n${block.text}`;
    case 'stats': return [block.title, ...block.fields.map((stat) => `${stat.name}: ${stat.value}`)].join('\n');
    case 'list': return [block.title, ...listLines(block)].join('\n');
    case 'table': return [block.title, ...tableLines(block)].join('\n');
  }
}

/**
 * Blocks written together as text sections: each under its title, as many
 * to a section as fit, a long one carried on into the next. Each section is
 * titled with the titles of the blocks it holds.
 */
function packedText(blocks: readonly Block[]): TextSection[] {
  return packedPieces(blocks).pieces.map(({ section }) => section);
}

/** The blocks written together as text (`whole`), and the sections packedText makes of it, each with where in `whole` it starts. */
function packedPieces(blocks: readonly Block[]): { whole: string; pieces: { section: TextSection; from: number }[] } {
  let whole = '';
  const starts: { title: string; from: number; to: number }[] = [];
  for (const block of blocks) {
    if (whole !== '') whole += '\n\n';
    const from = whole.length;
    whole += asText(block);
    starts.push({ title: block.title, from, to: whole.length });
  }
  const pieces: { section: TextSection; from: number }[] = [];
  for (const { value, from } of whole === '' ? [] : textPieces(whole, SHEET_LONG_TEXT_MAX)) {
    const to = from + value.length;
    const titles = starts.filter((each) => each.from < to && each.to > from).map((each) => each.title);
    pieces.push({ section: { id: `more-text-${pieces.length + 1}`, title: joinedTitles(titles), type: 'text', value }, from });
  }
  return { whole, pieces };
}

/** List blocks written together: each list's entries after an entry holding its title, as many to a section as fit. */
function packedLists(blocks: readonly Extract<Block, { kind: 'list' }>[]): ListSection[] {
  const items: { item: ListItem; title: string }[] = [];
  for (const block of blocks) {
    items.push({ item: { id: '', text: cutText(block.title, SHEET_SHORT_TEXT_MAX) }, title: block.title });
    for (const item of block.items) items.push({ item, title: block.title });
  }
  return chunks(items, FLEXIBLE_MAX_ROWS).map((part, at) => ({
    id: `more-list-${at + 1}`,
    title: joinedTitles(part.map((each) => each.title)),
    type: 'list',
    items: part.map((each, place) => ({ ...each.item, id: `item-${place + 1}` })),
  }));
}

const isList = (block: Block): block is Extract<Block, { kind: 'list' }> => block.kind === 'list';

/**
 * The blocks as sections that `fits` takes (within the Flexible sheet's
 * limits and what a save may send), or null when no way of writing them
 * does. Each step keeps less of the blocks' form and loses nothing of what
 * they hold: as they are; the text sections written together; the stats
 * as lines of that text; the lists written together; the tables, from the
 * last, as lines of the text (as few as it takes); the lists as lines too.
 */
function heldToLimits(blocks: readonly Block[], fits: (sections: FlexibleSection[]) => boolean): FlexibleSection[] | null {
  const plain = blocks.flatMap(sectionsOf);
  if (fits(plain)) return plain;
  /** The blocks `kept` keeps as sections of their kind, the lists together when `listsTogether`, and the rest written as text. */
  const written = (kept: (block: Block) => boolean, listsTogether: boolean): FlexibleSection[] => [
    ...blocks.filter((block) => kept(block) && !(listsTogether && block.kind === 'list')).flatMap(sectionsOf),
    ...packedLists(listsTogether ? blocks.filter((block): block is Extract<Block, { kind: 'list' }> => isList(block) && kept(block)) : []),
    ...packedText(blocks.filter((block) => !kept(block))),
  ];
  for (const [kept, listsTogether] of [
    [(block: Block) => block.kind !== 'text', false],
    [(block: Block) => block.kind === 'list' || block.kind === 'table', false],
    [(block: Block) => block.kind === 'list' || block.kind === 'table', true],
  ] as const) {
    const sections = written(kept, listsTogether);
    if (fits(sections)) return sections;
  }
  // The fewest tables written as text, from the last, that make the rest fit.
  const tables = blocks.filter((block) => block.kind === 'table');
  const foldingLast = (count: number): FlexibleSection[] => {
    const folded = new Set<Block>(tables.slice(tables.length - count));
    return written((block) => isList(block) || (block.kind === 'table' && !folded.has(block)), true);
  };
  if (tables.length > 0 && fits(foldingLast(tables.length))) {
    let low = 1;
    let high = tables.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (fits(foldingLast(middle))) high = middle;
      else low = middle + 1;
    }
    return foldingLast(low);
  }
  const allText = written(() => false, false);
  return fits(allText) ? allText : null;
}

/** Bytes of a value written as JSON. */
const jsonBytes = (value: unknown): number => Buffer.byteLength(JSON.stringify(value));

/** The section at the end of a sheet that could not hold all its values, saying where the rest is. */
function restSection(packageName: string, inCampaign: boolean): TextSection {
  const where = inCampaign
    ? "The campaign's GM keeps the rest of it in a personal note titled with this character's name."
    : 'The rest of it is on further sheets named after this one, "(rest of the sheet, part 2)" and on.';
  return {
    id: 'rest-of-sheet',
    title: 'The rest of this sheet',
    type: 'text',
    value: `This sheet held more than a Flexible sheet can when the game system ${packageName} was removed from this server. ${where}`,
  };
}

/** The one section of a character in a campaign converted by the sheet alone, every value of which its GM keeps. */
function everyValueSection(packageName: string): TextSection {
  return {
    id: 'values-with-gm',
    title: 'Values of this sheet',
    type: 'text',
    value: `This sheet could not be converted part by part when the game system ${packageName} was removed from this server, so which of its values only the GM reads could not be told. The campaign's GM keeps every value of it in a personal note titled with this character's name.`,
  };
}

/** A sheet's parts converted by its package's definition. Throws only for a fault of the server's. */
function byDefinition(
  source: Pick<PackageSystemEntry, 'definition' | 'sheet'>, values: Readonly<Record<string, unknown>>, choicesById: boolean,
): { into: Converting; parts: Set<string> } {
  const { definition } = source;
  const worked = source.sheet.over(values);
  const into: Converting = { blocks: [], gmOnly: [], other: [], choices: choicesById ? new Map() : null };
  const parts = new Set<string>();
  for (const section of definition.sheet.sections) {
    if (section.type === 'group') {
      for (const field of section.fields) parts.add(field.id);
      convertGroup(section, values, worked, into);
    } else {
      parts.add(section.id);
      convertPart(section, values, worked, into);
    }
  }
  convertRetired(definition, values, into);
  return { into, parts };
}

/**
 * A sheet's values converted by the sheet alone: each stored key the label
 * of its value, as text; a key `openIds` does not name is the GM's, and so
 * is a value of the record its own mark gives the GM. With `toGm`, every
 * value is the GM's.
 */
function bySheetAlone(values: Readonly<Record<string, unknown>>, openIds: ReadonlySet<string>, toGm: boolean): Converting {
  const into: Converting = { blocks: [], gmOnly: [], other: [], choices: null };
  const lines: string[] = [];
  for (const [key, value] of entriesOf(values)) {
    if (key === THEME_COLOR || key === PLAYER_NAME || key === RETIRED) continue;
    const text = valueAsText(value);
    if (text !== '') (toGm || !openIds.has(key) ? into.gmOnly : lines).push(entry(key, text));
  }
  if (lines.length > 0) into.blocks.push({ kind: 'text', id: 'values', title: 'Values', text: joinEntries(lines) });
  convertRetired(null, values, into);
  if (toGm) {
    into.gmOnly.push(...into.blocks.map(asText));
    into.blocks = [];
  }
  return into;
}

/**
 * A sheet as a Flexible sheet, with `record` in it, and the values of its
 * parts for the GM alone as text: converted by `source`'s definition, or by
 * the sheet alone where it has none or that conversion fails (see the top
 * of this file). The player's name the server writes on a character is kept
 * for a character (`keepPlayerName`); a template keeps none. What the
 * Flexible sheet cannot hold is answered as `rest`, whole, and a section at
 * the end of the sheet says where it goes (`inCampaign`). Never throws for
 * a stored sheet, whatever it holds.
 */
export function sheetToFlexible(source: ConversionSource, data: unknown, record: ConvertedRecord, options: ConversionOptions): FlexibleConversion {
  const values: Readonly<Record<string, unknown>> = isRecord(data) ? data : {};
  const toGm = options.inCampaign;
  if (source.definition === null) return heldToSheet(bySheetAlone(values, source.openIds, toGm), null, values, record, options, toGm);
  try {
    const { into, parts } = byDefinition(source, values, false);
    return heldToSheet(into, parts, values, record, options, false, () => byDefinition(source, values, true));
  } catch {
    // Converted by the sheet alone, the GM's parts as the definition marks them.
    return heldToSheet(bySheetAlone(values, openPartIds(source.definition), toGm), null, values, record, options, toGm);
  }
}

/** The legend of the choices written by id: a line a part, each id with the label it stands for. */
function choiceLegend(into: Converting, gm: boolean): string {
  return joinEntries([...(into.choices ?? [])].filter(([, kept]) => kept.gm === gm).map(([where, kept]) =>
    entry(where, [...kept.labels].map(([id, label]) => `${id} = ${label}`).join('; '))));
}

/**
 * The converted parts held to the Flexible sheet's limits and to what a save
 * may send, and what does not fit as `rest`. Where the parts do not fit,
 * `byIds` converts them again with each choice written as its option's id
 * and one legend of the labels (open parts' in a text section, Choices; the
 * GM's in the GM's text), which is tried before anything goes to the rest.
 */
function heldToSheet(
  converted: Converting, parts: ReadonlySet<string> | null, values: Readonly<Record<string, unknown>>, record: ConvertedRecord, options: ConversionOptions,
  every: boolean, byIds?: () => { into: Converting; parts: ReadonlySet<string> },
): FlexibleConversion {
  const sheet: FlexibleCharacterData = { sections: [] };
  const themeColor = own(values, THEME_COLOR);
  const themeKept = themeColor !== undefined && typeof themeColor === 'string' && themeColorSchema.safeParse(themeColor).success;
  if (themeKept) sheet.themeColor = themeColor;
  const playerName = own(values, PLAYER_NAME);
  if (options.keepPlayerName && typeof playerName === 'string' && playerName !== '' && playerName.length <= SHEET_SHORT_TEXT_MAX) sheet.playerName = playerName;

  /** The blocks of the sheet and the GM's text, once what no part holds is added to them. */
  const finished = (into: Converting, held: ReadonlySet<string> | null): { blocks: Block[]; gmOnly: GmOnlyValues } => {
    const other = [...into.other];
    if (themeColor !== undefined && !themeKept) other.push(entry(THEME_COLOR, valueAsText(themeColor)));
    // Converted by the sheet alone, every key is already written.
    if (held !== null) {
      for (const [key, value] of entriesOf(values)) {
        if (held.has(key) || key === THEME_COLOR || key === PLAYER_NAME || key === RETIRED) continue;
        const text = valueAsText(value);
        if (text !== '') other.push(entry(key, text));
      }
    }
    const blocks = [...into.blocks];
    const gmLines = [...into.gmOnly];
    if (every) gmLines.push(...other);
    else if (other.length > 0) blocks.push({ kind: 'text', id: 'other-values', title: 'Other values', text: joinEntries(other) });
    if (into.choices !== null) {
      const open = choiceLegend(into, false);
      if (open !== '') blocks.push({ kind: 'text', id: 'choice-labels', title: 'Choices', text: open });
      const gm = choiceLegend(into, true);
      if (gm !== '') gmLines.push(entry('Choices', gm));
    }
    return { blocks, gmOnly: { text: joinEntries(gmLines), values: into.gmOnly.length } };
  };
  const done = (sections: FlexibleSection[], gmOnly: GmOnlyValues, rest: string): FlexibleConversion => {
    sheet.sections = sections;
    sheet[RECORD_KEY] = record;
    return { sheet, gmOnly, every, rest };
  };

  let { blocks, gmOnly } = finished(converted, parts);
  if (every) return done([everyValueSection(record.name)], gmOnly, '');

  // Within the Flexible sheet's limits, and within what a save may send, so its owner can save it again.
  const fits = (sections: FlexibleSection[]): boolean =>
    sections.length <= FLEXIBLE_MAX_SECTIONS && jsonBytes({ ...sheet, sections, [RECORD_KEY]: record }) <= CONVERTED_SHEET_BYTES_MAX;
  const sections = heldToLimits(blocks, fits);
  if (sections !== null) return done(sections, gmOnly, '');
  if (byIds !== undefined) {
    const again = byIds();
    ({ blocks, gmOnly } = finished(again.into, again.parts));
    const byId = heldToLimits(blocks, fits);
    if (byId !== null) return done(byId, gmOnly, '');
  }

  // Written all as text, as many sections as fit before the one that says where the rest is; the rest from where the first left out starts.
  const last = restSection(record.name, options.inCampaign);
  const { whole, pieces } = packedPieces(blocks);
  let used = jsonBytes({ ...sheet, sections: [last], [RECORD_KEY]: record });
  const kept: TextSection[] = [];
  let restFrom = whole.length;
  for (const { section, from } of pieces) {
    const added = jsonBytes(section) + ','.length;
    if (kept.length + 2 > FLEXIBLE_MAX_SECTIONS || used + added > CONVERTED_SHEET_BYTES_MAX) {
      restFrom = from;
      break;
    }
    kept.push(section);
    used += added;
  }
  const rest = whole.slice(restFrom);
  return done(rest === '' ? kept : [...kept, last], gmOnly, rest);
}

/** The name of a further sheet: the sheet's name with its part after it, within a character's or a template's name. */
const partName = (name: string, part: number): string => {
  const after = ` (rest of the sheet, part ${part})`;
  return `${cutText(name, SHEET_NAME_MAX - after.length)}${after}`;
};

/**
 * The further sheets the rest of a sheet goes onto (sheetToFlexible's
 * `rest`), for a character in no campaign or a template: each a Flexible
 * sheet of the same owner named after it, "(rest of the sheet, part 2)" and on, with the same
 * record, saying first what it holds, then as many text sections of the
 * rest as fit within the Flexible sheet's limits and what a save may send.
 * None for no rest.
 */
export function furtherSheets(args: { name: string; text: string; record: ConvertedRecord }): { name: string; sheet: FlexibleCharacterData }[] {
  const { name, text, record } = args;
  if (text === '') return [];
  const made: { name: string; sheet: FlexibleCharacterData }[] = [];
  const pieces = textPieces(text, SHEET_LONG_TEXT_MAX);
  let at = 0;
  while (at < pieces.length) {
    const part = made.length + 2;
    const intro: TextSection = {
      id: 'part-of-sheet',
      title: `Part ${part} of ${cutText(name, SHEET_NAME_MAX - `Part ${part} of `.length)}`,
      type: 'text',
      value: `This sheet holds part ${part} of the sheet ${name}, which held more than a Flexible sheet can when the game system ${record.name} was removed from this server.`,
    };
    const sections: TextSection[] = [intro];
    let used = jsonBytes({ sections, [RECORD_KEY]: record });
    // At least one piece a sheet: a piece of SHEET_LONG_TEXT_MAX characters is always within what a save may send.
    while (at < pieces.length) {
      const section: TextSection = { id: `rest-${sections.length}`, title: numberedTitle('Rest of the sheet', sections.length), type: 'text', value: pieces[at].value };
      const added = jsonBytes(section) + ','.length;
      if (sections.length > 1 && (sections.length + 1 > FLEXIBLE_MAX_SECTIONS || used + added > CONVERTED_SHEET_BYTES_MAX)) break;
      sections.push(section);
      used += added;
      at += 1;
    }
    made.push({ name: partName(name, part), sheet: { sections, [RECORD_KEY]: record } });
  }
  return made;
}

// ── The record on a Flexible sheet ──────────────────────────────────────────

/** The record a stored sheet holds, when it holds one that is a record. */
function storedRecord(stored: unknown): ConvertedRecord | undefined {
  const parsed = flexibleConversionRecordSchema.safeParse(own(stored, RECORD_KEY));
  return parsed.success ? parsed.data : undefined;
}

/** The id of the package a stored Flexible sheet was converted from when it was removed; null for any other sheet. */
export function convertedFrom(stored: unknown): string | null {
  return storedRecord(stored)?.gameSystem ?? null;
}

/** A Flexible sheet as a new character or template takes it from a request: with no record, which only a conversion writes. */
export function flexibleWithoutRecord<T>(sheet: T): T {
  if (!isRecord(sheet) || !Object.prototype.hasOwnProperty.call(sheet, RECORD_KEY)) return sheet;
  return Object.fromEntries(Object.entries(sheet).filter(([key]) => key !== RECORD_KEY)) as T;
}

/** A Flexible sheet as a save stores it: with the record the stored sheet holds, whatever the request sent, or none. */
export function flexibleKeepingRecord<T>(sheet: T, stored: unknown): T {
  const kept = storedRecord(stored);
  const without = flexibleWithoutRecord(sheet);
  if (kept === undefined || !isRecord(without)) return without;
  return { ...without, [RECORD_KEY]: kept } as T;
}

// ── The GM's notes ──────────────────────────────────────────────────────────

/** A note of the GM's: its title and what it holds. */
export interface GmNote {
  title: string;
  content: string;
}

/** What a note of the GM's keeps of a character's sheet: its GM-only values, the rest a Flexible sheet could not hold, or every value. */
export type GmNoteKind = 'gmOnly' | 'rest' | 'every';

/**
 * The notes the GM keeps a character's values in when its package is
 * removed: titled with the character's name and the package's (and ", rest
 * of the sheet" for the rest of a sheet), each within a note's limits, from
 * the second on numbered as parts. The first says what they hold, whose
 * values they are, and when they were kept. None for no text.
 */
export function gmNotesFor(args: { characterName: string; packageName: string; version: string; date: Date; text: string; kind?: GmNoteKind }): GmNote[] {
  const { characterName, packageName, version, date, text, kind = 'gmOnly' } = args;
  if (text === '') return [];
  const day = date.toISOString().slice(0, 10);
  const when = `when the game system ${packageName} ${version} was removed from this server on ${day}`;
  const intro = {
    gmOnly: `GM-only values of ${characterName}'s sheet, kept ${when}.`,
    rest: `The rest of ${characterName}'s sheet, which held more than a Flexible sheet can ${when}. These are values its player could read on the sheet; none of them was the GM's alone.`,
    every: `Every value of ${characterName}'s sheet, kept ${when}. The sheet could not be converted part by part, so which values only the GM read could not be told: some of these its player could read, and some may have been the GM's alone.`,
  }[kind];
  const content = `${intro}\n\n${text}`;
  const marked = kind === 'rest' ? ', rest of the sheet' : '';
  const title = (part: number): string => {
    const after = `${marked}${part === 1 ? '' : `, part ${part}`}`;
    const room = MAX_NOTE_TITLE_LENGTH - after.length - ' ()'.length;
    const name = cutText(characterName, Math.max(room - packageName.length, Math.floor(room / 2)));
    return `${name} (${cutText(packageName, room - name.length)})${after}`;
  };
  return textPieces(content, MAX_NOTE_CONTENT_LENGTH).map(({ value }, at) => ({ title: title(at + 1), content: value }));
}

// ── Creatures ───────────────────────────────────────────────────────────────

/** The name of the further traits a stat block's values are written into past its notes, from the second part. */
const valuesPart = (part: number): string => `Values (part ${part})`;

/**
 * A stat block with `text` written in after what its notes held, a blank
 * line between: in its notes as far as they hold, and the rest in further
 * traits, "Values (part 2)" and on, each within a trait's description,
 * after the traits it has. Nothing is cut while the stat block stays within
 * what it may hold (STAT_BLOCK_LIMITS.maxListEntries traits, and
 * MAX_STAT_BLOCK_LENGTH written as JSON); past that the last parts are left
 * out, then the notes cut, and `cut` says so.
 */
export function statBlockWithText(statBlock: Readonly<Record<string, unknown>>, text: string): { statBlock: Record<string, unknown>; cut: boolean } {
  const notesBefore = own(statBlock, 'notes');
  const whole = [typeof notesBefore === 'string' ? notesBefore : '', text].filter((part) => part !== '').join('\n\n');
  if (whole === '') return { statBlock: { ...statBlock }, cut: false };
  const inNotes = textPieces(whole, STAT_BLOCK_LIMITS.maxNotesLength);
  let notes = inNotes[0].value;
  const rest = inNotes.length > 1 ? whole.slice(inNotes[1].from) : '';
  const held = own(statBlock, 'traits');
  const traits: unknown[] = Array.isArray(held) ? held : [];
  const parts = rest === '' ? [] : textPieces(rest, STAT_BLOCK_LIMITS.maxEntryDescriptionLength).map(({ value }) => value);
  const room = Math.max(0, STAT_BLOCK_LIMITS.maxListEntries - traits.length);
  let cut = parts.length > room;
  const added = parts.slice(0, room).map((description, at) => ({ name: valuesPart(at + 2), description }));
  const written = (): Record<string, unknown> => ({ ...statBlock, notes, ...(added.length > 0 ? { traits: [...traits, ...added] } : {}) });
  let result = written();
  while (JSON.stringify(result).length > MAX_STAT_BLOCK_LENGTH) {
    cut = true;
    if (added.length > 0) added.pop();
    else {
      const over = JSON.stringify(result).length - MAX_STAT_BLOCK_LENGTH;
      if (notes.length === 0) break;
      notes = cutText(notes, Math.max(0, notes.length - over));
    }
    result = written();
  }
  return { statBlock: result, cut };
}

/**
 * A stat block labelled with the package as one of no game system: its
 * values written as lines (creatureValuesAsText, or each stored key the
 * label of its value where the package's definition cannot be read) after
 * its notes, and into further traits past them (statBlockWithText), and its
 * values and label taken away. `cut` says whether the stat block could not
 * hold them all.
 */
export function creatureAsNoSystem(definition: SystemPackage | null, statBlock: Readonly<Record<string, unknown>>): { statBlock: Record<string, unknown>; cut: boolean } {
  const rest = Object.fromEntries(Object.entries(statBlock).filter(([key]) => key !== 'values' && key !== 'gameSystem'));
  const text = definition === null
    ? entriesOf(own(statBlock, 'values')).flatMap(([key, value]) => {
      const written = valueAsText(value);
      return written === '' ? [] : [entry(key, written)];
    }).join('\n')
    : creatureValuesAsText(definition, statBlock);
  return statBlockWithText(rest, text);
}

