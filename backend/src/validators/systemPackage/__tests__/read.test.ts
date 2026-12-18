import fs from 'fs';
import path from 'path';
import { REFUSED, at, bytesOf, drop, exampleAsRead, exampleCopy, push, put } from '../__fixtures__/refused/cases';
import { writePackageDefaults } from '../defaults';
import { largePackageFile } from '../__fixtures__/largePackage';
import { fixedTablesPackage, fullCreaturesPackage, fullPresetsPackage } from '../__fixtures__/maximalPackages';
import { canonicalJson, definitionChecksum, packageChecksum, type JsonValue } from '../canonical';
import { PACKAGE_ISSUES_LISTED, readSystemPackage, type PackageReadResult } from '../read';
import { packageDiceStrings, packageFormulas } from '../parts';
import { packageEntry } from '../../../game-systems/packageEntry';
import { SystemPackageSchema, type SystemPackage } from '../schema';
import { shapeIssues } from '../shape';
import {
  PACKAGE_DICE_MAX, PACKAGE_MAX_BYTES, PACKAGE_MAX_CREATURE_COLUMNS, PACKAGE_MAX_CREATURE_FIELDS, PACKAGE_MAX_CREATURE_FIXED_ROWS,
  PACKAGE_MAX_CREATURE_SECTIONS, PACKAGE_MAX_CREATURE_TEXTS,
} from '../../game-systems/sheetLimits';
import { parseDiceExpression } from '../../../utils/dice-parser';
import { timeBudget } from '../../../__tests__/helpers/timeBudget';

const exampleBytes = fs.readFileSync(path.join(__dirname, '../__fixtures__/examplePackage.json'));

/** A package file read, which the test expects to be accepted. */
function accepted(bytes: Buffer) {
  const result = readSystemPackage(bytes);
  if (!result.ok) throw new Error(`refused: ${JSON.stringify(result.issues)}`);
  return result;
}

/** `value` with the keys of every object in the opposite order. */
function reversed(value: JsonValue): JsonValue {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(reversed);
  return Object.fromEntries(Object.keys(value).reverse().map((key) => [key, reversed(value[key])]));
}

/** A random number generator that gives the same numbers every run. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** What every answer must hold to, accepted or refused. */
function expectWellFormed(result: PackageReadResult): void {
  if (result.ok) return;
  // The answer of last resort is for what is no file at all; no bytes should reach it.
  expect(result.issues).not.toContainEqual({ path: '', reason: 'The file could not be read.' });
  expect(result.issues.length).toBeGreaterThan(0);
  expect(result.issues.length).toBeLessThanOrEqual(PACKAGE_ISSUES_LISTED);
  for (const issue of result.issues) {
    // Printable text only: a text that is not JSON is answered with a few of its own characters, any a person cannot see shown as a question mark.
    expect(issue.reason).toMatch(/^[^\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]{1,400}$/u);
    expect(issue.path).toMatch(/^[\x20-\x7e]{0,503}$/);
  }
}

