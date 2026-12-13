import fs from 'fs';
import path from 'path';
import { REFUSED, bytesOf, exampleAsRead, exampleCopy, put } from '../__fixtures__/refused/cases';
import { buildCreatureSheet } from '../../../utils/rules/packageCreatures';
import { buildPackageSheet } from '../../../utils/rules/packageSheet';
import type { SystemPackage } from '../schema';
import { checkFormulas } from '../formulas';
import { PACKAGE_ISSUES_LISTED, readSystemPackage } from '../read';
import { packageFormulas } from '../parts';
import { PACKAGE_MAX_BYTES } from '../../game-systems/sheetLimits';
import type { JsonValue } from '../canonical';
import { timeBudget } from '../../../__tests__/helpers/timeBudget';

const exampleBytes = fs.readFileSync(path.join(__dirname, '../__fixtures__/examplePackage.json'));

/** A package file read, which the test expects to be accepted. */
function accepted(bytes: Buffer) {
  const result = readSystemPackage(bytes);
  if (!result.ok) throw new Error(`refused: ${JSON.stringify(result.issues)}`);
  return result;
}

function sheetOf(bytes: Buffer) {
  const formulas = checkFormulas(accepted(bytes).definition);
  if (!formulas.ok) throw new Error(`refused: ${JSON.stringify(formulas.issues)}`);
  return formulas.sheet;
}

/** The example with `change` made to it, as its bytes. */
function changed(change: (pkg: { [key: string]: JsonValue }) => void): Buffer {
  const pkg = exampleCopy();
  change(pkg);
  return bytesOf(pkg);
}

// A harbour pilot some way into a voyage.
const pilot = {
  name: 'Maren Tolk',
  calling: 'pilot',
  grit: 40,
  knack: 65,
  nerve: 55,
  extra_dice: 1,
  strain: { current: 5 },
  stamina: { current: 6 },
  trades: { caulk: { value: 30, practised: true }, forecast: { value: 71 } },
  tools: [{ id: 'row-a', tool: 'Sounding line', condition: 'sound', edge: 2 }],
};

describe('the formulas of the example package', () => {
  const sheet = sheetOf(exampleBytes);

  it('computes each value after what it reads', () => {
    expect([...sheet.order].sort()).toEqual(['grit_half', 'haul', 'heave', 'knack_tens', 'stamina.maximum', 'strain_level']);
    // Half of 40; the tens of 65; 40 over 20, and one extra die on it; strain 5 is Tired; 40 and 55 make 95, a tenth of which is 9.
    expect(Object.fromEntries(sheet.compute(pilot))).toEqual({
      grit_half: 20,
      knack_tens: 6,
      haul: 2,
      heave: 3,
      strain_level: 'Tired',
      'stamina.maximum': 9,
    });
  });

  it('gives each roll its target', () => {
    expect(sheet.rollTarget('grit', pilot)).toBe(40);
    expect(sheet.rollTarget('knack', pilot)).toBe(65);
    expect(sheet.rollTarget('nerve', pilot)).toBe(55);
    expect(sheet.rollTarget('grit_half', pilot)).toBe(20);
    expect(sheet.rollTarget('haul', pilot)).toBeNull();
    expect(sheet.rollTarget('trades', pilot, 'caulk')).toBe(30);
    expect(sheet.rollTarget('trades', pilot, 'forecast')).toBe(71);
    // A trade with nothing written against it has no number to roll under.
    expect(sheet.rollTarget('trades', pilot, 'swim')).toBeNull();
    expect(sheet.rollTarget('tools', pilot, 'row-a')).toBeNull();
  });

  it('gives each placeholder its number', () => {
    expect(sheet.placeholder('haul', pilot)).toBe(2);
    expect(sheet.placeholder('knack_tens', pilot)).toBe(6);
    expect(sheet.placeholder('edge', pilot, { table: 'tools', row: 'row-a' })).toBe(2);
    expect(sheet.placeholder('strain_level', pilot)).toBeNull();
  });

  it('says that only the level of strain can be text', () => {
    expect(sheet.order.filter((key) => sheet.mayBeText(key))).toEqual(['strain_level']);
  });

  it('works a blank sheet out to nothing but what reads a resource, which nothing written reads as it starts: Strain empty', () => {
    expect(Object.fromEntries(sheet.compute({}))).toEqual({ grit_half: null, knack_tens: null, haul: null, heave: null, strain_level: 'Fresh', 'stamina.maximum': null });
  });
});

