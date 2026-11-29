/**
 * Package files the reader accepts that cost the most a legal file can:
 * as large as the size limit allows, and full of what each stage reads a
 * value at a time. The tests hold what reading one costs to a bound.
 */

import example from './examplePackage.json';
import type { JsonValue } from '../canonical';
import {
  PACKAGE_MAX_BYTES, PACKAGE_MAX_COLUMNS, PACKAGE_MAX_CREATURE_COLUMNS, PACKAGE_MAX_CREATURE_FIELDS, PACKAGE_MAX_CREATURE_FIXED_ROWS,
  PACKAGE_MAX_CREATURE_SECTIONS, PACKAGE_MAX_CREATURE_TEXTS, PACKAGE_MAX_FIXED_ROWS, PACKAGE_MAX_OPTIONS, PACKAGE_MAX_PRESETS,
  PACKAGE_MAX_VALUES, SHEET_LIST_MAX,
} from '../../game-systems/sheetLimits';

type Json = { [key: string]: JsonValue };

/** `count` ids, the shortest there are: a to z, then aa, ab and on. */
function shortIds(count: number): string[] {
  const letters = 'abcdefghijklmnopqrstuvwxyz';
  return Array.from({ length: count }, (_, index) => (index < 26 ? letters[index] : `${letters[Math.floor(index / 26) - 1]}${letters[index % 26]}`));
}

/** The example's top, with one group that holds the name and the sections given. */
function packageOf(id: string, version: string, sections: Json[]): Json {
  const pkg = JSON.parse(JSON.stringify(example)) as Json;
  pkg.id = id;
  pkg.version = version;
  for (const key of ['table', 'lookups', 'presets']) delete pkg[key];
  pkg.sheet = {
    nameField: 'name',
    sections: [{ id: 'identity', type: 'group', title: 'Identity', fields: [{ id: 'name', label: 'Name', type: 'text' }] }, ...sections],
  };
  return pkg;
}

function fits(pkg: Json): Buffer {
  const bytes = Buffer.from(JSON.stringify(pkg), 'utf8');
  if (bytes.length > PACKAGE_MAX_BYTES) throw new Error(`the package is ${bytes.length} bytes, over the limit`);
  return bytes;
}

/**
 * Four tables, each of as many label columns as a table may have and as
 * many fixed rows, every row with a label for every column: 100,000 labels,
 * each a value the format checks by itself. A fifth table does not fit the
 * file.
 */
export function fixedTablesPackage(id: string, version = '1.0.0'): Buffer {
  const columns = shortIds(PACKAGE_MAX_COLUMNS);
  const tables = Array.from({ length: 4 }, (_, table): Json => ({
    id: `t${table}`,
    type: 'table',
    title: 'T',
    rows: 'fixed',
    columns: columns.map((column) => ({ id: column, label: 'C', type: 'label' })),
    fixedRows: Array.from({ length: PACKAGE_MAX_FIXED_ROWS }, (_, row) => ({ id: `r${row}`, labels: Object.fromEntries(columns.map((column) => [column, 'x'])) })),
  }));
  return fits(packageOf(id, version, tables));
}

/**
 * Starting sheets as full as a file can hold them: one table a player adds
 * rows to, of as many number columns as a table may have, and presets that
 * each fill it with as many rows as a sheet's list takes, every cell
 * written, until the file is at its size limit or the next row would pass
 * the most values a package holds.
 */
