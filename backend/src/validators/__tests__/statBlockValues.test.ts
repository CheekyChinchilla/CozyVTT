/**
 * A package creature's values in its stat block: kept only for a stat block
 * labelled with a package the registry holds that describes creatures, held
 * to that package's creature parts, and never anything else.
 */

import { MAX_STAT_BLOCK_LENGTH, NpcStatBlockSchema, STAT_BLOCK_VALUES_REFUSED } from '../statBlock';
import { holdPackages } from '../../game-systems/registry';
import { packageEntry } from '../../game-systems/packageEntry';
import { readSystemPackage } from '../systemPackage';
import { bytesOf, exampleCopy } from '../systemPackage/__fixtures__/refused/cases';
import type { JsonValue } from '../systemPackage/canonical';
import { STAT_BLOCK_LIMITS } from '../statBlockLimits';
import { LEGACY_GAME_SYSTEMS } from '../../legacy/gameSystemAliases';
import { validateTokenShapes } from '../tokens';

/** The example package with `change` made to it, as its registry entry. */
function entryOf(change: (pkg: { [key: string]: JsonValue }) => void = () => {}) {
  const pkg = exampleCopy();
  change(pkg);
  const read = readSystemPackage(bytesOf(pkg));
  if (!read.ok) throw new Error(`refused: ${JSON.stringify(read.issues)}`);
  const made = packageEntry(read.definition);
  if (!made.ok) throw new Error(`no entry: ${JSON.stringify(made.issues)}`);
  return made.entry;
}

const WITH_CREATURES = 'brine-and-bellows';
const WITHOUT_CREATURES = 'tide-flats';
const DISABLED = 'quiet-harbour';

beforeAll(() => {
  holdPackages([
    { entry: entryOf(), enabled: true, rowChecksum: null },
    { entry: entryOf((pkg) => { pkg.id = WITHOUT_CREATURES; delete pkg.creatures; }), enabled: true, rowChecksum: null },
    { entry: entryOf((pkg) => { pkg.id = DISABLED; }), enabled: false, rowChecksum: null },
  ]);
});
afterAll(() => holdPackages([]));

/** A package creature's stat block: the envelope's neutral values, and `more`. */
const block = (more: Record<string, unknown> = {}) => ({
  gameSystem: WITH_CREATURES,
  ac: 0,
  speed: '',
  abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
  ...more,
});

/** The stat block as stored, which the test expects to be accepted. */
function stored(statBlock: unknown): Record<string, unknown> {
  const result = NpcStatBlockSchema.safeParse(statBlock);
  if (!result.success) throw new Error(`refused: ${JSON.stringify(result.error.issues)}`);
  return result.data as Record<string, unknown>;
}

/** Where the stat block is refused, and why. */
function refused(statBlock: unknown): { path: string; message: string }[] {
  const result = NpcStatBlockSchema.safeParse(statBlock);
  return result.success ? [] : result.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message }));
}

