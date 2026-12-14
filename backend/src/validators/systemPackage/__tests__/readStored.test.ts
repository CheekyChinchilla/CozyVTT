/**
 * A package already parsed, as a stored row holds one, is read by every
 * stage but the ones about a file's bytes and text: a package the reader
 * accepted from a file is accepted again from its row, whatever length its
 * text has when written out again.
 */

import fs from 'fs';
import path from 'path';
import { bytesOf, exampleCopy, put, REFUSED } from '../__fixtures__/refused/cases';
import { largePackageFile, numberPackageFile } from '../__fixtures__/largePackage';
import type { JsonValue } from '../canonical';
import { PACKAGE_MAX_BYTES } from '../../game-systems/sheetLimits';
import { readStoredPackage, readSystemPackage } from '../read';
import { packageEntry } from '../../../game-systems/packageEntry';
import { buildSheetSchema } from '../../../game-systems/packageSchema';
import { archivedPackageText } from '../defaults';
import { packageParts } from '../parts';
import { buildPackageSheet, diceFilled, rollFilled } from '../../../utils/rules/packageSheet';
import type { PackageRoll } from '../../../utils/rules/packageDefinition';
import { parseDiceExpression } from '../../../utils/dice-parser';

const accepted = (bytes: Buffer) => {
  const read = readSystemPackage(bytes);
  if (!read.ok) throw new Error(`refused: ${JSON.stringify(read.issues)}`);
  return read;
};

/** A value as the database gives a stored definition back. */
const asStored = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

it('reads the example as its file is read', () => {
  const fromFile = accepted(bytesOf(exampleCopy()));
  const fromRow = readStoredPackage(asStored(fromFile.definition));
  expect(fromRow).toEqual(fromFile);
});

it('reads a package whose file was at the limit and whose text is longer written out again', () => {
  const bytes = largePackageFile('large-package');
  expect(bytes.length).toBe(PACKAGE_MAX_BYTES);
  const fromFile = accepted(bytes);
  expect(Buffer.byteLength(JSON.stringify(fromFile.definition))).toBeGreaterThan(PACKAGE_MAX_BYTES);

  const fromRow = readStoredPackage(asStored(fromFile.definition));
  expect(fromRow.ok).toBe(true);
  if (fromRow.ok) expect(fromRow.checksum).toBe(fromFile.checksum);
});

it('reads a number a stored package leaves integer out of as taking fractions, as it did when it was installed', () => {
  const stored = exampleCopy();
  // A package stored before the reader wrote integer into every number keeps none of its own.
  const strip = (value: JsonValue): void => {
    if (Array.isArray(value)) value.forEach(strip);
    else if (value !== null && typeof value === 'object') {
      if (value.type === 'number') delete value.integer;
      Object.values(value).forEach(strip);
    }
  };
  strip(stored);
  const read = readStoredPackage(asStored(stored));
  if (!read.ok) throw new Error(`refused: ${JSON.stringify(read.issues)}`);
  const wear = read.definition.sheet.sections[2];
  if (wear.type !== 'group') throw new Error('the example has changed');
  expect(wear.fields.map((field) => (field.type === 'number' ? field.integer : 'none'))).toEqual(['none', 'none', false, 'none']);
  expect(buildSheetSchema(read.definition).safeParse({ grit: 45.5, luck: 2.5 }).success).toBe(true);
  // Read again from what it gives, it is the same package.
  expect(readStoredPackage(asStored(read.definition))).toEqual(read);
});

/**
 * What a rule added after a package could be installed refuses: such a rule
 * applies to imports and updates only, never to a stored package.
 */
const addedLater = (reason: string): boolean =>
  reason.includes('can only come to true or false') || reason.startsWith('A maximum cannot read its own resource\'s current value')
  // A number that leaves integer out took fractions when such a package was installed.
  || reason === 'This must be a whole number, since integer is not false.';