describe('the formula stage of the reader', () => {
  it('accepts a formula that reads a checkbox, a cell and a part of a resource', () => {
    const bytes = changed((pkg) => {
      put(pkg, 'sheet.sections.1.fields.3.formula', 'if(veteran and trades.caulk.practised, grit, floor(grit / 2)) + strain.current + strain.maximum + trades.rig.value');
    });
    expect(sheetOf(bytes).compute({ ...pilot, veteran: true }).get('grit_half')).toBeNull();
    expect(sheetOf(bytes).compute({ ...pilot, veteran: true, trades: { caulk: { practised: true }, rig: { value: 4 } } }).get('grit_half')).toBe(40 + 5 + 10 + 4);
  });

  it('accepts a row target that reads a checkbox of its own row and the rest of the sheet', () => {
    const bytes = changed((pkg) => put(pkg, 'sheet.sections.4.rowRoll.target', 'if(practised, value, floor(value / 2)) + knack_tens'));
    const sheet = sheetOf(bytes);
    expect(sheet.rollTarget('trades', pilot, 'caulk')).toBe(36);
    expect(sheet.rollTarget('trades', { ...pilot, trades: { forecast: { value: 71, practised: false } } }, 'forecast')).toBe(41);
  });

  it('accepts formulas for the GM that read what is the GM\'s, and a GM\'s roll with a target that does', () => {
    const bytes = changed((pkg) => {
      put(pkg, 'sheet.sections.2.fields.2.gmOnly', true);
      put(pkg, 'sheet.sections.1.fields.5.gmOnly', true);
      // Heave reads Haul.
      put(pkg, 'sheet.sections.1.fields.9.gmOnly', true);
      put(pkg, 'sheet.sections.1.fields.5.formula', 'floor(grit / 20) + luck');
      put(pkg, 'sheet.sections.1.fields.5.roll.target', 'haul + luck');
      put(pkg, 'sheet.sections.5.gmOnly', true);
      put(pkg, 'sheet.sections.5.rowRoll.target', 'edge + luck + haul');
    });
    const sheet = sheetOf(bytes);
    expect(sheet.rollTarget('haul', { ...pilot, luck: 3 })).toBe(8);
    expect(sheet.rollTarget('tools', { ...pilot, luck: 3 }, 'row-a')).toBe(10);
  });

  it('accepts a computed field that comes to text where nothing needs a number of it', () => {
    const bytes = changed((pkg) => put(pkg, 'sheet.sections.1.fields.3.formula', 'if(grit > 50, lookup(strain_table, 0), lookup(strain_table, 9))'));
    // Its own roll has no placeholder for it, and its target was changed with it.
    expect(readSystemPackage(bytes)).toEqual({
      ok: false,
      issues: [{ path: 'sheet.sections.1.fields.3.roll.target', reason: 'This formula can come to text, and a target is a number.' }],
    });
    const fixed = changed((pkg) => {
      put(pkg, 'sheet.sections.1.fields.3.formula', 'if(grit > 50, lookup(strain_table, 0), lookup(strain_table, 9))');
      put(pkg, 'sheet.sections.1.fields.3.roll.target', 'floor(grit / 2)');
    });
    expect(sheetOf(fixed).compute(pilot).get('grit_half')).toBe('Spent');
  });

  it('accepts fields named like the functions, which are names where no bracket follows', () => {
    const bytes = changed((pkg) => {
      put(pkg, 'sheet.sections.1.fields.0.id', 'min');
      put(pkg, 'sheet.sections.1.fields.1.id', 'floor');
      put(pkg, 'sheet.sections.1.fields.2.id', 'lookup');
      put(pkg, 'sheet.sections.1.fields.0.roll.target', 'min');
      put(pkg, 'sheet.sections.1.fields.1.roll.target', 'floor');
      put(pkg, 'sheet.sections.1.fields.2.roll.target', 'lookup');
      put(pkg, 'sheet.sections.1.fields.3.formula', 'floor(min / 2)');
      put(pkg, 'sheet.sections.1.fields.4.formula', 'floor(floor / 10)');
      put(pkg, 'sheet.sections.1.fields.5.formula', 'floor(min / 20)');
      put(pkg, 'sheet.sections.3.max.formula', 'floor((min + lookup) / 10)');
      put(pkg, 'sheet.sections.4.columns.3.formula', 'if(practised, value + floor(min / 10), value)');
      put(pkg, 'presets.1.data', {});
    });
    expect(Object.fromEntries(sheetOf(bytes).compute({ min: 40, floor: 65, lookup: 55 }))).toMatchObject({ grit_half: 20, knack_tens: 6, 'stamina.maximum': 9 });
  });

  it('reads a formula again every time, and keeps nothing it read in the package', () => {
    const { definition, canonical } = accepted(exampleBytes);
    for (const formula of packageFormulas(definition)) expect(typeof formula.source).toBe('string');
    expect(JSON.parse(canonical)).toEqual(exampleAsRead());
    expect(checkFormulas(definition)).not.toBe(checkFormulas(definition));
  });

  it('lists no more issues than the reader\'s limit', () => {
    const bytes = changed((pkg) => {
      const fields = (pkg.sheet as { sections: { fields: JsonValue[] }[] }).sections[1].fields;
      for (let index = 0; index < 120; index++) fields.push({ id: `bad_${index}`, label: 'Bad', type: 'computed', formula: `heft_${index} + other_${index}` });
    });
    const result = readSystemPackage(bytes);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues).toHaveLength(PACKAGE_ISSUES_LISTED);
      expect(result.issues[0]).toEqual({ path: 'sheet.sections.1.fields.10.formula', reason: '"heft_0" names no part of the sheet.' });
    }
  });

  it('reads the largest package of formulas a file can hold within a second', () => {
    // 982 computed fields in a chain, each with a target: 1,977 formulas, the computed ones of 91 tokens.
    const long = (index: number) => Array.from({ length: 10 }, (_, at) => `lookup(strain_table, grit + ${index + at})`).join(' + ');
    const bytes = changed((pkg) => {
      const fields = (pkg.sheet as { sections: { fields: JsonValue[] }[] }).sections[1].fields;
      for (let index = 0; index < 982; index++) {
        fields.push({ id: `more_${index}`, label: 'More', type: 'computed', formula: `${long(index)} + ${index > 0 ? `more_${index - 1}` : 'grit'}`, roll: { dice: '1d6', target: 'floor(grit / 2)' } });
      }
    });
    expect(bytes.length).toBeLessThanOrEqual(PACKAGE_MAX_BYTES);
    readSystemPackage(exampleBytes);
    const started = Date.now();
    const result = readSystemPackage(bytes);
    expect(Date.now() - started).toBeLessThan(timeBudget(1000));
    expect(result.ok ? [] : result.issues).toEqual([]);
  });
});