describe('a package creature\'s values in its stat block', () => {
  it('keeps a number within the creature\'s own bounds: 60, where the creatures block allows 300 and the six scores stop at 30', () => {
    expect(stored(block({ values: { grit: 60, nerve: 300 } })).values).toEqual({ grit: 60, nerve: 300 });
    expect(refused(block({ abilities: { str: 60, dex: 10, con: 10, int: 10, wis: 10, cha: 10 } })).map((issue) => issue.path)).toEqual(['abilities.str']);
  });

  it('refuses a value past its part\'s bounds, at its place under values', () => {
    expect(refused(block({ values: { grit: 301, knack: 0, knacks: [{ id: 'a', value: 1000 }] } })).map((issue) => issue.path))
      .toEqual(['values.grit', 'values.knack', 'values.knacks.0.value']);
  });

  it('never stores a computed field, a key no part of the creature has, or a part of the sheet', () => {
    expect(stored(block({ values: { grit: 60, knack_tens: 6, heft: 4, luck: 3, story: 'Once' } })).values).toEqual({ grit: 60 });
  });

  it('drops __proto__, constructor and prototype in the values, and sets nothing on any object', () => {
    const statBlock = JSON.parse(JSON.stringify(block())) as Record<string, unknown>;
    statBlock.values = JSON.parse('{"__proto__": {"polluted": 1}, "constructor": {"prototype": {"polluted": 2}}, "prototype": 3, "grit": 60}');
    const values = stored(statBlock).values as Record<string, unknown>;
    expect(values).toEqual({ grit: 60 });
    expect(Object.keys(values)).toEqual(['grit']);
    expect(Object.getPrototypeOf(values)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('keeps a disabled package\'s creature, as its campaign still plays it', () => {
    expect(stored(block({ gameSystem: DISABLED, values: { grit: 60 } })).values).toEqual({ grit: 60 });
  });

  it.each([
    ['a built-in system', 'FIFTH_EDITION'],
    ['an older version\'s name for a built-in system', Object.keys(LEGACY_GAME_SYSTEMS)[0]],
    ['no system', undefined],
    ['a package the registry holds without creatures', WITHOUT_CREATURES],
    ['a package not installed', 'not-installed'],
    ['a name every object answers to', 'constructor'],
  ])('refuses values on a stat block labelled with %s', (_what, gameSystem) => {
    expect(refused(block({ gameSystem, values: { grit: 60 } }))).toEqual([{ path: 'values', message: STAT_BLOCK_VALUES_REFUSED }]);
  });

  it('refuses values that are no object, and an empty object is kept', () => {
    for (const odd of [[], 'grit', 7, null, true, new Date(0), new Map([['grit', 60]])]) {
      expect(refused(block({ values: odd })).map((issue) => issue.path)).toEqual(['values']);
    }
    expect(stored(block({ values: {} })).values).toEqual({});
    // An object with no prototype, and a copy from another realm (structuredClone's), are plain objects too.
    expect(stored(block({ values: Object.assign(Object.create(null) as object, { grit: 60 }) })).values).toEqual({ grit: 60 });
    expect(stored(block({ values: structuredClone({ grit: 60 }) })).values).toEqual({ grit: 60 });
  });

  it('counts the values towards the most a stat block may hold', () => {
    const rows = Array.from({ length: 50 }, (_, index) => ({ id: `row-${index}`, knack_name: 'x'.repeat(1000) }));
    const actions = Array.from({ length: 3 }, () => ({ name: 'Hook', description: 'x'.repeat(STAT_BLOCK_LIMITS.maxEntryDescriptionLength) }));
    const large = block({ values: { knacks: rows }, actions });
    expect(JSON.stringify(large).length).toBeGreaterThan(MAX_STAT_BLOCK_LENGTH);
    expect(refused(large).map((issue) => issue.message)).toEqual(['Stat block is too large (64 KB maximum)']);
  });

  it('leaves a stat block without values as it was, for every label', () => {
    for (const gameSystem of [WITH_CREATURES, WITHOUT_CREATURES, 'FIFTH_EDITION', undefined, 'not-installed']) {
      const plain = block({ gameSystem, notes: 'Lurks under the pier.', extra: 1 });
      expect(stored(plain)).toEqual(plain);
    }
  });
});

describe('values refused on a token', () => {
  it('are named in the token routes\' own words', () => {
    expect(validateTokenShapes({ statBlock: block({ gameSystem: 'FIFTH_EDITION', values: { grit: 60 } }) }))
      .toEqual({ ok: false, message: `Invalid token statBlock (values): ${STAT_BLOCK_VALUES_REFUSED}` });
    const tooHigh = validateTokenShapes({ statBlock: block({ values: { grit: 301 } }) });
    expect(tooHigh.ok ? '' : tooHigh.message).toMatch(/^Invalid token statBlock \(values\.grit\): /);
  });
});