it('refuses whatever the reader refuses in a file once it is parsed, but for a rule added after a package could be installed', () => {
  let tried = 0;
  let later = 0;
  for (const refused of REFUSED) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(refused.bytes.toString('utf8'));
    } catch {
      continue;
    }
    // What is refused for the file's size alone is not a fault of the package,
    // and a key its text writes twice is one key once it is parsed.
    if (refused.bytes.length > PACKAGE_MAX_BYTES || refused.textOnly) continue;
    tried++;
    const read = readStoredPackage(parsed);
    const stored = refused.issues.every((issue) => addedLater(issue.reason));
    if (stored) later++;
    expect({ name: refused.name, ok: read.ok }).toEqual({ name: refused.name, ok: stored });
  }
  expect(tried).toBeGreaterThan(50);
  expect(later).toBe(15);
});

it('never throws, and refuses what is no package', () => {
  let deep: JsonValue = 1;
  for (let i = 0; i < 100_000; i++) deep = [deep];
  const cyclic: Record<string, unknown> = {};
  cyclic.self = cyclic;
  for (const odd of [null, undefined, 7, 'text', [], {}, deep, { ...exampleCopy(), sheet: deep }, cyclic, new Date(), () => 1]) {
    const read = readStoredPackage(odd);
    expect(read.ok).toBe(false);
    if (!read.ok) expect(read.issues.length).toBeGreaterThan(0);
  }
});

describe('a package as 1.8.0 stored it (__fixtures__/storedPackage-1.8.0.json)', () => {
  /**
   * The example package as the first release of the format wrote it into an
   * installed row, in canonical form. Servers keep such rows for years: a
   * later reader that refused one would close every sheet on the package at
   * the upgrade. A change to the format, or to any check the reader makes,
   * keeps this passing (docs/DEVELOPMENT.md, "Changing the package format").
   */
  const stored = JSON.parse(fs.readFileSync(path.join(__dirname, '../__fixtures__/storedPackage-1.8.0.json'), 'utf8')) as unknown;

  it('is still read, and built into a registry entry whose sheets are checked by it', () => {
    const read = readStoredPackage(stored);
    if (!read.ok) throw new Error(`a package 1.8.0 stored is refused: ${JSON.stringify(read.issues)}`);
    expect(read.definition).toMatchObject({ cozyVttPackage: 1, id: 'brine-and-bellows', version: '1.0.0' });
    const built = packageEntry(read.definition);
    if (!built.ok) throw new Error(`a package 1.8.0 stored builds no entry: ${JSON.stringify(built.issues)}`);
    expect(buildSheetSchema(read.definition).safeParse({ name: 'Maren Tolk', grit: 40 }).success).toBe(true);
  });

  it('means what it meant when it was stored: a number that says nothing of integer takes fractions', () => {
    const read = readStoredPackage(stored);
    if (!read.ok) throw new Error('refused');
    expect(buildSheetSchema(read.definition).safeParse({ grit: 45.5, trades: { rig: { value: 20.5 } } }).success).toBe(true);
    expect(buildSheetSchema(read.definition).safeParse({ luck: 2.5 }).success).toBe(false);
  });

  it('rolls each of its rolls as it did: with no zeroPool, a roll is its dice filled', () => {
    const read = readStoredPackage(stored);
    if (!read.ok) throw new Error('refused');
    const built = buildPackageSheet(read.definition);
    if (!built.ok) throw new Error('its formulas are refused');
    const values = built.sheet.over({ grit: 40, knack: 65, nerve: 55, strain: { current: 5 }, luck: 12, tools: [{ id: 'a', edge: 2 }] });
    const rolls = packageParts(read.definition).flatMap(({ part }): PackageRoll[] => {
      if ((part.type === 'number' || part.type === 'computed') && part.roll) return [part.roll];
      return part.type === 'table' && part.rowRoll ? [part.rowRoll] : [];
    });
    expect(rolls).toHaveLength(7);
    for (const roll of rolls) {
      expect(roll).not.toHaveProperty('zeroPool');
      const valueOf = (placeholder: string) => values.placeholder(placeholder, { table: 'tools', row: 'a' }) ?? values.placeholder(placeholder);
      const filled = rollFilled(roll, valueOf);
      expect([roll.dice, filled]).toEqual([roll.dice, diceFilled(roll.dice, valueOf)]);
      expect([roll.dice, parseDiceExpression(filled ?? '')]).toEqual([roll.dice, true]);
    }
  });
});

