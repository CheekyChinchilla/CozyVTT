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
import { writePackageDefaults } from '../../defaults';
import type { SystemPackage } from '../../schema';
import { PACKAGE_MAX_BYTES } from '../../../game-systems/sheetLimits';
import { SUPPORTED_GAME_SYSTEMS } from '../../../../game-systems';
import { LEGACY_GAME_SYSTEMS } from '../../../../legacy/gameSystemAliases';
import { RETIRED_GAME_SYSTEM } from '../../../../legacy/retiredGameSystem';

export interface RefusedCase {
  name: string;
  bytes: Buffer;
  issues: PackageIssue[];
  /** Refused only for how its text is written: a key written twice, which the file once parsed no longer shows. */
  textOnly?: true;
}

type JsonObject = { [key: string]: JsonValue };

/** A copy of the example package to change. */
export function exampleCopy(): JsonObject {
  return JSON.parse(JSON.stringify(example)) as JsonObject;
}

/** A copy of the example package as the reader gives it: the file with the defaults it leaves out written in. */
export function exampleAsRead(): JsonObject {
  const copy = exampleCopy();
  writePackageDefaults(copy as unknown as SystemPackage, 'file');
  return copy;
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

const REPEATED_KEY = 'This key is written more than once in its object.';

/** The example as its text, with `change` made to the text: for what no parsed value can hold, such as a key written twice. */
function written(name: string, change: (text: string) => string, issues: [string, string][]): RefusedCase {
  const before = JSON.stringify(exampleCopy());
  const after = change(before);
  if (after === before) throw new Error(`"${name}" changes nothing of the example`);
  const refused = raw(name, Buffer.from(after, 'utf8'), issues);
  return issues.every(([, reason]) => reason === REPEATED_KEY) ? { ...refused, textOnly: true } : refused;
}

const times = <T>(count: number, make: (index: number) => T): T[] => Array.from({ length: count }, (_, index) => make(index));

/** `depth` objects, one inside the other. */
function nested(depth: number): JsonValue {
  let value: JsonValue = 1;
  for (let i = 0; i < depth; i++) value = { a: value };
  return value;
}

const BACKSLASH_KEY = 'A key cannot hold a backslash.';
const FORBIDDEN_KEY = 'A key cannot be named __proto__, constructor or prototype.';
const UNKNOWN_KEY = 'The format has no key of this name.';
const BAD_ID = 'An id holds up to 40 lowercase letters, digits and underscores, and starts with a letter.';
const BAD_PACKAGE_ID = 'A package id holds 3 to 40 lowercase letters, digits and hyphens, and starts with a letter or digit.';
const BUILT_IN_ID = 'That id belongs to a game system CozyVTT has built in.';
const RESERVED_ID = 'CozyVTT keeps that id for its own use.';
const FORMAT_CHARACTER = 'Text cannot hold invisible format characters, such as marks that change the direction of text, or invisible line breaks.';
const CONTROL = 'Text cannot hold control characters, apart from line breaks and tabs.';
const NO_PART = 'The sheet has no part with this id.';
const GM_ONLY_PART = 'A starting sheet cannot set a part that is for the GM only.';
const LOST = 'A sheet does not store this, so it would be lost when the sheet is saved.';
const PRESET = 'presets.1.data';
const WORD_ID = 'A formula reads and, or and not as words of its own, so no section, field, column, fixed row or lookup can have one as its id.';
const TEXT_IN_DICE = (id: string) => `{${id}} is a computed field that can come to text, and a roll needs a number.`;
/** Where a placeholder may stand in a dice text. */
const PLACED = 'A placeholder stands for a whole number: it has an operator or nothing on each side, or stands beside the d of a dice term.';
/** A dice text the dice roller refuses, asked with the numbers the reader asks it with. */
const NOT_ROLLED = 'The dice roller does not take this roll with each number of dice at 0 or at 1, each die size at 1 and every other placeholder at 0.';
/** Where a zeroPool may be written, and what it may not hold. */
const ZERO_POOL_BELONGS = 'zeroPool belongs to a roll whose every dice term takes its number of dice from the sheet, as {rating}d6 does.';
const ZERO_POOL_BESIDE_D = 'A zeroPool cannot have a placeholder beside a d.';
const BOOLEAN_IN_DICE = (id: string) => `{${id}} is a computed field that can only come to true or false, and a roll needs a number.`;
const COLUMN_TEXT_IN_DICE = (id: string) => `{${id}} is a computed column that can come to text, and a roll needs a number.`;
const COLUMN_BOOLEAN_IN_DICE = (id: string) => `{${id}} is a computed column that can only come to true or false, and a roll needs a number.`;
const CELL = (reference: string) => `"${reference}" names no number or checkbox cell of a table with fixed rows.`;

/** A column worked out by `formula`. */
const worked = (id: string, formula: string): JsonValue => ({ id, label: 'Worked', type: 'computed', formula });

/** Adds to the sheet a table with a target for its rows: one formula. */
const oneTableTarget = (pkg: JsonObject): void => push(pkg, 'sheet.sections', {
  id: 'target_table', type: 'table', title: 'More', rows: 'free', columns: [{ id: 'value', label: 'Value', type: 'number' }], rowRoll: { dice: '1d6', target: 'value' },
});

const FIELDS = 'sheet.sections.1.fields';
const TRADES = 'sheet.sections.4';
const TOOLS = 'sheet.sections.5';
const CREATURE_FIELDS = 'creatures.sections.0.fields';
const CREATURE_TABLE = 'creatures.sections.1';
const CREATURE_FIELD_TYPE = 'A creature\'s field must be one of: text, number, boolean, select, computed.';
const CREATURE_HIT_POINTS = 'A creature\'s maximum hit points are a whole number from 1 to 99,999, or an object holding a formula.';

/** The roll at `at` made a pool, its number of dice taken from the sheet, with `zeroPool` beside it. */
function pooled(pkg: JsonObject, at: string, zeroPool: JsonValue, dice = '{grit}d6kh1'): void {
  put(pkg, `${at}.dice`, dice);
  put(pkg, `${at}.zeroPool`, zeroPool);
}

/** The table at `table` with `rolls` as its rowRolls, in place of its rowRoll. */
function listed(pkg: JsonObject, table: string, rolls: JsonValue[]): void {
  drop(pkg, `${table}.rowRoll`);
  put(pkg, `${table}.rowRolls`, rolls);
}

const BOTH_ROW_ROLLS = 'A table has rowRoll or rowRolls, one of the two.';
const SAME_ROLL_LABEL = 'An earlier roll of this table has this label.';
const STRIKE = { dice: '1d6 + {edge}', label: 'Strike' };

/** Why a number that goes back after a roll is refused, where 0 is outside its bounds and it has no default to go back to. */
const RESET_OUTSIDE = 'This number goes back to 0 after a roll, which is outside its min and max, so it needs a default.';

/** Each built-in system's value, and each older value of one, in three letter cases. */
const builtInIds: RefusedCase[] = [...SUPPORTED_GAME_SYSTEMS, ...Object.keys(LEGACY_GAME_SYSTEMS), RETIRED_GAME_SYSTEM].flatMap((value, index) => [
  changed(`id equal to built-in value ${index}, as stored`, (pkg) => put(pkg, 'id', value), [['id', BUILT_IN_ID]]),
  changed(`id equal to built-in value ${index}, in lower case`, (pkg) => put(pkg, 'id', value.toLowerCase()), [['id', BUILT_IN_ID]]),
  changed(`id equal to built-in value ${index}, in lower case with hyphens`, (pkg) => put(pkg, 'id', value.toLowerCase().replace(/_/g, '-')), [['id', BUILT_IN_ID]]),
  changed(`id equal to built-in value ${index}, in lower case with nothing between its words`, (pkg) => put(pkg, 'id', value.toLowerCase().replace(/_/g, '')), [['id', BUILT_IN_ID]]),
  changed(`id equal to built-in value ${index}, with its words run together and a hyphen and an underscore elsewhere`, (pkg) => put(pkg, 'id', value.toLowerCase().replace(/_/g, '').replace(/^(.)(.)/, '$1-$2_')), [['id', BUILT_IN_ID]]),
]);

/** Ids the app would take for something else: no system, a Flexible sheet, a route of its own, a value JSON or a form writes, a name every object answers to. */
const misreadIds: RefusedCase[] = ['null', 'undefined', 'none', 'flexible', 'preview', 'true', 'false', 'constructor', 'prototype'].map((value) =>
  changed(`id the app would misread: ${value}`, (pkg) => put(pkg, 'id', value), [['id', RESERVED_ID]]));

export const REFUSED: RefusedCase[] = [
  // ── The file itself ────────────────────────────────────────────────────
  raw('too large', Buffer.concat([bytesOf(exampleCopy()), Buffer.alloc(PACKAGE_MAX_BYTES, 0x20)]), [
    ['', 'The file is larger than 1 MB, the most a package can be.'],
  ]),
  raw('not UTF-8', file('not-utf8.bin'), [['', 'The file is not UTF-8 text.']]),
  changed('too deep', (pkg) => put(pkg, 'presets.1.data.deep', nested(29)), [
    ['', 'The file nests more than 32 levels deep, far deeper than a package needs.'],
  ]),
  raw('not JSON', file('not-json.json'), [['', 'The file is not readable JSON: it ends on line 1 at column 43 before it is complete.']]),
  raw('empty', Buffer.alloc(0), [['', 'The file is empty.']]),
  raw('a list', Buffer.from('[1, 2]'), [['', 'A package is one JSON object.']]),
  raw('a text', Buffer.from('"package"'), [['', 'A package is one JSON object.']]),
  // ── A key written twice in one object ──────────────────────────────────
  written('a key written twice at the top', (text) => text.replace('"version":"1.0.0"', '"version":"1.0.0","version":"2.0.0"'), [
    ['version', REPEATED_KEY],
  ]),
  written('a key written twice with one value', (text) => text.replace('"tint":"blue"', '"tint":"blue","tint":"blue"'), [['tint', REPEATED_KEY]]),
  written('a key written twice with other keys between, and spaces', (text) => text.replace(/\}$/, ' ,\n\t"id" : "another-id" }'), [
    ['id', REPEATED_KEY],
  ]),
  written('a key written twice in an object inside a list', (text) => text.replace(
    '{"id":"name","label":"Name","type":"text"}', '{"id":"name","label":"Name","label":"Other","type":"text"}',
  ), [['sheet.sections.0.fields.0.label', REPEATED_KEY]]),
  written('a key written the second time with an escape', (text) => text.replace('"version":"1.0.0"', '"version":"1.0.0","\\u0076ersi\\u006Fn":"2.0.0"'), [
    ['version', REPEATED_KEY],
  ]),
  written('a key of the file\'s own written twice', (text) => text.replace('"grit":40', '"grit":40,"grit":41'), [['presets.1.data.grit', REPEATED_KEY]]),
  written('a key that is no name written twice', (text) => text.replace('"grit":40', '"grit":40,"Bad key!":1,"Bad key!":2'), [
    ['presets.1.data."Bad key?"', REPEATED_KEY],
  ]),
  written('a symbol as a key, written plainly and as its two escapes', (text) => text.replace('"grit":40', '"grit":40,"\\ud83d\\udd25":1,"\u{1f525}":2'), [
    ['presets.1.data."??"', REPEATED_KEY],
  ]),
  written('a key written twice that no file may have at all', (text) => text.replace('"grit":40', '"grit":40,"__proto__":1,"__proto__":2'), [
    ['presets.1.data.__proto__', REPEATED_KEY],
  ]),
  written('three keys written more than once, one of them three times', (text) => text
    .replace('"grit":40', '"grit":40,"grit":41,"grit":42')
    .replace('"tint":"blue"', '"tint":"blue","tint":"red"')
    .replace('"version":"1.0.0"', '"version":"1.0.0","version":"1.0.0"'), [
    ['version', REPEATED_KEY],
    ['tint', REPEATED_KEY],
    ['presets.1.data.grit', REPEATED_KEY],
  ]),
  written('a key written twice in a file with more wrong', (text) => text.replace('"tint":"blue"', '"tint":"mauve","tint":"blue","colour":1'), [
    ['tint', REPEATED_KEY],
  ]),
  written('a key written twice in text that is not JSON', (text) => text.replace('"tint":"blue"', '"tint":"blue","tint":"blue",'), [
    // The second of two commas, on the one line the example is written on here.
    ['', `The file is not readable JSON. The first mistake is on line 1 at column ${JSON.stringify(exampleCopy()).indexOf('"tint":"blue"') + 29}: ...t":"blue","tint":"blue",,"dice":{"check"...`],
  ]),
  written('a key written twice in an object with too many keys', (text) => text.replace(
    '"lookups":{', `"lookups":{${times(1101, (i) => `"k${i}":[]`).join(',')},"k0":[],`,
  ), [['lookups.k0', REPEATED_KEY]]),
  written('a key written twice past the most keys an object may have, which is refused for its keys', (text) => text.replace(
    '"lookups":{', `"lookups":{${times(1101, (i) => `"k${i}":[]`).join(',')},"k1100":[],`,
  ), [['lookups', 'No object in a package holds more than 1,100 keys.']]),
  raw('forbidden key at the top', file('forbidden-key-top.json'), [['__proto__', FORBIDDEN_KEY]]),
  raw('forbidden key nested', file('forbidden-key-nested.json'), [
    ['presets.0.data.a.constructor', FORBIDDEN_KEY],
    ['presets.0.data.a.constructor.prototype', FORBIDDEN_KEY],
  ]),
  changed('a backslash in a key', (pkg) => put(pkg, 'presets.1.data.a\\b', 1), [['presets.1.data."a?b"', BACKSLASH_KEY]]),
  changed('a key that is one backslash, beside keys the format has', (pkg) => put(pkg, 'licence.\\', 1), [['licence."?"', BACKSLASH_KEY]]),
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
  changed('a key with a quote and a backslash', (pkg) => { (pkg.lookups as JsonObject)['a"b\\c'] = [[0, 1, 1]]; }, [['lookups."a?b?c"', BACKSLASH_KEY]]),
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
  changed('an unknown column type', (pkg) => put(pkg, `${TOOLS}.columns.0.type`, 'image'), [
    [`${TOOLS}.columns.0.type`, 'This must be one of: label, text, number, boolean, select, computed.'],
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
    ['sheet.sections.3.max', 'A maximum is a whole number from 0 up, or an object holding a formula.'],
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
    push(pkg, 'sheet.sections.2.fields', ...times(483, (i) => ({ id: `yet_more_${i}`, label: 'More', type: 'text' })));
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
    // The example has 18 fields in its groups and 13 formulas, and its creatures, taken away here, 5 more. 982 fields
    // with a formula and a target each fill the fields and bring the formulas to 1,977; 24 tables with a target for their rows make 2,001.
    drop(pkg, 'creatures');
    push(pkg, FIELDS, ...times(982, (i) => ({ id: `more_${i}`, label: 'More', type: 'computed', formula: '1', roll: { dice: '1d6', target: '1' } })));
    push(pkg, 'sheet.sections', ...times(24, (i) => ({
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
  ...misreadIds,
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
  changed('a fixed maximum with a fraction', (pkg) => put(pkg, 'sheet.sections.2.fields.0.max', 9.5), [
    ['sheet.sections.2.fields.0.max', 'A maximum is a whole number from 0 up, or an object holding a formula.'],
  ]),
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
  ...([['min', 0.5], ['max', 98.5], ['default', 5.5]] as const).map(([key, value]) => changed(`a whole-number field with a fraction for ${key}`, (pkg) => {
    put(pkg, 'sheet.sections.2.fields.2.default', 5);
    put(pkg, `sheet.sections.2.fields.2.${key}`, value);
  }, [[`sheet.sections.2.fields.2.${key}`, 'This must be a whole number, since integer is not false.']])),
  changed('a whole-number column with a fraction', (pkg) => put(pkg, `${TOOLS}.columns.2.max`, 20.5), [
    [`${TOOLS}.columns.2.max`, 'This must be a whole number, since integer is not false.'],
  ]),
  changed('two conditions of one name', (pkg) => push(pkg, 'table.conditions', { name: 'SOAKED', abbreviation: 'S2' }), [
    ['table.conditions.3.name', 'An earlier condition has this name.'],
  ]),
  changed('two conditions of one name but for the kind of apostrophe', (pkg) => {
    push(pkg, 'table.conditions', { name: "Tide's Grip", abbreviation: 'TG' });
    push(pkg, 'table.conditions', { name: 'Tide\u2019s grip', abbreviation: 'T2' });
  }, [
    ['table.conditions.4.name', 'An earlier condition has this name.'],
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
    [`${FIELDS}.5.roll.dice`, PLACED],
  ]),
  ...[
    '{grit}{haul}d6', '2{grit}d6', '{grit}2d6', '1d6{grit}', '4d6kh{grit}', '{grit}dl1', '{grit}d{haul}kh1', 'd{grit}d6', '1d{haul}6',
  ].map((dice) => changed(`placeholder beside d with more against it: ${dice}`, (pkg) => put(pkg, `${FIELDS}.5.roll.dice`, dice), [
    [`${FIELDS}.5.roll.dice`, PLACED],
  ])),
  changed('a number of dice from the sheet that could divide by zero', (pkg) => put(pkg, `${FIELDS}.5.roll.dice`, '1d20 / {grit}d6'), [
    [`${FIELDS}.5.roll.dice`, NOT_ROLLED],
  ]),
  changed('a list of faces written as a range', (pkg) => put(pkg, `${FIELDS}.5.roll.dice`, '{grit}d10=8-10'), [
    [`${FIELDS}.5.roll.dice`, NOT_ROLLED],
  ]),
  changed('a number of dice from the sheet past what the roller takes at 1', (pkg) => put(pkg, 'table.initiative.expression', '100d6 + {knack}d6'), [
    ['table.initiative.expression', NOT_ROLLED],
  ]),
  changed('a number of dice read from a field for the GM only, in a roll that is not', (pkg) => {
    put(pkg, 'sheet.sections.2.fields.2.gmOnly', true);
    put(pkg, `${FIELDS}.5.roll.dice`, '{luck}d6');
  }, [[`${FIELDS}.5.roll.dice`, '{luck} reads a part that is for the GM only, in a roll that is not.']]),
  changed('a die size read from a field for the GM only, in a row roll that is not', (pkg) => {
    put(pkg, 'sheet.sections.2.fields.2.gmOnly', true);
    put(pkg, `${TOOLS}.rowRoll.dice`, '{edge}d{luck}');
  }, [[`${TOOLS}.rowRoll.dice`, '{luck} reads a part that is for the GM only, in a roll that is not.']]),
  changed('two placeholders touching', (pkg) => put(pkg, `${FIELDS}.5.roll.dice`, '1d6 + {haul}{haul}'), [
    [`${FIELDS}.5.roll.dice`, PLACED],
  ]),
  changed('dice the roller refuses: half an expression', (pkg) => put(pkg, `${FIELDS}.5.roll.dice`, '1d6 +'), [
    [`${FIELDS}.5.roll.dice`, NOT_ROLLED],
  ]),
  changed('dice the roller refuses: too many dice', (pkg) => put(pkg, 'table.initiative.expression', '101d6 + {knack_tens}'), [
    ['table.initiative.expression', NOT_ROLLED],
  ]),
  changed('dice the roller refuses: a comparison', (pkg) => put(pkg, `${TRADES}.rowRoll.dice`, '1d100 <= 50'), [
    [`${TRADES}.rowRoll.dice`, NOT_ROLLED],
  ]),
  ...[
    '1d100 <= {value}', '1d100<={value}', '6d6>={value}', '6d6={value}', '6d6 > {value}', '{value}>=6d6', '6d6>=-{value}', '1d%{value}',
    '5<={value}d6', '1d{value}>=3',
  ].map((dice) => changed(`placeholder beside a comparison or a percent sign: ${dice}`, (pkg) => put(pkg, `${TRADES}.rowRoll.dice`, dice), [
    [`${TRADES}.rowRoll.dice`, PLACED],
  ])),
  // A count of successes takes its number of dice from the sheet and
  // nothing else: no number it is held against, no face, no x2, and no die
  // size, whose placeholder always touches the count.
  ...[
    '6d6=2,{value}', '6d6={value},2', '6d6=6x{value}', '6d6={value}x2', '{value}x2', '{value}d6>={value}', '{value}d{value}>=5',
    '{value}d{value}=6', '6d6<={value} + 1', '6d6=2,-{value}', '6d6=6x-{value}', '{value} - x2', '6d6=-{value},2',
  ].map((dice) => changed(`placeholder inside a count of successes: ${dice}`, (pkg) => put(pkg, `${TRADES}.rowRoll.dice`, dice), [
    [`${TRADES}.rowRoll.dice`, PLACED],
  ])),
  ...['{value}d6kh3>=5', '1d20 / {value}d6>=5', '{value}d6>=7', '{value}d6=6,6', '{value}d6=6x3', '{value}d6 >= 5'].map((dice) => changed(
    `a count of successes the dice roller refuses: ${dice}`,
    (pkg) => put(pkg, `${TRADES}.rowRoll.dice`, dice),
    [[`${TRADES}.rowRoll.dice`, NOT_ROLLED]],
  )),
  changed('a zeroPool that counts successes with a placeholder inside the count', (pkg) => pooled(pkg, `${FIELDS}.5.roll`, '1d6>={grit}'), [
    [`${FIELDS}.5.roll.zeroPool`, PLACED],
  ]),
  changed('dice the roller refuses: a stray brace', (pkg) => put(pkg, `${FIELDS}.5.roll.dice`, '1d6 + {haul'), [
    [`${FIELDS}.5.roll.dice`, NOT_ROLLED],
  ]),
  changed('dice that would echo into the reason', (pkg) => put(pkg, `${FIELDS}.5.roll.dice`, '1d6 + <b>visit evil.example</b>'), [
    [`${FIELDS}.5.roll.dice`, NOT_ROLLED],
  ]),
  ...['adv', 'dis + {haul}', '1d6 + ADV', '1d6+Dis'].map((dice) => changed(`dice with a roll mode: ${dice}`, (pkg) => put(pkg, `${FIELDS}.5.roll.dice`, dice), [
    [`${FIELDS}.5.roll.dice`, 'A roll in a package cannot use adv or dis: dice.advantage says whether the game rolls twice.'],
  ])),
  changed('dice that could divide by zero', (pkg) => put(pkg, `${FIELDS}.5.roll.dice`, '1d6 / {haul}'), [
    [`${FIELDS}.5.roll.dice`, NOT_ROLLED],
  ]),

  // ── A number that goes back after a roll ───────────────────────────────
  ...[['later', 'a word'], [true, 'true'], ['', 'an empty text'], ['Reset', 'another letter case']].map(([value, what]) => changed(
    `afterRoll that is not "reset": ${String(what)}`,
    (pkg) => put(pkg, `${FIELDS}.0.afterRoll`, value),
    [[`${FIELDS}.0.afterRoll`, 'This must be one of: reset.']],
  )),
  ...([
    ['a computed field', `${FIELDS}.3`],
    ['a resource field', 'sheet.sections.2.fields.0'],
    ['a resource section', 'sheet.sections.3'],
    ['a table\'s number column', `${TRADES}.columns.1`],
    ['a table', TRADES],
    ['a roll', `${FIELDS}.0.roll`],
    ['a creature\'s computed field', `${CREATURE_FIELDS}.3`],
    ['a creature\'s table', CREATURE_TABLE],
    ['a creature\'s number column', `${CREATURE_TABLE}.columns.1`],
    ['a creature\'s text column', `${CREATURE_TABLE}.columns.0`],
    ['a creature\'s roll', `${CREATURE_FIELDS}.0.roll`],
    ['the creatures\' hit points', 'creatures.hitPoints'],
  ] as const).map(([what, where]) => changed(`afterRoll on ${what}`, (pkg) => put(pkg, `${where}.afterRoll`, 'reset'), [
    [`${where}.afterRoll`, UNKNOWN_KEY],
  ])),
  changed('afterRoll on a creature\'s text field', (pkg) => put(pkg, `${CREATURE_FIELDS}.2`, { id: 'nerve', label: 'Nerve', type: 'text', afterRoll: 'reset' }), [
    [`${CREATURE_FIELDS}.2.afterRoll`, UNKNOWN_KEY],
  ]),
  changed('afterRoll on a creature field that is a resource', (pkg) => put(pkg, `${CREATURE_FIELDS}.2`, { id: 'nerve', label: 'Nerve', type: 'resource', max: 5, afterRoll: 'reset' }), [
    [`${CREATURE_FIELDS}.2.type`, CREATURE_FIELD_TYPE],
  ]),
  ...[['later', 'a word'], [true, 'true'], ['Reset', 'another letter case']].map(([value, what]) => changed(
    `afterRoll on a creature's number field that is not "reset": ${String(what)}`,
    (pkg) => put(pkg, `${CREATURE_FIELDS}.0.afterRoll`, value),
    [[`${CREATURE_FIELDS}.0.afterRoll`, 'This must be one of: reset.']],
  )),
  changed('afterRoll on a creature\'s number field for the GM only', (pkg) => {
    put(pkg, `${CREATURE_FIELDS}.0.afterRoll`, 'reset');
    put(pkg, `${CREATURE_FIELDS}.0.gmOnly`, true);
  }, [[`${CREATURE_FIELDS}.0.gmOnly`, UNKNOWN_KEY]]),
  changed('afterRoll on a creature\'s number with no default whose lowest value is above 0', (pkg) => {
    drop(pkg, `${CREATURE_FIELDS}.2.default`);
    put(pkg, `${CREATURE_FIELDS}.2.afterRoll`, 'reset');
  }, [[`${CREATURE_FIELDS}.2.afterRoll`, RESET_OUTSIDE]]),
  changed('afterRoll on a creature\'s number with no default whose highest value is below 0', (pkg) => {
    drop(pkg, `${CREATURE_FIELDS}.2.default`);
    put(pkg, `${CREATURE_FIELDS}.2.min`, -10);
    put(pkg, `${CREATURE_FIELDS}.2.max`, -1);
    put(pkg, `${CREATURE_FIELDS}.2.afterRoll`, 'reset');
  }, [[`${CREATURE_FIELDS}.2.afterRoll`, RESET_OUTSIDE]]),
  changed('afterRoll on a creature\'s number with a default outside its bounds', (pkg) => {
    put(pkg, `${CREATURE_FIELDS}.2.default`, 0);
    put(pkg, `${CREATURE_FIELDS}.2.afterRoll`, 'reset');
  }, [[`${CREATURE_FIELDS}.2.default`, 'This is outside min and max.']]),
  changed('afterRoll on a number with no default whose lowest value is above 0', (pkg) => {
    put(pkg, 'sheet.sections.2.fields.2.min', 1);
    put(pkg, 'sheet.sections.2.fields.2.afterRoll', 'reset');
  }, [['sheet.sections.2.fields.2.afterRoll', RESET_OUTSIDE]]),
  changed('afterRoll on a number with no default whose highest value is below 0', (pkg) => {
    put(pkg, 'sheet.sections.2.fields.2.min', -10);
    put(pkg, 'sheet.sections.2.fields.2.max', -1);
    put(pkg, 'sheet.sections.2.fields.2.afterRoll', 'reset');
  }, [['sheet.sections.2.fields.2.afterRoll', RESET_OUTSIDE]]),

  // ── A pool with no dice ────────────────────────────────────────────────
  ...['1d6 + {haul}', '2d6 + {grit}d6', '{grit}d6 + d6', '1d{haul}', '{haul}', '6 - 1d20'].map((dice) => changed(
    `a zeroPool on dice that do not all take their number of dice from the sheet: ${dice}`,
    (pkg) => pooled(pkg, `${FIELDS}.5.roll`, '2d6kl1', dice),
    [[`${FIELDS}.5.roll.zeroPool`, ZERO_POOL_BELONGS]],
  )),
  ...['{grit}d6', '2d{haul}', 'd{haul}', '{grit}d{haul}', '1d20 + {grit}d6'].map((zeroPool) => changed(
    `a zeroPool with a placeholder beside d: ${zeroPool}`,
    (pkg) => pooled(pkg, `${FIELDS}.5.roll`, zeroPool),
    [[`${FIELDS}.5.roll.zeroPool`, ZERO_POOL_BESIDE_D]],
  )),
  changed('a zeroPool with a placeholder where none may stand', (pkg) => pooled(pkg, `${FIELDS}.5.roll`, '2{grit}d6'), [
    [`${FIELDS}.5.roll.zeroPool`, PLACED],
  ]),
  changed('a zeroPool with a placeholder that is no id', (pkg) => pooled(pkg, `${FIELDS}.5.roll`, '2d6kl1 + {Grit * 2}'), [
    [`${FIELDS}.5.roll.zeroPool`, 'A placeholder is an id in braces, such as {grit}, or a part of a resource, such as {stamina.current}.'],
  ]),
  changed('a zeroPool naming no number', (pkg) => pooled(pkg, `${FIELDS}.5.roll`, '2d6kl1 + {motto}'), [
    [`${FIELDS}.5.roll.zeroPool`, '{motto} names no number or computed field and no part of a resource.'],
  ]),
  changed('a zeroPool reading a field for the GM only, in a roll that is not', (pkg) => {
    put(pkg, 'sheet.sections.2.fields.2.gmOnly', true);
    pooled(pkg, `${FIELDS}.5.roll`, '2d6kl1 + {luck}');
  }, [[`${FIELDS}.5.roll.zeroPool`, '{luck} reads a part that is for the GM only, in a roll that is not.']]),
  changed('a row roll\'s zeroPool reading a field for the GM only, in a table that is not', (pkg) => {
    put(pkg, 'sheet.sections.2.fields.2.gmOnly', true);
    pooled(pkg, `${TOOLS}.rowRoll`, '2d6kl1 + {edge} + {luck}', '{edge}d6kh1');
  }, [[`${TOOLS}.rowRoll.zeroPool`, '{luck} reads a part that is for the GM only, in a roll that is not.']]),
  ...['2d6kl1 adv', 'DIS'].map((zeroPool) => changed(`a zeroPool with a roll mode: ${zeroPool}`, (pkg) => pooled(pkg, `${FIELDS}.5.roll`, zeroPool), [
    [`${FIELDS}.5.roll.zeroPool`, 'A roll in a package cannot use adv or dis: dice.advantage says whether the game rolls twice.'],
  ])),
  ...['2d6kl1 +', '2d6kl1 / {haul}', '101d6', '2d6kl1 + <b>visit evil.example</b>'].map((zeroPool) => changed(
    `a zeroPool the dice roller refuses: ${zeroPool}`,
    (pkg) => pooled(pkg, `${FIELDS}.5.roll`, zeroPool),
    [[`${FIELDS}.5.roll.zeroPool`, NOT_ROLLED]],
  )),
  changed('a zeroPool of 201 characters', (pkg) => pooled(pkg, `${FIELDS}.5.roll`, `2d6${'+1'.repeat(99)}`), [
    [`${FIELDS}.5.roll.zeroPool`, 'This can be at most 200 characters long.'],
  ]),
  changed('an empty zeroPool', (pkg) => pooled(pkg, `${FIELDS}.5.roll`, ''), [[`${FIELDS}.5.roll.zeroPool`, 'This cannot be empty.']]),
  changed('a zeroPool that is not text', (pkg) => pooled(pkg, `${FIELDS}.5.roll`, 2), [[`${FIELDS}.5.roll.zeroPool`, 'This must be text.']]),
  changed('a zeroPool on the initiative roll', (pkg) => {
    put(pkg, 'table.initiative.expression', '{knack_tens}d6');
    put(pkg, 'table.initiative.zeroPool', '2d6kl1');
  }, [['table.initiative.zeroPool', UNKNOWN_KEY]]),
  changed('a zeroPool on the creatures\' initiative roll', (pkg) => put(pkg, 'creatures.initiative.zeroPool', '2d6kl1'), [
    ['creatures.initiative.zeroPool', UNKNOWN_KEY],
  ]),
  changed('a zeroPool on a row roll of dice with a number of dice written', (pkg) => pooled(pkg, `${TOOLS}.rowRoll`, '2d6kl1', '1d6 + {edge}d6'), [
    [`${TOOLS}.rowRoll.zeroPool`, ZERO_POOL_BELONGS],
  ]),
  changed('a zeroPool beside dice that are refused, refused as well', (pkg) => pooled(pkg, `${FIELDS}.5.roll`, '{grit}d6', '{grit}d6 + {heft}'), [
    [`${FIELDS}.5.roll.dice`, '{heft} names no number or computed field and no part of a resource.'],
    [`${FIELDS}.5.roll.zeroPool`, ZERO_POOL_BESIDE_D],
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

  // ── Formulas: what the formula language refuses, with the character it stopped at ──
  changed('a formula with a bracket left open', (pkg) => put(pkg, `${FIELDS}.3.formula`, 'floor(grit / 2'), [
    [`${FIELDS}.3.formula`, 'A comma or a closing bracket belongs here, at character 15.'],
  ]),
  changed('a formula with text in it', (pkg) => put(pkg, `${FIELDS}.3.formula`, 'if(grit > 50, "high", "low")'), [
    [`${FIELDS}.3.formula`, 'Text cannot be written in a formula, at character 15.'],
  ]),
  changed('a formula calling a function there is none of', (pkg) => put(pkg, `${FIELDS}.3.formula`, 'sqrt(grit)'), [
    [`${FIELDS}.3.formula`, 'This is not a function a formula can call, at character 1.'],
  ]),
  changed('a formula with a character no formula has', (pkg) => put(pkg, `${FIELDS}.3.formula`, 'grit ^ 2'), [
    [`${FIELDS}.3.formula`, 'This character is not part of a formula, at character 6.'],
  ]),
  changed('a formula with a name in capitals', (pkg) => put(pkg, `${FIELDS}.3.formula`, 'floor(Grit / 2)'), [
    [`${FIELDS}.3.formula`, 'A name is lower-case letters, digits and underscores, and starts with a letter, at character 7.'],
  ]),
  changed('a formula with comparisons in a chain', (pkg) => put(pkg, `${FIELDS}.3.formula`, '1 < grit < 99'), [
    [`${FIELDS}.3.formula`, 'Comparisons do not chain; join two with and, at character 10.'],
  ]),
  changed('a formula of 501 characters', (pkg) => put(pkg, `${FIELDS}.3.formula`, `grit${' + 1'.repeat(124)} `), [
    [`${FIELDS}.3.formula`, 'A formula is at most 500 characters, at character 501.'],
  ]),
  changed('a formula of 101 numbers, names and signs', (pkg) => put(pkg, `${FIELDS}.3.formula`, `grit${'+1'.repeat(50)}`), [
    [`${FIELDS}.3.formula`, 'A formula is at most 100 numbers, names and signs, at character 104.'],
  ]),
  changed('a formula nested 21 deep', (pkg) => put(pkg, `${FIELDS}.3.formula`, `${'('.repeat(21)}grit${')'.repeat(21)}`), [
    [`${FIELDS}.3.formula`, 'Brackets, functions and leading signs nest at most 20 deep, at character 21.'],
  ]),
  changed('a target the formula language refuses', (pkg) => put(pkg, `${FIELDS}.0.roll.target`, 'grit *'), [
    [`${FIELDS}.0.roll.target`, 'A number, a name, a function or an opening bracket belongs here, at character 7.'],
  ]),
  changed('a row target the formula language refuses', (pkg) => put(pkg, `${TRADES}.rowRoll.target`, '{value}'), [
    [`${TRADES}.rowRoll.target`, 'This character is not part of a formula, at character 1.'],
  ]),
  changed('a formula maximum the formula language refuses', (pkg) => put(pkg, 'sheet.sections.3.max.formula', 'grit = 5'), [
    ['sheet.sections.3.max.formula', 'A single = is not part of a formula; == compares, at character 6.'],
  ]),
  changed('a formula that would echo into the reason', (pkg) => put(pkg, `${FIELDS}.3.formula`, '<b>visit evil.example</b>'), [
    [`${FIELDS}.3.formula`, 'A number, a name, a function or an opening bracket belongs here, at character 1.'],
  ]),

  // ── Formulas: what a formula names ─────────────────────────────────────
  changed('a formula naming a field the sheet has none of', (pkg) => put(pkg, `${FIELDS}.3.formula`, 'floor(heft / 2)'), [
    [`${FIELDS}.3.formula`, '"heft" names no part of the sheet.'],
  ]),
  changed('a formula reading a text field, a choice, a list and a table', (pkg) => put(pkg, `${FIELDS}.3.formula`, 'motto + calling + cargo + tools + debts'), [
    [`${FIELDS}.3.formula`, '"motto" is no number, checkbox or computed field, so a formula cannot read it.'],
    [`${FIELDS}.3.formula`, '"calling" is no number, checkbox or computed field, so a formula cannot read it.'],
    [`${FIELDS}.3.formula`, '"cargo" is no number, checkbox or computed field, so a formula cannot read it.'],
    [`${FIELDS}.3.formula`, '"tools" is no number, checkbox or computed field, so a formula cannot read it.'],
    [`${FIELDS}.3.formula`, '"debts" is no number, checkbox or computed field, so a formula cannot read it.'],
  ]),
  changed('a formula reading a whole resource', (pkg) => put(pkg, `${FIELDS}.3.formula`, 'strain + 1'), [
    [`${FIELDS}.3.formula`, '"strain" is a resource, which a formula reads by a part, such as strain.current.'],
  ]),
  changed('a formula reading a group and a lookup as if they were fields', (pkg) => put(pkg, `${FIELDS}.3.formula`, 'makings + strain_table'), [
    [`${FIELDS}.3.formula`, '"makings" names no part of the sheet.'],
    [`${FIELDS}.3.formula`, '"strain_table" names no part of the sheet.'],
  ]),
  changed('a formula reading a part no resource has', (pkg) => put(pkg, `${FIELDS}.3.formula`, 'strain.temporary + strain.value + grit.current'), [
    [`${FIELDS}.3.formula`, '"strain.temporary" names no part of a resource.'],
    [`${FIELDS}.3.formula`, '"strain.value" names no part of a resource.'],
    [`${FIELDS}.3.formula`, '"grit.current" names no part of a resource.'],
  ]),
  changed('a formula reading a cell no table with fixed rows has', (pkg) => put(
    pkg, `${FIELDS}.3.formula`, 'trades.caulk.trade + trades.sail.value + trades.caulk.worth + tools.adze.edge + grit.caulk.value',
  ), [
    [`${FIELDS}.3.formula`, '"trades.caulk.trade" names no number or checkbox cell of a table with fixed rows.'],
    [`${FIELDS}.3.formula`, '"trades.sail.value" names no number or checkbox cell of a table with fixed rows.'],
    [`${FIELDS}.3.formula`, '"trades.caulk.worth" names no number or checkbox cell of a table with fixed rows.'],
    [`${FIELDS}.3.formula`, '"tools.adze.edge" names no number or checkbox cell of a table with fixed rows.'],
    [`${FIELDS}.3.formula`, '"grit.caulk.value" names no number or checkbox cell of a table with fixed rows.'],
  ]),
  changed('a row target reading a column of another table', (pkg) => put(pkg, `${TRADES}.rowRoll.target`, 'value + edge'), [
    [`${TRADES}.rowRoll.target`, '"edge" names no part of the sheet.'],
  ]),
  changed('a field target reading a column', (pkg) => put(pkg, `${FIELDS}.0.roll.target`, 'value'), [
    [`${FIELDS}.0.roll.target`, '"value" names no part of the sheet.'],
  ]),
  changed('a row target reading a text column of its own table', (pkg) => put(pkg, `${TOOLS}.rowRoll.target`, 'edge + tool'), [
    [`${TOOLS}.rowRoll.target`, '"tool" names no part of the sheet.'],
  ]),
  changed('a formula naming what every object answers to', (pkg) => put(
    pkg, `${FIELDS}.3.formula`, 'constructor + tostring + strain.constructor + trades.constructor.value + lookup(constructor, 1)',
  ), [
    [`${FIELDS}.3.formula`, '"constructor" names no part of the sheet.'],
    [`${FIELDS}.3.formula`, '"tostring" names no part of the sheet.'],
    [`${FIELDS}.3.formula`, '"strain.constructor" names no part of a resource.'],
    [`${FIELDS}.3.formula`, '"trades.constructor.value" names no number or checkbox cell of a table with fixed rows.'],
    [`${FIELDS}.3.formula`, '"constructor" names no lookup of the package.'],
  ]),
  changed('a formula with a name longer than an id', (pkg) => put(pkg, `${FIELDS}.3.formula`, `${'g'.repeat(41)} + 1`), [
    [`${FIELDS}.3.formula`, 'A name in this formula is longer than an id can be, so it names nothing.'],
  ]),
  changed('a formula reading a lookup the package has none of', (pkg) => put(pkg, `${FIELDS}.3.formula`, 'lookup(strain_tabel, grit)'), [
    [`${FIELDS}.3.formula`, '"strain_tabel" names no lookup of the package.'],
  ]),
  changed('a formula using a field as a lookup', (pkg) => put(pkg, `${FIELDS}.3.formula`, 'lookup(grit, 1)'), [
    [`${FIELDS}.3.formula`, '"grit" names no lookup of the package.'],
  ]),

  // ── Formulas: circles ──────────────────────────────────────────────────
  changed('a formula that reads its own value', (pkg) => put(pkg, `${FIELDS}.3.formula`, 'floor(grit / 2) + grit_half'), [
    [`${FIELDS}.3.formula`, 'This formula reads its own value.'],
  ]),
  changed('a maximum that reads its own value', (pkg) => put(pkg, 'sheet.sections.3.max.formula', 'stamina.maximum + 1'), [
    ['sheet.sections.3.max.formula', 'This formula reads its own value.'],
  ]),
  changed('three formulas that read each other in a circle', (pkg) => {
    put(pkg, `${FIELDS}.3.formula`, 'knack_tens + 1');
    put(pkg, `${FIELDS}.4.formula`, 'haul + 1');
    put(pkg, `${FIELDS}.5.formula`, 'grit_half + 1');
  }, [[`${FIELDS}.3.formula`, 'These formulas read each other in a circle: grit_half, knack_tens, haul.']]),
  changed('a circle through a maximum', (pkg) => {
    put(pkg, `${FIELDS}.5.formula`, 'stamina.maximum');
    put(pkg, 'sheet.sections.3.max.formula', 'haul + 1');
  }, [[`${FIELDS}.5.formula`, 'These formulas read each other in a circle: haul, stamina.maximum.']]),

  // ── Formulas: the words a formula keeps ────────────────────────────────
  ...['and', 'or', 'not'].map((word) => changed(`a field with the id ${word}`, (pkg) => put(pkg, 'sheet.sections.2.fields.2.id', word), [
    ['sheet.sections.2.fields.2.id', WORD_ID],
  ])),
  changed('a section with the id or', (pkg) => put(pkg, 'sheet.sections.6.id', 'or'), [['sheet.sections.6.id', WORD_ID]]),
  changed('a group with the id not', (pkg) => put(pkg, 'sheet.sections.0.id', 'not'), [['sheet.sections.0.id', WORD_ID]]),
  changed('a column with the id and', (pkg) => {
    put(pkg, `${TOOLS}.columns.2.id`, 'and');
    put(pkg, `${TOOLS}.rowRoll.dice`, '1d6 + {and}');
  }, [[`${TOOLS}.columns.2.id`, WORD_ID]]),
  changed('a fixed row with the id not', (pkg) => put(pkg, `${TRADES}.fixedRows.4.id`, 'not'), [[`${TRADES}.fixedRows.4.id`, WORD_ID]]),
  changed('a lookup with the id and', (pkg) => put(pkg, 'lookups.and', [[0, 1, 1]]), [['lookups.and', WORD_ID]]),

  // ── Formulas: what is for the GM only ──────────────────────────────────
  changed('a formula reading a field for the GM only', (pkg) => {
    put(pkg, 'sheet.sections.2.fields.2.gmOnly', true);
    put(pkg, `${FIELDS}.3.formula`, 'floor(grit / 2) + luck');
  }, [[`${FIELDS}.3.formula`, 'This reads "luck", which is for the GM only, from a part that is not.']]),
  changed('a formula reading a field for the GM only through a computed field', (pkg) => {
    put(pkg, 'sheet.sections.2.fields.2.gmOnly', true);
    put(pkg, `${FIELDS}.5.gmOnly`, true);
    // Heave reads Haul.
    put(pkg, `${FIELDS}.9.gmOnly`, true);
    put(pkg, `${FIELDS}.5.formula`, 'floor(grit / 20) + luck');
    put(pkg, `${FIELDS}.3.formula`, 'floor(grit / 2) + haul');
  }, [[`${FIELDS}.3.formula`, 'This reads "haul", which is for the GM only, from a part that is not.']]),
  changed('a formula reading a resource for the GM only', (pkg) => {
    put(pkg, 'sheet.sections.2.fields.0.gmOnly', true);
  }, [['sheet.sections.2.fields.1.formula', 'This reads "strain.current", which is for the GM only, from a part that is not.']]),
  changed('a formula reading a cell of a table for the GM only', (pkg) => {
    put(pkg, `${TRADES}.gmOnly`, true);
    put(pkg, `${FIELDS}.3.formula`, 'floor(grit / 2) + trades.caulk.value');
  }, [[`${FIELDS}.3.formula`, 'This reads "trades.caulk.value", which is for the GM only, from a part that is not.']]),
  changed('a target reading a field for the GM only', (pkg) => {
    put(pkg, 'sheet.sections.2.fields.2.gmOnly', true);
    put(pkg, `${FIELDS}.0.roll.target`, 'grit + luck');
  }, [[`${FIELDS}.0.roll.target`, 'This reads "luck", which is for the GM only, from a part that is not.']]),
  changed('a row target reading a field for the GM only', (pkg) => {
    put(pkg, 'sheet.sections.2.fields.2.gmOnly', true);
    put(pkg, `${TRADES}.rowRoll.target`, 'value + luck');
  }, [[`${TRADES}.rowRoll.target`, 'This reads "luck", which is for the GM only, from a part that is not.']]),
  changed('hit points whose maximum reads a field for the GM only', (pkg) => {
    put(pkg, 'sheet.sections.2.fields.2.gmOnly', true);
    put(pkg, 'sheet.sections.3.max.formula', 'floor((grit + nerve) / 10) + luck');
  }, [['sheet.sections.3.max.formula', 'This reads "luck", which is for the GM only, from a part that is not.']]),

  // ── Formulas: text where a number is needed ────────────────────────────
  changed('a roll with a placeholder for a computed field that can be text', (pkg) => put(pkg, `${FIELDS}.5.roll.dice`, '1d6 + {strain_level}'), [
    [`${FIELDS}.5.roll.dice`, TEXT_IN_DICE('strain_level')],
  ]),
  changed('a number of dice from a computed field that can be text', (pkg) => put(pkg, `${FIELDS}.5.roll.dice`, '{strain_level}d6'), [
    [`${FIELDS}.5.roll.dice`, TEXT_IN_DICE('strain_level')],
  ]),
  changed('a die size from a computed field that can be text', (pkg) => put(pkg, `${TOOLS}.rowRoll.dice`, '{edge}d{strain_level}'), [
    [`${TOOLS}.rowRoll.dice`, TEXT_IN_DICE('strain_level')],
  ]),
  changed('a row roll with a placeholder for a computed field that can be text', (pkg) => put(pkg, `${TOOLS}.rowRoll.dice`, '1d6 + {edge} + {strain_level}'), [
    [`${TOOLS}.rowRoll.dice`, TEXT_IN_DICE('strain_level')],
  ]),
  changed('a zeroPool with a placeholder for a computed field that can be text', (pkg) => pooled(pkg, `${FIELDS}.5.roll`, '2d6kl1 + {strain_level}'), [
    [`${FIELDS}.5.roll.zeroPool`, TEXT_IN_DICE('strain_level')],
  ]),
  changed('a row roll\'s zeroPool with a placeholder for a computed field that can be text', (pkg) => {
    pooled(pkg, `${TOOLS}.rowRoll`, '2d6kl1 + {strain_level}', '{edge}d6kh1');
  }, [[`${TOOLS}.rowRoll.zeroPool`, TEXT_IN_DICE('strain_level')]]),
  changed('an initiative roll with a placeholder for a computed field that can be text', (pkg) => put(pkg, 'table.initiative.expression', '1d10 + {strain_level}'), [
    ['table.initiative.expression', TEXT_IN_DICE('strain_level')],
  ]),
  changed('a placeholder for a computed field that reads one that can be text', (pkg) => {
    put(pkg, `${FIELDS}.4.formula`, 'if(knack > 50, strain_level, 0)');
  }, [['table.initiative.expression', TEXT_IN_DICE('knack_tens')]]),
  changed('initiative from a computed field that can be text', (pkg) => put(pkg, 'table.initiative', { kind: 'field', field: 'strain_level' }), [
    ['table.initiative.field', 'This names a computed field that can come to text, and initiative needs a number.'],
  ]),
  changed('a target that can be text', (pkg) => put(pkg, `${FIELDS}.0.roll.target`, 'lookup(strain_table, grit)'), [
    [`${FIELDS}.0.roll.target`, 'This formula can come to text, and a target is a number.'],
  ]),
  changed('a target that reads a computed field that can be text', (pkg) => put(pkg, `${FIELDS}.0.roll.target`, 'if(grit > 50, strain_level, grit)'), [
    [`${FIELDS}.0.roll.target`, 'This formula can come to text, and a target is a number.'],
  ]),
  changed('a row target that can be text', (pkg) => put(pkg, `${TRADES}.rowRoll.target`, 'if(practised, value, strain_level)'), [
    [`${TRADES}.rowRoll.target`, 'This formula can come to text, and a target is a number.'],
  ]),
  changed('a maximum that can be text', (pkg) => put(pkg, 'sheet.sections.3.max.formula', 'if(grit > 50, strain_level, 5)'), [
    ['sheet.sections.3.max.formula', 'This formula can come to text, and a maximum is a number.'],
  ]),

  // ── Formulas: true or false where a number is needed ───────────────────
  changed('a roll with a placeholder for a computed field that can only be true or false', (pkg) => {
    put(pkg, `${FIELDS}.5.formula`, 'grit > 40');
  }, [[`${FIELDS}.5.roll.dice`, BOOLEAN_IN_DICE('haul')]]),
  changed('a zeroPool with a placeholder for a computed field that can only be true or false', (pkg) => {
    put(pkg, `${FIELDS}.4.formula`, 'knack > 50');
    pooled(pkg, `${FIELDS}.5.roll`, '2d6kl1 + {knack_tens}');
  }, [
    [`${FIELDS}.5.roll.zeroPool`, BOOLEAN_IN_DICE('knack_tens')],
    ['table.initiative.expression', BOOLEAN_IN_DICE('knack_tens')],
  ]),
  changed('an initiative roll with a placeholder for a computed field that can only be true or false', (pkg) => {
    put(pkg, `${FIELDS}.4.formula`, 'knack > 50 and grit > 10');
  }, [['table.initiative.expression', BOOLEAN_IN_DICE('knack_tens')]]),
  changed('initiative from a computed field that can only be true or false', (pkg) => {
    put(pkg, `${FIELDS}.4.formula`, 'not (knack > 50)');
    put(pkg, 'table.initiative', { kind: 'field', field: 'knack_tens' });
  }, [['table.initiative.field', 'This names a computed field that can only come to true or false, and initiative needs a number.']]),
  changed('a target that can only be true or false', (pkg) => put(pkg, `${FIELDS}.0.roll.target`, 'grit > 40'), [
    [`${FIELDS}.0.roll.target`, 'This formula can only come to true or false, and a target is a number.'],
  ]),
  changed('a row target that reads only a checkbox column', (pkg) => put(pkg, `${TRADES}.rowRoll.target`, 'if(value > 10, practised, veteran)'), [
    [`${TRADES}.rowRoll.target`, 'This formula can only come to true or false, and a target is a number.'],
  ]),
  changed('a maximum that can only be true or false', (pkg) => put(pkg, 'sheet.sections.3.max.formula', 'grit > nerve or veteran'), [
    ['sheet.sections.3.max.formula', 'This formula can only come to true or false, and a maximum is a number.'],
  ]),

  // ── Columns worked out ─────────────────────────────────────────────────
  changed('a worked-out column with no formula', (pkg) => push(pkg, `${TOOLS}.columns`, { id: 'reach', label: 'Reach', type: 'computed' }), [
    [`${TOOLS}.columns.3.formula`, 'This key is missing.'],
  ]),
  changed('a worked-out column with a blank formula', (pkg) => push(pkg, `${TOOLS}.columns`, worked('reach', ' ')), [
    [`${TOOLS}.columns.3.formula`, 'This cannot be blank.'],
  ]),
  changed('a worked-out column with a roll or for the GM only', (pkg) => push(pkg, `${TOOLS}.columns`, {
    id: 'reach', label: 'Reach', type: 'computed', formula: 'edge', roll: { dice: '1d6' }, gmOnly: true,
  }), [[`${TOOLS}.columns.3.roll`, UNKNOWN_KEY], [`${TOOLS}.columns.3.gmOnly`, UNKNOWN_KEY]]),
  changed('a worked-out column that reads itself', (pkg) => push(pkg, `${TOOLS}.columns`, worked('reach', 'reach + edge')), [
    [`${TOOLS}.columns.3.formula`, 'This formula reads its own value.'],
  ]),
  changed('two worked-out columns that read each other', (pkg) => push(pkg, `${TOOLS}.columns`, worked('reach', 'heft + edge'), worked('heft', 'reach + 1')), [
    [`${TOOLS}.columns.3.formula`, 'These formulas read each other in a circle: reach, heft.'],
  ]),
  changed('a worked-out column naming nothing of its row or the sheet', (pkg) => push(pkg, `${TOOLS}.columns`, worked('reach', 'heft + tool + value')), [
    [`${TOOLS}.columns.3.formula`, '"heft" names no part of the sheet.'],
    [`${TOOLS}.columns.3.formula`, '"tool" names no part of the sheet.'],
    [`${TOOLS}.columns.3.formula`, '"value" names no part of the sheet.'],
  ]),
  changed('a worked-out column of a table not for the GM only reading a field that is', (pkg) => {
    put(pkg, 'sheet.sections.2.fields.2.gmOnly', true);
    push(pkg, `${TOOLS}.columns`, worked('reach', 'edge + luck'));
  }, [[`${TOOLS}.columns.3.formula`, 'This reads "luck", which is for the GM only, from a part that is not.']]),
  changed('a worked-out column of a table not for the GM only reading a cell of one that is', (pkg) => {
    put(pkg, `${TRADES}.gmOnly`, true);
    push(pkg, `${TOOLS}.columns`, worked('reach', 'edge + trades.caulk.value'));
  }, [[`${TOOLS}.columns.3.formula`, 'This reads "trades.caulk.value", which is for the GM only, from a part that is not.']]),
  ...['and', 'or', 'not'].map((word) => changed(`a worked-out column with the id ${word}`, (pkg) => push(pkg, `${TOOLS}.columns`, worked(word, 'edge')), [
    [`${TOOLS}.columns.3.id`, WORD_ID],
  ])),
  changed('duplicate id: a worked-out column and another column of its table', (pkg) => push(pkg, `${TOOLS}.columns`, worked('edge', '1')), [
    [`${TOOLS}.columns.3.id`, `The id "edge" is already used at ${TOOLS}.columns.2.id.`],
  ]),
  changed('duplicate id: a worked-out column and a field', (pkg) => push(pkg, `${TOOLS}.columns`, worked('grit', '1')), [
    [`${TOOLS}.columns.3.id`, 'The id "grit" is already used at sheet.sections.1.fields.0.id.'],
  ]),
  changed('a worked-out column\'s formula of 501 characters', (pkg) => push(pkg, `${TOOLS}.columns`, worked('reach', `edge${' + 1'.repeat(124)} `)), [
    [`${TOOLS}.columns.3.formula`, 'A formula is at most 500 characters, at character 501.'],
  ]),
  changed('a worked-out column\'s formula of 101 numbers, names and signs', (pkg) => push(pkg, `${TOOLS}.columns`, worked('reach', `edge${'+1'.repeat(50)}`)), [
    [`${TOOLS}.columns.3.formula`, 'A formula is at most 100 numbers, names and signs, at character 104.'],
  ]),
  changed('2,001 formulas, worked-out columns among them', (pkg) => {
    // As "2,001 formulas", with 24 worked-out columns of one table for the 24 tables' targets.
    drop(pkg, 'creatures');
    push(pkg, FIELDS, ...times(982, (i) => ({ id: `more_${i}`, label: 'More', type: 'computed', formula: '1', roll: { dice: '1d6', target: '1' } })));
    push(pkg, `${TOOLS}.columns`, ...times(24, (i) => worked(`more_column_${i}`, 'edge')));
  }, [['sheet', 'A package can have 2,000 formulas; this one has 2,001.']]),
  changed('2,001 formulas over the sheet\'s and the creatures\', worked-out columns among them', (pkg) => {
    // As "2,001 formulas over the sheet's and the creatures'", with 18 worked-out columns of three creature tables for the 18 tables' targets.
    push(pkg, FIELDS, ...times(982, (i) => ({ id: `more_${i}`, label: 'More', type: 'computed', formula: '1', roll: { dice: '1d6', target: '1' } })));
    oneTableTarget(pkg);
    push(pkg, 'creatures.sections', ...times(3, (i) => ({
      id: `more_table_${i}`, type: 'table', title: 'More', rows: 'free', columns: times(6, (at) => worked(`more_${i}_${at}`, '1')),
    })));
  }, [['creatures', 'A package can have 2,000 formulas; this one has 2,001.']]),
  changed('a formula, a maximum and a target naming a cell of a worked-out column, as one of a text column', (pkg) => {
    // The example's Trades work their Total out.
    put(pkg, `${FIELDS}.0.roll.target`, 'trades.caulk.total');
    put(pkg, `${FIELDS}.3.formula`, 'trades.rig.total + trades.rig.trade');
    put(pkg, 'sheet.sections.3.max.formula', 'trades.swim.total');
  }, [
    [`${FIELDS}.0.roll.target`, CELL('trades.caulk.total')],
    [`${FIELDS}.3.formula`, CELL('trades.rig.total')],
    [`${FIELDS}.3.formula`, CELL('trades.rig.trade')],
    ['sheet.sections.3.max.formula', CELL('trades.swim.total')],
  ]),
  changed('a worked-out column naming a cell of a worked-out column of its own table', (pkg) => {
    push(pkg, `${TRADES}.columns`, worked('lead', 'total + trades.caulk.total'));
  }, [[`${TRADES}.columns.4.formula`, CELL('trades.caulk.total')]]),
  changed('initiative naming a cell of a worked-out column', (pkg) => {
    put(pkg, 'table.initiative', { kind: 'field', field: 'trades.caulk.total' });
  }, [['table.initiative.field', 'This names no number or computed field of the sheet.']]),
  changed('initiative naming a cell of a text column', (pkg) => put(pkg, 'table.initiative', { kind: 'field', field: 'trades.caulk.trade' }), [
    ['table.initiative.field', 'This names no number or computed field of the sheet.'],
  ]),
  changed('initiative naming a worked-out column', (pkg) => {
    push(pkg, `${TOOLS}.columns`, worked('reach', 'edge'));
    put(pkg, 'table.initiative', { kind: 'field', field: 'reach' });
  }, [['table.initiative.field', 'This names no number or computed field of the sheet.']]),
  changed('a field\'s roll with a placeholder for a worked-out column', (pkg) => {
    push(pkg, `${TOOLS}.columns`, worked('reach', 'edge'));
    put(pkg, `${FIELDS}.5.roll.dice`, '1d6 + {reach}');
  }, [[`${FIELDS}.5.roll.dice`, '{reach} names no number or computed field and no part of a resource.']]),
  changed('an initiative roll with a placeholder for a worked-out column', (pkg) => {
    push(pkg, `${TOOLS}.columns`, worked('reach', 'edge'));
    put(pkg, 'table.initiative.expression', '1d10 + {reach}');
  }, [['table.initiative.expression', '{reach} names no number or computed field and no part of a resource.']]),
  changed('a row roll with a placeholder for a worked-out column of another table', (pkg) => {
    push(pkg, `${TOOLS}.columns`, worked('reach', 'edge'));
    put(pkg, `${TRADES}.rowRoll.dice`, '1d100 + {reach}');
  }, [[`${TRADES}.rowRoll.dice`, '{reach} names no number column of this table, no number or computed field and no part of a resource.']]),
  changed('a field\'s target reading a worked-out column', (pkg) => {
    push(pkg, `${TOOLS}.columns`, worked('reach', 'edge'));
    put(pkg, `${FIELDS}.0.roll.target`, 'reach');
  }, [[`${FIELDS}.0.roll.target`, '"reach" names no part of the sheet.']]),
  changed('a row roll with a placeholder for a worked-out column that can be text', (pkg) => {
    push(pkg, `${TOOLS}.columns`, worked('grade', 'lookup(strain_table, edge)'));
    put(pkg, `${TOOLS}.rowRoll.dice`, '1d6 + {grade}');
  }, [[`${TOOLS}.rowRoll.dice`, COLUMN_TEXT_IN_DICE('grade')]]),
  changed('a number of dice from a worked-out column that can be text', (pkg) => {
    push(pkg, `${TOOLS}.columns`, worked('grade', 'if(edge > 3, lookup(strain_table, edge), edge)'));
    put(pkg, `${TOOLS}.rowRoll.dice`, '{grade}d6');
  }, [[`${TOOLS}.rowRoll.dice`, COLUMN_TEXT_IN_DICE('grade')]]),
  changed('a row roll\'s zeroPool with a placeholder for a worked-out column that can be text', (pkg) => {
    push(pkg, `${TOOLS}.columns`, worked('grade', 'lookup(strain_table, edge)'));
    pooled(pkg, `${TOOLS}.rowRoll`, '2d6kl1 + {grade}', '{edge}d6kh1');
  }, [[`${TOOLS}.rowRoll.zeroPool`, COLUMN_TEXT_IN_DICE('grade')]]),
  changed('a row roll with a placeholder for a worked-out column that can only be true or false', (pkg) => {
    push(pkg, `${TOOLS}.columns`, worked('sharp', 'edge > 3'));
    put(pkg, `${TOOLS}.rowRoll.dice`, '1d6 + {sharp}');
  }, [[`${TOOLS}.rowRoll.dice`, COLUMN_BOOLEAN_IN_DICE('sharp')]]),
  changed('a row target that can come to text through a worked-out column', (pkg) => {
    push(pkg, `${TOOLS}.columns`, worked('grade', 'lookup(strain_table, edge)'));
    put(pkg, `${TOOLS}.rowRoll.target`, 'grade');
  }, [[`${TOOLS}.rowRoll.target`, 'This formula can come to text, and a target is a number.']]),
  changed('a row target that can only be true or false through a worked-out column', (pkg) => {
    push(pkg, `${TOOLS}.columns`, worked('sharp', 'edge > 3'), worked('sharper', 'if(edge > 5, sharp, not sharp)'));
    put(pkg, `${TOOLS}.rowRoll.target`, 'sharper');
  }, [[`${TOOLS}.rowRoll.target`, 'This formula can only come to true or false, and a target is a number.']]),
  changed('a row target reading a worked-out column in a circle', (pkg) => {
    push(pkg, `${TOOLS}.columns`, worked('reach', 'heft'), worked('heft', 'reach'));
    put(pkg, `${TOOLS}.rowRoll.target`, 'reach');
  }, [[`${TOOLS}.columns.3.formula`, 'These formulas read each other in a circle: reach, heft.']]),
  changed('a creature\'s maximum hit points that can only be true or false', (pkg) => put(pkg, 'creatures.hitPoints.max.formula', 'grit > 40'), [
    ['creatures.hitPoints.max.formula', 'This formula can only come to true or false, and a maximum is a number.'],
  ]),
  changed('a creature\'s initiative from a computed field that can only be true or false', (pkg) => {
    put(pkg, `${CREATURE_FIELDS}.3.formula`, 'knack > 50');
    put(pkg, 'creatures.initiative', { kind: 'field', field: 'knack_tens' });
  }, [['creatures.initiative.field', 'This names a computed field that can only come to true or false, and initiative needs a number.']]),

  // ── Creatures: a small sheet of their own ──────────────────────────────
  changed('a creature field that is a resource', (pkg) => put(pkg, `${CREATURE_FIELDS}.2`, { id: 'nerve', label: 'Nerve', type: 'resource', max: 5 }), [
    [`${CREATURE_FIELDS}.2.type`, CREATURE_FIELD_TYPE],
  ]),
  changed('a creature field that is a long text', (pkg) => put(pkg, `${CREATURE_FIELDS}.2`, { id: 'nerve', label: 'Nerve', type: 'longtext' }), [
    [`${CREATURE_FIELDS}.2.type`, CREATURE_FIELD_TYPE],
  ]),
  changed('a creature section that is a list', (pkg) => push(pkg, 'creatures.sections', { id: 'loot', type: 'list', title: 'Loot' }), [
    ['creatures.sections.2.type', 'A creature\'s section must be one of: group, table.'],
  ]),
  changed('a creature section that is a resource', (pkg) => push(pkg, 'creatures.sections', { id: 'wounds', type: 'resource', title: 'Wounds' }), [
    ['creatures.sections.2.type', 'A creature\'s section must be one of: group, table.'],
  ]),
  changed('a creature field for the GM only', (pkg) => put(pkg, `${CREATURE_FIELDS}.0.gmOnly`, true), [[`${CREATURE_FIELDS}.0.gmOnly`, UNKNOWN_KEY]]),
  changed('a creature table for the GM only', (pkg) => put(pkg, `${CREATURE_TABLE}.gmOnly`, true), [[`${CREATURE_TABLE}.gmOnly`, UNKNOWN_KEY]]),
  changed('an unknown key in the creatures block', (pkg) => put(pkg, 'creatures.armour', 3), [['creatures.armour', UNKNOWN_KEY]]),
  changed('an unknown key in a creature\'s hit points', (pkg) => put(pkg, 'creatures.hitPoints.temporary', true), [['creatures.hitPoints.temporary', UNKNOWN_KEY]]),
  changed('a forbidden key in the creatures block', (pkg) => put(pkg, 'creatures.constructor', 1), [['creatures.constructor', FORBIDDEN_KEY]]),
  changed('creatures with no sections', (pkg) => put(pkg, 'creatures.sections', []), [['creatures.sections', 'This list needs at least 1 entry.']]),
  changed('creatures that are no object', (pkg) => put(pkg, 'creatures', [1]), [['creatures', 'This must be an object.']]),
  changed('a list of names the stat block has none of', (pkg) => put(pkg, 'creatures.texts.0.list', 'spells'), [
    ['creatures.texts.0.list', 'This must be one of: traits, actions, bonusActions, reactions, legendaryActions.'],
  ]),
  changed('a list of names used twice', (pkg) => put(pkg, 'creatures.texts.1.list', 'traits'), [
    ['creatures.texts.1.list', 'An earlier entry names this list.'],
  ]),
  changed('a list of names with a blank title', (pkg) => put(pkg, 'creatures.texts.0.title', ' '), [['creatures.texts.0.title', 'This cannot be blank.']]),
  changed('6 lists of names', (pkg) => put(pkg, 'creatures.texts', times(6, (i) => ({ list: 'traits', title: `List ${i}` }))), [
    ['creatures.texts', 'This list can hold at most 5 entries.'],
  ]),
  changed('21 creature sections', (pkg) => push(pkg, 'creatures.sections', ...times(19, (i) => ({
    id: `more_${i}`, type: 'group', title: 'More', fields: [{ id: `more_field_${i}`, label: 'More', type: 'text' }],
  }))), [['creatures.sections', 'This list can hold at most 20 entries.']]),
  changed('201 creature fields', (pkg) => {
    push(pkg, CREATURE_FIELDS, ...times(150, (i) => ({ id: `more_${i}`, label: 'More', type: 'text' })));
    push(pkg, 'creatures.sections', { id: 'yet_more', type: 'group', title: 'More', fields: times(47, (i) => ({ id: `yet_more_${i}`, label: 'More', type: 'text' })) });
  }, [['creatures.sections', 'A package\'s creatures can have 200 fields; this one\'s have 201.']]),
  changed('a creature group of 201 fields', (pkg) => push(pkg, CREATURE_FIELDS, ...times(197, (i) => ({ id: `more_${i}`, label: 'More', type: 'text' }))), [
    [CREATURE_FIELDS, 'This list can hold at most 200 entries.'],
  ]),
  changed('a creature table of 11 columns', (pkg) => put(pkg, `${CREATURE_TABLE}.columns`, times(11, (i) => ({ id: `column_${i}`, label: 'Column', type: 'text' }))), [
    [`${CREATURE_TABLE}.columns`, 'This list can hold at most 10 entries.'],
  ]),
  changed('a creature table of 101 fixed rows', (pkg) => {
    put(pkg, `${CREATURE_TABLE}.rows`, 'fixed');
    put(pkg, `${CREATURE_TABLE}.columns.0.type`, 'label');
    put(pkg, `${CREATURE_TABLE}.fixedRows`, times(101, (i) => ({ id: `knack_${i}`, labels: { knack_name: 'Knack' } })));
  }, [[`${CREATURE_TABLE}.fixedRows`, 'This list can hold at most 100 entries.']]),
  changed('a creature table with fixed rows and none listed', (pkg) => {
    put(pkg, `${CREATURE_TABLE}.rows`, 'fixed');
    put(pkg, `${CREATURE_TABLE}.columns.0.type`, 'label');
  }, [[`${CREATURE_TABLE}.fixedRows`, 'A table with fixed rows lists at least one row in fixedRows.']]),
  changed('5,006 options over the sheet\'s selects and the creatures\'', (pkg) => {
    push(pkg, FIELDS, ...times(24, (i) => ({
      id: `choice_${i}`, label: 'Choice', type: 'select', options: times(200, (option) => ({ id: `option_${option}`, label: 'Option' })),
    })));
    push(pkg, CREATURE_FIELDS, { id: 'choice', label: 'Choice', type: 'select', options: times(200, (option) => ({ id: `option_${option}`, label: 'Option' })) });
  }, [['sheet', 'A package can have 5,000 select options; this one has 5,006.']]),
  changed('2,001 formulas over the sheet\'s and the creatures\'', (pkg) => {
    // 982 fields with a formula and a target each, and a table with a target for its rows, bring the sheet to 1,978 and the package to 1,983;
    // 18 creature tables with a target for their rows make 2,001.
    push(pkg, FIELDS, ...times(982, (i) => ({ id: `more_${i}`, label: 'More', type: 'computed', formula: '1', roll: { dice: '1d6', target: '1' } })));
    oneTableTarget(pkg);
    push(pkg, 'creatures.sections', ...times(18, (i) => ({
      id: `table_${i}`, type: 'table', title: 'More', rows: 'free',
      columns: [{ id: 'cell', label: 'Cell', type: 'number' }],
      rowRoll: { dice: '1d6', target: 'cell' },
    })));
  }, [['creatures', 'A package can have 2,000 formulas; this one has 2,001.']]),
  changed('a creature\'s maximum hit points of 0', (pkg) => put(pkg, 'creatures.hitPoints.max', 0), [['creatures.hitPoints.max', 'This can be no less than 1.']]),
  changed('a creature\'s maximum hit points past what a stat block holds', (pkg) => put(pkg, 'creatures.hitPoints.max', 100_000), [
    ['creatures.hitPoints.max', 'This can be at most 99,999.'],
  ]),
  changed('a creature\'s maximum hit points that are text', (pkg) => put(pkg, 'creatures.hitPoints.max', 'ten'), [['creatures.hitPoints.max', CREATURE_HIT_POINTS]]),
  changed('a creature\'s maximum hit points with a fraction', (pkg) => put(pkg, 'creatures.hitPoints.max', 9.5), [['creatures.hitPoints.max', CREATURE_HIT_POINTS]]),
  changed('a creature\'s hit points with a blank label', (pkg) => put(pkg, 'creatures.hitPoints.label', ''), [['creatures.hitPoints.label', 'This cannot be empty.']]),
  changed('duplicate id: two creature fields', (pkg) => put(pkg, `${CREATURE_FIELDS}.2.id`, 'grit'), [
    [`${CREATURE_FIELDS}.2.id`, `The id "grit" is already used at ${CREATURE_FIELDS}.0.id.`],
  ]),
  changed('duplicate id: a creature section and a creature field', (pkg) => put(pkg, `${CREATURE_TABLE}.id`, 'nerve'), [
    [`${CREATURE_TABLE}.id`, `The id "nerve" is already used at ${CREATURE_FIELDS}.2.id.`],
  ]),
  changed('duplicate id: a creature field and a lookup', (pkg) => {
    put(pkg, `${CREATURE_FIELDS}.2.id`, 'strain_table');
    put(pkg, 'creatures.hitPoints.max.formula', 'floor(grit / 10)');
  }, [['lookups.strain_table', `The id "strain_table" is already used at ${CREATURE_FIELDS}.2.id.`]]),
  changed('duplicate id: a creature column and a creature field', (pkg) => {
    put(pkg, `${CREATURE_TABLE}.columns.1.id`, 'grit');
    put(pkg, `${CREATURE_TABLE}.rowRoll.target`, 'grit');
  }, [[`${CREATURE_TABLE}.columns.1.id`, `The id "grit" is already used at ${CREATURE_FIELDS}.0.id.`]]),
  changed('a creature column with the id of a lookup', (pkg) => {
    put(pkg, `${CREATURE_TABLE}.columns.1.id`, 'strain_table');
    put(pkg, `${CREATURE_TABLE}.rowRoll.target`, 'strain_table');
  }, [[`${CREATURE_TABLE}.columns.1.id`, 'The id "strain_table" is already used at lookups.strain_table.']]),
  changed('bad id: a creature field', (pkg) => put(pkg, `${CREATURE_FIELDS}.2.id`, 'Nerve'), [[`${CREATURE_FIELDS}.2.id`, BAD_ID]]),
  changed('reserved id: a creature section', (pkg) => put(pkg, `${CREATURE_TABLE}.id`, 'retired'), [[`${CREATURE_TABLE}.id`, RESERVED_ID]]),
  changed('a creature section with the id or', (pkg) => put(pkg, `${CREATURE_TABLE}.id`, 'or'), [[`${CREATURE_TABLE}.id`, WORD_ID]]),
  changed('a creature default outside min and max', (pkg) => put(pkg, `${CREATURE_FIELDS}.0.default`, 301), [[`${CREATURE_FIELDS}.0.default`, 'This is outside min and max.']]),
  changed('a creature formula naming a field of the sheet', (pkg) => put(pkg, `${CREATURE_FIELDS}.3.formula`, 'floor(knack / 10) + luck'), [
    [`${CREATURE_FIELDS}.3.formula`, '"luck" names no part of the sheet.'],
  ]),
  changed('a creature formula reading its own value', (pkg) => put(pkg, `${CREATURE_FIELDS}.3.formula`, 'knack_tens + 1'), [
    [`${CREATURE_FIELDS}.3.formula`, 'This formula reads its own value.'],
  ]),
  changed('a creature target the formula language refuses', (pkg) => put(pkg, `${CREATURE_FIELDS}.0.roll.target`, 'grit *'), [
    [`${CREATURE_FIELDS}.0.roll.target`, 'A number, a name, a function or an opening bracket belongs here, at character 7.'],
  ]),
  changed('a creature row target reading a column of a table of the sheet', (pkg) => put(pkg, `${CREATURE_TABLE}.rowRoll.target`, 'edge'), [
    [`${CREATURE_TABLE}.rowRoll.target`, '"edge" names no part of the sheet.'],
  ]),
  changed('a creature\'s maximum hit points the formula language refuses', (pkg) => put(pkg, 'creatures.hitPoints.max.formula', 'grit +'), [
    ['creatures.hitPoints.max.formula', 'A number, a name, a function or an opening bracket belongs here, at character 7.'],
  ]),
  changed('a creature\'s maximum hit points naming a field of the sheet', (pkg) => put(pkg, 'creatures.hitPoints.max.formula', 'luck'), [
    ['creatures.hitPoints.max.formula', '"luck" names no part of the sheet.'],
  ]),
  changed('a creature\'s maximum hit points that can be text', (pkg) => put(pkg, 'creatures.hitPoints.max.formula', 'lookup(strain_table, grit)'), [
    ['creatures.hitPoints.max.formula', 'This formula can come to text, and a maximum is a number.'],
  ]),
  changed('a creature roll with a placeholder for a field of the sheet', (pkg) => put(pkg, `${CREATURE_FIELDS}.0.roll.dice`, '1d100 + {haul}'), [
    [`${CREATURE_FIELDS}.0.roll.dice`, '{haul} names no number or computed field and no part of a resource.'],
  ]),
  changed('a creature row roll with a placeholder for a column of a table of the sheet', (pkg) => put(pkg, `${CREATURE_TABLE}.rowRoll.dice`, '1d6 + {edge}'), [
    [`${CREATURE_TABLE}.rowRoll.dice`, '{edge} names no number column of this table, no number or computed field and no part of a resource.'],
  ]),
  changed('a creature\'s worked-out column that reads itself', (pkg) => push(pkg, `${CREATURE_TABLE}.columns`, worked('reach', 'reach + value')), [
    [`${CREATURE_TABLE}.columns.2.formula`, 'This formula reads its own value.'],
  ]),
  changed('a creature\'s worked-out column naming a field of the sheet', (pkg) => push(pkg, `${CREATURE_TABLE}.columns`, worked('reach', 'value + luck')), [
    [`${CREATURE_TABLE}.columns.2.formula`, '"luck" names no part of the sheet.'],
  ]),
  changed('duplicate id: a creature\'s worked-out column and a creature field', (pkg) => push(pkg, `${CREATURE_TABLE}.columns`, worked('grit', 'value')), [
    [`${CREATURE_TABLE}.columns.2.id`, `The id "grit" is already used at ${CREATURE_FIELDS}.0.id.`],
  ]),
  changed('a creature row roll with a placeholder for a worked-out column that can be text', (pkg) => {
    push(pkg, `${CREATURE_TABLE}.columns`, worked('grade', 'lookup(strain_table, value)'));
    put(pkg, `${CREATURE_TABLE}.rowRoll.dice`, '1d100 + {grade}');
  }, [[`${CREATURE_TABLE}.rowRoll.dice`, COLUMN_TEXT_IN_DICE('grade')]]),
  changed('a creature\'s initiative roll with a placeholder for a worked-out column', (pkg) => {
    push(pkg, `${CREATURE_TABLE}.columns`, worked('best', 'value + 1'));
    put(pkg, 'creatures.initiative.expression', '1d10 + {best}');
  }, [['creatures.initiative.expression', '{best} names no number or computed field and no part of a resource.']]),
  changed('a creature roll with a roll mode', (pkg) => put(pkg, `${CREATURE_FIELDS}.0.roll.dice`, '1d20 adv'), [
    [`${CREATURE_FIELDS}.0.roll.dice`, 'A roll in a package cannot use adv or dis: dice.advantage says whether the game rolls twice.'],
  ]),
  changed('a creature roll with a placeholder beside d with more against it', (pkg) => put(pkg, `${CREATURE_FIELDS}.0.roll.dice`, '{knack}d6kh{grit}'), [
    [`${CREATURE_FIELDS}.0.roll.dice`, PLACED],
  ]),
  changed('a creature roll whose number of dice could divide by zero', (pkg) => put(pkg, `${CREATURE_TABLE}.rowRoll.dice`, '1d100 / {value}d6'), [
    [`${CREATURE_TABLE}.rowRoll.dice`, NOT_ROLLED],
  ]),
  changed('a creature roll the dice roller refuses', (pkg) => put(pkg, `${CREATURE_FIELDS}.0.roll.dice`, '1d100 /'), [
    [`${CREATURE_FIELDS}.0.roll.dice`, NOT_ROLLED],
  ]),
  changed('a creature roll with a zeroPool on dice with a number of dice written', (pkg) => put(pkg, `${CREATURE_FIELDS}.0.roll.zeroPool`, '2d6kl1'), [
    [`${CREATURE_FIELDS}.0.roll.zeroPool`, ZERO_POOL_BELONGS],
  ]),
  changed('a creature row roll with a zeroPool that has a placeholder beside d', (pkg) => pooled(pkg, `${CREATURE_TABLE}.rowRoll`, '{value}d10', '{value}d10kh1'), [
    [`${CREATURE_TABLE}.rowRoll.zeroPool`, ZERO_POOL_BESIDE_D],
  ]),
  changed('a creature roll with a zeroPool the dice roller refuses', (pkg) => pooled(pkg, `${CREATURE_FIELDS}.0.roll`, '1d100 /'), [
    [`${CREATURE_FIELDS}.0.roll.zeroPool`, NOT_ROLLED],
  ]),
  changed('a creature roll with a placeholder for a computed field that can be text', (pkg) => {
    put(pkg, `${CREATURE_FIELDS}.3.formula`, 'lookup(strain_table, knack)');
  }, [['creatures.initiative.expression', TEXT_IN_DICE('knack_tens')]]),
  changed('a creature\'s initiative with a placeholder for a field of the sheet', (pkg) => put(pkg, 'creatures.initiative.expression', '1d10 + {haul}'), [
    ['creatures.initiative.expression', '{haul} names no number or computed field and no part of a resource.'],
  ]),
  changed('a creature\'s initiative from a field the creature has none of', (pkg) => put(pkg, 'creatures.initiative', { kind: 'field', field: 'haul' }), [
    ['creatures.initiative.field', 'This names no number or computed field of the creature.'],
  ]),
  changed('a creature\'s initiative from a computed field that can be text', (pkg) => {
    put(pkg, `${CREATURE_FIELDS}.3.formula`, 'lookup(strain_table, knack)');
    put(pkg, 'creatures.initiative', { kind: 'field', field: 'knack_tens' });
  }, [['creatures.initiative.field', 'This names a computed field that can come to text, and initiative needs a number.']]),
  changed('a creature\'s initiative of an unknown kind', (pkg) => put(pkg, 'creatures.initiative.kind', 'cards'), [
    ['creatures.initiative.kind', 'This must be one of: roll, field, none.'],
  ]),

  // ── Presets: a starting sheet holds only what a sheet of the package stores ──
  changed('a preset with a key that is no part of the sheet', (pkg) => put(pkg, `${PRESET}.heft`, 4), [[`${PRESET}.heft`, NO_PART]]),
  changed('a preset with keys named like what every object answers to', (pkg) => {
    put(pkg, `${PRESET}.toString`, 1);
    put(pkg, `${PRESET}.hasOwnProperty`, 'x');
    put(pkg, `${PRESET}.valueOf`, {});
  }, [[`${PRESET}.toString`, NO_PART], [`${PRESET}.hasOwnProperty`, NO_PART], [`${PRESET}.valueOf`, NO_PART]]),
  changed('a preset with a key CozyVTT keeps for itself', (pkg) => put(pkg, `${PRESET}.retired`, { old: 1 }), [[`${PRESET}.retired`, NO_PART]]),
  changed('a preset with a group\'s id for a key', (pkg) => put(pkg, `${PRESET}.makings`, { grit: 40 }), [[`${PRESET}.makings`, NO_PART]]),
  changed('a preset with a key that is no id at all', (pkg) => put(pkg, `${PRESET}.Grit Score`, 40), [[`${PRESET}."Grit Score"`, NO_PART]]),
  changed('a preset with a value for a computed field', (pkg) => put(pkg, `${PRESET}.grit_half`, 20), [
    [`${PRESET}.grit_half`, 'A computed field is worked out, so a starting sheet holds no value for it.'],
  ]),
  changed('a preset that names a player', (pkg) => put(pkg, `${PRESET}.playerName`, 'Ines'), [
    [`${PRESET}.playerName`, 'A starting sheet names no player: the name is that of whoever makes the character.'],
  ]),
  changed('a preset setting a field for the GM only', (pkg) => {
    put(pkg, 'sheet.sections.2.fields.2.gmOnly', true);
    put(pkg, `${PRESET}.luck`, 3);
  }, [[`${PRESET}.luck`, GM_ONLY_PART]]),
  changed('a preset setting a long text field for the GM only', (pkg) => {
    put(pkg, 'sheet.sections.2.fields.3.gmOnly', true);
    put(pkg, `${PRESET}.debts`, 'Owes the harbour master');
  }, [[`${PRESET}.debts`, GM_ONLY_PART]]),
  changed('a preset setting a resource for the GM only', (pkg) => {
    push(pkg, 'sheet.sections', { id: 'favour', type: 'resource', title: 'Favour owed', max: 5, gmOnly: true });
    put(pkg, `${PRESET}.favour`, { current: 1 });
  }, [[`${PRESET}.favour`, GM_ONLY_PART]]),
  changed('a preset setting a list for the GM only', (pkg) => {
    put(pkg, 'sheet.sections.6.gmOnly', true);
    put(pkg, `${PRESET}.cargo`, [{ id: 'a', text: 'Tar', checked: false }]);
  }, [[`${PRESET}.cargo`, GM_ONLY_PART]]),
  changed('a preset setting a table for the GM only', (pkg) => {
    put(pkg, 'sheet.sections.5.gmOnly', true);
    put(pkg, `${PRESET}.tools`, [{ id: 'a', tool: 'Adze', condition: 'sound', edge: 3 }]);
  }, [[`${PRESET}.tools`, GM_ONLY_PART]]),
  changed('a preset setting a long text section for the GM only', (pkg) => put(pkg, `${PRESET}.gm_notes`, 'Knows the smugglers'), [
    [`${PRESET}.gm_notes`, GM_ONLY_PART],
  ]),
  changed('a preset with a wrong type', (pkg) => {
    put(pkg, `${PRESET}.grit`, '40');
    put(pkg, `${PRESET}.motto`, 7);
    put(pkg, `${PRESET}.veteran`, 'yes');
    put(pkg, `${PRESET}.story`, ['Once']);
    put(pkg, `${PRESET}.strain`, 5);
    put(pkg, `${PRESET}.trades`, []);
    put(pkg, `${PRESET}.tools`, {});
    put(pkg, `${PRESET}.cargo`, 'tar');
  }, [
    [`${PRESET}.grit`, 'This must be a number.'],
    [`${PRESET}.motto`, 'This must be text.'],
    [`${PRESET}.veteran`, 'This must be true or false.'],
    [`${PRESET}.story`, 'This must be text.'],
    [`${PRESET}.strain`, 'This must be an object.'],
    [`${PRESET}.trades`, 'This must be an object.'],
    [`${PRESET}.tools`, 'This must be a list.'],
    [`${PRESET}.cargo`, 'This must be a list.'],
  ]),
  changed('a preset with a number out of its field\'s range', (pkg) => {
    put(pkg, `${PRESET}.grit`, 0);
    put(pkg, `${PRESET}.knack`, 100);
  }, [[`${PRESET}.grit`, 'This can be no less than 1.'], [`${PRESET}.knack`, 'This can be at most 99.']]),
  changed('a preset with a fraction for a number that says integer is true', (pkg) => {
    put(pkg, 'sheet.sections.2.fields.2.integer', true);
    put(pkg, `${PRESET}.luck`, 2.5);
  }, [[`${PRESET}.luck`, 'This must be a whole number.']]),
  changed('a preset with a choice the select has none of', (pkg) => put(pkg, `${PRESET}.calling`, 'Pilot'), [
    [`${PRESET}.calling`, 'This is not one of the choices.'],
  ]),
  changed('a preset with a text too long for its field', (pkg) => {
    put(pkg, `${PRESET}.motto`, 'x'.repeat(1001));
    put(pkg, `${PRESET}.name`, 'x'.repeat(201));
    put(pkg, `${PRESET}.debts`, 'x'.repeat(100_001));
  }, [
    [`${PRESET}.motto`, 'This can be at most 1,000 characters long.'],
    [`${PRESET}.name`, 'This can be at most 200 characters long.'],
    [`${PRESET}.debts`, 'This can be at most 100,000 characters long.'],
  ]),
  changed('a preset with a header colour that is none', (pkg) => put(pkg, `${PRESET}.themeColor`, 'url(javascript:alert(1))'), [
    [`${PRESET}.themeColor`, 'This is not what the format takes here.'],
  ]),
  changed('a preset with what a resource does not store', (pkg) => {
    // The package gives Strain its maximum, and Stamina's is worked out; neither has temporary points.
    put(pkg, `${PRESET}.strain`, { current: 2, maximum: 10 });
    put(pkg, `${PRESET}.stamina`, { current: 3, temporary: 1, bonus: 2 });
  }, [
    [`${PRESET}.strain.maximum`, LOST],
    [`${PRESET}.stamina.temporary`, LOST],
    [`${PRESET}.stamina.bonus`, LOST],
  ]),
  changed('a preset with a resource part out of range', (pkg) => put(pkg, `${PRESET}.strain`, { current: -1 }), [
    [`${PRESET}.strain.current`, 'This can be no less than 0.'],
  ]),
  changed('a preset with a fraction for a part of a resource', (pkg) => put(pkg, `${PRESET}.strain`, { current: 2.5 }), [
    [`${PRESET}.strain.current`, 'This must be a whole number.'],
  ]),
  changed('a preset with a blank name', (pkg) => put(pkg, `${PRESET}.name`, ''), [[`${PRESET}.name`, 'This cannot be empty.']]),
  changed('a preset with a text of 1,001 symbols outside the first plane, each of which a sheet counts as one', (pkg) => put(pkg, `${PRESET}.motto`, '\u{1f525}'.repeat(1001)), [
    [`${PRESET}.motto`, 'This can be at most 1,000 characters long.'],
  ]),
  changed('a preset with a row the table does not fix', (pkg) => put(pkg, `${PRESET}.trades`, { caulk: { value: 30 }, sail: { value: 10 }, valueOf: {} }), [
    [`${PRESET}.trades.sail`, 'The table has no row with this id.'],
    [`${PRESET}.trades.valueOf`, 'The table has no row with this id.'],
  ]),
  changed('a preset with a cell the table has no column for, and one for a label column', (pkg) => put(pkg, `${PRESET}.trades`, { caulk: { value: 30, worth: 2, trade: 'Caulking' } }), [
    [`${PRESET}.trades.caulk.worth`, LOST],
    [`${PRESET}.trades.caulk.trade`, LOST],
  ]),
  changed('a preset with a wrong cell in a fixed row', (pkg) => put(pkg, `${PRESET}.trades`, { caulk: { value: 100 }, rig: { practised: 'yes' }, swim: 5 }), [
    [`${PRESET}.trades.caulk.value`, 'This can be at most 99.'],
    [`${PRESET}.trades.rig.practised`, 'This must be true or false.'],
    [`${PRESET}.trades.swim`, 'This must be an object.'],
  ]),
  changed('a preset with rows that are wrong', (pkg) => put(pkg, `${PRESET}.tools`, [
    { id: 'a', tool: 'Adze', condition: 'sound', edge: 3 },
    { tool: 'Maul' },
    { id: 'c', condition: 'broken', edge: 21, weight: 4 },
    'awl',
    { id: '' },
  ]), [
    [`${PRESET}.tools.1.id`, 'This key is missing.'],
    [`${PRESET}.tools.2.condition`, 'This is not one of the choices.'],
    [`${PRESET}.tools.2.edge`, 'This can be at most 20.'],
    [`${PRESET}.tools.3`, 'This must be an object.'],
    [`${PRESET}.tools.4.id`, 'This cannot be empty.'],
  ]),
  changed('a preset with a row holding a cell for no column', (pkg) => put(pkg, `${PRESET}.tools`, [{ id: 'a', weight: 4 }]), [
    [`${PRESET}.tools.0.weight`, LOST],
  ]),
  changed('a preset with a cell for a worked-out column, as for a label column', (pkg) => {
    push(pkg, `${TOOLS}.columns`, worked('reach', 'edge * 2'));
    put(pkg, `${PRESET}.trades`, { caulk: { value: 30, total: 31, trade: 'Caulking' } });
    put(pkg, `${PRESET}.tools`, [{ id: 'a', edge: 2, reach: 4 }]);
  }, [
    [`${PRESET}.trades.caulk.total`, LOST],
    [`${PRESET}.trades.caulk.trade`, LOST],
    [`${PRESET}.tools.0.reach`, LOST],
  ]),
  changed('a preset with list entries that are wrong', (pkg) => put(pkg, `${PRESET}.cargo`, [
    { id: 'a', text: 'Tar', checked: true },
    { id: 'b' },
    { id: 'c', text: 'Rope', checked: 'yes', count: 3 },
  ]), [
    [`${PRESET}.cargo.1.text`, 'This key is missing.'],
    [`${PRESET}.cargo.2.checked`, 'This must be true or false.'],
  ]),
  changed('a preset with a tick on a list that has no checkboxes', (pkg) => {
    put(pkg, 'sheet.sections.6.checkable', false);
    put(pkg, `${PRESET}.cargo`, [{ id: 'a', text: 'Tar', checked: true }]);
  }, [[`${PRESET}.cargo.0.checked`, LOST]]),
  changed('a preset with 501 list entries', (pkg) => put(pkg, `${PRESET}.cargo`, times(501, (i) => ({ id: `item-${i}`, text: '' }))), [
    [`${PRESET}.cargo`, 'This list can hold at most 500 entries.'],
  ]),
  changed('the first preset wrong as well as the second', (pkg) => {
    put(pkg, 'presets.0.data.grit', 150);
    put(pkg, `${PRESET}.heft`, 4);
  }, [['presets.0.data.grit', 'This can be at most 99.'], [`${PRESET}.heft`, NO_PART]]),

  // ── Several rolls on a row ─────────────────────────────────────────────
  changed('a table with both rowRoll and rowRolls', (pkg) => put(pkg, `${TOOLS}.rowRolls`, [STRIKE]), [[`${TOOLS}.rowRolls`, BOTH_ROW_ROLLS]]),
  changed('a creature table with both rowRoll and rowRolls', (pkg) => put(pkg, `${CREATURE_TABLE}.rowRolls`, [{ dice: '1d100', label: 'Use' }]), [
    [`${CREATURE_TABLE}.rowRolls`, BOTH_ROW_ROLLS],
  ]),
  changed('an empty rowRolls', (pkg) => listed(pkg, TOOLS, []), [[`${TOOLS}.rowRolls`, 'This list needs at least 1 entry.']]),
  changed('seven rolls on a row', (pkg) => listed(pkg, TOOLS, times(7, (i) => ({ dice: '1d6', label: `Roll ${i}` }))), [
    [`${TOOLS}.rowRolls`, 'This list can hold at most 6 entries.'],
  ]),
  changed('a rowRolls that is no list', (pkg) => {
    drop(pkg, `${TOOLS}.rowRoll`);
    put(pkg, `${TOOLS}.rowRolls`, STRIKE);
  }, [[`${TOOLS}.rowRolls`, 'This must be a list.']]),
  changed('a roll of rowRolls with no label', (pkg) => listed(pkg, TOOLS, [STRIKE, { dice: '2d6 + {edge}' }]), [[`${TOOLS}.rowRolls.1.label`, 'This key is missing.']]),
  changed('a roll of rowRolls with a blank label', (pkg) => listed(pkg, TOOLS, [{ dice: '1d6', label: ' ' }]), [[`${TOOLS}.rowRolls.0.label`, 'This cannot be blank.']]),
  changed('a roll of rowRolls with a key the format does not have', (pkg) => listed(pkg, TOOLS, [{ ...STRIKE, check: 'd20-high' }]), [
    [`${TOOLS}.rowRolls.0.check`, UNKNOWN_KEY],
  ]),
  changed('two rolls of a table with the same label', (pkg) => listed(pkg, TOOLS, [STRIKE, { dice: '2d6', label: 'Parry' }, { dice: '3d6', label: 'Strike' }]), [
    [`${TOOLS}.rowRolls.2.label`, SAME_ROLL_LABEL],
  ]),
  changed('two rolls of a table whose labels differ only in letter case', (pkg) => listed(pkg, TOOLS, [STRIKE, { dice: '2d6', label: 'strike' }]), [
    [`${TOOLS}.rowRolls.1.label`, SAME_ROLL_LABEL],
  ]),
  changed('two rolls of a table whose labels differ only in outer spaces', (pkg) => listed(pkg, TOOLS, [STRIKE, { dice: '2d6', label: ' Strike ' }]), [
    [`${TOOLS}.rowRolls.1.label`, SAME_ROLL_LABEL],
  ]),
  changed('two rolls of a creature table with the same label', (pkg) => listed(pkg, CREATURE_TABLE, [{ dice: '1d100', label: 'Use' }, { dice: '1d10', label: 'Use' }]), [
    [`${CREATURE_TABLE}.rowRolls.1.label`, SAME_ROLL_LABEL],
  ]),
  changed('a roll of rowRolls with a placeholder that names nothing', (pkg) => listed(pkg, TOOLS, [STRIKE, { dice: '1d6 + {sharpness}', label: 'Parry' }]), [
    [`${TOOLS}.rowRolls.1.dice`, '{sharpness} names no number column of this table, no number or computed field and no part of a resource.'],
  ]),
  changed('a roll of rowRolls reading a field for the GM only, in a table that is not', (pkg) => {
    put(pkg, 'sheet.sections.2.fields.2.gmOnly', true);
    listed(pkg, TOOLS, [STRIKE, { dice: '1d6 + {edge} + {luck}', label: 'Parry' }]);
  }, [[`${TOOLS}.rowRolls.1.dice`, '{luck} reads a part that is for the GM only, in a roll that is not.']]),
  changed('a zeroPool of rowRolls reading a field for the GM only, in a table that is not', (pkg) => {
    put(pkg, 'sheet.sections.2.fields.2.gmOnly', true);
    listed(pkg, TOOLS, [STRIKE, { dice: '{edge}d6kh1', zeroPool: '2d6kl1 + {luck}', label: 'Pool' }]);
  }, [[`${TOOLS}.rowRolls.1.zeroPool`, '{luck} reads a part that is for the GM only, in a roll that is not.']]),
  changed('a target of rowRolls reading a field for the GM only, in a table that is not', (pkg) => {
    put(pkg, 'sheet.sections.2.fields.2.gmOnly', true);
    listed(pkg, TRADES, [{ dice: '1d100', target: 'value', label: 'Work' }, { dice: '1d100', target: 'value + luck', label: 'Teach' }]);
  }, [[`${TRADES}.rowRolls.1.target`, 'This reads "luck", which is for the GM only, from a part that is not.']]),
  changed('a roll of rowRolls with a placeholder that stands nowhere', (pkg) => listed(pkg, TOOLS, [STRIKE, { dice: '4d6kh{edge}', label: 'Parry' }]), [
    [`${TOOLS}.rowRolls.1.dice`, PLACED],
  ]),
  changed('a roll of rowRolls the dice roller refuses', (pkg) => listed(pkg, TOOLS, [STRIKE, { dice: '1d6 / {edge}d6', label: 'Parry' }]), [
    [`${TOOLS}.rowRolls.1.dice`, NOT_ROLLED],
  ]),
  changed('a roll of rowRolls with a roll mode', (pkg) => listed(pkg, TOOLS, [STRIKE, { dice: '1d20 adv', label: 'Parry' }]), [
    [`${TOOLS}.rowRolls.1.dice`, 'A roll in a package cannot use adv or dis: dice.advantage says whether the game rolls twice.'],
  ]),
  changed('a zeroPool of rowRolls beside dice with a number of dice written', (pkg) => listed(pkg, TOOLS, [STRIKE, { dice: '1d6 + {edge}', zeroPool: '2d6kl1', label: 'Parry' }]), [
    [`${TOOLS}.rowRolls.1.zeroPool`, ZERO_POOL_BELONGS],
  ]),
  changed('a zeroPool of rowRolls with a placeholder beside d', (pkg) => listed(pkg, TOOLS, [STRIKE, { dice: '{edge}d6kh1', zeroPool: '{edge}d6', label: 'Pool' }]), [
    [`${TOOLS}.rowRolls.1.zeroPool`, ZERO_POOL_BESIDE_D],
  ]),
  changed('a target of rowRolls the formula language refuses', (pkg) => listed(pkg, TRADES, [{ dice: '1d100', target: 'value', label: 'Work' }, { dice: '1d100', target: '{value}', label: 'Teach' }]), [
    [`${TRADES}.rowRolls.1.target`, 'This character is not part of a formula, at character 1.'],
  ]),
  changed('a target of rowRolls that can be text', (pkg) => listed(pkg, TRADES, [{ dice: '1d100', label: 'Work' }, { dice: '1d100', target: 'if(practised, value, strain_level)', label: 'Teach' }]), [
    [`${TRADES}.rowRolls.1.target`, 'This formula can come to text, and a target is a number.'],
  ]),
  changed('a roll of rowRolls with a placeholder for a computed field that can be text', (pkg) => listed(pkg, TOOLS, [STRIKE, { dice: '1d6 + {strain_level}', label: 'Parry' }]), [
    [`${TOOLS}.rowRolls.1.dice`, TEXT_IN_DICE('strain_level')],
  ]),
  changed('a creature roll of rowRolls with a placeholder for a column of a table of the sheet', (pkg) => listed(pkg, CREATURE_TABLE, [{ dice: '1d100', label: 'Use' }, { dice: '1d6 + {edge}', label: 'Hit' }]), [
    [`${CREATURE_TABLE}.rowRolls.1.dice`, '{edge} names no number column of this table, no number or computed field and no part of a resource.'],
  ]),
  changed('a creature target of rowRolls reading a column of a table of the sheet', (pkg) => listed(pkg, CREATURE_TABLE, [{ dice: '1d100', label: 'Use' }, { dice: '1d100', target: 'edge', label: 'Hit' }]), [
    [`${CREATURE_TABLE}.rowRolls.1.target`, '"edge" names no part of the sheet.'],
  ]),
  changed('2,001 formulas, the targets of row rolls among them', (pkg) => {
    // As "2,001 formulas", with the 24 tables' targets made the targets of four tables' rowRolls of six.
    drop(pkg, 'creatures');
    push(pkg, FIELDS, ...times(982, (i) => ({ id: `more_${i}`, label: 'More', type: 'computed', formula: '1', roll: { dice: '1d6', target: '1' } })));
    push(pkg, 'sheet.sections', ...[6, 6, 6, 6].map((rolls, i) => ({
      id: `table_${i}`, type: 'table', title: 'More', rows: 'free',
      columns: [{ id: 'value', label: 'Value', type: 'number' }],
      rowRolls: times(rolls, (at) => ({ dice: '1d6', target: 'value', label: `Roll ${at}` })),
    })));
  }, [['sheet', 'A package can have 2,000 formulas; this one has 2,001.']]),
  changed('2,001 formulas over the sheet\'s and the creatures\', the targets of a creature\'s row rolls among them', (pkg) => {
    // As "2,001 formulas over the sheet's and the creatures'", with the 18 creature tables' targets made three tables' rowRolls of six.
    push(pkg, FIELDS, ...times(982, (i) => ({ id: `more_${i}`, label: 'More', type: 'computed', formula: '1', roll: { dice: '1d6', target: '1' } })));
    oneTableTarget(pkg);
    push(pkg, 'creatures.sections', ...times(3, (i) => ({
      id: `table_${i}`, type: 'table', title: 'More', rows: 'free',
      columns: [{ id: 'cell', label: 'Cell', type: 'number' }],
      rowRolls: times(6, (at) => ({ dice: '1d6', target: 'cell', label: `Roll ${at}` })),
    })));
  }, [['creatures', 'A package can have 2,000 formulas; this one has 2,001.']]),
];