describe('readSystemPackage', () => {
  it('accepts the example package', () => {
    const result = accepted(exampleBytes);
    expect(result.definition).toEqual(exampleAsRead());
    expect(result.canonical).toBe(canonicalJson(exampleAsRead()));
    expect(result.canonical).toBe(canonicalJson(result.definition as unknown as JsonValue));
    expect(result.checksum).toBe(packageChecksum(result.canonical));
    expect(result.checksum).toMatch(/^[0-9a-f]{64}$/);
  });

  it('gives the canonical text of what the file holds, with its defaults written in, for the largest files too', () => {
    for (const bytes of [
      exampleBytes, largePackageFile('large-package'), fixedTablesPackage('fixed-tables'), fullPresetsPackage('full-presets'),
      fullCreaturesPackage('full-creatures'),
    ]) {
      const result = accepted(bytes);
      const file = JSON.parse(bytes.toString('utf8')) as SystemPackage;
      writePackageDefaults(file, 'file');
      const canonical = canonicalJson(file as unknown as JsonValue);
      expect(result.canonical === canonical).toBe(true);
      expect(result.checksum).toBe(packageChecksum(canonical));
    }
  });

  it('remembers the checksum for the package it gives, so nothing after it works the text out again', () => {
    const result = accepted(exampleBytes);
    const name = result.definition.name;
    // Asked for a package that has changed since, the remembered checksum is that of what was read.
    result.definition.name = 'Changed';
    expect(definitionChecksum(result.definition)).toBe(result.checksum);
    result.definition.name = name;
  });

  it('gives the same canonical text and checksum whatever the key order', () => {
    const asWritten = accepted(exampleBytes);
    const backwards = accepted(Buffer.from(JSON.stringify(reversed(exampleCopy()), null, '\t')));
    const compact = accepted(bytesOf(exampleCopy()));
    expect(backwards.canonical).toBe(asWritten.canonical);
    expect(backwards.checksum).toBe(asWritten.checksum);
    expect(compact.checksum).toBe(asWritten.checksum);
  });

  it('gives another checksum when anything it holds differs', () => {
    const pkg = exampleCopy();
    put(pkg, 'presets.1.data.grit', 41);
    expect(accepted(bytesOf(pkg)).checksum).not.toBe(accepted(exampleBytes).checksum);
  });

  it('says where a file that is not JSON goes wrong: the line, the column and the text there', () => {
    const text = exampleBytes.toString('utf8');
    const refusal = (changed: string) => readSystemPackage(Buffer.from(changed, 'utf8'));
    // A comma left out after the name field.
    expect(refusal(text.replace('{ "id": "name", "label": "Name", "type": "text" },', '{ "id": "name", "label": "Name", "type": "text" }'))).toEqual({
      ok: false,
      issues: [{ path: '', reason: 'The file is not readable JSON. The first mistake is on line 24 at column 11: {' }],
    });
    // Quotes a word processor curls, and a comma left after the last entry of a list.
    expect(refusal(text.replace('"name": "Brine & Bellows"', '"name": \u201cBrine & Bellows\u201d'))).toEqual({
      ok: false,
      issues: [{ path: '', reason: 'The file is not readable JSON. The first mistake is on line 4 at column 11: "name": \u201cBrine & Bellows...' }],
    });
    expect(refusal(text.replace('"The CozyVTT project"]', '"The CozyVTT project",]'))).toEqual({
      ok: false,
      issues: [{ path: '', reason: 'The file is not readable JSON. The first mistake is on line 6 at column 37: ...["The CozyVTT project",],' }],
    });
    expect(refusal('{"cozyVttPackage": 1,\n  "id": "half"')).toEqual({
      ok: false,
      issues: [{ path: '', reason: 'The file is not readable JSON: it ends on line 2 at column 15 before it is complete.' }],
    });
    expect(refusal(' \n ')).toEqual({ ok: false, issues: [{ path: '', reason: 'The file is empty.' }] });
  });

  it('reads a file that starts with a byte order mark', () => {
    expect(accepted(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), exampleBytes])).checksum).toBe(accepted(exampleBytes).checksum);
  });

  it('accepts a file of exactly the size limit', () => {
    const padded = Buffer.concat([exampleBytes, Buffer.alloc(PACKAGE_MAX_BYTES - exampleBytes.length, 0x20)]);
    expect(padded.length).toBe(PACKAGE_MAX_BYTES);
    expect(readSystemPackage(padded).ok).toBe(true);
  });

  it('reads a file nested exactly as deep as the limit, which is deeper than the format goes', () => {
    const pkg = exampleCopy();
    let deep: JsonValue = 1;
    for (let i = 0; i < 28; i++) deep = { a: deep };
    put(pkg, 'presets.1.data.deep', deep);
    // Not too deep to read, so it is read, and refused for what it holds.
    expect(readSystemPackage(bytesOf(pkg))).toEqual({
      ok: false,
      issues: [{ path: 'presets.1.data.deep', reason: 'The sheet has no part with this id.' }],
    });
  });

  it('accepts a package with only what the format requires', () => {
    const pkg = exampleCopy();
    for (const key of ['authors', 'description', 'tint', 'table', 'lookups', 'presets', 'dice']) delete pkg[key];
    // One formula of the example reads the lookup that went.
    expect(readSystemPackage(bytesOf(pkg))).toEqual({
      ok: false,
      issues: [{ path: 'sheet.sections.2.fields.1.formula', reason: '"strain_table" names no lookup of the package.' }],
    });
    put(pkg, 'sheet.sections.2.fields.1.formula', 'strain.current * 10');
    expect(readSystemPackage(bytesOf(pkg)).ok).toBe(true);
  });

  it('takes a dice block without check, which nothing reads, and keeps a check that is written', () => {
    const pkg = exampleCopy();
    put(pkg, 'dice', { advantage: true });
    const read = accepted(bytesOf(pkg));
    expect(read.definition.dice).toEqual({ advantage: true });
    put(pkg, 'dice', {});
    expect(accepted(bytesOf(pkg)).definition.dice).toEqual({});
    expect(accepted(exampleBytes).definition.dice).toEqual({ check: 'd100-under', advantage: false });
  });

  it('keeps the checksum a package without creatures had before a package could describe them', () => {
    const pkg = exampleCopy();
    drop(pkg, 'creatures');
    // Tinker, a pool, Hammer, a pool that counts, Extra dice and Heave, the Trades' Total and the Weapons came later still.
    drop(pkg, 'sheet.sections.9');
    drop(pkg, 'sheet.sections.4.columns.3');
    drop(pkg, 'sheet.sections.1.fields.9');
    drop(pkg, 'sheet.sections.1.fields.8');
    drop(pkg, 'sheet.sections.1.fields.7');
    drop(pkg, 'sheet.sections.1.fields.6');
    // The example's starting sheets as they were then.
    put(pkg, 'presets.0.data', {});
    put(pkg, 'presets.1.data', { calling: 'pilot', grit: 40, knack: 65, nerve: 55 });
    // The example's checksum without its creatures, with integer written into every number.
    expect(accepted(bytesOf(pkg)).checksum).toBe('13c572f7e58c4c979c83da4535b642cf0ad1ac43f50423cf82be04a28dcbbc34');
  });

  it('accepts creatures whose ids are the sheet\'s, and a lookup read by a creature\'s formula', () => {
    const pkg = exampleCopy();
    expect(at(pkg, 'creatures.sections.0.fields.0.id')).toBe(at(pkg, 'sheet.sections.1.fields.0.id'));
    put(pkg, 'creatures.sections.0.fields.3', { id: 'mood', label: 'Mood', type: 'computed', formula: 'lookup(strain_table, floor(knack / 30))' });
    put(pkg, 'creatures.initiative', { kind: 'field', field: 'nerve' });
    expect(readSystemPackage(bytesOf(pkg)).ok).toBe(true);
  });

  it('accepts creatures with only what the block requires, and hit points the package fixes', () => {
    const pkg = exampleCopy();
    put(pkg, 'creatures', { sections: [{ id: 'makings', type: 'group', title: 'Makings', fields: [{ id: 'grit', label: 'Grit', type: 'number' }] }] });
    expect(readSystemPackage(bytesOf(pkg)).ok).toBe(true);
    put(pkg, 'creatures.hitPoints', { max: 12 });
    put(pkg, 'creatures.texts', []);
    expect(readSystemPackage(bytesOf(pkg)).ok).toBe(true);
  });

  it('accepts initiative from a field, and none', () => {
    const pkg = exampleCopy();
    put(pkg, 'table.initiative', { kind: 'field', field: 'knack_tens' });
    expect(readSystemPackage(bytesOf(pkg)).ok).toBe(true);
    put(pkg, 'table.initiative', { kind: 'none' });
    expect(readSystemPackage(bytesOf(pkg)).ok).toBe(true);
  });

  it('accepts a roll that reads a part of a resource', () => {
    const pkg = exampleCopy();
    put(pkg, 'sheet.sections.1.fields.5.roll.dice', '1d6 + {strain.current} - {stamina.maximum}');
    expect(readSystemPackage(bytesOf(pkg)).ok).toBe(true);
    put(pkg, 'sheet.sections.3.temporary', true);
    put(pkg, 'sheet.sections.1.fields.5.roll.dice', '1d6 + {stamina.temporary}');
    expect(readSystemPackage(bytesOf(pkg)).ok).toBe(true);
  });

  it('accepts a roll and a formula that read a maximum the player writes', () => {
    const pkg = exampleCopy();
    put(pkg, 'sheet.sections.2.fields.0', { id: 'strain', label: 'Strain', type: 'resource' });
    put(pkg, 'sheet.sections.1.fields.5.roll.dice', '1d6 + {strain.maximum}');
    put(pkg, 'sheet.sections.1.fields.5.formula', 'floor(strain.maximum / 2)');
    put(pkg, 'sheet.sections.1.fields.0.roll.target', 'grit + strain.maximum');
    put(pkg, 'presets.1.data.strain', { current: 1, maximum: 8 });
    expect(readSystemPackage(bytesOf(pkg))).toMatchObject({ ok: true });
  });

  it('accepts a computed field for the GM only, and rolls for the GM that read what is the GM\'s', () => {
    const pkg = exampleCopy();
    put(pkg, 'sheet.sections.1.fields.5.gmOnly', true);
    // Heave reads Haul.
    put(pkg, 'sheet.sections.1.fields.9.gmOnly', true);
    put(pkg, 'sheet.sections.2.fields.2.gmOnly', true);
    put(pkg, 'sheet.sections.1.fields.5.roll.dice', '1d6 + {haul} + {luck}');
    put(pkg, 'sheet.sections.5.gmOnly', true);
    put(pkg, 'sheet.sections.5.rowRoll.dice', '1d6 + {edge} + {luck}');
    expect(readSystemPackage(bytesOf(pkg))).toMatchObject({ ok: true });
  });

  it('counts a preset\'s text as a sheet does: a symbol outside the first plane is one', () => {
    const pkg = exampleCopy();
    put(pkg, 'presets.1.data.motto', '\u{1f525}'.repeat(1000));
    expect(readSystemPackage(bytesOf(pkg))).toMatchObject({ ok: true });
  });

  it('counts the characters of a text as symbols, so one outside the first plane is one', () => {
    const pkg = exampleCopy();
    put(pkg, 'table.conditions.0.abbreviation', '\u{1f525}'.repeat(4));
    put(pkg, 'sheet.sections.1.fields.0.label', '\u{1f525}'.repeat(200));
    put(pkg, 'table.conditions.0.name', '\u{1f525}'.repeat(30));
    expect(readSystemPackage(bytesOf(pkg))).toMatchObject({ ok: true });
  });

  it('reads a zero written with a minus sign as zero', () => {
    const text = JSON.stringify(exampleCopy()).replace('"label":"Luck","type":"number","min":0,', '"label":"Luck","type":"number","min":-0,');
    expect(text).toContain('-0');
    const result = accepted(Buffer.from(text));
    const wear = result.definition.sheet.sections[2];
    if (wear.type !== 'group' || wear.fields[2].type !== 'number') throw new Error('the example has no number there');
    expect(Object.is(wear.fields[2].min, 0)).toBe(true);
    expect(result.checksum).toBe(accepted(exampleBytes).checksum);
  });

  it('accepts whole numbers for a whole-number field, and a label on a roll', () => {
    const pkg = exampleCopy();
    put(pkg, 'sheet.sections.2.fields.2.default', 10);
    put(pkg, 'sheet.sections.1.fields.0.roll.label', 'Grit');
    put(pkg, 'sheet.sections.5.rowRoll.label', 'Use it');
    expect(readSystemPackage(bytesOf(pkg))).toMatchObject({ ok: true });
  });

  it('takes whole numbers where a number leaves integer out, and writes that into the package', () => {
    const pkg = exampleCopy();
    put(pkg, 'sheet.sections.1.fields.0.default', 45.5);
    put(pkg, 'sheet.sections.4.columns.1.max', 98.5);
    expect(readSystemPackage(bytesOf(pkg))).toEqual({
      ok: false,
      issues: [
        { path: 'sheet.sections.1.fields.0.default', reason: 'This must be a whole number, since integer is not false.' },
        { path: 'sheet.sections.4.columns.1.max', reason: 'This must be a whole number, since integer is not false.' },
      ],
    });

    put(pkg, 'sheet.sections.1.fields.0.integer', false);
    put(pkg, 'sheet.sections.4.columns.1.integer', false);
    const read = accepted(bytesOf(pkg));
    const makings = read.definition.sheet.sections[1];
    const trades = read.definition.sheet.sections[4];
    const creature = read.definition.creatures?.sections[1];
    if (makings.type !== 'group' || trades.type !== 'table' || creature?.type !== 'table') throw new Error('the example has changed');
    expect(makings.fields.slice(0, 3).map((field) => (field.type === 'number' ? field.integer : 'none'))).toEqual([false, true, false]);
    expect(trades.columns.map((column) => (column.type === 'number' ? column.integer : 'none'))).toEqual(['none', false, 'none', 'none']);
    expect(creature.columns.map((column) => (column.type === 'number' ? column.integer : 'none'))).toEqual(['none', true]);
    expect(read.canonical).toBe(canonicalJson(read.definition as unknown as JsonValue));
  });

  it('lets the resource table.hitPoints names go below zero, and no other', () => {
    const pkg = exampleCopy();
    put(pkg, 'sheet.sections.3.belowZero', true);
    expect(accepted(bytesOf(pkg)).definition.sheet.sections[3]).toMatchObject({ id: 'stamina', belowZero: true });
    put(pkg, 'sheet.sections.2.fields.0.belowZero', true);
    expect(readSystemPackage(bytesOf(pkg))).toEqual({
      ok: false,
      issues: [{ path: 'sheet.sections.2.fields.0.belowZero', reason: 'Only the resource table.hitPoints names can go below zero.' }],
    });
  });

  it('lets a resource start empty, but never the hit points', () => {
    const pkg = exampleCopy();
    const wear = accepted(bytesOf(pkg)).definition.sheet.sections[2];
    expect(wear.type === 'group' ? wear.fields[0] : null).toMatchObject({ id: 'strain', starts: 'empty' });
    put(pkg, 'sheet.sections.3.starts', 'empty');
    expect(readSystemPackage(bytesOf(pkg))).toEqual({
      ok: false,
      issues: [{ path: 'sheet.sections.3.starts', reason: 'Hit points start full, so the resource table.hitPoints names cannot start empty.' }],
    });
  });

  it('lets a roll read a field named adv or dis', () => {
    const pkg = exampleCopy();
    put(pkg, 'sheet.sections.1.fields.5.id', 'adv');
    put(pkg, 'sheet.sections.1.fields.4.id', 'dis');
    put(pkg, 'sheet.sections.1.fields.5.roll.dice', '1d6 + {adv} - {dis}');
    put(pkg, 'sheet.sections.1.fields.9.formula', 'adv + extra_dice');
    put(pkg, 'table.initiative.expression', '1d10 + {dis}');
    expect(readSystemPackage(bytesOf(pkg))).toMatchObject({ ok: true });
  });

  it('accepts text with the two joiners that scripts and emoji need', () => {
    const pkg = exampleCopy();
    put(pkg, 'sheet.sections.1.fields.0.label', 'Grit \u{1f468}\u200d\u{1f33e} \u0646\u200c\u0647');
    expect(readSystemPackage(bytesOf(pkg))).toMatchObject({ ok: true });
  });

  it('reads a zero written with a minus sign as zero wherever it is', () => {
    const text = JSON.stringify(exampleCopy())
      .replace('"grit":40', '"grit":40,"luck":-0,"tools":[{"id":"a","edge":-0},{"id":"b","edge":-0.0}],"trades":{"caulk":{"value":-0}}')
      .replace('[0,3,"Fresh"]', '[-0,3,-0e0]');
    const result = accepted(Buffer.from(text));
    const data = result.definition.presets?.[1].data as { luck: number; tools: { edge: number }[]; trades: { caulk: { value: number } } };
    expect(Object.is(data.luck, 0)).toBe(true);
    expect(Object.is(data.tools[0].edge, 0)).toBe(true);
    expect(Object.is(data.tools[1].edge, 0)).toBe(true);
    expect(Object.is(data.trades.caulk.value, 0)).toBe(true);
    const row = result.definition.lookups?.strain_table[0] ?? [];
    expect(Object.is(row[0], 0)).toBe(true);
    expect(Object.is(row[2], 0)).toBe(true);
    expect(result.canonical).not.toContain('-0');
  });

  it('reads dice in either letter case', () => {
    const pkg = exampleCopy();
    put(pkg, 'sheet.sections.1.fields.5.roll.dice', '4D6KH3 + {haul}');
    expect(readSystemPackage(bytesOf(pkg)).ok).toBe(true);
  });

  it('accepts a placeholder beside d, as the number of dice or the size of a die, wherever a roll is', () => {
    const accepts = (dotted: string, dice: string) => {
      const pkg = exampleCopy();
      put(pkg, dotted, dice);
      expect([dotted, dice, readSystemPackage(bytesOf(pkg)).ok]).toEqual([dotted, dice, true]);
    };
    for (const dice of ['{grit}d6', '{grit}d6kh1', '{grit}D6', '1d{haul}', 'd{haul}', '{grit}d{haul}', '2d6 + {grit}d6', '{grit}d%', '{stamina.current}d6', '6 - {grit}d6kh1']) {
      accepts('sheet.sections.1.fields.5.roll.dice', dice);
    }
    accepts('sheet.sections.5.rowRoll.dice', '{edge}d6');
    accepts('table.initiative.expression', '{knack}d6');
    accepts('creatures.sections.0.fields.0.roll.dice', '{grit}d6kh1');
    accepts('creatures.sections.1.rowRoll.dice', '{value}d10');
    accepts('creatures.initiative.expression', '1d{knack_tens}');
  });

  it('accepts a zeroPool beside dice that take every number of dice from the sheet, wherever a roll is', () => {
    const accepts = (dotted: string, roll: JsonValue) => {
      const pkg = exampleCopy();
      put(pkg, dotted, roll);
      const read = readSystemPackage(bytesOf(pkg));
      expect([dotted, roll, read.ok ? [] : read.issues]).toEqual([dotted, roll, []]);
    };
    const field = 'sheet.sections.1.fields.5.roll';
    for (const [dice, zeroPool] of [
      ['{grit}d6kh1', '2d6kl1'], ['{grit}d6kh1', '2d6kl1 + {haul}'], ['{grit}d6 + {knack}d6', '2d6kl1'], ['{grit}d{haul}', '1d6'],
      ['{grit}d6 + 3', '1d6 - {stamina.current}'], ['6 - {grit}d6kh1', '0d6'], ['{grit}d%', '2d%kl1'], ['{grit}d6kh1', '0'],
    ]) {
      accepts(field, { dice, zeroPool });
    }
    accepts(field, { dice: '{grit}d6kh1', zeroPool: '2d6kl1', target: 'grit', label: 'Pool' });
    accepts('sheet.sections.5.rowRoll', { dice: '{edge}d6kh1', zeroPool: '2d6kl1 + {edge}' });
    accepts('creatures.sections.0.fields.0.roll', { dice: '{grit}d6kh1', zeroPool: '2d6kl1' });
    accepts('creatures.sections.1.rowRoll', { dice: '{value}d10', zeroPool: '2d10kl1 + {value}' });
  });

  it('accepts a count of successes wherever a roll is, its number of dice from the sheet or written, with a zeroPool beside it', () => {
    const accepts = (dotted: string, roll: JsonValue) => {
      const pkg = exampleCopy();
      put(pkg, dotted, roll);
      const read = readSystemPackage(bytesOf(pkg));
      expect([dotted, roll, read.ok ? [] : read.issues]).toEqual([dotted, roll, []]);
    };
    const field = 'sheet.sections.1.fields.5.roll';
    const rolls: { [key: string]: JsonValue }[] = [
      { dice: '{grit}d6>=5' }, { dice: '{grit}d6<=2' }, { dice: '{grit}d6=2,4,6x2' }, { dice: '{grit}D6=6X2' }, { dice: '{grit}d%>=96' },
      { dice: '6d6>=5' }, { dice: '10d6=2,4,6x2' }, { dice: '1d20 + {grit}d6>=5' }, { dice: '{grit}d6>=5 + {haul}' }, { dice: '{grit}d6>=5 + {knack}d6<=2' },
      { dice: '{grit}d6>=5', zeroPool: '1d6>=6' }, { dice: '{grit}d6=2,4,6x2', zeroPool: '2d6=6' }, { dice: '{grit}d6>=5', zeroPool: '0' },
      { dice: '{grit}d6kh1', zeroPool: '1d6>=6' }, { dice: '{grit}d6>=5', zeroPool: '2d6kl1' }, { dice: '{grit}d6>=5', target: 'grit', label: 'Mend' },
    ];
    for (const roll of rolls) accepts(field, roll);
    accepts('sheet.sections.5.rowRoll', { dice: '{edge}d6>=5', zeroPool: '1d6>=6' });
    accepts('table.initiative.expression', '{knack}d6>=5');
    accepts('creatures.sections.0.fields.0.roll', { dice: '{grit}d6=6x2', zeroPool: '1d6=6' });
    accepts('creatures.sections.1.rowRoll', { dice: '{value}d10>=8' });
  });

  it('keeps a count of successes as the file wrote it', () => {
    const pkg = exampleCopy();
    put(pkg, 'sheet.sections.1.fields.5.roll', { dice: '{grit}D6=2,4,6X2', zeroPool: '1d6>=6' });
    const makings = accepted(bytesOf(pkg)).definition.sheet.sections[1];
    expect(makings.type === 'group' ? makings.fields[5] : null).toMatchObject({ roll: { dice: '{grit}D6=2,4,6X2', zeroPool: '1d6>=6' } });
  });

  it('accepts a zeroPool of a roll for the GM that reads what is the GM\'s', () => {
    const pkg = exampleCopy();
    put(pkg, 'sheet.sections.1.fields.5.gmOnly', true);
    // Heave reads Haul.
    put(pkg, 'sheet.sections.1.fields.9.gmOnly', true);
    put(pkg, 'sheet.sections.2.fields.2.gmOnly', true);
    put(pkg, 'sheet.sections.1.fields.5.roll', { dice: '{luck}d6kh1', zeroPool: '2d6kl1 + {luck}' });
    expect(readSystemPackage(bytesOf(pkg))).toMatchObject({ ok: true });
  });

  it('keeps a roll\'s zeroPool as the file wrote it', () => {
    const pkg = exampleCopy();
    put(pkg, 'sheet.sections.1.fields.5.roll', { dice: '{grit}d6kh1', zeroPool: '2d6kl1' });
    const read = accepted(bytesOf(pkg));
    const makings = read.definition.sheet.sections[1];
    expect(makings.type === 'group' ? makings.fields[5] : null).toMatchObject({ roll: { dice: '{grit}d6kh1', zeroPool: '2d6kl1' } });
  });

  it('checks a zeroPool of 200 characters made of placeholders without delay', () => {
    const texts = ['{grit}'.repeat(33), `${'{grit}+'.repeat(28)}1d6`, '{grit}d'.repeat(28), `{${'a'.repeat(198)}}`, '{'.repeat(200), '{a'.repeat(100)];
    const started = Date.now();
    const answers = texts.map((zeroPool) => {
      expect(zeroPool.length).toBeLessThanOrEqual(PACKAGE_DICE_MAX);
      const pkg = exampleCopy();
      put(pkg, 'sheet.sections.1.fields.5.roll', { dice: '{grit}d6kh1', zeroPool });
      const result = readSystemPackage(bytesOf(pkg));
      expectWellFormed(result);
      return result.ok;
    });
    expect(Date.now() - started).toBeLessThan(timeBudget(1000));
    expect(answers).toEqual([false, true, false, false, false, false]);
  });

  it('accepts a roll for the GM that takes its dice from what is the GM\'s', () => {
    const pkg = exampleCopy();
    put(pkg, 'sheet.sections.1.fields.5.gmOnly', true);
    // Heave reads Haul.
    put(pkg, 'sheet.sections.1.fields.9.gmOnly', true);
    put(pkg, 'sheet.sections.2.fields.2.gmOnly', true);
    put(pkg, 'sheet.sections.1.fields.5.roll.dice', '{luck}d{haul}');
    expect(readSystemPackage(bytesOf(pkg))).toMatchObject({ ok: true });
  });

  it('checks a dice text of 200 characters made of placeholders without delay', () => {
    const texts = [
      '{grit}'.repeat(33), `${'{grit}d{haul}+'.repeat(14)}1`, '{grit}d'.repeat(28), 'd{haul}'.repeat(28), `{${'a'.repeat(198)}}`,
      '{'.repeat(200), '{a'.repeat(100), `${'{grit}+'.repeat(28)}1d6`,
    ];
    const started = Date.now();
    const answers = texts.map((dice) => {
      expect(dice.length).toBeLessThanOrEqual(PACKAGE_DICE_MAX);
      const pkg = exampleCopy();
      put(pkg, 'sheet.sections.1.fields.5.roll.dice', dice);
      const result = readSystemPackage(bytesOf(pkg));
      expectWellFormed(result);
      return result.ok;
    });
    expect(Date.now() - started).toBeLessThan(timeBudget(1000));
    expect(answers).toEqual([false, true, false, false, false, false, false, true]);
  });

  it('lets two tables give their columns and rows the same ids', () => {
    const pkg = exampleCopy();
    put(pkg, 'sheet.sections.5.columns.2.id', 'value');
    put(pkg, 'sheet.sections.5.rowRoll.dice', '1d6 + {value}');
    expect(readSystemPackage(bytesOf(pkg)).ok).toBe(true);
  });

  describe('a number that goes back after a roll', () => {
    it('is accepted on a number field with a default, which a preset sets, and kept as the file wrote it', () => {
      const pkg = exampleCopy();
      put(pkg, 'sheet.sections.1.fields.0.afterRoll', 'reset');
      expect(at(pkg, 'presets.1.data.grit')).toBe(40);
      const makings = accepted(bytesOf(pkg)).definition.sheet.sections[1];
      if (makings.type !== 'group') throw new Error('the example\'s second section is no group');
      expect(makings.fields[0]).toMatchObject({ id: 'grit', default: 50, afterRoll: 'reset' });
    });

    it('is accepted with no default where 0 is within the bounds, or where there are none, and on a field for the GM only', () => {
      for (const bounds of [{ min: 0, max: 99 }, { min: -5, max: 5 }, { min: -5, max: 0 }, {}]) {
        const pkg = exampleCopy();
        const luck = 'sheet.sections.2.fields.2';
        drop(pkg, `${luck}.min`);
        drop(pkg, `${luck}.max`);
        for (const [key, value] of Object.entries(bounds)) put(pkg, `${luck}.${key}`, value);
        put(pkg, `${luck}.afterRoll`, 'reset');
        put(pkg, `${luck}.gmOnly`, true);
        expect(readSystemPackage(bytesOf(pkg))).toMatchObject({ ok: true });
      }
    });

    it('is accepted with a default where 0 is outside the bounds', () => {
      const pkg = exampleCopy();
      put(pkg, 'sheet.sections.2.fields.2.min', 1);
      put(pkg, 'sheet.sections.2.fields.2.default', 1);
      put(pkg, 'sheet.sections.2.fields.2.afterRoll', 'reset');
      expect(readSystemPackage(bytesOf(pkg))).toMatchObject({ ok: true });
    });

    it('changes the checksum, as any key does', () => {
      const pkg = exampleCopy();
      put(pkg, 'sheet.sections.1.fields.0.afterRoll', 'reset');
      expect(accepted(bytesOf(pkg)).checksum).not.toBe(accepted(exampleBytes).checksum);
    });

    it('is accepted on a creature\'s number field with a default, and kept as the file wrote it', () => {
      const pkg = exampleCopy();
      put(pkg, 'creatures.sections.0.fields.0.afterRoll', 'reset');
      const read = accepted(bytesOf(pkg));
      const makings = read.definition.creatures?.sections[0];
      if (makings?.type !== 'group') throw new Error('the example creature\'s first section is no group');
      expect(makings.fields[0]).toMatchObject({ id: 'grit', default: 50, afterRoll: 'reset' });
      expect(read.checksum).not.toBe(accepted(exampleBytes).checksum);
    });

    it('is accepted on a creature\'s number field with no default where 0 is within the bounds, or where there are none', () => {
      for (const bounds of [{ min: 0, max: 99 }, { min: -5, max: 0 }, {}]) {
        const pkg = exampleCopy();
        const nerve = 'creatures.sections.0.fields.2';
        drop(pkg, `${nerve}.min`);
        drop(pkg, `${nerve}.max`);
        drop(pkg, `${nerve}.default`);
        for (const [key, value] of Object.entries(bounds)) put(pkg, `${nerve}.${key}`, value);
        put(pkg, `${nerve}.afterRoll`, 'reset');
        expect(readSystemPackage(bytesOf(pkg))).toMatchObject({ ok: true });
      }
    });
  });

  describe('a worked-out column', () => {
    const total = { id: 'total', label: 'Total', type: 'computed', formula: 'if(practised, value + floor(grit / 10), value)' };

    it('is accepted in a table with fixed rows beside its label column, read by the row\'s placeholder and target, and kept as the file wrote it', () => {
      // The example's Trades work their Total out.
      const pkg = exampleCopy();
      put(pkg, 'sheet.sections.4.rowRoll', { dice: '1d100 + {total}', target: 'total' });
      const read = accepted(bytesOf(pkg));
      expect(read.definition.sheet.sections[4]).toMatchObject({ columns: [{ type: 'label' }, { type: 'number' }, { type: 'boolean' }, total] });
      expect(packageFormulas(read.definition)).toContainEqual({ kind: 'column', id: 'total', path: 'sheet.sections.4.columns.3.formula', source: total.formula });
    });

    it('is accepted in a table with free rows, read by another column of the row, by the row\'s roll and by its target, and may come to text', () => {
      const pkg = exampleCopy();
      push(pkg, 'sheet.sections.5.columns',
        { id: 'grade', label: 'Grade', type: 'computed', formula: 'lookup(strain_table, reach)' },
        { id: 'reach', label: 'Reach', type: 'computed', formula: 'edge + knack_tens + strain.current' });
      put(pkg, 'sheet.sections.5.rowRoll', { dice: '{reach}d6', zeroPool: '1d6 + {edge}', target: 'reach * 2' });
      expect(accepted(bytesOf(pkg)).definition.sheet.sections[5]).toMatchObject({ rowRoll: { dice: '{reach}d6', target: 'reach * 2' } });
    });

    it('is accepted in a creature\'s table, read by its row\'s roll', () => {
      const pkg = exampleCopy();
      push(pkg, 'creatures.sections.1.columns', { id: 'best', label: 'Best', type: 'computed', formula: 'value + knack_tens' });
      put(pkg, 'creatures.sections.1.rowRoll', { dice: '1d100 + {best}', target: 'best' });
      expect(readSystemPackage(bytesOf(pkg))).toMatchObject({ ok: true });
    });

    it('is accepted in a table for the GM only reading what is the GM\'s, its roll reading it', () => {
      const pkg = exampleCopy();
      put(pkg, 'sheet.sections.2.fields.2.gmOnly', true);
      put(pkg, 'sheet.sections.5.gmOnly', true);
      push(pkg, 'sheet.sections.5.columns', { id: 'reach', label: 'Reach', type: 'computed', formula: 'edge + luck' });
      put(pkg, 'sheet.sections.5.rowRoll.dice', '1d6 + {reach}');
      expect(readSystemPackage(bytesOf(pkg))).toMatchObject({ ok: true });
    });

    it('counts once towards the formulas of a package at the limit', () => {
      // As the case "2,001 formulas, worked-out columns among them", with one column fewer.
      const pkg = exampleCopy();
      drop(pkg, 'creatures');
      push(pkg, 'sheet.sections.1.fields', ...Array.from({ length: 982 }, (_, i) => ({ id: `more_${i}`, label: 'More', type: 'computed', formula: '1', roll: { dice: '1d6', target: '1' } })));
      push(pkg, 'sheet.sections.5.columns', ...Array.from({ length: 23 }, (_, i) => ({ id: `more_column_${i}`, label: 'Worked', type: 'computed', formula: 'edge' })));
      expect(packageFormulas(accepted(bytesOf(pkg)).definition)).toHaveLength(2000);
    });
  });

  describe('several rolls on a row', () => {
    const attack = { dice: '1d20 + {edge}', label: 'Attack' };
    const damage = { dice: '{edge}d6kh1', zeroPool: '2d6kl1', label: 'Damage' };
    /** The example with `rolls` as the rowRolls of the table at `table`, in place of its rowRoll. */
    const listing = (table: string, rolls: JsonValue[]) => {
      const pkg = exampleCopy();
      drop(pkg, `${table}.rowRoll`);
      put(pkg, `${table}.rowRolls`, rolls);
      return pkg;
    };

    it('takes a list of one, of two and of six, each roll with its own dice, zeroPool and target, and keeps it as the file wrote it', () => {
      for (const rolls of [
        [attack],
        [attack, damage],
        Array.from({ length: 6 }, (_, i) => ({ dice: `${i + 1}d6 + {edge}`, label: `Roll ${i + 1}`, target: `edge + ${i}` })),
      ]) {
        const read = accepted(bytesOf(listing('sheet.sections.5', rolls)));
        expect(read.definition.sheet.sections[5]).toEqual(expect.objectContaining({ rowRolls: rolls }));
        expect(read.definition.sheet.sections[5]).not.toHaveProperty('rowRoll');
      }
    });

    it('takes a list in a table with fixed rows, each target reading the row, and in a creature\'s table', () => {
      expect(readSystemPackage(bytesOf(listing('sheet.sections.4', [
        { dice: '1d100', target: 'value', label: 'Work' }, { dice: '1d100', target: 'floor(value / 2)', label: 'Teach' },
      ])))).toMatchObject({ ok: true });
      expect(readSystemPackage(bytesOf(listing('creatures.sections.1', [
        { dice: '1d100', target: 'value', label: 'Use' }, { dice: '{value}d10>=8', label: 'Count' },
      ])))).toMatchObject({ ok: true });
    });

    it('takes rolls whose labels differ by more than letter case and outer spaces, and a roll that reads a worked-out column', () => {
      const pkg = listing('sheet.sections.5', [{ dice: '1d6', label: 'Strike' }, { dice: '2d6', label: 'Strike twice' }, { dice: '1d20 + {reach}', target: 'reach', label: 'Reach' }]);
      push(pkg, 'sheet.sections.5.columns', { id: 'reach', label: 'Reach', type: 'computed', formula: 'edge * 2' });
      expect(readSystemPackage(bytesOf(pkg))).toMatchObject({ ok: true });
    });

    it('takes a roll of a list for the GM only reading what is the GM\'s, in a table for the GM only', () => {
      const pkg = listing('sheet.sections.5', [attack, { dice: '1d6 + {luck}', target: 'luck', label: 'Luck' }]);
      put(pkg, 'sheet.sections.2.fields.2.gmOnly', true);
      put(pkg, 'sheet.sections.5.gmOnly', true);
      expect(readSystemPackage(bytesOf(pkg))).toMatchObject({ ok: true });
    });

    it('lists every dice text and target of the list, each at its place', () => {
      const pkg = listing('sheet.sections.5', [attack, { ...damage, target: 'edge * 2' }]);
      const { definition } = accepted(bytesOf(pkg));
      expect(packageDiceStrings(definition).filter((dice) => dice.path.startsWith('sheet.sections.5.'))).toEqual([
        { path: 'sheet.sections.5.rowRolls.0.dice', source: '1d20 + {edge}', placeholders: ['edge'] },
        { path: 'sheet.sections.5.rowRolls.1.dice', source: '{edge}d6kh1', placeholders: ['edge'] },
        { path: 'sheet.sections.5.rowRolls.1.zeroPool', source: '2d6kl1', placeholders: [] },
      ]);
      expect(packageFormulas(definition).filter((formula) => formula.path.startsWith('sheet.sections.5.'))).toEqual([
        { kind: 'rowTarget', id: 'tools', path: 'sheet.sections.5.rowRolls.1.target', source: 'edge * 2' },
      ]);
    });

    it('reads a package of 99 tables, each with six rolls of the longest dice and a zeroPool on its rows, in bounded time', () => {
      // Every dice text a package can hold on its tables: 99 tables beside the name's group, six rolls each, a dice text and a zeroPool of 200 characters.
      const longest = (start: string): string => `${start}${' + {edge}'.repeat(Math.floor((200 - start.length) / 9))}`.padEnd(200, ' ');
      const pkg = exampleCopy();
      drop(pkg, 'creatures');
      put(pkg, 'sheet.sections', [at(exampleCopy(), 'sheet.sections.0'), ...Array.from({ length: 99 }, (_, i) => ({
        id: `table_${i}`, type: 'table', title: 'Tools', rows: 'free',
        columns: [{ id: 'edge', label: 'Edge', type: 'number', min: 0, max: 10 }],
        rowRolls: Array.from({ length: 6 }, (__, roll) => ({ dice: longest('{edge}d6kh1'), zeroPool: longest('2d6kl1'), target: 'edge + 1', label: `Roll ${roll}` })),
      }))]);
      put(pkg, 'table', {});
      drop(pkg, 'presets');
      const started = Date.now();
      const read = accepted(bytesOf(pkg));
      expect(Date.now() - started).toBeLessThan(timeBudget(2000));
      expect(packageDiceStrings(read.definition)).toHaveLength(99 * 6 * 2);
      expect(packageFormulas(read.definition)).toHaveLength(99 * 6);
    });

    it('counts each target of the list towards the formulas of a package at the limit', () => {
      // As the case "2,001 formulas, the targets of row rolls among them", with one target fewer.
      const pkg = exampleCopy();
      drop(pkg, 'creatures');
      push(pkg, 'sheet.sections.1.fields', ...Array.from({ length: 982 }, (_, i) => ({ id: `more_${i}`, label: 'More', type: 'computed', formula: '1', roll: { dice: '1d6', target: '1' } })));
      push(pkg, 'sheet.sections', ...[6, 6, 6, 5].map((rolls, i) => ({
        id: `table_${i}`, type: 'table', title: 'More', rows: 'free',
        columns: [{ id: 'value', label: 'Value', type: 'number' }],
        rowRolls: Array.from({ length: rolls }, (_, at) => ({ dice: '1d6', target: 'value', label: `Roll ${at}` })),
      })));
      expect(packageFormulas(accepted(bytesOf(pkg)).definition)).toHaveLength(2000);
    });
  });

  describe('refuses, with where and why', () => {
    it.each(REFUSED.map((refused) => [refused.name, refused] as const))('%s', (_name, refused) => {
      const result = readSystemPackage(refused.bytes);
      expect(result).toEqual({ ok: false, issues: refused.issues });
      expectWellFormed(result);
    });

    it('by the format a part at a time exactly when the whole format refuses', () => {
      for (const refused of REFUSED) {
        let value: unknown;
        try {
          value = JSON.parse(refused.bytes.toString('utf8'));
        } catch {
          continue;
        }
        if (JSON.stringify(value).length > 400_000) continue;
        expect([refused.name, shapeIssues(value as JsonValue, 1).length === 0]).toEqual([refused.name, SystemPackageSchema.safeParse(value).success]);
      }
    });

    it('names each case once', () => {
      const names = REFUSED.map((refused) => refused.name);
      expect(names.filter((name, index) => names.indexOf(name) !== index)).toEqual([]);
    });
  });

  it('refuses both of two files that differ only in the first value of a key written twice', () => {
    const text = JSON.stringify(exampleCopy());
    const repeated = [{ path: 'presets.1.data.grit', reason: 'This key is written more than once in its object.' }];
    expect(readSystemPackage(Buffer.from(text.replace('"grit":40', '"grit":1,"grit":40')))).toEqual({ ok: false, issues: repeated });
    expect(readSystemPackage(Buffer.from(text.replace('"grit":40', '"grit":99,"grit":40')))).toEqual({ ok: false, issues: repeated });
  });

  it('refuses a file whose keys JSON.parse may take for one another', () => {
    // After an object with a backslash for its second key, JSON.parse can
    // read a key written as one escape in that place as the backslash. Read
    // rightly or not, the file holds a backslash for a key and is refused.
    const text = JSON.stringify(exampleCopy()).replace(
      '"grit":40', '"grit":40,"tools":[{"id":"a","\\\\":1},{"id":"b","\\u0041":2},{"id":"c","\\n":3},{"id":"d","\\\\":4}]',
    );
    const result = readSystemPackage(Buffer.from(text));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.map((issue) => issue.reason)).toEqual(result.issues.map(() => 'A key cannot hold a backslash.'));
    const paths = result.issues.map((issue) => issue.path);
    expect(paths).toContain('presets.1.data.tools.0."?"');
    expect(paths).toContain('presets.1.data.tools.3."?"');
  });

  it('lists no more keys written twice than its limit', () => {
    const fields = Array.from({ length: 80 }, (_, index) => `{"id":"f${index}","label":"a","label":"b","type":"text"}`).join(',');
    const text = JSON.stringify(exampleCopy()).replace('{"id":"name","label":"Name","type":"text"}', `{"id":"name","label":"Name","type":"text"},${fields}`);
    const result = readSystemPackage(Buffer.from(text));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues).toHaveLength(PACKAGE_ISSUES_LISTED);
    expect(result.issues[0]).toEqual({ path: 'sheet.sections.0.fields.1.label', reason: 'This key is written more than once in its object.' });
    expect(result.issues[49].path).toBe('sheet.sections.0.fields.50.label');
  });

  it('lists no more issues than its limit', () => {
    const pkg = exampleCopy();
    const fields = at(pkg, 'sheet.sections.1.fields');
    if (!Array.isArray(fields)) throw new Error('the example has no fields there');
    for (let i = 0; i < 200; i++) fields.push({ id: `Bad ${i}`, label: '', type: 'text' });
    const result = readSystemPackage(bytesOf(pkg));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues).toHaveLength(PACKAGE_ISSUES_LISTED);
  });

  it('answers a file full of small parts within a second', () => {
    const pkg = exampleCopy();
    const fields = at(pkg, 'sheet.sections.1.fields');
    if (!Array.isArray(fields)) throw new Error('the example has no fields there');
    for (let i = 0; fields.length < 25_000; i++) fields.push({ id: 'a', label: 'a', type: 'text' });
    const bytes = bytesOf(pkg);
    expect(bytes.length).toBeLessThanOrEqual(PACKAGE_MAX_BYTES);
    const started = Date.now();
    const result = readSystemPackage(bytes);
    expect(Date.now() - started).toBeLessThan(timeBudget(1000));
    expect(result).toEqual({ ok: false, issues: [{ path: 'sheet.sections.1.fields', reason: 'No list in a package holds more than 1,000 entries.' }] });
  });

  describe('never throws', () => {
    it('over random bytes', () => {
      const random = seeded(1);
      for (let i = 0; i < 2000; i++) {
        const bytes = Buffer.from(Array.from({ length: Math.floor(random() * 200) }, () => Math.floor(random() * 256)));
        const result = readSystemPackage(bytes);
        expect(result.ok).toBe(false);
        expectWellFormed(result);
      }
    });

    it('over random JSON', () => {
      const random = seeded(2);
      const keys = ['id', 'type', 'sheet', 'sections', 'fields', 'roll', 'dice', 'lookups', 'toString', 'hasOwnProperty', 'valueOf', 'length', 'a'];
      const leaves: JsonValue[] = [null, true, false, 0, 1, -1, 1.5, 1e300, '', 'a', 'group', 'table', '1d20 + {a}', '{', 'toString', '\u00e9', []];
      const pick = <T>(from: T[]): T => from[Math.floor(random() * from.length)];
      const value = (depth: number): JsonValue => {
        const roll = random();
        if (depth > 5 || roll < 0.4) return pick(leaves);
        if (roll < 0.6) return Array.from({ length: Math.floor(random() * 4) }, () => value(depth + 1));
        return Object.fromEntries(Array.from({ length: Math.floor(random() * 5) }, () => [pick(keys), value(depth + 1)]));
      };
      for (let i = 0; i < 2000; i++) {
        const result = readSystemPackage(bytesOf(value(0)));
        expect(result.ok).toBe(false);
        expectWellFormed(result);
      }
    });

    it('over the example with one value replaced', () => {
      const random = seeded(3);
      const replacements: JsonValue[] = [null, true, 0, -1, 1e300, '', 'toString', 'constructor', '{x}', [], {}, [[]], { toString: 1 }, 'x'.repeat(300)];
      /** Every path in the value, leaves and containers alike. */
      const paths = (value: JsonValue, prefix: string): string[] => {
        if (value === null || typeof value !== 'object') return [prefix];
        const keys = Array.isArray(value) ? value.map((_, index) => String(index)) : Object.keys(value);
        return [prefix, ...keys.flatMap((key) => paths(Array.isArray(value) ? value[Number(key)] : value[key], prefix ? `${prefix}.${key}` : key))];
      };
      const all = paths(exampleCopy(), '').filter((dotted) => dotted !== '');
      for (let i = 0; i < 3000; i++) {
        const pkg = exampleCopy();
        put(pkg, all[Math.floor(random() * all.length)], replacements[Math.floor(random() * replacements.length)]);
        expectWellFormed(readSystemPackage(bytesOf(pkg)));
        // The format checked a part at a time and the format checked whole say the same.
        expect(shapeIssues(pkg, 1).length === 0).toBe(SystemPackageSchema.safeParse(pkg).success);
      }
    });

    it('when handed something that is no file at all', () => {
      for (const odd of [undefined, null, 'text', 7, {}, []]) {
        expect(readSystemPackage(odd as unknown as Buffer)).toEqual({ ok: false, issues: [{ path: '', reason: 'The file could not be read.' }] });
      }
    });
  });
});