describe('a package as an import stores it (__fixtures__/storedPackage-as-imported.json)', () => {
  /**
   * The example package as the reader writes it into an installed row now, in
   * canonical form: `integer` written into every number field and column,
   * `starts` where the example says it. This is the form a released server
   * holds; it is guarded as the 1.8.0 one is (docs/DEVELOPMENT.md, "Changing
   * the package format"), and never edited to make a test pass.
   */
  const stored = JSON.parse(fs.readFileSync(path.join(__dirname, '../__fixtures__/storedPackage-as-imported.json'), 'utf8')) as unknown;

  it('is still read, and built into a registry entry whose sheets are checked by it', () => {
    const read = readStoredPackage(stored);
    if (!read.ok) throw new Error(`a package as an import stores it is refused: ${JSON.stringify(read.issues)}`);
    expect(read.definition).toMatchObject({ cozyVttPackage: 1, id: 'brine-and-bellows', version: '1.0.0' });
    const built = packageEntry(read.definition);
    if (!built.ok) throw new Error(`a package as an import stores it builds no entry: ${JSON.stringify(built.issues)}`);
    expect(buildSheetSchema(read.definition).safeParse({ name: 'Maren Tolk', grit: 40 }).success).toBe(true);
  });

  it('means what it says: whole numbers but where integer is false, and Strain starting empty', () => {
    const read = readStoredPackage(stored);
    if (!read.ok) throw new Error('refused');
    const schema = buildSheetSchema(read.definition);
    expect(schema.safeParse({ grit: 45.5 }).success).toBe(false);
    expect(schema.safeParse({ nerve: 45.5 }).success).toBe(true);
    const entry = packageEntry(read.definition);
    if (!entry.ok) throw new Error('no entry');
    expect(entry.entry.sheet.value('strain.current', {})).toBe(0);
  });
});

describe('a package as a campaign archive carries it', () => {
  const again = (text: string) => readSystemPackage(Buffer.from(text, 'utf8'));

  it('is read back to the same package, and never longer than the file it came from, even at the size limit', () => {
    for (const bytes of [bytesOf(exampleCopy()), numberPackageFile('number-package'), largePackageFile('large-package')]) {
      const fromFile = accepted(bytes);
      const text = archivedPackageText(fromFile.definition);
      expect(Buffer.byteLength(text)).toBeLessThanOrEqual(bytes.length);
      const read = again(text);
      expect(read.ok && read.checksum).toBe(fromFile.checksum);
    }
  });

  it('keeps integer false, so a package stored before integer was written in means the same wherever it goes', () => {
    const stored = JSON.parse(fs.readFileSync(path.join(__dirname, '../__fixtures__/storedPackage-1.8.0.json'), 'utf8')) as unknown;
    const fromRow = readStoredPackage(stored);
    if (!fromRow.ok) throw new Error('refused');
    const read = again(archivedPackageText(fromRow.definition));
    expect(read.ok && read.checksum).toBe(fromRow.checksum);
  });

  it('writes each number in as few characters as give it back', () => {
    const pkg = exampleCopy();
    put(pkg, 'lookups.strain_table', [[-0.00012, 120000000, 0.5], [130000000, 999999999, -1e-7]]);
    const fromFile = accepted(bytesOf(pkg));
    const text = archivedPackageText(fromFile.definition);
    expect(text).toContain('"strain_table":[[-12e-5,12e7,0.5],[13e7,999999999,-1e-7]]');
  });
});
