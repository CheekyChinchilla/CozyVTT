/**
 * Package files the reader refuses, each with the issues it must answer:
 * where in the file, and why. Four are files in this folder, read as their
 * bytes; the rest are the example package with one thing wrong, so each
 * stays a whole package but for its fault.
 */

import fs from 'fs';
import path from 'path';
import example from '../examplePackage.json';
import type { JsonValue } from '../../canonical';
import type { PackageIssue } from '../../read';
import { PACKAGE_MAX_BYTES } from '../../../game-systems/sheetLimits';
import { SUPPORTED_GAME_SYSTEMS } from '../../../../game-systems';
import { LEGACY_GAME_SYSTEMS } from '../../../../legacy/gameSystemAliases';
import { RETIRED_GAME_SYSTEM } from '../../../../legacy/retiredGameSystem';

export interface RefusedCase {
  name: string;
  bytes: Buffer;
  issues: PackageIssue[];
}

type JsonObject = { [key: string]: JsonValue };

/** A copy of the example package to change. */
export function exampleCopy(): JsonObject {
  return JSON.parse(JSON.stringify(example)) as JsonObject;
}

/** The value at a dotted path. */
export function at(root: JsonValue, dotted: string): JsonValue {
  return dotted.split('.').reduce<JsonValue>((value, key) => {
    if (value === null || typeof value !== 'object') throw new Error(`nothing at ${dotted}`);
    const next = Array.isArray(value) ? value[Number(key)] : value[key];
    if (next === undefined) throw new Error(`nothing at ${dotted}`);
    return next;
  }, root);
}

function parentAndKey(root: JsonValue, dotted: string): [JsonObject | JsonValue[], string] {
  const keys = dotted.split('.');
  const key = keys.pop()!;
  const parent = keys.length ? at(root, keys.join('.')) : root;
  if (parent === null || typeof parent !== 'object') throw new Error(`nothing holds ${dotted}`);
  return [parent, key];
}

/** Set the value at a dotted path, adding the key when it is not there. */
export function put(root: JsonValue, dotted: string, value: JsonValue): void {
  const [parent, key] = parentAndKey(root, dotted);
  if (Array.isArray(parent)) parent[Number(key)] = value;
  else parent[key] = value;
}

/** Take the key at a dotted path away. */
export function drop(root: JsonValue, dotted: string): void {
  const [parent, key] = parentAndKey(root, dotted);
  if (Array.isArray(parent)) parent.splice(Number(key), 1);
  else delete parent[key];
}

/** Add to the list at a dotted path. */
export function push(root: JsonValue, dotted: string, ...values: JsonValue[]): void {
  const list = at(root, dotted);
  if (!Array.isArray(list)) throw new Error(`${dotted} is not a list`);
  list.push(...values);
}

export function bytesOf(value: JsonValue): Buffer {
  return Buffer.from(JSON.stringify(value), 'utf8');
}

function file(name: string): Buffer {
  return fs.readFileSync(path.join(__dirname, name));
}

/** The example with `change` made to it. */
function changed(name: string, change: (pkg: JsonObject) => void, issues: [string, string][]): RefusedCase {
  const pkg = exampleCopy();
  change(pkg);
  return { name, bytes: bytesOf(pkg), issues: issues.map(([at_, reason]) => ({ path: at_, reason })) };
}

function raw(name: string, bytes: Buffer, issues: [string, string][]): RefusedCase {
  return { name, bytes, issues: issues.map(([at_, reason]) => ({ path: at_, reason })) };
}

const times = <T>(count: number, make: (index: number) => T): T[] => Array.from({ length: count }, (_, index) => make(index));

/** `depth` objects, one inside the other. */
function nested(depth: number): JsonValue {
  let value: JsonValue = 1;
  for (let i = 0; i < depth; i++) value = { a: value };
  return value;
}

const FORBIDDEN_KEY = 'A key cannot be named __proto__, constructor or prototype.';
const UNKNOWN_KEY = 'The format has no key of this name.';
const BAD_ID = 'An id holds up to 40 lowercase letters, digits and underscores, and starts with a letter.';
const BAD_PACKAGE_ID = 'A package id holds 3 to 40 lowercase letters, digits and hyphens, and starts with a letter or digit.';
const BUILT_IN_ID = 'That id belongs to a game system CozyVTT has built in.';
const RESERVED_ID = 'CozyVTT keeps that id for its own use.';
const FORMAT_CHARACTER = 'Text cannot hold invisible format characters, such as marks that change the direction of text, or invisible line breaks.';
const CONTROL = 'Text cannot hold control characters, apart from line breaks and tabs.';

const FIELDS = 'sheet.sections.1.fields';
const TRADES = 'sheet.sections.4';
const TOOLS = 'sheet.sections.5';

/** Each built-in system's value, and each older value of one, in three letter cases. */
const builtInIds: RefusedCase[] = [...SUPPORTED_GAME_SYSTEMS, ...Object.keys(LEGACY_GAME_SYSTEMS), RETIRED_GAME_SYSTEM].flatMap((value, index) => [
  changed(`id equal to built-in value ${index}, as stored`, (pkg) => put(pkg, 'id', value), [['id', BUILT_IN_ID]]),
  changed(`id equal to built-in value ${index}, in lower case`, (pkg) => put(pkg, 'id', value.toLowerCase()), [['id', BUILT_IN_ID]]),
  changed(`id equal to built-in value ${index}, in lower case with hyphens`, (pkg) => put(pkg, 'id', value.toLowerCase().replace(/_/g, '-')), [['id', BUILT_IN_ID]]),
]);

