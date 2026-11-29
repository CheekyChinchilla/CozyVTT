/**
 * The largest character sheet of a game system package that a request can
 * store, for the tests of what removing a package converts it to.
 *
 * The package is at the format's limits where a sheet's size depends on
 * them: 100 sections (20 groups of 50 fields, 1,000 fields in all, of every
 * kind; 30 tables of 50 columns, half with 500 fixed rows; 25 lists; 15 long
 * texts; 10 resources), with parts for the GM alone of every kind. The sheet
 * holds a value in every stored part and, where a part holds more than one,
 * in as many as fit the 1 MB a request body may be: every fixed row written,
 * a table of 1,000 rows, a list of 500 entries, long texts of 100,000
 * characters. Every value is a marker of its own (`marker`), so a test can
 * look for each one in what the sheet was converted to.
 */

import type { JsonValue } from '../../validators/systemPackage/canonical';
import { readSystemPackage, type SystemPackage } from '../../validators/systemPackage';
import { bytesOf, exampleCopy } from '../../validators/systemPackage/__fixtures__/refused/cases';
import {
  FLEXIBLE_MAX_ROWS, PACKAGE_MAX_COLUMNS, PACKAGE_MAX_FIXED_ROWS, PACKAGE_MAX_SECTIONS, SHEET_LIST_MAX, SHEET_LONG_TEXT_MAX,
} from '../../validators/game-systems/sheetLimits';

type Json = { [key: string]: JsonValue };

export const GROUPS = 20;
export const FIELDS_PER_GROUP = 50;
export const FIXED_TABLES = 15;
export const FREE_TABLES = 15;
export const LISTS = 25;
export const LONG_TEXTS = 15;
export const RESOURCES = 10;

/** The groups, tables, lists, long texts and resources whose parts are all the GM's: the last of each. */
const gmOnlyGroup = (group: number): boolean => group >= GROUPS - 2;
const gmOnlyLast = (index: number, count: number): boolean => index === count - 1;

/** The kind of each field of a group, by its place. */
const FIELD_KINDS = ['number', 'integer', 'resourceFixed', 'resourceFormula', 'resourceStored', 'text', 'longtext', 'boolean', 'select', 'computed'] as const;

const OPTIONS: Json[] = [{ id: 'one', label: 'Choice one' }, { id: 'two', label: 'Choice two' }, { id: 'three', label: 'Choice three' }];

function field(group: number, index: number): Json {
  const id = `g${group}_f${index}`;
  const gmOnly: Json = gmOnlyGroup(group) ? { gmOnly: true } : {};
  const label = `Field ${group}.${index}`;
  if (group === 0 && index === 0) return { id: 'name', label: 'Name', type: 'text' };
  switch (FIELD_KINDS[index % FIELD_KINDS.length]) {
    case 'number': return { id, label, type: 'number', ...gmOnly };
    case 'integer': return { id, label, type: 'number', integer: true, min: 0, max: 9_999_999, ...gmOnly };
    case 'resourceFixed': return { id, label, type: 'resource', max: 9_000_000, temporary: true, ...gmOnly };
    // Reads the number field two before it in the same group, which is the GM's where the group is.
    case 'resourceFormula': return { id, label, type: 'resource', max: { formula: `floor(g${group}_f${index - 2} / 2)` }, ...gmOnly };
    case 'resourceStored': return { id, label, type: 'resource', ...gmOnly };
    case 'text': return { id, label, type: 'text', ...gmOnly };
    case 'longtext': return { id, label, type: 'longtext', ...gmOnly };
    case 'boolean': return { id, label, type: 'boolean', ...gmOnly };
    case 'select': return { id, label, type: 'select', options: OPTIONS, ...gmOnly };
    // Reads the whole number field of its ten, which group 0's name does not take the place of.
    case 'computed': return { id, label, type: 'computed', formula: `g${group}_f${index - 8} + 1`, ...gmOnly };
  }
}

const COLUMN_KINDS = ['number', 'text', 'boolean', 'select'] as const;

