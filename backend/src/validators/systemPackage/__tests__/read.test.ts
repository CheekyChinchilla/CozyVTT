import fs from 'fs';
import path from 'path';
import example from '../__fixtures__/examplePackage.json';
import { REFUSED, at, bytesOf, exampleCopy, put } from '../__fixtures__/refused/cases';
import { canonicalJson, packageChecksum, type JsonValue } from '../canonical';
import { PACKAGE_ISSUES_LISTED, readSystemPackage, type PackageReadResult } from '../read';
import { packageDiceStrings, packageFormulas } from '../parts';
import { PACKAGE_DICE_MAX, PACKAGE_MAX_BYTES } from '../../game-systems/sheetLimits';
import { parseDiceExpression } from '../../../utils/dice-parser';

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
  expect(result.issues.length).toBeGreaterThan(0);
  expect(result.issues.length).toBeLessThanOrEqual(PACKAGE_ISSUES_LISTED);
  for (const issue of result.issues) {
    expect(issue.reason).toMatch(/^[\x20-\x7e]{1,400}$/);
    expect(issue.path).toMatch(/^[\x20-\x7e]{0,2100}$/);
  }
}

describe('readSystemPackage', () => {
  it('accepts the example package', () => {
    const result = accepted(exampleBytes);
    expect(result.definition).toEqual(example);
    expect(result.canonical).toBe(canonicalJson(exampleCopy()));
    expect(result.canonical).toBe(canonicalJson(result.definition as JsonValue));
    expect(result.checksum).toBe(packageChecksum(result.canonical));
    expect(result.checksum).toMatch(/^[0-9a-f]{64}$/);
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

  it('reads a file that starts with a byte order mark', () => {
    expect(accepted(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), exampleBytes])).checksum).toBe(accepted(exampleBytes).checksum);
  });

  it('accepts a file of exactly the size limit', () => {
    const padded = Buffer.concat([exampleBytes, Buffer.alloc(PACKAGE_MAX_BYTES - exampleBytes.length, 0x20)]);
    expect(padded.length).toBe(PACKAGE_MAX_BYTES);
    expect(readSystemPackage(padded).ok).toBe(true);
  });

  it('accepts a file nested exactly as deep as the limit', () => {
    const pkg = exampleCopy();
    let deep: JsonValue = 1;
    for (let i = 0; i < 28; i++) deep = { a: deep };
    put(pkg, 'presets.1.data.deep', deep);
    expect(readSystemPackage(bytesOf(pkg)).ok).toBe(true);
  });

  it('accepts a package with only what the format requires', () => {
    const pkg = exampleCopy();
    for (const key of ['authors', 'description', 'tint', 'table', 'lookups', 'presets']) delete pkg[key];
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

  it('lets two tables give their columns and rows the same ids', () => {
    const pkg = exampleCopy();
    put(pkg, 'sheet.sections.5.columns.2.id', 'value');
    put(pkg, 'sheet.sections.5.rowRoll.dice', '1d6 + {value}');
    expect(readSystemPackage(bytesOf(pkg)).ok).toBe(true);
  });

  describe('refuses, with where and why', () => {
    it.each(REFUSED.map((refused) => [refused.name, refused] as const))('%s', (_name, refused) => {
      const result = readSystemPackage(refused.bytes);
      expect(result).toEqual({ ok: false, issues: refused.issues });
      expectWellFormed(result);
    });

    it('names each case once', () => {
      const names = REFUSED.map((refused) => refused.name);
      expect(names.filter((name, index) => names.indexOf(name) !== index)).toEqual([]);
    });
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
    expect(Date.now() - started).toBeLessThan(1000);
    expect(result.ok).toBe(false);
    expectWellFormed(result);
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
      }
    });

    it('when handed something that is no file at all', () => {
      for (const odd of [undefined, null, 'text', 7, {}, []]) {
        expect(readSystemPackage(odd as unknown as Buffer)).toEqual({ ok: false, issues: [{ path: '', reason: 'The file could not be read.' }] });
      }
    });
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
      { kind: 'computed', id: 'strain_level', path: 'sheet.sections.2.fields.1.formula', source: 'lookup(strain_table, strain.current)' },
      { kind: 'maximum', id: 'stamina', path: 'sheet.sections.3.max.formula', source: 'floor((grit + nerve) / 10)' },
      { kind: 'rowTarget', id: 'trades', path: 'sheet.sections.4.rowRoll.target', source: 'value' },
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
      { path: 'sheet.sections.4.rowRoll.dice', source: '1d100', placeholders: [] },
      { path: 'sheet.sections.5.rowRoll.dice', source: '1d6 + {edge}', placeholders: ['edge'] },
      { path: 'table.initiative.expression', source: '1d10 + {knack_tens}', placeholders: ['knack_tens'] },
    ]);
  });

  it('names each placeholder once, in the order they are written', () => {
    const pkg = exampleCopy();
    put(pkg, 'sheet.sections.1.fields.5.roll.dice', '{haul} + {grit} + {haul} + {strain.current}');
    expect(packageDiceStrings(accepted(bytesOf(pkg)).definition)[4].placeholders).toEqual(['haul', 'grit', 'strain.current']);
  });
});