// What a placeholder may name is decided twice: by the reader's check of dice
// texts (check.ts) and by the sheet that gives a placeholder its number
// (utils/rules/packageSheet.ts). These hold the two to one answer.
describe('a placeholder the reader accepts, and one the sheet gives a number for', () => {
  const FIELD_ROLL = 'sheet.sections.1.fields.5.roll.dice';
  const TRADES_ROLL = 'sheet.sections.4.rowRoll.dice';
  const TOOLS_ROLL = 'sheet.sections.5.rowRoll.dice';

  /** A sheet with a whole number in every place a placeholder could read one. */
  const full = {
    grit: 40, knack: 65, nerve: 55, tinker: 2, hammer: 3, extra_dice: 1, luck: 3, veteran: true,
    strain: { current: 5, maximum: 8, temporary: 1 },
    stamina: { current: 6, maximum: 9, temporary: 2 },
    trades: Object.fromEntries(['caulk', 'rig', 'haggle', 'forecast', 'swim'].map((row) => [row, { value: 10, practised: true }])),
    tools: [{ id: 'row-a', tool: 'Adze', condition: 'sound', edge: 2 }],
  };

  const variants: [string, (pkg: { [key: string]: JsonValue }) => void][] = [
    ['the example', () => {}],
    ['the example with a resource whose maximum the player writes, and temporary points', (pkg) => {
      put(pkg, 'sheet.sections.2.fields.0', { id: 'strain', label: 'Strain', type: 'resource', temporary: true });
      put(pkg, 'sheet.sections.3.temporary', true);
    }],
  ];

  /** Everything a placeholder might be written as: each id of the package alone, with each part, as a cell, and what is no id. */
  function candidates(pkg: { [key: string]: JsonValue }): string[] {
    const ids = new Set<string>();
    const walk = (value: JsonValue): void => {
      if (Array.isArray(value)) value.forEach(walk);
      else if (value !== null && typeof value === 'object') {
        if (typeof value.id === 'string') ids.add(value.id);
        Object.values(value).forEach(walk);
      }
    };
    walk(pkg.sheet);
    Object.keys(pkg.lookups as object).forEach((id) => ids.add(id));
    const parts = ['current', 'maximum', 'temporary', 'value', 'max', 'constructor', 'caulk', 'edge'];
    return [
      ...ids,
      ...[...ids].flatMap((id) => parts.map((part) => `${id}.${part}`)),
      ...['trades.caulk.value', 'trades.caulk.practised', 'tools.row-a.edge', 'strain.current.value', 'trades.caulk'],
      ...['', ' ', 'Grit', 'grit ', 'a b', 'heft', 'constructor', '__proto__', 'toString', 'grit.', '.grit', 'a..b', '1grit', 'g'.repeat(41), 'grit+1', 'strain.Current'],
    ];
  }

  it.each(variants)('are the same placeholders: %s', (_name, change) => {
    const base = exampleCopy();
    change(base);
    const sheet = sheetOf(bytesOf(base));
    const disagreements: string[] = [];
    let accepted = 0;
    for (const placeholder of candidates(base)) {
      for (const [where, row] of [[FIELD_ROLL, undefined], [TRADES_ROLL, { table: 'trades', row: 'caulk' }], [TOOLS_ROLL, { table: 'tools', row: 'row-a' }]] as const) {
        const pkg = exampleCopy();
        change(pkg);
        put(pkg, where, `1d6 + {${placeholder}}`);
        const read = readSystemPackage(bytesOf(pkg));
        // A computed field that can come to text is refused by the reader for what it holds, and reads as no number.
        const readerTakes = read.ok;
        const sheetGives = sheet.placeholder(placeholder, full, row) !== null;
        if (readerTakes) accepted += 1;
        if (readerTakes !== sheetGives) disagreements.push(`${JSON.stringify(placeholder)} at ${where}: the reader ${readerTakes ? 'takes' : 'refuses'} it, the sheet ${sheetGives ? 'gives a number' : 'gives none'}`);
      }
    }
    expect(disagreements).toEqual([]);
    expect(accepted).toBeGreaterThan(20);
  });

  it('in every refused case that names a placeholder the reader does not know, the sheet gives it no number', () => {
    // A creature of the example with every number filled, for a placeholder in a creature's roll.
    const creature = { grit: 60, knack: 60, nerve: 60, knacks: [{ id: 'row-a', knack_name: 'Climb', value: 50 }] };
    let seen = 0;
    for (const refused of REFUSED) {
      if (!refused.issues.some((issue) => /^\{(.*)\} names no /.test(issue.reason))) continue;
      const pkg = JSON.parse(refused.bytes.toString('utf8')) as SystemPackage;
      for (const issue of refused.issues) {
        const placeholder = /^\{(.*)\} names no /.exec(issue.reason)?.[1];
        if (placeholder === undefined) continue;
        const ofCreature = issue.path.startsWith('creatures.');
        const built = ofCreature ? buildCreatureSheet(pkg) : buildPackageSheet(pkg);
        if (built === null || !built.ok) continue;
        seen += 1;
        const sections = ofCreature ? pkg.creatures?.sections ?? [] : pkg.sheet.sections;
        const row = /sections\.(\d+)\.rowRoll/.exec(issue.path);
        const table = row ? sections[Number(row[1])].id : undefined;
        const rowId = table === 'trades' ? 'caulk' : 'row-a';
        const value = built.sheet.placeholder(placeholder, ofCreature ? creature : full, table ? { table, row: rowId } : undefined);
        expect([refused.name, placeholder, value]).toEqual([refused.name, placeholder, null]);
      }
    }
    expect(seen).toBeGreaterThan(8);
  });
});