function columns(fixed: boolean): Json[] {
  const valueColumns = Array.from({ length: PACKAGE_MAX_COLUMNS - (fixed ? 1 : 0) }, (_, index): Json => {
    const kind = COLUMN_KINDS[index % COLUMN_KINDS.length];
    const base = { id: `c${index}`, label: `Column ${index}` };
    return kind === 'select' ? { ...base, type: 'select', options: OPTIONS } : { ...base, type: kind };
  });
  return fixed ? [{ id: 'row_label', label: 'Row', type: 'label' }, ...valueColumns] : valueColumns;
}

/** The package, as the reader accepts it. */
export function largestPackage(id: string): SystemPackage {
  const pkg = exampleCopy();
  pkg.id = id;
  for (const key of ['table', 'lookups', 'presets', 'creatures']) delete pkg[key];
  const sections: Json[] = [
    ...Array.from({ length: GROUPS }, (_, group): Json => ({
      id: `g${group}`, type: 'group', title: `Group ${group}`, fields: Array.from({ length: FIELDS_PER_GROUP }, (__, index) => field(group, index)),
    })),
    ...Array.from({ length: FIXED_TABLES }, (_, table): Json => ({
      id: `tf${table}`, type: 'table', title: `Fixed table ${table}`, rows: 'fixed', columns: columns(true),
      fixedRows: Array.from({ length: PACKAGE_MAX_FIXED_ROWS }, (__, row) => ({ id: `r${row}`, labels: { row_label: `Row ${row}` } })),
      ...(gmOnlyLast(table, FIXED_TABLES) ? { gmOnly: true } : {}),
    })),
    ...Array.from({ length: FREE_TABLES }, (_, table): Json => ({
      id: `tr${table}`, type: 'table', title: `Free table ${table}`, rows: 'free', columns: columns(false),
      ...(gmOnlyLast(table, FREE_TABLES) ? { gmOnly: true } : {}),
    })),
    ...Array.from({ length: LISTS }, (_, list): Json => ({
      id: `l${list}`, type: 'list', title: `List ${list}`, checkable: list % 2 === 0, ...(gmOnlyLast(list, LISTS) ? { gmOnly: true } : {}),
    })),
    ...Array.from({ length: LONG_TEXTS }, (_, text): Json => ({
      id: `x${text}`, type: 'longtext', title: `Long text ${text}`, ...(gmOnlyLast(text, LONG_TEXTS) ? { gmOnly: true } : {}),
    })),
    ...Array.from({ length: RESOURCES }, (_, resource): Json => ({
      id: `p${resource}`, type: 'resource', title: `Resource ${resource}`,
      ...(resource % 3 === 0 ? { max: 9_000_000 } : resource % 3 === 1 ? { max: { formula: 'g0_f1 + 1' } } : {}),
      ...(resource % 2 === 0 ? { temporary: true } : {}),
      ...(gmOnlyLast(resource, RESOURCES) ? { gmOnly: true } : {}),
    })),
  ];
  if (sections.length !== PACKAGE_MAX_SECTIONS) throw new Error(`the package has ${sections.length} sections`);
  pkg.sheet = { nameField: 'name', sections };
  const read = readSystemPackage(bytesOf(pkg));
  if (!read.ok) throw new Error(`refused: ${JSON.stringify(read.issues.slice(0, 5))}`);
  return read.definition;
}

/**
 * The markers a sheet holds, each a text no other contains: open ones,
 * which the Flexible sheet must hold, and the GM's, which only the GM's
 * notes may.
 */
export interface SheetMarkers {
  open: string[];
  gmOnly: string[];
}