export const REFUSED: RefusedCase[] = [
  // ── The file itself ────────────────────────────────────────────────────
  raw('too large', Buffer.concat([bytesOf(exampleCopy()), Buffer.alloc(PACKAGE_MAX_BYTES, 0x20)]), [
    ['', 'The file is larger than 1 MB, the most a package can be.'],
  ]),
  raw('not UTF-8', file('not-utf8.bin'), [['', 'The file is not UTF-8 text.']]),
  changed('too deep', (pkg) => put(pkg, 'presets.1.data.deep', nested(29)), [
    ['', 'The file nests more than 32 levels deep, far deeper than a package needs.'],
  ]),
  raw('not JSON', file('not-json.json'), [['', 'The file is not readable JSON.']]),
  raw('empty', Buffer.alloc(0), [['', 'The file is not readable JSON.']]),
  raw('a list', Buffer.from('[1, 2]'), [['', 'A package is one JSON object.']]),
  raw('a text', Buffer.from('"package"'), [['', 'A package is one JSON object.']]),
  raw('forbidden key at the top', file('forbidden-key-top.json'), [['__proto__', FORBIDDEN_KEY]]),
  raw('forbidden key nested', file('forbidden-key-nested.json'), [
    ['presets.0.data.a.constructor', FORBIDDEN_KEY],
    ['presets.0.data.a.constructor.prototype', FORBIDDEN_KEY],
  ]),
  changed('control character in a label', (pkg) => put(pkg, `${FIELDS}.0.label`, 'Grit\u001b[31m'), [[`${FIELDS}.0.label`, CONTROL]]),
  changed('null character in a preset', (pkg) => put(pkg, 'presets.1.data.motto', 'a\u0000b'), [['presets.1.data.motto', CONTROL]]),
  changed('control character in a key', (pkg) => put(pkg, 'presets.1.data.a\u0007b', 1), [['presets.1.data."a?b"', CONTROL]]),
  changed('half a surrogate pair', (pkg) => put(pkg, 'name', 'Brine \ud83d'), [
    ['name', 'Text cannot hold half of a Unicode surrogate pair.'],
  ]),
  raw('a number too large to read', Buffer.from(JSON.stringify(exampleCopy()).replace('"grit":40', '"grit":1e999')), [
    ['presets.1.data.grit', 'This number is too large to read.'],
  ]),

  // ── Keys of the file's own in a path ───────────────────────────────────
  changed('a key with dots in it', (pkg) => { (pkg.lookups as JsonObject)['a.b.c'] = [[0, 1, 1]]; }, [['lookups."a.b.c"', BAD_ID]]),
  changed('a key that is markup', (pkg) => { (pkg.lookups as JsonObject)['<script>alert(1)</script>'] = [[0, 1, 1]]; }, [
    ['lookups."?script?alert?1???script?"', BAD_ID],
  ]),
  changed('a key of digits', (pkg) => { (pkg.lookups as JsonObject)['12'] = [[0, 1, 1]]; }, [['lookups."12"', BAD_ID]]),
  changed('a key with a quote and a backslash', (pkg) => { (pkg.lookups as JsonObject)['a"b\\c'] = [[0, 1, 1]]; }, [['lookups."a?b?c"', BAD_ID]]),
  changed('a key of 5,000 characters that are not ASCII', (pkg) => { (pkg.lookups as JsonObject)[`\u00e9\u00e8${'x'.repeat(5000)}`] = [[0, 1, 1]]; }, [
    [`lookups."??${'x'.repeat(58)}..."`, BAD_ID],
  ]),
  changed('a key of 900,000 characters', (pkg) => { (pkg.lookups as JsonObject)['x'.repeat(900_000)] = [[0, 1, 1]]; }, [
    [`lookups."${'x'.repeat(60)}..."`, BAD_ID],
  ]),
  changed('a path of long keys', (pkg) => {
    let deep: JsonValue = 'a\u0001';
    for (let i = 0; i < 20; i++) deep = { [`key ${i} ${'k'.repeat(80)}`]: deep };
    put(pkg, 'presets.1.data.deep', deep);
  }, [[`${['presets.1.data.deep', ...times(20, (i) => `"${`key ${19 - i} ${'k'.repeat(80)}`.slice(0, 60)}..."`)].join('.').slice(0, 500)}...`, CONTROL]]),

  // ── The format ─────────────────────────────────────────────────────────
  changed('unknown format number', (pkg) => put(pkg, 'cozyVttPackage', 2), [
    ['cozyVttPackage', 'This version of CozyVTT reads package format 1.'],
  ]),
  changed('format number as text', (pkg) => put(pkg, 'cozyVttPackage', '1'), [['cozyVttPackage', 'This must be the number 1.']]),
  changed('format number as a list', (pkg) => put(pkg, 'cozyVttPackage', [1]), [['cozyVttPackage', 'This must be the number 1.']]),
  changed('no format number', (pkg) => drop(pkg, 'cozyVttPackage'), [['cozyVttPackage', 'This key is missing.']]),
  changed('unknown key at the top', (pkg) => put(pkg, 'script', 'alert(1)'), [['script', UNKNOWN_KEY]]),
  changed('unknown key in a field', (pkg) => put(pkg, `${FIELDS}.0.help`, 'Roll under it.'), [[`${FIELDS}.0.help`, UNKNOWN_KEY]]),
  changed('unknown key with an odd name', (pkg) => put(pkg, `on\u00e9 ${'x'.repeat(100)}`, 1), [[`"on? ${'x'.repeat(56)}..."`, UNKNOWN_KEY]]),
  changed('unknown keys named like what every object answers to', (pkg) => {
    put(pkg, 'toString', 1);
    put(pkg, 'sheet.hasOwnProperty', 'x');
    put(pkg, `${FIELDS}.0.valueOf`, {});
  }, [
    // The outer parts first.
    ['sheet.hasOwnProperty', UNKNOWN_KEY],
    ['toString', UNKNOWN_KEY],
    [`${FIELDS}.0.valueOf`, UNKNOWN_KEY],
  ]),
  changed('a lookup named like what every object answers to', (pkg) => put(pkg, 'lookups.toString', [[0, 1, 1]]), [['lookups.toString', BAD_ID]]),
  changed('a placeholder named like what every object answers to', (pkg) => put(pkg, `${FIELDS}.5.roll.dice`, '1d6 + {valueof} + {constructor}'), [
    [`${FIELDS}.5.roll.dice`, '{valueof} names no number or computed field and no part of a resource.'],
    [`${FIELDS}.5.roll.dice`, '{constructor} names no number or computed field and no part of a resource.'],
  ]),
  changed('references named like what every object answers to', (pkg) => {
    put(pkg, 'sheet.nameField', 'constructor');
    put(pkg, 'table.hitPoints', 'toString');
    put(pkg, 'table.initiative', { kind: 'field', field: 'hasOwnProperty' });
  }, [
    ['sheet.nameField', 'This names no text field of the sheet.'],
    ['table.hitPoints', 'This names no resource of the sheet.'],
    ['table.initiative.field', 'This names no number or computed field of the sheet.'],
  ]),
  changed('a missing key', (pkg) => drop(pkg, 'name'), [['name', 'This key is missing.']]),
  changed('no licence', (pkg) => drop(pkg, 'licence'), [['licence', 'This key is missing.']]),
  changed('a wrong type', (pkg) => put(pkg, 'sheet.sections.0.title', 7), [['sheet.sections.0.title', 'This must be text.']]),
  changed('a section that is no object', (pkg) => put(pkg, 'sheet.sections.6', 'cargo'), [['sheet.sections.6', 'This must be an object.']]),
  changed('an unknown section type', (pkg) => put(pkg, 'sheet.sections.6.type', 'canvas'), [
    ['sheet.sections.6.type', 'This must be one of: group, table, list, longtext, resource.'],
  ]),
  changed('an unknown field type', (pkg) => put(pkg, `${FIELDS}.0.type`, 'image'), [
    [`${FIELDS}.0.type`, 'This must be one of: text, longtext, number, boolean, select, computed, resource.'],
  ]),
  changed('an unknown column type', (pkg) => put(pkg, `${TOOLS}.columns.0.type`, 'computed'), [
    [`${TOOLS}.columns.0.type`, 'This must be one of: label, text, number, boolean, select.'],
  ]),
  changed('an unknown tint', (pkg) => put(pkg, 'tint', '#ff0000'), [['tint', 'This must be one of: red, blue, green, amber, purple.']]),
  changed('an unknown dice check', (pkg) => put(pkg, 'dice.check', 'pool'), [['dice.check', 'This must be one of: d20-high, d100-under.']]),
  changed('an unknown initiative kind', (pkg) => put(pkg, 'table.initiative.kind', 'cards'), [
    ['table.initiative.kind', 'This must be one of: roll, field, none.'],
  ]),
  changed('a bad version', (pkg) => put(pkg, 'version', '1.0'), [
    ['version', 'A version is three numbers of up to five digits with dots between them, such as 1.0.0.'],
  ]),
  changed('an empty name', (pkg) => put(pkg, 'name', ''), [['name', 'This cannot be empty.']]),
  changed('a whole number wanted', (pkg) => put(pkg, 'sheet.sections.0.columns', 1.5), [['sheet.sections.0.columns', 'This must be a whole number.']]),
  changed('a maximum that is neither kind', (pkg) => put(pkg, 'sheet.sections.3.max', 'ten'), [
    ['sheet.sections.3.max', 'A maximum is a number from 0 up, or an object holding a formula.'],
  ]),
  changed('a lookup result that is neither kind', (pkg) => put(pkg, 'lookups.strain_table.0.2', true), [
    ['lookups.strain_table.0.2', 'A lookup result is a number or a text of up to 200 characters.'],
  ]),
  changed('a lookup row of two', (pkg) => put(pkg, 'lookups.strain_table.0', [0, 3]), [
    ['lookups.strain_table.0', 'A lookup row is a list of three: the lowest number, the highest number and the result.'],
  ]),

  // ── Each limit, passed by one ──────────────────────────────────────────
  changed('101 sections', (pkg) => push(pkg, 'sheet.sections', ...times(92, (i) => ({ id: `more_${i}`, type: 'list', title: 'More' }))), [
    ['sheet.sections', 'This list can hold at most 100 entries.'],
  ]),
  changed('1,001 fields', (pkg) => {
    push(pkg, FIELDS, ...times(500, (i) => ({ id: `more_${i}`, label: 'More', type: 'text' })));
    push(pkg, 'sheet.sections.2.fields', ...times(487, (i) => ({ id: `yet_more_${i}`, label: 'More', type: 'text' })));
  }, [
    ['sheet.sections', 'A package can have 1,000 fields; this one has 1,001.'],
  ]),
  changed('5,006 options over all selects', (pkg) => push(pkg, FIELDS, ...times(25, (i) => ({
    id: `choice_${i}`, label: 'Choice', type: 'select', options: times(200, (option) => ({ id: `option_${option}`, label: 'Option' })),
  }))), [['sheet', 'A package can have 5,000 select options; this one has 5,006.']]),
  changed('201 options', (pkg) => put(pkg, 'sheet.sections.0.fields.1.options', times(201, (i) => ({ id: `calling_${i}`, label: 'Calling' }))), [
    ['sheet.sections.0.fields.1.options', 'This list can hold at most 200 entries.'],
  ]),
  changed('501 fixed rows', (pkg) => put(pkg, `${TRADES}.fixedRows`, times(501, (i) => ({ id: `trade_${i}`, labels: { trade: 'Trade' } }))), [
    [`${TRADES}.fixedRows`, 'This list can hold at most 500 entries.'],
  ]),
  changed('51 columns', (pkg) => put(pkg, `${TOOLS}.columns`, times(51, (i) => ({ id: `column_${i}`, label: 'Column', type: 'text' }))), [
    [`${TOOLS}.columns`, 'This list can hold at most 50 entries.'],
  ]),
  changed('2,001 formulas', (pkg) => {
    // The example has 14 fields in its groups and 10 formulas. 986 fields with a formula and a target each
    // fill the fields and bring the formulas to 1,982; 19 tables with a target for their rows make 2,001.
    push(pkg, FIELDS, ...times(986, (i) => ({ id: `more_${i}`, label: 'More', type: 'computed', formula: '1', roll: { dice: '1d6', target: '1' } })));
    push(pkg, 'sheet.sections', ...times(19, (i) => ({
      id: `table_${i}`, type: 'table', title: 'More', rows: 'free',
      columns: [{ id: 'value', label: 'Value', type: 'number' }],
      rowRoll: { dice: '1d6', target: 'value' },
    })));
  }, [['sheet', 'A package can have 2,000 formulas; this one has 2,001.']]),
  changed('a label of 201 characters', (pkg) => put(pkg, `${FIELDS}.0.label`, 'x'.repeat(201)), [
    [`${FIELDS}.0.label`, 'This can be at most 200 characters long.'],
  ]),
  changed('a notice of 5,001 characters', (pkg) => put(pkg, 'licence.notice', 'x'.repeat(5001)), [
    ['licence.notice', 'This can be at most 5,000 characters long.'],
  ]),
  changed('a description of 1,001 characters', (pkg) => put(pkg, 'description', 'x'.repeat(1001)), [
    ['description', 'This can be at most 1,000 characters long.'],
  ]),
  changed('21 authors', (pkg) => put(pkg, 'authors', times(21, (i) => `Author ${i}`)), [['authors', 'This list can hold at most 20 entries.']]),
  changed('101 conditions', (pkg) => put(pkg, 'table.conditions', times(101, (i) => ({ name: `Condition ${i}`, abbreviation: 'C' }))), [
    ['table.conditions', 'This list can hold at most 100 entries.'],
  ]),
  changed('a condition name of 61 characters', (pkg) => put(pkg, 'table.conditions.0.name', 'x'.repeat(61)), [
    ['table.conditions.0.name', 'This can be at most 60 characters long, counting a symbol outside the common ranges, such as an emoji, as two.'],
  ]),
  changed('an abbreviation of 5 characters', (pkg) => put(pkg, 'table.conditions.0.abbreviation', 'SOAKD'), [
    ['table.conditions.0.abbreviation', 'This can be at most 4 characters long.'],
  ]),
  changed('51 lookups', (pkg) => times(50, (i) => put(pkg, `lookups.table_${i}`, [[0, 1, 1]])), [
    ['lookups', 'A package can have 50 lookups; this one has 51.'],
  ]),
  changed('201 lookup rows', (pkg) => put(pkg, 'lookups.strain_table', times(201, (i) => [i, i, i])), [
    ['lookups.strain_table', 'This list can hold at most 200 entries.'],
  ]),
  changed('21 presets', (pkg) => push(pkg, 'presets', ...times(19, (i) => ({ name: `preset_${i}`, label: 'Preset', data: {} }))), [
    ['presets', 'This list can hold at most 20 entries.'],
  ]),
  changed('a group in 5 columns', (pkg) => put(pkg, 'sheet.sections.0.columns', 5), [['sheet.sections.0.columns', 'This can be at most 4.']]),
  changed('a group in no columns', (pkg) => put(pkg, 'sheet.sections.0.columns', 0), [['sheet.sections.0.columns', 'This can be no less than 1.']]),
  changed('a number past the limit', (pkg) => put(pkg, `${FIELDS}.0.max`, 1_000_000_000), [[`${FIELDS}.0.max`, 'This can be at most 999,999,999.']]),
  changed('a number past the limit below zero', (pkg) => put(pkg, `${FIELDS}.0.min`, -1_000_000_000), [
    [`${FIELDS}.0.min`, 'This can be no less than -999,999,999.'],
  ]),
  changed('a dice text of 201 characters', (pkg) => put(pkg, `${FIELDS}.0.roll.dice`, `1d20${'+1'.repeat(98)} `), [
    [`${FIELDS}.0.roll.dice`, 'This can be at most 200 characters long.'],
  ]),
  changed('a version part of six digits', (pkg) => put(pkg, 'version', '1.0.100000'), [
    ['version', 'A version is three numbers of up to five digits with dots between them, such as 1.0.0.'],
  ]),

  // ── Ids ────────────────────────────────────────────────────────────────
  changed('duplicate id: two fields', (pkg) => put(pkg, 'sheet.sections.2.fields.2.id', 'grit'), [
    ['sheet.sections.2.fields.2.id', 'The id "grit" is already used at sheet.sections.1.fields.0.id.'],
  ]),
  changed('duplicate id: a section and a field', (pkg) => put(pkg, 'sheet.sections.6.id', 'name'), [
    ['sheet.sections.6.id', 'The id "name" is already used at sheet.sections.0.fields.0.id.'],
  ]),
  changed('duplicate id: a lookup and a field', (pkg) => put(pkg, 'lookups.grit', [[0, 1, 1]]), [
    ['lookups.grit', 'The id "grit" is already used at sheet.sections.1.fields.0.id.'],
  ]),
  changed('duplicate id: two columns of one table', (pkg) => put(pkg, `${TOOLS}.columns.1.id`, 'tool'), [
    [`${TOOLS}.columns.1.id`, `The id "tool" is already used at ${TOOLS}.columns.0.id.`],
  ]),
  changed('duplicate id: two rows of one table', (pkg) => put(pkg, `${TRADES}.fixedRows.4.id`, 'rig'), [
    [`${TRADES}.fixedRows.4.id`, `The id "rig" is already used at ${TRADES}.fixedRows.1.id.`],
  ]),
  changed('bad id: a capital letter', (pkg) => put(pkg, 'sheet.sections.2.fields.2.id', 'Luck'), [['sheet.sections.2.fields.2.id', BAD_ID]]),
  changed('bad id: starts with a digit', (pkg) => put(pkg, 'sheet.sections.6.id', '1cargo'), [['sheet.sections.6.id', BAD_ID]]),
  changed('bad id: 41 characters', (pkg) => put(pkg, 'sheet.sections.6.id', 'c'.repeat(41)), [['sheet.sections.6.id', BAD_ID]]),
  changed('bad id: empty', (pkg) => put(pkg, `${TOOLS}.columns.0.id`, ''), [[`${TOOLS}.columns.0.id`, BAD_ID]]),
  changed('bad id: a row', (pkg) => put(pkg, `${TRADES}.fixedRows.0.id`, 'caulk-seams'), [[`${TRADES}.fixedRows.0.id`, BAD_ID]]),
  changed('bad id: a lookup', (pkg) => put(pkg, 'lookups.Strain Table', [[0, 1, 1]]), [['lookups."Strain Table"', BAD_ID]]),
  changed('bad id: a preset name', (pkg) => put(pkg, 'presets.1.name', 'Harbour pilot'), [['presets.1.name', BAD_ID]]),
  changed('bad package id: too short', (pkg) => put(pkg, 'id', 'bb'), [['id', BAD_PACKAGE_ID]]),
  changed('bad package id: a space', (pkg) => put(pkg, 'id', 'brine and bellows'), [['id', BAD_PACKAGE_ID]]),
  changed('bad package id: capitals', (pkg) => put(pkg, 'id', 'Brine-And-Bellows'), [['id', BAD_PACKAGE_ID]]),
  changed('bad package id: 41 characters', (pkg) => put(pkg, 'id', 'b'.repeat(41)), [['id', BAD_PACKAGE_ID]]),
  ...builtInIds,
  ...['retired', 'converted', 'sections', 'constructor', 'prototype', 'id'].map((id) =>
    changed(`reserved id: ${id}`, (pkg) => put(pkg, 'sheet.sections.6.id', id), [['sheet.sections.6.id', RESERVED_ID]])),
  changed('reserved id: a column', (pkg) => put(pkg, `${TOOLS}.columns.0.id`, 'id'), [[`${TOOLS}.columns.0.id`, RESERVED_ID]]),
  changed('reserved id: a row', (pkg) => put(pkg, `${TRADES}.fixedRows.0.id`, 'constructor'), [[`${TRADES}.fixedRows.0.id`, RESERVED_ID]]),
  changed('reserved id: a lookup', (pkg) => put(pkg, 'lookups.retired', [[0, 1, 1]]), [['lookups.retired', RESERVED_ID]]),

  // ── Text ───────────────────────────────────────────────────────────────
  changed('a name of spaces', (pkg) => put(pkg, 'name', '   '), [['name', 'This cannot be blank.']]),
  changed('a title of spaces', (pkg) => put(pkg, 'sheet.sections.0.title', ' \t '), [['sheet.sections.0.title', 'This cannot be blank.']]),
  changed('a label of spaces', (pkg) => put(pkg, `${FIELDS}.0.label`, '\u00a0\u3000'), [[`${FIELDS}.0.label`, 'This cannot be blank.']]),
  changed('an option label of spaces', (pkg) => put(pkg, 'sheet.sections.0.fields.1.options.0.label', ' '), [
    ['sheet.sections.0.fields.1.options.0.label', 'This cannot be blank.'],
  ]),
  changed('a condition name of spaces', (pkg) => put(pkg, 'table.conditions.0.name', ' '), [['table.conditions.0.name', 'This cannot be blank.']]),
  ...[['a right-to-left override', '\u202e'], ['a left-to-right mark', '\u200e'], ['a right-to-left mark', '\u200f'], ['an embedding', '\u202a'],
    ['an isolate', '\u2066'], ['a pop isolate', '\u2069'], ['a line separator', '\u2028'], ['a paragraph separator', '\u2029']].map(([what, mark]) =>
    changed(`text holding ${what}`, (pkg) => put(pkg, 'name', `Brine ${mark}& Bellows`), [
      ['name', FORMAT_CHARACTER],
    ])),
  ...[['an Arabic letter mark', '\u061c'], ['a deprecated format character', '\u206a'], ['the last deprecated format character', '\u206f'],
    ['a zero width space', '\u200b'], ['a soft hyphen', '\u00ad'], ['a word joiner', '\u2060'], ['a byte order mark inside it', '\ufeff'],
    ['a tag character', '\u{e0041}'], ['a language tag', '\u{e0001}'], ['an interlinear annotation anchor', '\ufff9']].map(([what, mark]) =>
    changed(`text holding ${what}`, (pkg) => put(pkg, 'description', `A small${mark} game`), [['description', FORMAT_CHARACTER]])),
  changed('a key holding a zero width space', (pkg) => put(pkg, 'presets.1.data.a\u200bb', 1), [['presets.1.data."a?b"', FORMAT_CHARACTER]]),
  ...[['a zero width joiner', '\u200d'], ['a zero width non-joiner', '\u200c'], ['a braille blank', '\u2800'], ['a filler letter', '\u3164'],
    ['a leading filler', '\u115f'], ['a vowel filler', '\u1160'], ['a halfwidth filler', '\uffa0'], ['fillers, joiners and spaces', ' \u200d\u3164\u2800 ']].map(([what, blank]) =>
    changed(`a label that is only ${what}`, (pkg) => put(pkg, `${FIELDS}.0.label`, blank), [[`${FIELDS}.0.label`, 'This cannot be blank.']])),
  changed('a formula of spaces', (pkg) => put(pkg, `${FIELDS}.3.formula`, '  \t'), [[`${FIELDS}.3.formula`, 'This cannot be blank.']]),
  changed('a target of spaces', (pkg) => put(pkg, `${FIELDS}.0.roll.target`, ' '), [[`${FIELDS}.0.roll.target`, 'This cannot be blank.']]),
  changed('a formula maximum of spaces', (pkg) => put(pkg, 'sheet.sections.3.max.formula', '\n'), [['sheet.sections.3.max.formula', 'This cannot be blank.']]),
  changed('a key holding a direction mark', (pkg) => put(pkg, 'presets.1.data.a\u202eb', 1), [
    ['presets.1.data."a?b"', FORMAT_CHARACTER],
  ]),
  ...[['next line', '\u0085'], ['a control sequence introducer', '\u009b'], ['the first of the second control range', '\u0080'], ['delete', '\u007f']].map(([what, mark]) =>
    changed(`text holding ${what}`, (pkg) => put(pkg, 'description', `A small${mark} game`), [['description', CONTROL]])),
  changed('an abbreviation of 5 symbols outside the first plane', (pkg) => put(pkg, 'table.conditions.0.abbreviation', '\u{1f525}'.repeat(5)), [
    ['table.conditions.0.abbreviation', 'This can be at most 4 characters long.'],
  ]),
  changed('a label of 201 symbols outside the first plane', (pkg) => put(pkg, `${FIELDS}.0.label`, '\u{1f525}'.repeat(201)), [
    [`${FIELDS}.0.label`, 'This can be at most 200 characters long.'],
  ]),
  changed('a condition name of 31 symbols outside the first plane', (pkg) => put(pkg, 'table.conditions.0.name', '\u{1f525}'.repeat(31)), [
    ['table.conditions.0.name', 'This can be at most 60 characters long, counting a symbol outside the common ranges, such as an emoji, as two.'],
  ]),
  changed('a reference of 201 characters', (pkg) => put(pkg, 'sheet.nameField', 'n'.repeat(201)), [
    ['sheet.nameField', 'This can be at most 200 characters long.'],
  ]),
  changed('a preset description of 1,001 characters', (pkg) => put(pkg, 'presets.1.description', 'x'.repeat(1001)), [
    ['presets.1.description', 'This can be at most 1,000 characters long.'],
  ]),
  changed('a roll label of 201 characters', (pkg) => put(pkg, `${FIELDS}.3.roll.label`, 'x'.repeat(201)), [
    [`${FIELDS}.3.roll.label`, 'This can be at most 200 characters long.'],
  ]),
  changed('a roll label of spaces', (pkg) => put(pkg, `${FIELDS}.3.roll.label`, '  '), [[`${FIELDS}.3.roll.label`, 'This cannot be blank.']]),
  changed('an empty formula', (pkg) => put(pkg, `${FIELDS}.3.formula`, ''), [[`${FIELDS}.3.formula`, 'This cannot be empty.']]),
  changed('an empty target', (pkg) => put(pkg, `${FIELDS}.0.roll.target`, ''), [[`${FIELDS}.0.roll.target`, 'This cannot be empty.']]),
  changed('an empty dice text', (pkg) => put(pkg, `${FIELDS}.0.roll.dice`, ''), [[`${FIELDS}.0.roll.dice`, 'This cannot be empty.']]),
  changed('a negative fixed maximum', (pkg) => put(pkg, 'sheet.sections.2.fields.0.max', -1), [
    ['sheet.sections.2.fields.0.max', 'This can be no less than 0.'],
  ]),

  // ── What one part says of another ──────────────────────────────────────
  changed('a column with the id of a field', (pkg) => put(pkg, `${TOOLS}.columns.1.id`, 'grit'), [
    [`${TOOLS}.columns.1.id`, 'The id "grit" is already used at sheet.sections.1.fields.0.id.'],
  ]),
  changed('a column with the id of its own table', (pkg) => put(pkg, `${TOOLS}.columns.1.id`, 'tools'), [
    [`${TOOLS}.columns.1.id`, 'The id "tools" is already used at sheet.sections.5.id.'],
  ]),
  changed('a column with the id of a lookup', (pkg) => put(pkg, `${TRADES}.columns.2.id`, 'strain_table'), [
    [`${TRADES}.columns.2.id`, 'The id "strain_table" is already used at lookups.strain_table.'],
  ]),
  changed('hit points for the GM only', (pkg) => put(pkg, 'sheet.sections.3.gmOnly', true), [
    ['table.hitPoints', 'This names a part that is for the GM only.'],
  ]),
  changed('initiative from a field for the GM only', (pkg) => {
    put(pkg, `${FIELDS}.4.gmOnly`, true);
    put(pkg, 'table.initiative', { kind: 'field', field: 'knack_tens' });
  }, [['table.initiative.field', 'This names a part that is for the GM only.']]),
  changed('initiative rolled from a field for the GM only', (pkg) => put(pkg, `${FIELDS}.4.gmOnly`, true), [
    ['table.initiative.expression', '{knack_tens} reads a part that is for the GM only, in a roll that is not.'],
  ]),
  changed('a roll reading a field for the GM only', (pkg) => {
    put(pkg, 'sheet.sections.2.fields.2.gmOnly', true);
    put(pkg, `${FIELDS}.5.roll.dice`, '1d6 + {luck}');
  }, [[`${FIELDS}.5.roll.dice`, '{luck} reads a part that is for the GM only, in a roll that is not.']]),
  changed('a roll reading a resource for the GM only', (pkg) => {
    put(pkg, 'sheet.sections.2.fields.0.gmOnly', true);
    put(pkg, `${FIELDS}.5.roll.dice`, '1d6 + {strain.current}');
  }, [[`${FIELDS}.5.roll.dice`, '{strain.current} reads a part that is for the GM only, in a roll that is not.']]),
  changed('a row roll reading a field for the GM only', (pkg) => {
    put(pkg, 'sheet.sections.2.fields.2.gmOnly', true);
    put(pkg, `${TOOLS}.rowRoll.dice`, '1d6 + {edge} + {luck}');
  }, [[`${TOOLS}.rowRoll.dice`, '{luck} reads a part that is for the GM only, in a roll that is not.']]),
  changed('a placeholder for the maximum of a resource with none', (pkg) => {
    drop(pkg, 'sheet.sections.2.fields.0.max');
    put(pkg, `${FIELDS}.5.roll.dice`, '1d6 + {strain.maximum}');
  }, [[`${FIELDS}.5.roll.dice`, '{strain.maximum} names no number or computed field and no part of a resource.']]),
  ...([['min', 0.5], ['max', 98.5], ['default', 5.5]] as const).map(([key, value]) => changed(`a whole-number field with a fraction for ${key}`, (pkg) => {
    put(pkg, 'sheet.sections.2.fields.2.default', 5);
    put(pkg, `sheet.sections.2.fields.2.${key}`, value);
  }, [[`sheet.sections.2.fields.2.${key}`, 'This must be a whole number, since integer is true.']])),
  changed('a whole-number column with a fraction', (pkg) => put(pkg, `${TOOLS}.columns.2.max`, 20.5), [
    [`${TOOLS}.columns.2.max`, 'This must be a whole number, since integer is true.'],
  ]),
  changed('two conditions of one name', (pkg) => push(pkg, 'table.conditions', { name: 'SOAKED', abbreviation: 'S2' }), [
    ['table.conditions.3.name', 'An earlier condition has this name.'],
  ]),
  changed('dangling nameField', (pkg) => put(pkg, 'sheet.nameField', 'title'), [['sheet.nameField', 'This names no text field of the sheet.']]),
  changed('nameField names a number', (pkg) => put(pkg, 'sheet.nameField', 'grit'), [['sheet.nameField', 'This names no text field of the sheet.']]),
  changed('nameField for the GM only', (pkg) => put(pkg, 'sheet.sections.0.fields.0.gmOnly', true), [
    ['sheet.nameField', 'The name field cannot be for the GM only.'],
  ]),
  changed('dangling hit points', (pkg) => put(pkg, 'table.hitPoints', 'health'), [['table.hitPoints', 'This names no resource of the sheet.']]),
  changed('hit points name a number', (pkg) => put(pkg, 'table.hitPoints', 'luck'), [['table.hitPoints', 'This names no resource of the sheet.']]),
  changed('dangling initiative field', (pkg) => put(pkg, 'table.initiative', { kind: 'field', field: 'speed' }), [
    ['table.initiative.field', 'This names no number or computed field of the sheet.'],
  ]),
  changed('initiative field names a text', (pkg) => put(pkg, 'table.initiative', { kind: 'field', field: 'motto' }), [
    ['table.initiative.field', 'This names no number or computed field of the sheet.'],
  ]),
  changed('dangling placeholder in a field roll', (pkg) => put(pkg, `${FIELDS}.5.roll.dice`, '1d6 + {heft}'), [
    [`${FIELDS}.5.roll.dice`, '{heft} names no number or computed field and no part of a resource.'],
  ]),
  changed('dangling placeholder in initiative', (pkg) => put(pkg, 'table.initiative.expression', '1d10 + {speed}'), [
    ['table.initiative.expression', '{speed} names no number or computed field and no part of a resource.'],
  ]),
  changed('dangling placeholder in a row roll', (pkg) => put(pkg, `${TOOLS}.rowRoll.dice`, '1d6 + {sharpness}'), [
    [`${TOOLS}.rowRoll.dice`, '{sharpness} names no number column of this table, no number or computed field and no part of a resource.'],
  ]),
  changed('placeholder names a text field', (pkg) => put(pkg, `${FIELDS}.5.roll.dice`, '1d6 + {motto}'), [
    [`${FIELDS}.5.roll.dice`, '{motto} names no number or computed field and no part of a resource.'],
  ]),
  changed('placeholder names a text column', (pkg) => put(pkg, `${TOOLS}.rowRoll.dice`, '1d6 + {tool}'), [
    [`${TOOLS}.rowRoll.dice`, '{tool} names no number column of this table, no number or computed field and no part of a resource.'],
  ]),
  changed('placeholder names a whole resource', (pkg) => put(pkg, `${FIELDS}.5.roll.dice`, '1d6 + {strain}'), [
    [`${FIELDS}.5.roll.dice`, '{strain} names no number or computed field and no part of a resource.'],
  ]),
  changed('placeholder names a part no resource has', (pkg) => put(pkg, `${FIELDS}.5.roll.dice`, '1d6 + {strain.temporary}'), [
    [`${FIELDS}.5.roll.dice`, '{strain.temporary} names no number or computed field and no part of a resource.'],
  ]),
  changed('placeholder that is no id', (pkg) => put(pkg, `${FIELDS}.5.roll.dice`, '1d6 + {Grit * 2}'), [
    [`${FIELDS}.5.roll.dice`, 'A placeholder is an id in braces, such as {grit}, or a part of a resource, such as {stamina.current}.'],
  ]),
  changed('placeholder touching a number', (pkg) => put(pkg, `${FIELDS}.5.roll.dice`, '1d6 + 1{haul}'), [
    [`${FIELDS}.5.roll.dice`, 'A placeholder stands for a whole number, with an operator or nothing on each side.'],
  ]),
  changed('placeholder as a die size', (pkg) => put(pkg, `${FIELDS}.5.roll.dice`, '1d{haul}'), [
    [`${FIELDS}.5.roll.dice`, 'A placeholder stands for a whole number, with an operator or nothing on each side.'],
  ]),
  changed('two placeholders touching', (pkg) => put(pkg, `${FIELDS}.5.roll.dice`, '1d6 + {haul}{haul}'), [
    [`${FIELDS}.5.roll.dice`, 'A placeholder stands for a whole number, with an operator or nothing on each side.'],
  ]),
  changed('dice the roller refuses: half an expression', (pkg) => put(pkg, `${FIELDS}.5.roll.dice`, '1d6 +'), [
    [`${FIELDS}.5.roll.dice`, 'The dice roller does not take this roll, with 0 in place of each placeholder.'],
  ]),
  changed('dice the roller refuses: too many dice', (pkg) => put(pkg, 'table.initiative.expression', '101d6 + {knack_tens}'), [
    ['table.initiative.expression', 'The dice roller does not take this roll, with 0 in place of each placeholder.'],
  ]),
  changed('dice the roller refuses: a comparison', (pkg) => put(pkg, `${TRADES}.rowRoll.dice`, '1d100 <= {value}'), [
    [`${TRADES}.rowRoll.dice`, 'The dice roller does not take this roll, with 0 in place of each placeholder.'],
  ]),
  changed('dice the roller refuses: a stray brace', (pkg) => put(pkg, `${FIELDS}.5.roll.dice`, '1d6 + {haul'), [
    [`${FIELDS}.5.roll.dice`, 'The dice roller does not take this roll, with 0 in place of each placeholder.'],
  ]),
  changed('dice that would echo into the reason', (pkg) => put(pkg, `${FIELDS}.5.roll.dice`, '1d6 + <b>visit evil.example</b>'), [
    [`${FIELDS}.5.roll.dice`, 'The dice roller does not take this roll, with 0 in place of each placeholder.'],
  ]),
  ...['adv', 'dis + {haul}', '1d6 + ADV', '1d6+Dis'].map((dice) => changed(`dice with a roll mode: ${dice}`, (pkg) => put(pkg, `${FIELDS}.5.roll.dice`, dice), [
    [`${FIELDS}.5.roll.dice`, 'A roll in a package cannot use adv or dis: dice.advantage says whether the game rolls twice.'],
  ])),
  changed('dice that could divide by zero', (pkg) => put(pkg, `${FIELDS}.5.roll.dice`, '1d6 / {haul}'), [
    [`${FIELDS}.5.roll.dice`, 'The dice roller does not take this roll, with 0 in place of each placeholder.'],
  ]),
  changed('select with no options', (pkg) => put(pkg, 'sheet.sections.0.fields.1.options', []), [
    ['sheet.sections.0.fields.1.options', 'This list needs at least 1 entry.'],
  ]),
  changed('select with no options key', (pkg) => drop(pkg, 'sheet.sections.0.fields.1.options'), [
    ['sheet.sections.0.fields.1.options', 'This key is missing.'],
  ]),
  changed('select column with no options', (pkg) => put(pkg, `${TOOLS}.columns.1.options`, []), [
    [`${TOOLS}.columns.1.options`, 'This list needs at least 1 entry.'],
  ]),
  changed('select with an option id twice', (pkg) => put(pkg, 'sheet.sections.0.fields.1.options.2.id', 'shipwright'), [
    ['sheet.sections.0.fields.1.options.2.id', 'The id "shipwright" is already used at sheet.sections.0.fields.1.options.0.id.'],
  ]),
  changed('select column with an option id twice', (pkg) => put(pkg, `${TOOLS}.columns.1.options.1.id`, 'worn'), [
    [`${TOOLS}.columns.1.options.1.id`, `The id "worn" is already used at ${TOOLS}.columns.1.options.0.id.`],
  ]),
  changed('an option that is a bare text', (pkg) => put(pkg, 'sheet.sections.0.fields.1.options.0', 'Shipwright'), [
    ['sheet.sections.0.fields.1.options.0', 'This must be an object.'],
  ]),
  changed('an option with a bad id', (pkg) => put(pkg, 'sheet.sections.0.fields.1.options.0.id', 'Ship Wright'), [
    ['sheet.sections.0.fields.1.options.0.id', BAD_ID],
  ]),
  changed('group with no fields', (pkg) => put(pkg, 'sheet.sections.0.fields', []), [
    ['sheet.sections.0.fields', 'This list needs at least 1 entry.'],
    // The name field went with them, but that is only looked for once the shape is right.
  ]),
  changed('sheet with no sections', (pkg) => put(pkg, 'sheet.sections', []), [['sheet.sections', 'This list needs at least 1 entry.']]),
  changed('table with no columns', (pkg) => put(pkg, `${TOOLS}.columns`, []), [[`${TOOLS}.columns`, 'This list needs at least 1 entry.']]),
  changed('fixed table with no rows', (pkg) => put(pkg, `${TRADES}.fixedRows`, []), [
    [`${TRADES}.fixedRows`, 'A table with fixed rows lists at least one row in fixedRows.'],
  ]),
  changed('fixed table with no fixedRows', (pkg) => drop(pkg, `${TRADES}.fixedRows`), [
    [`${TRADES}.fixedRows`, 'A table with fixed rows lists at least one row in fixedRows.'],
  ]),
  changed('fixed table with no label column', (pkg) => {
    drop(pkg, `${TRADES}.columns.0`);
    for (let row = 0; row < 5; row++) put(pkg, `${TRADES}.fixedRows.${row}.labels`, {});
  }, [[`${TRADES}.columns`, 'A table with fixed rows needs a label column to name them.']]),
  changed('fixed row with a label for no column', (pkg) => put(pkg, `${TRADES}.fixedRows.2.labels.barter`, 'Barter'), [
    [`${TRADES}.fixedRows.2.labels.barter`, 'This names no label column of the table.'],
  ]),
  changed('fixed row with a label for a column that is no label column', (pkg) => put(pkg, `${TRADES}.fixedRows.2.labels.value`, '50'), [
    [`${TRADES}.fixedRows.2.labels.value`, 'This names no label column of the table.'],
  ]),
  changed('fixed row with no label', (pkg) => put(pkg, `${TRADES}.fixedRows.2.labels`, {}), [
    [`${TRADES}.fixedRows.2.labels`, 'This row has no label for the column "trade".'],
  ]),
  changed('fixed row with labels as a list', (pkg) => put(pkg, `${TRADES}.fixedRows.2.labels`, ['Haggle']), [
    [`${TRADES}.fixedRows.2.labels`, 'This must be an object.'],
  ]),
  changed('fixed row with 51 labels', (pkg) => put(pkg, `${TRADES}.fixedRows.0.labels`, Object.fromEntries(times(51, (i) => [`column_${i}`, 'Label']))), [
    [`${TRADES}.fixedRows.0.labels`, 'A row can have at most 50 labels.'],
  ]),
  changed('free table with fixedRows', (pkg) => put(pkg, `${TOOLS}.fixedRows`, [{ id: 'adze', labels: {} }]), [
    [`${TOOLS}.fixedRows`, 'A table with free rows has no fixedRows.'],
  ]),
  changed('free table with a label column', (pkg) => put(pkg, `${TOOLS}.columns.0.type`, 'label'), [
    [`${TOOLS}.columns.0.type`, 'A label column belongs to a table with fixed rows.'],
  ]),
  changed('max below min', (pkg) => put(pkg, `${FIELDS}.0.max`, 0), [
    [`${FIELDS}.0.max`, 'This is less than min.'],
    [`${FIELDS}.0.default`, 'This is outside min and max.'],
  ]),
  changed('default outside min and max', (pkg) => put(pkg, `${FIELDS}.0.default`, 100), [[`${FIELDS}.0.default`, 'This is outside min and max.']]),
  changed('column max below min', (pkg) => put(pkg, `${TOOLS}.columns.2.min`, 21), [[`${TOOLS}.columns.2.max`, 'This is less than min.']]),
  changed('lookup row upside down', (pkg) => put(pkg, 'lookups.strain_table.1', [7, 4, 'Tired']), [
    ['lookups.strain_table.1', 'This row\'s lowest number is above its highest.'],
  ]),
  changed('two presets of one name', (pkg) => put(pkg, 'presets.1.name', 'blank'), [['presets.1.name', 'An earlier preset has this name.']]),
];