export function fullPresetsPackage(id: string, version = '1.0.0'): Buffer {
  const columns = shortIds(PACKAGE_MAX_COLUMNS).filter((column) => column !== 'id');
  const pkg = packageOf(id, version, [{
    id: 'rows', type: 'table', title: 'T', rows: 'free', columns: columns.map((column) => ({ id: column, label: 'C', type: 'number' })),
  }]);
  const row = (index: number): Json => ({ id: `r${index}`, ...Object.fromEntries(columns.map((column) => [column, 1])) });
  const rowBytes = Buffer.byteLength(JSON.stringify(row(SHEET_LIST_MAX - 1))) + 1;
  const rowValues = columns.length + 2;

  const presets: Json[] = [];
  let bytes = Buffer.byteLength(JSON.stringify(pkg)) + 200 * PACKAGE_MAX_PRESETS;
  let values = 1000;
  for (let preset = 0; preset < PACKAGE_MAX_PRESETS; preset++) {
    const rows: Json[] = [];
    while (rows.length < SHEET_LIST_MAX && bytes + rowBytes <= PACKAGE_MAX_BYTES && values + rowValues <= PACKAGE_MAX_VALUES) {
      rows.push(row(rows.length));
      bytes += rowBytes;
      values += rowValues;
    }
    presets.push({ name: `p${preset}`, label: 'P', data: { name: 'N', rows } });
  }
  pkg.presets = presets;
  return fits(pkg);
}

/**
 * Creatures as full as the format lets them be: one group of as many
 * fields as a creature may have, of every kind, each number and computed
 * field with a roll held against a formula and every computed field reading
 * the one before it, so the formulas are worked out in one long chain; and
 * tables for the rest of the sections, each of as many columns as a
 * creature's table may have and as many fixed rows, each row rolled against
 * a formula. Hit points from a formula, initiative from a roll, and every
 * list of names. The sheet is the example's.
 */
export function fullCreaturesPackage(id: string, version = '1.0.0'): Buffer {
  const pkg = JSON.parse(JSON.stringify(example)) as Json;
  pkg.id = id;
  pkg.version = version;
  const options = Array.from({ length: PACKAGE_MAX_OPTIONS }, (_, index) => ({ id: `o${index}`, label: 'O' }));
  const kinds = [
    (index: number): Json => ({ id: `f${index}`, label: 'F', type: 'number', min: 0, max: 300, integer: true, roll: { dice: `1d100 + {f${index}}`, target: `f${index} + 1` } }),
    (index: number): Json => ({ id: `f${index}`, label: 'F', type: 'computed', formula: index > 1 ? `f${index - 5} + f${index - 1} % 7` : '1', roll: { dice: '1d100', target: `f${index}` } }),
    (index: number): Json => ({ id: `f${index}`, label: 'F', type: 'text' }),
    (index: number): Json => ({ id: `f${index}`, label: 'F', type: 'boolean' }),
    (index: number): Json => ({ id: `f${index}`, label: 'F', type: 'select', options: index < 20 ? options : options.slice(0, 2) }),
  ];
  const fields = Array.from({ length: PACKAGE_MAX_CREATURE_FIELDS }, (_, index) => kinds[index % kinds.length](index));
  const columns: Json[] = [
    { id: 'label', label: 'L', type: 'label' },
    ...Array.from({ length: PACKAGE_MAX_CREATURE_COLUMNS - 1 }, (_, index): Json => ({ id: `c${index}`, label: 'C', type: 'number', min: 0, max: 999, integer: true })),
  ];
  const tables = Array.from({ length: PACKAGE_MAX_CREATURE_SECTIONS - 1 }, (_, table): Json => ({
    id: `t${table}`,
    type: 'table',
    title: 'T',
    rows: 'fixed',
    columns,
    fixedRows: Array.from({ length: PACKAGE_MAX_CREATURE_FIXED_ROWS }, (_, row) => ({ id: `r${row}`, labels: { label: 'R' } })),
    rowRoll: { dice: '1d100 + {c0}', target: 'c1 + c2' },
  }));
  pkg.creatures = {
    sections: [{ id: 'makings', type: 'group', title: 'Makings', columns: 4, fields }, ...tables],
    hitPoints: { label: 'Stamina', max: { formula: 'floor((f0 + f5) / 10) + 1' } },
    initiative: { kind: 'roll', expression: '1d10 + {f1}' },
    texts: ['traits', 'actions', 'bonusActions', 'reactions', 'legendaryActions'].slice(0, PACKAGE_MAX_CREATURE_TEXTS).map((list) => ({ list, title: 'L' })),
  };
  return fits(pkg);
}