/** The sheet, and its markers. Numbers are seven digits from 7,000,000, so no number is part of another. */
export function largestSheet(): { data: Json; markers: SheetMarkers } {
  const markers: SheetMarkers = { open: [], gmOnly: [] };
  let next = 7_000_000;
  const number = (gm: boolean): number => {
    const value = next++;
    (gm ? markers.gmOnly : markers.open).push(String(value));
    return value;
  };
  const text = (gm: boolean, prefix: string): string => {
    const value = `${prefix}${next++}`;
    (gm ? markers.gmOnly : markers.open).push(value);
    return value;
  };
  const data: Json = {};

  for (let group = 0; group < GROUPS; group++) {
    const gm = gmOnlyGroup(group);
    for (let index = 0; index < FIELDS_PER_GROUP; index++) {
      const id = group === 0 && index === 0 ? 'name' : `g${group}_f${index}`;
      if (id === 'name') {
        data.name = text(false, 'Name');
        continue;
      }
      switch (FIELD_KINDS[index % FIELD_KINDS.length]) {
        case 'number': case 'integer': data[id] = number(gm); break;
        case 'resourceFixed': data[id] = { current: number(gm), temporary: number(gm) }; break;
        case 'resourceFormula': data[id] = { current: number(gm) }; break;
        case 'resourceStored': data[id] = { current: number(gm), maximum: number(gm) }; break;
        case 'text': data[id] = text(gm, 'Text'); break;
        // One long text at the most a field holds; the marker starts it.
        case 'longtext': data[id] = group === 1 && index === 6 ? text(gm, 'Long').padEnd(SHEET_LONG_TEXT_MAX, ' x') : `${text(gm, 'Long')}\nsecond line`; break;
        // A checkbox and a choice are no marker of their own: they are checked by the lines that name them.
        case 'boolean': data[id] = index % 4 === 3; break;
        case 'select': data[id] = 'two'; break;
        case 'computed': break;
      }
    }
  }

  for (let table = 0; table < FIXED_TABLES; table++) {
    const gm = gmOnlyLast(table, FIXED_TABLES);
    const rows: Json = {};
    // Every row written in its first column, and the first ten in every column.
    for (let row = 0; row < PACKAGE_MAX_FIXED_ROWS; row++) {
      const cells: Json = { c0: number(gm) };
      if (row < 10) {
        for (let column = 1; column < PACKAGE_MAX_COLUMNS - 1; column++) {
          const kind = COLUMN_KINDS[column % COLUMN_KINDS.length];
          cells[`c${column}`] = kind === 'number' ? number(gm) : kind === 'text' ? text(gm, 'Cell') : kind === 'boolean' ? true : 'three';
        }
      }
      rows[`r${row}`] = cells;
    }
    data[`tf${table}`] = rows;
  }

  for (let table = 0; table < FREE_TABLES; table++) {
    const gm = gmOnlyLast(table, FREE_TABLES);
    const count = table === 0 ? FLEXIBLE_MAX_ROWS : 5;
    data[`tr${table}`] = Array.from({ length: count }, (_, row): Json => {
      if (table === 0) return { id: `row-${row}`, c1: text(gm, 'Cell') };
      const cells: Json = { id: `row-${row}` };
      for (let column = 0; column < PACKAGE_MAX_COLUMNS; column++) {
        const kind = COLUMN_KINDS[column % COLUMN_KINDS.length];
        cells[`c${column}`] = kind === 'number' ? number(gm) : kind === 'text' ? text(gm, 'Cell') : kind === 'boolean' ? false : 'one';
      }
      return cells;
    });
  }

  for (let list = 0; list < LISTS; list++) {
    const gm = gmOnlyLast(list, LISTS);
    const count = list === 0 ? SHEET_LIST_MAX : 10;
    data[`l${list}`] = Array.from({ length: count }, (_, item): Json => ({
      id: `item-${item}`, text: text(gm, 'Item'), ...(list % 2 === 0 ? { checked: item % 2 === 0 } : {}),
    }));
  }

  for (let entry = 0; entry < LONG_TEXTS; entry++) {
    const gm = gmOnlyLast(entry, LONG_TEXTS);
    data[`x${entry}`] = entry === 0 ? text(gm, 'Story').padEnd(SHEET_LONG_TEXT_MAX, ' y') : `${text(gm, 'Story')}\n\nAnd more.`;
  }

  for (let resource = 0; resource < RESOURCES; resource++) {
    const gm = gmOnlyLast(resource, RESOURCES);
    data[`p${resource}`] = {
      current: number(gm),
      ...(resource % 3 === 2 ? { maximum: number(gm) } : {}),
      ...(resource % 2 === 0 ? { temporary: number(gm) } : {}),
    };
  }

  data.themeColor = '#336699';
  data.playerName = 'Largest sheet player';
  return { data, markers };
}