describe('a file built to exhaust the reader', () => {
  const group = (inner: string) => `{"cozyVttPackage":1,"sheet":{"nameField":"a","sections":[{"id":"a","type":"group","title":"a","fields":[${inner}]}]}}`;
  const selectColumn = (index: number) => `{"id":"c${index}","label":"c","type":"select","options":[${'0,'.repeat(199)}0]}`;
  const tables = (count: number) => {
    const columns = Array.from({ length: 50 }, (_, index) => selectColumn(index)).join(',');
    const sections = Array.from({ length: count }, (_, index) => `{"id":"s${index}","type":"table","title":"t","rows":"free","columns":[${columns}]}`).join(',');
    return `{"cozyVttPackage":1,"id":"abc","name":"a","version":"1.0.0","licence":{"name":"x"},"dice":{"check":"d20-high"},"sheet":{"nameField":"a","sections":[${sections}]}}`;
  };
  const TOO_MANY_VALUES = [{ path: '', reason: 'The file holds more than 200,000 values, more than a package can use.' }];
  const notAnObject = (path: string) => ({ path, reason: 'This must be an object.' });
  const REPEATED = (path: string) => ({ path, reason: 'This key is written more than once in its object.' });

  const cases: [string, string, { path: string; reason: string }[]][] = [
    ['500,000 zeros where fields go', group(`${'0,'.repeat(500_000)}0`), TOO_MANY_VALUES],
    ['340,000 empty objects where fields go', group(`${'{},'.repeat(340_000)}{}`), TOO_MANY_VALUES],
    ['42 tables of 50 select columns of 200 bad options, every list within its limit', tables(42), TOO_MANY_VALUES],
    ['90,000 lookups', `{"cozyVttPackage":1,"lookups":{${Array.from({ length: 90_000 }, (_, i) => `"k${i}":0`).join(',')}}}`, [
      { path: 'lookups', reason: 'No object in a package holds more than 1,100 keys.' },
    ]],
    [
      '9 tables of bad options, under the limit on values too',
      tables(9),
      Array.from({ length: 50 }, (_, index) => notAnObject(`sheet.sections.0.columns.0.options.${index}`)),
    ],
    [
      '100,000 zeros in lists of 1,000 where fields go',
      `{"cozyVttPackage":1,"sheet":{"nameField":"a","sections":[${Array.from({ length: 100 }, (_, i) => `{"id":"s${i}","type":"group","title":"a","fields":[${'0,'.repeat(999)}0]}`).join(',')}]}}`,
      [
        { path: 'id', reason: 'This key is missing.' },
        { path: 'name', reason: 'This key is missing.' },
        { path: 'version', reason: 'This key is missing.' },
        { path: 'licence', reason: 'This key is missing.' },
        ...Array.from({ length: 46 }, (_, index) => ({ path: `sheet.sections.0.fields.${index}`, reason: 'This must be an object.' })),
      ],
    ],
    ['150,000 writings of one key', `{"cozyVttPackage":1,${'"a":0,'.repeat(149_999)}"a":0}`, [REPEATED('a')]],
    [
      '40,000 objects that each write a key twice',
      `{"cozyVttPackage":1,"a":[${'{"b":0,"b":0},'.repeat(39_999)}{"b":0,"b":0}]}`,
      Array.from({ length: 50 }, (_, index) => REPEATED(`a.${index}.b`)),
    ],
    [
      'objects of 1,100 keys one inside the other as deep as the limit, the innermost writing a key twice',
      `${`{${Array.from({ length: 1099 }, (_, index) => `"k${index}":0`).join(',')},"n":`.repeat(31)}{"a":0,"a":0}${'}'.repeat(31)}`,
      [REPEATED(`${'n.'.repeat(31)}a`)],
    ],
    [
      '30 keys of 5,000 characters each written as an escape, the last of them twice',
      `{"cozyVttPackage":2,${Array.from({ length: 30 }, (_, index) => `"${'\\u0061'.repeat(4999)}${String.fromCharCode(0x62 + (index % 20))}${index}":0`).join(',')},"${'a'.repeat(4999)}${String.fromCharCode(0x62 + 9)}29":0}`,
      [REPEATED(`"${'a'.repeat(60)}..."`)],
    ],
    [
      '90,000 keys with nothing written twice, in objects as wide as the format has',
      `{"cozyVttPackage":2,"a":[${Array.from({ length: 82 }, () => `{${Array.from({ length: 1100 }, (_, index) => `"k${index}":0`).join(',')}}`).join(',')}]}`,
      [{ path: 'cozyVttPackage', reason: 'This version of CozyVTT reads package format 1.' }],
    ],
    // Fewer commas than the limit, so only the count of the parsed file finds it.
    ['100,001 lists of one value', `{"cozyVttPackage":1,"a":[${'[0],'.repeat(100_000)}[0]]}`, TOO_MANY_VALUES],
    ['a list of 1,001 where fields go', group(`${'0,'.repeat(1000)}0`), [
      { path: 'sheet.sections.0.fields', reason: 'No list in a package holds more than 1,000 entries.' },
    ]],
  ];

  it.each(cases)('%s: refused for what it is, quickly and in little memory', (_name, text, issues) => {
    const bytes = Buffer.from(text);
    expect(bytes.length).toBeLessThanOrEqual(PACKAGE_MAX_BYTES);
    // Read once first, so what the first call loads is not counted.
    readSystemPackage(exampleBytes);
    let result = readSystemPackage(bytes);
    let took = Infinity;
    // What is measured: how much the used heap grows across one call, the
    // parsed file and everything the reader made of it included, before
    // anything is collected. A collection that lands inside a call makes the
    // reading too low, below zero when it frees what earlier tests left, so
    // a reading below zero is thrown away, and the middle one of those kept
    // is held to the bound. With no reading kept the test fails.
    const readings: number[] = [];
    const collect = (globalThis as { gc?: () => void }).gc;
    for (let attempt = 0; attempt < 9 && readings.length < 5; attempt++) {
      collect?.();
      const heapBefore = process.memoryUsage().heapUsed;
      const started = Date.now();
      result = readSystemPackage(bytes);
      took = Math.min(took, Date.now() - started);
      const reading = process.memoryUsage().heapUsed - heapBefore;
      if (reading >= 0) readings.push(reading);
    }
    expect(readings.length).toBeGreaterThan(0);
    const grew = readings.sort((a, b) => a - b)[Math.floor(readings.length / 2)];
    expect(result).toEqual({ ok: false, issues });
    expect(took).toBeLessThan(timeBudget(1000));
    expect(grew).toBeLessThan(28 * 1024 * 1024);
  });
});

describe('a file as large as a package can be', () => {
  /**
   * The most one reading of the largest legal file may take, and the most
   * the heap may grow across it. A reading takes about 0.4 s and 45 MB on a
   * developer's machine, and up to 0.75 s with every core busy.
   */
  const TIME_MS = 4000;
  const HEAP_BYTES = 128 * 1024 * 1024;

  const files: [string, Buffer][] = [
    ['four tables of 500 fixed rows with 50 labels each', fixedTablesPackage('fixed-tables')],
    ['starting sheets that fill a table of 49 columns', fullPresetsPackage('full-presets')],
    ['24 selects of 200 long choices', largePackageFile('large-package')],
    ['creatures as full as the format lets them be', fullCreaturesPackage('full-creatures')],
  ];

  it('is as full as the limits let it be', () => {
    const [[, tables], [, presets], [, selects]] = files;
    const labels = JSON.parse(tables.toString('utf8')) as { sheet: { sections: { fixedRows?: { labels: object }[] }[] } };
    expect(labels.sheet.sections.flatMap((section) => section.fixedRows ?? []).reduce((sum, row) => sum + Object.keys(row.labels).length, 0)).toBe(100_000);
    // Within a row of the limit, and the next row would pass it.
    expect(presets.length).toBeGreaterThan(PACKAGE_MAX_BYTES - 5000);
    expect(selects.length).toBe(PACKAGE_MAX_BYTES);
  });

  it('has creatures as full as their limits let them be', () => {
    const { creatures } = JSON.parse(files[3][1].toString('utf8')) as {
      creatures: { sections: { fields?: unknown[]; columns?: unknown[]; fixedRows?: unknown[] }[]; texts: unknown[] };
    };
    expect(creatures.sections).toHaveLength(PACKAGE_MAX_CREATURE_SECTIONS);
    expect(creatures.sections[0].fields).toHaveLength(PACKAGE_MAX_CREATURE_FIELDS);
    for (const table of creatures.sections.slice(1)) {
      expect(table.columns).toHaveLength(PACKAGE_MAX_CREATURE_COLUMNS);
      expect(table.fixedRows).toHaveLength(PACKAGE_MAX_CREATURE_FIXED_ROWS);
    }
    expect(creatures.texts).toHaveLength(PACKAGE_MAX_CREATURE_TEXTS);
  });

  it.each(files)('%s: read, and its registry entry built, in bounded time and memory', (_name, bytes) => {
    expect(bytes.length).toBeLessThanOrEqual(PACKAGE_MAX_BYTES);
    const read = () => {
      const result = accepted(bytes);
      const built = packageEntry(result.definition);
      if (!built.ok) throw new Error(`no entry: ${JSON.stringify(built.issues)}`);
      return result;
    };
    // Once first, so what the first call loads is not counted.
    read();
    // Measured as the file built to exhaust the reader is, above: the heap's
    // growth across one call, readings a collection made negative left out,
    // the middle one held to the bound; the quickest call held to the time.
    let took = Infinity;
    const readings: number[] = [];
    const collect = (globalThis as { gc?: () => void }).gc;
    for (let attempt = 0; attempt < 9 && readings.length < 5; attempt++) {
      collect?.();
      const heapBefore = process.memoryUsage().heapUsed;
      const started = Date.now();
      read();
      took = Math.min(took, Date.now() - started);
      const reading = process.memoryUsage().heapUsed - heapBefore;
      if (reading >= 0) readings.push(reading);
    }
    expect(readings.length).toBeGreaterThan(0);
    expect(took).toBeLessThan(timeBudget(TIME_MS));
    expect(readings.sort((a, b) => a - b)[Math.floor(readings.length / 2)]).toBeLessThan(HEAP_BYTES);
  });
});

describe('the dice text limit', () => {
  it('is the dice roller\'s own', () => {
    const longest = `1d20${'+1'.repeat((PACKAGE_DICE_MAX - 4) / 2)}`;
    expect(longest).toHaveLength(PACKAGE_DICE_MAX);
    expect(parseDiceExpression(longest)).toBe(true);
    expect(() => parseDiceExpression(`${longest}+1`)).toThrow('Expression too long');
  });
});

describe('packageFormulas', () => {
  it('lists every formula of the example, with whose it is and where', () => {
    expect(packageFormulas(accepted(exampleBytes).definition)).toEqual([
      { kind: 'target', id: 'grit', path: 'sheet.sections.1.fields.0.roll.target', source: 'grit' },
      { kind: 'target', id: 'knack', path: 'sheet.sections.1.fields.1.roll.target', source: 'knack' },
      { kind: 'target', id: 'nerve', path: 'sheet.sections.1.fields.2.roll.target', source: 'nerve' },
      { kind: 'computed', id: 'grit_half', path: 'sheet.sections.1.fields.3.formula', source: 'floor(grit / 2)' },
      { kind: 'target', id: 'grit_half', path: 'sheet.sections.1.fields.3.roll.target', source: 'grit_half' },
      { kind: 'computed', id: 'knack_tens', path: 'sheet.sections.1.fields.4.formula', source: 'floor(knack / 10)' },
      { kind: 'computed', id: 'haul', path: 'sheet.sections.1.fields.5.formula', source: 'floor(grit / 20)' },
      { kind: 'computed', id: 'heave', path: 'sheet.sections.1.fields.9.formula', source: 'haul + extra_dice' },
      { kind: 'computed', id: 'strain_level', path: 'sheet.sections.2.fields.1.formula', source: 'lookup(strain_table, strain.current)' },
      { kind: 'maximum', id: 'stamina', path: 'sheet.sections.3.max.formula', source: 'floor((grit + nerve) / 10)' },
      { kind: 'column', id: 'total', path: 'sheet.sections.4.columns.3.formula', source: 'if(practised, value + floor(grit / 10), value)' },
      { kind: 'rowTarget', id: 'trades', path: 'sheet.sections.4.rowRoll.target', source: 'value' },
      { kind: 'rowTarget', id: 'weapons', path: 'sheet.sections.9.rowRolls.0.target', source: 'skill' },
    ]);
  });

  it('lists the formula maximum of a resource inside a group', () => {
    const pkg = exampleCopy();
    put(pkg, 'sheet.sections.2.fields.0.max', { formula: 'grit / 10' });
    expect(packageFormulas(accepted(bytesOf(pkg)).definition)).toContainEqual(
      { kind: 'maximum', id: 'strain', path: 'sheet.sections.2.fields.0.max.formula', source: 'grit / 10' },
    );
  });
});

describe('packageDiceStrings', () => {
  it('lists every roll of the example, with where it is and what it reads', () => {
    expect(packageDiceStrings(accepted(exampleBytes).definition)).toEqual([
      { path: 'sheet.sections.1.fields.0.roll.dice', source: '1d100', placeholders: [] },
      { path: 'sheet.sections.1.fields.1.roll.dice', source: '1d100', placeholders: [] },
      { path: 'sheet.sections.1.fields.2.roll.dice', source: '1d100', placeholders: [] },
      { path: 'sheet.sections.1.fields.3.roll.dice', source: '1d100', placeholders: [] },
      { path: 'sheet.sections.1.fields.5.roll.dice', source: '1d6 + {haul}', placeholders: ['haul'] },
      { path: 'sheet.sections.1.fields.6.roll.dice', source: '{tinker}d6kh1', placeholders: ['tinker'] },
      { path: 'sheet.sections.1.fields.6.roll.zeroPool', source: '2d6kl1', placeholders: [] },
      { path: 'sheet.sections.1.fields.7.roll.dice', source: '{hammer}d6>=5', placeholders: ['hammer'] },
      { path: 'sheet.sections.1.fields.9.roll.dice', source: '{heave}d6kh1', placeholders: ['heave'] },
      { path: 'sheet.sections.1.fields.9.roll.zeroPool', source: '2d6kl1', placeholders: [] },
      { path: 'sheet.sections.4.rowRoll.dice', source: '1d100', placeholders: [] },
      { path: 'sheet.sections.5.rowRoll.dice', source: '1d6 + {edge}', placeholders: ['edge'] },
      { path: 'sheet.sections.9.rowRolls.0.dice', source: '1d100', placeholders: [] },
      { path: 'sheet.sections.9.rowRolls.1.dice', source: '{dice}d{die} + {bonus}', placeholders: ['dice', 'die', 'bonus'] },
      { path: 'table.initiative.expression', source: '1d10 + {knack_tens}', placeholders: ['knack_tens'] },
    ]);
  });

  it('names each placeholder once, in the order they are written', () => {
    const pkg = exampleCopy();
    put(pkg, 'sheet.sections.1.fields.5.roll.dice', '{haul} + {grit} + {haul} + {strain.current}');
    expect(packageDiceStrings(accepted(bytesOf(pkg)).definition)[4].placeholders).toEqual(['haul', 'grit', 'strain.current']);
  });

  it('lists a roll\'s zeroPool straight after its dice', () => {
    const pkg = exampleCopy();
    put(pkg, 'sheet.sections.1.fields.5.roll', { dice: '{grit}d6kh1', zeroPool: '2d6kl1 + {haul}' });
    expect(packageDiceStrings(accepted(bytesOf(pkg)).definition).slice(4, 6)).toEqual([
      { path: 'sheet.sections.1.fields.5.roll.dice', source: '{grit}d6kh1', placeholders: ['grit'] },
      { path: 'sheet.sections.1.fields.5.roll.zeroPool', source: '2d6kl1 + {haul}', placeholders: ['haul'] },
    ]);
  });
});
