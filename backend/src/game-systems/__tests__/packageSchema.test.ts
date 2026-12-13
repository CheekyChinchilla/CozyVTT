/**
 * The schema a package character's sheet is checked by, built from the
 * package: what each part stores, every limit the other sheets have, and
 * nothing kept that the package gives no place for.
 */

import example from '../../validators/systemPackage/__fixtures__/examplePackage.json';
import { bytesOf, exampleCopy, push, put } from '../../validators/systemPackage/__fixtures__/refused/cases';
import { definitionChecksum, readSystemPackage } from '../../validators/systemPackage';
import type { SystemPackage } from '../../validators/systemPackage';
import type { JsonValue } from '../../validators/systemPackage/canonical';
import { packageEntry } from '../packageEntry';
import {
  SHEET_SCHEMA_CACHE_MAX, buildCreatureValuesSchema, buildSheetSchema, creatureValuesSchemaCacheSize, creatureValuesSchemaOf, packageCell, packagePiece,
  sheetSchemaCacheSize, sheetSchemaOf,
} from '../packageSchema';
import { fullCreaturesPackage } from '../../validators/systemPackage/__fixtures__/maximalPackages';
import { builtInEntries } from '../registry';
import { SHEET_CHROME } from '../../validators/game-systems/sheetChrome';
import { sheetCharacterNameSchema, sheetShortTextSchema } from '../../validators/game-systems/sheetText';
import {
  FLEXIBLE_MAX_ROWS, PACKAGE_MAX_BYTES, PACKAGE_MAX_CREATURE_FIELDS, PACKAGE_MAX_CREATURE_FIXED_ROWS, PACKAGE_MAX_CREATURE_ROWS, SHEET_ID_MAX, SHEET_LIST_MAX, SHEET_LONG_TEXT_MAX, SHEET_NAME_MAX, SHEET_SHORT_TEXT_MAX,
} from '../../validators/game-systems/sheetLimits';
import { PACKAGE_SHEET_NUMBER_MAX, packageColumnStored, packageNumberBounds, packageNumberFits } from '../../utils/rules/packageSheet';
import type { PackageColumn } from '../../utils/rules/packageDefinition';
import { timeBudget } from '../../__tests__/helpers/timeBudget';

/** The example with `change` made to it, read as a package file is. */
function packageWith(change: (pkg: { [key: string]: JsonValue }) => void = () => {}): { definition: SystemPackage; checksum: string } {
  const pkg = exampleCopy();
  change(pkg);
  const result = readSystemPackage(bytesOf(pkg));
  if (!result.ok) throw new Error(`refused: ${JSON.stringify(result.issues)}`);
  return result;
}

const { definition } = packageWith();
const schema = buildSheetSchema(definition);

/** A sheet as the schema stores it, which the test expects to be accepted. */
function stored(data: unknown, by = schema): unknown {
  const result = by.safeParse(data);
  if (!result.success) throw new Error(`refused: ${JSON.stringify(result.error.issues)}`);
  return result.data;
}

/** Where a sheet is refused: the path of each issue, with dots. */
const refusedAt = (data: unknown, by = schema): string[] => {
  const result = by.safeParse(data);
  return result.success ? [] : result.error.issues.map((issue) => issue.path.join('.'));
};

/** A sheet with every part of the example filled in. */
const filled = {
  themeColor: '#336699',
  playerName: 'Ines',
  name: 'Maren Tolk',
  calling: 'pilot',
  motto: 'Read the water first.',
  veteran: true,
  grit: 40,
  knack: 65,
  nerve: 55.5,
  strain: { current: 5 },
  luck: 12,
  debts: 'Owes the chandler for a coil of rope.',
  stamina: { current: 6 },
  trades: {
    caulk: { value: 30, practised: true },
    rig: { value: 55 },
    haggle: {},
    forecast: { value: 71, practised: false },
  },
  tools: [
    { id: 'row-a', tool: 'Sounding line', condition: 'sound', edge: 2 },
    { id: 'row-b' },
  ],
  cargo: [{ id: 'item-a', text: 'Tar', checked: true }, { id: 'item-b', text: 'Oakum' }],
  story: 'Came down the coast in the autumn.',
  gm_notes: 'Does not know the harbour master is her uncle.',
};

describe('the sheet schema built from a package', () => {
  it('the example\'s presets and a filled example sheet round-trip unchanged', () => {
    for (const preset of example.presets) expect(stored(preset.data)).toEqual(preset.data);
    expect(stored(filled)).toEqual(filled);
    expect(stored({})).toEqual({});
  });

  it('takes every key as optional, and only an object as a sheet', () => {
    for (const key of Object.keys(filled)) {
      const { [key]: _left, ...rest } = filled as Record<string, unknown>;
      expect(stored(rest)).toEqual(rest);
    }
    for (const odd of [null, undefined, 7, 'sheet', [], [filled], true]) expect(schema.safeParse(odd).success).toBe(false);
  });

  it('strips computed values and unknown keys', () => {
    expect(stored({
      ...filled,
      grit_half: 20,
      knack_tens: 6,
      haul: 2,
      strain_level: 'Tired',
      retired: { old: 1 },
      converted: {},
      sections: [],
      identity: {},
      makings: 4,
      anything: 'else',
      'stamina.maximum': 9,
    })).toEqual(filled);
  });

  it('strips what a part has no place for', () => {
    expect(stored({
      // The package gives both resources their maximum, and neither has temporary points.
      strain: { current: 5, maximum: 99, temporary: 3, bonus: 1 },
      stamina: { current: 6, maximum: 9, temporary: 1 },
      trades: {
        // A label is the package's, a row it does not list is none of its rows, and a column it does not list is no column.
        caulk: { trade: 'Caulking', value: 30, worth: 2 },
        sail: { value: 10 },
      },
      tools: [{ id: 'row-a', edge: 2, weight: 4, cells: {} }],
      cargo: [{ id: 'item-a', text: 'Tar', checked: true, count: 3 }],
    })).toEqual({
      strain: { current: 5 },
      stamina: { current: 6 },
      trades: { caulk: { value: 30 } },
      tools: [{ id: 'row-a', edge: 2 }],
      cargo: [{ id: 'item-a', text: 'Tar', checked: true }],
    });
  });

  it('stores a resource\'s maximum only when the package gives none, and its temporary points only when it has them', () => {
    const open = packageWith((pkg) => {
      // Stamina is the hit points; Strain is free to change.
      put(pkg, 'sheet.sections.2.fields.0', { id: 'strain', label: 'Strain', type: 'resource', temporary: true });
    });
    const by = sheetSchemaOf(open.definition).schema;
    expect(stored({ strain: { current: 5, maximum: 12, temporary: 2 } }, by)).toEqual({ strain: { current: 5, maximum: 12, temporary: 2 } });
    expect(stored({ strain: {} }, by)).toEqual({ strain: {} });
    expect(refusedAt({ strain: { current: -1, maximum: -1, temporary: -1 } }, by)).toEqual(['strain.current', 'strain.maximum', 'strain.temporary']);
    expect(refusedAt({ strain: { current: PACKAGE_SHEET_NUMBER_MAX + 1 } }, by)).toEqual(['strain.current']);
    expect(stored({ strain: { current: 0, maximum: PACKAGE_SHEET_NUMBER_MAX, temporary: 5 } }, by))
      .toEqual({ strain: { current: 0, maximum: PACKAGE_SHEET_NUMBER_MAX, temporary: 5 } });
    // Whole numbers, as the hit points of the built-in sheets are.
    expect(refusedAt({ strain: { current: 0.5, maximum: 9.5, temporary: 0.5 } }, by)).toEqual(['strain.current', 'strain.maximum', 'strain.temporary']);
    // The current value may pass the maximum, which those sheets do not hold it to either.
    expect(stored({ strain: { current: 20, maximum: 12 } }, by)).toEqual({ strain: { current: 20, maximum: 12 } });
    expect(refusedAt({ strain: 5 }, by)).toEqual(['strain']);
    expect(refusedAt({ strain: [5] }, by)).toEqual(['strain']);
  });

  it('does not store a checkbox on a list that has none', () => {
    const plain = packageWith((pkg) => put(pkg, 'sheet.sections.6.checkable', false));
    expect(stored({ cargo: [{ id: 'item-a', text: 'Tar', checked: true }] }, sheetSchemaOf(plain.definition).schema)).toEqual({ cargo: [{ id: 'item-a', text: 'Tar' }] });
  });

  it('a select takes only its own option ids', () => {
    for (const id of ['shipwright', 'chandler', 'pilot']) expect(stored({ calling: id })).toEqual({ calling: id });
    for (const other of ['Pilot', 'sound', '', ' pilot', 'pilot ', 'pilot\n', 'pilotpilot', 'pil', 'x'.repeat(5000), `pilot${'x'.repeat(100_000)}`, 'constructor', 'toString', '__proto__', 0, null, ['pilot'], { id: 'pilot' }]) {
      expect([other, refusedAt({ calling: other })]).toEqual([other, ['calling']]);
    }
    for (const id of ['worn', 'sound', 'fine']) expect(stored({ tools: [{ id: 'row-a', condition: id }] })).toEqual({ tools: [{ id: 'row-a', condition: id }] });
    expect(refusedAt({ tools: [{ id: 'row-a', condition: 'pilot' }] })).toEqual(['tools.0.condition']);
    for (const other of ['', 'Sound', 'sound ', 'x'.repeat(5000)]) expect(refusedAt({ tools: [{ id: 'row-a', condition: other }] })).toEqual(['tools.0.condition']);
  });

  it('takes each kind of value and no other', () => {
    expect(refusedAt({ name: 7, motto: null, veteran: 'yes', grit: '40', debts: [], story: {}, gm_notes: 1 }))
      .toEqual(['name', 'motto', 'veteran', 'grit', 'debts', 'story', 'gm_notes']);
    expect(refusedAt({ trades: [], tools: {}, cargo: 'tar' })).toEqual(['trades', 'tools', 'cargo']);
    expect(refusedAt({ trades: { caulk: 30, rig: { value: '55', practised: 1 } } })).toEqual(['trades.caulk', 'trades.rig.value', 'trades.rig.practised']);
    expect(refusedAt({ tools: [{ id: 'row-a', tool: 7, edge: 'sharp' }, 'adze', { tool: 'Maul' }] })).toEqual(['tools.0.tool', 'tools.0.edge', 'tools.1', 'tools.2.id']);
    expect(refusedAt({ cargo: [{ id: 'item-a' }, { text: 'Tar' }, { id: 'item-c', text: 'Rope', checked: 'yes' }] }))
      .toEqual(['cargo.0.text', 'cargo.1.id', 'cargo.2.checked']);
    expect(refusedAt({ grit: NaN })).toEqual(['grit']);
    expect(refusedAt({ grit: Infinity })).toEqual(['grit']);
  });

  describe('holds each part to its limit: at the limit it is stored, one past it is refused', () => {
    const text = (length: number) => 'x'.repeat(length);
    const rows = (count: number) => Array.from({ length: count }, (_, index) => ({ id: `row-${index}` }));
    const items = (count: number) => Array.from({ length: count }, (_, index) => ({ id: `item-${index}`, text: '' }));

    it.each<[string, unknown, unknown, string]>([
      ['the name', { name: text(SHEET_NAME_MAX) }, { name: text(SHEET_NAME_MAX + 1) }, 'name'],
      ['a text field', { motto: text(SHEET_SHORT_TEXT_MAX) }, { motto: text(SHEET_SHORT_TEXT_MAX + 1) }, 'motto'],
      ['a long text field', { debts: text(SHEET_LONG_TEXT_MAX) }, { debts: text(SHEET_LONG_TEXT_MAX + 1) }, 'debts'],
      ['a long text section', { story: text(SHEET_LONG_TEXT_MAX) }, { story: text(SHEET_LONG_TEXT_MAX + 1) }, 'story'],
      ['a number\'s minimum', { nerve: 1 }, { nerve: 0.999 }, 'nerve'],
      ['a number\'s maximum', { nerve: 99 }, { nerve: 99.001 }, 'nerve'],
      ['a whole number, as a number is unless integer is false', { grit: 41 }, { grit: 40.5 }, 'grit'],
      ['a whole number', { luck: 99 }, { luck: 98.5 }, 'luck'],
      ['a whole number\'s minimum', { luck: 0 }, { luck: -1 }, 'luck'],
      ['a resource\'s lowest value', { strain: { current: 0 } }, { strain: { current: -1 } }, 'strain.current'],
      ['a resource\'s whole number', { strain: { current: 3 } }, { strain: { current: 3.5 } }, 'strain.current'],
      ['the name, which cannot be empty', { name: 'M' }, { name: '' }, 'name'],
      ['a text field, counted as the other sheets count it: a symbol outside the first plane is one', { motto: '\u{1f525}'.repeat(SHEET_SHORT_TEXT_MAX) }, { motto: '\u{1f525}'.repeat(SHEET_SHORT_TEXT_MAX + 1) }, 'motto'],
      ['a resource\'s highest value', { strain: { current: PACKAGE_SHEET_NUMBER_MAX } }, { strain: { current: PACKAGE_SHEET_NUMBER_MAX + 1 } }, 'strain.current'],
      ['a list\'s entries', { cargo: items(SHEET_LIST_MAX) }, { cargo: items(SHEET_LIST_MAX + 1) }, 'cargo'],
      ['a list entry\'s text', { cargo: [{ id: 'a', text: text(SHEET_SHORT_TEXT_MAX) }] }, { cargo: [{ id: 'a', text: text(SHEET_SHORT_TEXT_MAX + 1) }] }, 'cargo.0.text'],
      ['a list entry\'s id', { cargo: [{ id: text(SHEET_ID_MAX), text: '' }] }, { cargo: [{ id: text(SHEET_ID_MAX + 1), text: '' }] }, 'cargo.0.id'],
      ['a list entry\'s id, which cannot be empty', { cargo: [{ id: 'a', text: '' }] }, { cargo: [{ id: '', text: '' }] }, 'cargo.0.id'],
      ['a table\'s rows', { tools: rows(FLEXIBLE_MAX_ROWS) }, { tools: rows(FLEXIBLE_MAX_ROWS + 1) }, 'tools'],
      ['a row\'s id', { tools: [{ id: text(SHEET_ID_MAX) }] }, { tools: [{ id: text(SHEET_ID_MAX + 1) }] }, 'tools.0.id'],
      ['a text cell', { tools: [{ id: 'a', tool: text(SHEET_SHORT_TEXT_MAX) }] }, { tools: [{ id: 'a', tool: text(SHEET_SHORT_TEXT_MAX + 1) }] }, 'tools.0.tool'],
      ['a number cell\'s maximum', { tools: [{ id: 'a', edge: 20 }] }, { tools: [{ id: 'a', edge: 21 }] }, 'tools.0.edge'],
      ['a whole-number cell', { tools: [{ id: 'a', edge: 3 }] }, { tools: [{ id: 'a', edge: 3.5 }] }, 'tools.0.edge'],
      ['a fixed row\'s number cell', { trades: { swim: { value: 99 } } }, { trades: { swim: { value: 100 } } }, 'trades.swim.value'],
      ['the header colour', { themeColor: '#b91c1c' }, { themeColor: 'url(x)' }, 'themeColor'],
      ['the player\'s name', { playerName: text(SHEET_SHORT_TEXT_MAX) }, { playerName: text(SHEET_SHORT_TEXT_MAX + 1) }, 'playerName'],
    ])('%s', (_what, within, past, at) => {
      expect(stored(within)).toEqual(within);
      expect(refusedAt(past)).toEqual([at]);
    });

    it('a number field with no bounds of its own, to the package limit either side of zero', () => {
      const open = packageWith((pkg) => put(pkg, 'sheet.sections.2.fields.2', { id: 'luck', label: 'Luck', type: 'number', integer: false }));
      const by = sheetSchemaOf(open.definition).schema;
      for (const luck of [PACKAGE_SHEET_NUMBER_MAX, -PACKAGE_SHEET_NUMBER_MAX, 0.25]) expect(stored({ luck }, by)).toEqual({ luck });
      for (const luck of [PACKAGE_SHEET_NUMBER_MAX + 1, -PACKAGE_SHEET_NUMBER_MAX - 1]) expect(refusedAt({ luck }, by)).toEqual(['luck']);
    });
  });

  it('stores hit points below zero only for a resource that says belowZero', () => {
    expect(refusedAt({ stamina: { current: -3 } })).toEqual(['stamina.current']);
    const below = sheetSchemaOf(packageWith((pkg) => put(pkg, 'sheet.sections.3.belowZero', true)).definition).schema;
    expect(stored({ stamina: { current: -3 } }, below)).toEqual({ stamina: { current: -3 } });
    expect(refusedAt({ stamina: { current: -PACKAGE_SHEET_NUMBER_MAX - 1 } }, below)).toEqual(['stamina.current']);
    expect(refusedAt({ stamina: { current: -2.5 } }, below)).toEqual(['stamina.current']);
  });

  it('stores a number exactly when a formula would read it', () => {
    const fields = definition.sheet.sections.flatMap((section) => (section.type === 'group' ? section.fields : []));
    const samples = [-1, 0, 0.5, 1, 1.5, 50, 98.5, 99, 99.5, 100, 1e9, -1e9, NaN, Infinity, '5', null, true];
    let numbers = 0;
    for (const field of fields) {
      if (field.type !== 'number') continue;
      numbers += 1;
      for (const sample of samples) {
        expect([field.id, sample, schema.safeParse({ [field.id]: sample }).success]).toEqual([field.id, sample, packageNumberFits(sample, packageNumberBounds(field))]);
      }
    }
    expect(numbers).toBe(6);
  });

  it('keeps nothing under a key named for what every object has, and leaves the sheet\'s own prototype alone', () => {
    const hostile = JSON.parse('{"__proto__":{"grit":50,"polluted":true},"constructor":{"prototype":{"polluted":true}},"toString":1,"grit":40,"trades":{"__proto__":{"value":1},"constructor":{"value":1},"caulk":{"__proto__":{"value":5}}},"strain":{"__proto__":{"current":3}}}') as unknown;
    const kept = stored(hostile) as Record<string, unknown>;
    expect(kept).toEqual({ grit: 40, trades: { caulk: {} }, strain: {} });
    expect(Object.keys(kept)).toEqual(['grit', 'strain', 'trades']);
    expect(Object.getPrototypeOf(kept)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('stores and reads fields whose ids are words code or an object gives a meaning to', () => {
    const ids = [
      'then', 'length', 'default', 'catch', 'valueof', 'tostring', 'hasownproperty', 'isprototypeof', 'parse', 'shape', 'type', 'data', 'values',
      'current', 'maximum', 'temporary', 'text', 'checked', 'key', 'kind', 'name_2', 'min', 'max', 'if', 'lookup', 'floor', 'true', 'false', 'null',
      'undefined', 'nan', 'infinity', 'this', 'new', 'function', 'return', 'eval', 'arguments', 'toplevel', 'theme_color', 'player_name',
    ];
    const odd = packageWith((pkg) => {
      put(pkg, 'sheet.sections.7', {
        id: 'odd', type: 'group', title: 'Odd', fields: [
          ...ids.map((id) => ({ id, label: 'Odd', type: 'number', min: 0, max: 9 })),
          { id: 'sum', label: 'Sum', type: 'computed', formula: ids.join(' + ') },
        ],
      });
    });
    const by = sheetSchemaOf(odd.definition).schema;
    const sheet = Object.fromEntries(ids.map((id) => [id, 1]));
    expect(stored(sheet, by)).toEqual(sheet);
    expect(refusedAt(Object.fromEntries(ids.map((id) => [id, 10])), by)).toEqual(ids);
    const made = packageEntry(odd.definition);
    if (!made.ok) throw new Error('no entry');
    expect(made.entry.sheet.compute(sheet).get('sum')).toBe(ids.length);
    expect(made.entry.sheet.compute({ ...sheet, then: 10 }).get('sum')).toBeNull();
  });

  it('counts text and holds the name exactly as a built-in sheet does', () => {
    for (const text of ['x'.repeat(1000), 'x'.repeat(1001), '\u{1f525}'.repeat(1000), '\u{1f525}'.repeat(1001), 'e\u0301'.repeat(500), 'e\u0301'.repeat(501), '']) {
      expect([text.length, schema.safeParse({ motto: text }).success]).toEqual([text.length, sheetShortTextSchema.safeParse(text).success]);
    }
    for (const name of ['', ' ', 'M', 'x'.repeat(200), 'x'.repeat(201), '\u{1f525}'.repeat(200), '\u{1f525}'.repeat(201)]) {
      expect([name.length, schema.safeParse({ name }).success]).toEqual([name.length, sheetCharacterNameSchema.safeParse(name).success]);
    }
    expect(schema.safeParse({ name: '' }).success).toBe(false);
  });

  it('carries the keys CozyVTT keeps on every sheet, as each built-in schema does', () => {
    expect(Object.keys(SHEET_CHROME).sort()).toEqual(['playerName', 'themeColor']);
    for (const entry of builtInEntries()) {
      const shape = (entry.sheetSchema as unknown as { shape: Record<string, unknown> }).shape;
      for (const key of Object.keys(SHEET_CHROME)) expect([entry.id, key, key in shape]).toEqual([entry.id, key, true]);
    }
    expect(stored({ themeColor: 'Classic Red', playerName: 'Ines' })).toEqual({ themeColor: 'Classic Red', playerName: 'Ines' });
    expect(refusedAt({ playerName: '' })).toEqual(['playerName']);
  });

  it('gives each part its own piece, by id', () => {
    const { pieces } = sheetSchemaOf(definition);
    expect([...pieces.keys()].sort()).toEqual([
      'calling', 'cargo', 'debts', 'gm_notes', 'grit', 'hammer', 'knack', 'luck', 'motto', 'name', 'nerve', 'playerName', 'stamina', 'story', 'strain',
      'themeColor', 'tinker', 'tools', 'trades', 'veteran',
    ]);
    expect(pieces.get('trades')?.kind).toBe('fixed');
    expect(pieces.get('tools')?.kind).toBe('rows');
    expect(pieces.get('cargo')?.kind).toBe('rows');
    expect(pieces.get('grit')?.kind).toBe('value');
    for (const computed of ['grit_half', 'knack_tens', 'haul', 'strain_level', 'constructor', '__proto__', 'toString']) expect(pieces.has(computed)).toBe(false);
  });

  describe('the cache', () => {
    const versioned = (version: string) => packageWith((pkg) => put(pkg, 'version', version));

    it('the same checksum returns the same schema object and the cache stays bounded', () => {
      expect(buildSheetSchema(definition)).toBe(schema);
      // Another object holding the same package has the same checksum, and so the same schema.
      expect(buildSheetSchema(JSON.parse(JSON.stringify(definition)) as SystemPackage)).toBe(schema);
      expect(buildSheetSchema(packageWith().definition)).toBe(schema);
      for (let index = 0; index < SHEET_SCHEMA_CACHE_MAX * 3; index++) {
        const other = versioned(`1.0.${index}`);
        expect(buildSheetSchema(other.definition)).toBe(buildSheetSchema(other.definition));
        expect(sheetSchemaCacheSize()).toBeLessThanOrEqual(SHEET_SCHEMA_CACHE_MAX);
      }
      expect(sheetSchemaCacheSize()).toBe(SHEET_SCHEMA_CACHE_MAX);
      // The example's went out long ago, so it is built again, and stores as it did.
      const again = buildSheetSchema(definition);
      expect(again).not.toBe(schema);
      expect(stored(filled, again)).toEqual(filled);
    });

    it('never gives one package the schema of another: the checksum is worked out from the package, not taken on trust', () => {
      const first = packageWith();
      const other = packageWith((pkg) => put(pkg, 'sheet.sections.1.fields.0.max', 50));
      const firstSchema = buildSheetSchema(first.definition);
      const otherSchema = buildSheetSchema(other.definition);
      expect(otherSchema).not.toBe(firstSchema);
      expect(firstSchema.safeParse({ grit: 60 }).success).toBe(true);
      expect(otherSchema.safeParse({ grit: 60 }).success).toBe(false);
      // There is no checksum to hand it: a second argument is not looked at.
      const loose = buildSheetSchema as (definition: SystemPackage, checksum?: string) => typeof schema;
      expect(loose(other.definition, first.checksum)).toBe(otherSchema);
      expect(definitionChecksum(first.definition)).toBe(first.checksum);
      expect(definitionChecksum(other.definition)).toBe(other.checksum);
      expect(definitionChecksum(JSON.parse(JSON.stringify(first.definition)) as SystemPackage)).toBe(first.checksum);
    });

    it('works a package\'s checksum out once for each object', () => {
      const big = packageWith((pkg) => {
        const fields = (pkg.sheet as { sections: { fields: JsonValue[] }[] }).sections[1].fields;
        for (let index = 0; index < 900; index++) fields.push({ id: `more_${index}`, label: 'More', type: 'text' });
      });
      buildSheetSchema(big.definition);
      const started = Date.now();
      for (let index = 0; index < 20_000; index++) buildSheetSchema(big.definition);
      // Twenty thousand canonical texts of this package would take many seconds.
      expect(Date.now() - started).toBeLessThan(timeBudget(500));
    });

    it('keeps the schema asked for last when it is full', () => {
      const made = Array.from({ length: SHEET_SCHEMA_CACHE_MAX }, (_, index) => {
        const other = versioned(`2.0.${index}`);
        return { ...other, schema: buildSheetSchema(other.definition) };
      });
      // The first is asked for again, so the second is now the one unused longest.
      expect(buildSheetSchema(made[0].definition)).toBe(made[0].schema);
      buildSheetSchema(versioned('3.0.0').definition);
      expect(buildSheetSchema(made[0].definition)).toBe(made[0].schema);
      expect(buildSheetSchema(made[1].definition)).not.toBe(made[1].schema);
    });

    it('builds without keeping for what has no canonical text', () => {
      const before = sheetSchemaCacheSize();
      const odd = { ...definition, description: undefined, version: Infinity as unknown as string };
      expect(stored(filled, buildSheetSchema(odd))).toEqual(filled);
      expect(buildSheetSchema(odd)).not.toBe(buildSheetSchema(odd));
      expect(sheetSchemaCacheSize()).toBe(before);
    });
  });

  describe('at the size of the largest package', () => {
    // Measured at about 30 ms to build and 30 to 80 ms to check; the bounds leave room for a loaded machine.
    const BUILD_MS = 500;
    const CHECK_MS = 1000;

    /** 1,000 fields of every kind, and 95 tables of 50 columns: 30 of 500 fixed rows and 65 of free rows. About as much as 1 MB holds. */
    function largest(): SystemPackage {
      const options = Array.from({ length: 5 }, (_, index) => ({ id: `o${index}`, label: 'O' }));
      const kinds = [
        (id: string) => ({ id, label: 'F', type: 'text' }),
        (id: string) => ({ id, label: 'F', type: 'number', min: 0, max: 99 }),
        (id: string) => ({ id, label: 'F', type: 'boolean' }),
        (id: string) => ({ id, label: 'F', type: 'select', options }),
        (id: string) => ({ id, label: 'F', type: 'resource', temporary: true }),
        (id: string) => ({ id, label: 'F', type: 'computed', formula: 'f1 + 1' }),
      ];
      const fields = Array.from({ length: 999 }, (_, index) => kinds[index % kinds.length](`f${index}`));
      const columns = [
        { id: 'label', label: 'L', type: 'label' },
        ...Array.from({ length: 49 }, (_, index) => (index % 2 === 0
          ? { id: `c${index}`, label: 'C', type: 'number', min: 0, max: 99 }
          : { id: `c${index}`, label: 'C', type: 'text' })),
      ];
      const fixed = Array.from({ length: 30 }, (_, index) => ({
        id: `fixed${index}`, type: 'table', title: 'T', rows: 'fixed', columns,
        fixedRows: Array.from({ length: 500 }, (_, row) => ({ id: `r${row}`, labels: { label: 'R' } })),
      }));
      const free = Array.from({ length: 65 }, (_, index) => ({ id: `free${index}`, type: 'table', title: 'T', rows: 'free', columns: columns.slice(1) }));
      const pkg = exampleCopy();
      put(pkg, 'sheet.sections', [
        { id: 'identity', type: 'group', title: 'Identity', fields: [{ id: 'name', label: 'Name', type: 'text' }] },
        { id: 'fields', type: 'group', title: 'Fields', fields: fields as JsonValue },
        ...(fixed as JsonValue[]),
        ...(free as JsonValue[]),
        { id: 'list', type: 'list', title: 'List', checkable: true },
        { id: 'text', type: 'longtext', title: 'Text' },
      ]);
      for (const key of ['table', 'lookups', 'presets']) delete pkg[key];
      const bytes = bytesOf(pkg);
      expect(bytes.length).toBeLessThanOrEqual(PACKAGE_MAX_BYTES);
      const result = readSystemPackage(bytes);
      if (!result.ok) throw new Error(`refused: ${JSON.stringify(result.issues)}`);
      return result.definition;
    }

    /** A sheet for it with every field filled, a fixed table full, and a free table and the list as long as they may be. */
    function fullSheet(): Record<string, unknown> {
      const values = ['text', 50, true, 'o1', { current: 1, maximum: 2, temporary: 3 }];
      const sheet: Record<string, unknown> = { name: 'Maren Tolk' };
      for (let index = 0; index < 999; index++) if (index % 6 !== 5) sheet[`f${index}`] = values[index % 6];
      const row = Object.fromEntries(Array.from({ length: 49 }, (_, index) => [`c${index}`, index % 2 === 0 ? 5 : 'cell']));
      sheet.fixed0 = Object.fromEntries(Array.from({ length: 500 }, (_, index) => [`r${index}`, row]));
      sheet.free0 = Array.from({ length: FLEXIBLE_MAX_ROWS }, (_, index) => ({ id: `row-${index}`, ...row }));
      sheet.list = Array.from({ length: SHEET_LIST_MAX }, (_, index) => ({ id: `item-${index}`, text: 'entry', checked: false }));
      sheet.text = 'x'.repeat(SHEET_LONG_TEXT_MAX);
      return sheet;
    }

    it(`builds a 1,000-field package's schema, with 95 tables of 50 columns, within ${BUILD_MS} ms`, () => {
      const large = largest();
      sheetSchemaOf(large);
      const started = Date.now();
      const built = sheetSchemaOf(large);
      expect(Date.now() - started).toBeLessThan(timeBudget(BUILD_MS));
      // 999 fields less the 166 computed ones, the name, 95 tables, a list, a text and the two keys every sheet has.
      expect(built.pieces.size).toBe(999 - 166 + 1 + 95 + 2 + 2);
    });

    it(`checks a full sheet of it within ${CHECK_MS} ms, and stores it unchanged`, () => {
      const by = sheetSchemaOf(largest()).schema;
      const sheet = fullSheet();
      by.safeParse(sheet);
      const started = Date.now();
      const result = by.safeParse(sheet);
      expect(Date.now() - started).toBeLessThan(timeBudget(CHECK_MS));
      expect(result.success).toBe(true);
      expect(result.data).toEqual(sheet);
    });
  });
});

describe('the schema of a creature\'s values built from a package', () => {
  const values = buildCreatureValuesSchema(definition);
  if (values === null) throw new Error('the example has creatures');

  /** A creature of the example with every part filled in. */
  const creature = { grit: 60, knack: 45, nerve: 300, knacks: [{ id: 'a', knack_name: 'Climb', value: 70 }, { id: 'b' }] };

  it('takes each number within its own bounds: a creature\'s 60 where the block allows 300, a character\'s bound not counted', () => {
    expect(stored(creature, values)).toEqual(creature);
    // The sheet's Grit stops at 99; the creature's at 300.
    expect(refusedAt({ grit: 60 })).toEqual([]);
    expect(refusedAt({ grit: 150 })).toEqual(['grit']);
    expect(refusedAt({ grit: 150 }, values)).toEqual([]);
    expect(refusedAt({ grit: 301, knack: 0, nerve: 50.5 }, values)).toEqual(['grit', 'knack', 'nerve']);
    expect(refusedAt({ knacks: [{ id: 'a', value: 1000 }] }, values)).toEqual(['knacks.0.value']);
  });

  it('takes every key as optional, and only an object as values', () => {
    expect(stored({}, values)).toEqual({});
    for (const odd of [null, 'grit', 7, [], true]) expect(values.safeParse(odd).success).toBe(false);
  });

  it('never stores a computed field, a key no part of the creature has, a part of the sheet, or the keys every sheet carries', () => {
    expect(stored({ ...creature, knack_tens: 4, heft: 3, luck: 5, story: 'x', themeColor: '#336699', playerName: 'Ines' }, values)).toEqual(creature);
  });

  it('keeps nothing under a key named for what every object has, and leaves the values\' prototype alone', () => {
    const hostile = JSON.parse('{"__proto__": {"grit": 1}, "constructor": {"prototype": {"grit": 2}}, "nerve": 50}') as unknown;
    const kept = stored(hostile, values) as Record<string, unknown>;
    expect(kept).toEqual({ nerve: 50 });
    expect(Object.getPrototypeOf(kept)).toBe(Object.prototype);
    expect(Object.keys(kept)).toEqual(['nerve']);
    expect(({} as Record<string, unknown>).grit).toBeUndefined();
  });

  it(`holds a table whose rows the GM adds to ${PACKAGE_MAX_CREATURE_ROWS} rows`, () => {
    const rows = (count: number) => ({ knacks: Array.from({ length: count }, (_, index) => ({ id: `row-${index}`, value: 1 })) });
    expect(refusedAt(rows(PACKAGE_MAX_CREATURE_ROWS), values)).toEqual([]);
    expect(refusedAt(rows(PACKAGE_MAX_CREATURE_ROWS + 1), values)).toEqual(['knacks']);
  });

  it('is none for a package without creatures', () => {
    const { definition: without } = packageWith((pkg) => { delete pkg.creatures; });
    expect(creatureValuesSchemaOf(without)).toBeNull();
    expect(buildCreatureValuesSchema(without)).toBeNull();
  });

  it('is kept by the checksum of the package: the same object for the same package, another for another, the cache bounded', () => {
    expect(buildCreatureValuesSchema(JSON.parse(JSON.stringify(definition)) as SystemPackage)).toBe(values);
    const other = packageWith((pkg) => put(pkg, 'creatures.sections.0.fields.0.max', 50)).definition;
    const otherValues = buildCreatureValuesSchema(other);
    expect(otherValues).not.toBe(values);
    expect(otherValues?.safeParse({ grit: 60 }).success).toBe(false);
    for (let index = 0; index < SHEET_SCHEMA_CACHE_MAX * 2; index++) {
      buildCreatureValuesSchema(packageWith((pkg) => put(pkg, 'version', `4.0.${index}`)).definition);
      expect(creatureValuesSchemaCacheSize()).toBeLessThanOrEqual(SHEET_SCHEMA_CACHE_MAX);
    }
  });

  describe('at the size of the largest creatures', () => {
    const BUILD_MS = 500;
    const CHECK_MS = 1000;

    function largest(): SystemPackage {
      const result = readSystemPackage(fullCreaturesPackage('full-creatures'));
      if (!result.ok) throw new Error(`refused: ${JSON.stringify(result.issues)}`);
      return result.definition;
    }

    it(`builds the schema of ${PACKAGE_MAX_CREATURE_FIELDS} fields and tables full of fixed rows within ${BUILD_MS} ms`, () => {
      const large = largest();
      creatureValuesSchemaOf(large);
      const started = Date.now();
      const built = creatureValuesSchemaOf(large);
      expect(Date.now() - started).toBeLessThan(timeBudget(BUILD_MS));
      expect(built).not.toBeNull();
    });

    it(`checks a full creature of it within ${CHECK_MS} ms, and stores it unchanged`, () => {
      const by = creatureValuesSchemaOf(largest());
      if (by === null) throw new Error('no schema');
      const filledValues: Record<string, unknown> = {};
      const kinds = [5, null, 'text', true, 'o1'];
      for (let index = 0; index < PACKAGE_MAX_CREATURE_FIELDS; index++) if (index % 5 !== 1) filledValues[`f${index}`] = kinds[index % 5];
      const row = Object.fromEntries(Array.from({ length: 9 }, (_, index) => [`c${index}`, 7]));
      for (let table = 0; table < 19; table++) {
        filledValues[`t${table}`] = Object.fromEntries(Array.from({ length: PACKAGE_MAX_CREATURE_FIXED_ROWS }, (_, index) => [`r${index}`, row]));
      }
      by.safeParse(filledValues);
      const started = Date.now();
      const result = by.safeParse(filledValues);
      expect(Date.now() - started).toBeLessThan(timeBudget(CHECK_MS));
      expect(result.success).toBe(true);
      expect(result.data).toEqual(filledValues);
    });
  });
});

describe('the schema of one part or column', () => {
  // A sheet's values are checked one at a time against their parts (game-systems/retiredValues.ts): each schema is built once a definition.
  const definition = (() => {
    const read = readSystemPackage(bytesOf(exampleCopy()));
    if (!read.ok) throw new Error('refused');
    return read.definition;
  })();
  const sections = definition.sheet.sections;
  const table = sections.find((section) => section.type === 'table');
  const group = sections.find((section) => section.type === 'group');

  it('is built once for a part, as a name and as any other part apart', () => {
    if (group?.type !== 'group') throw new Error('the example has no group');
    const field = group.fields[0];
    expect(packagePiece(field, false)).toBe(packagePiece(field, false));
    expect(packagePiece(field, true)).toBe(packagePiece(field, true));
    expect(packagePiece(field, true)).not.toBe(packagePiece(field, false));
  });

  it('is built once for a column, and once for each most rows a table is held to', () => {
    if (table?.type !== 'table') throw new Error('the example has no table');
    for (const column of table.columns) expect(packageCell(column)).toBe(packageCell(column));
    expect(packagePiece(table, false)).toBe(packagePiece(table, false));
    expect(packagePiece(table, false, 10)).not.toBe(packagePiece(table, false));
  });
});

describe('a table with a computed column', () => {
  // The example with a total worked out in each row of its Trades and Tools, and of its creatures' Knacks.
  const { definition: worked } = packageWith((pkg) => {
    push(pkg, 'sheet.sections.4.columns', { id: 'total', label: 'Total', type: 'computed', formula: 'value + 1' });
    push(pkg, 'sheet.sections.5.columns', { id: 'reach', label: 'Reach', type: 'computed', formula: 'edge * 2' });
    push(pkg, 'creatures.sections.1.columns', { id: 'best', label: 'Best', type: 'computed', formula: 'value + 1' });
  });
  const workedSchema = buildSheetSchema(worked);

  it('stores nothing for it: a value sent for it is left out, whatever it is, and never refused', () => {
    for (const sent of [7, 'x', true, null, { a: 1 }, [1], -1e12, 'x'.repeat(5000)]) {
      expect(stored({ trades: { caulk: { value: 30, total: sent } }, tools: [{ id: 'row-a', edge: 2, reach: sent }, { id: 'row-a', reach: sent }] }, workedSchema))
        .toEqual({ trades: { caulk: { value: 30 } }, tools: [{ id: 'row-a', edge: 2 }, { id: 'row-a' }] });
    }
    const table = worked.sheet.sections[4];
    if (table.type !== 'table') throw new Error('the example has no table there');
    expect(table.columns.map((column) => packageCell(column) === null)).toEqual([true, false, false, true]);
  });

  it('stores every other cell as the package without it does', () => {
    expect(stored(filled, workedSchema)).toEqual(filled);
    expect(stored(filled, workedSchema)).toEqual(stored(filled));
  });

  it('stores 1,000 rows each with a value under it as the rows without it', () => {
    const rows = Array.from({ length: 1000 }, (_, index) => ({ id: `row-${index % 3}`, edge: index % 21, reach: index }));
    expect(stored({ tools: rows }, workedSchema)).toEqual({ tools: rows.map(({ id, edge }) => ({ id, edge })) });
  });

  it('stores a row that holds only cells for it as a row with its id alone, held to the most rows as such a row is', () => {
    expect(stored({ tools: [{ id: 'row-a', reach: 4 }], trades: { caulk: { total: 9 } } }, workedSchema)).toEqual({ tools: [{ id: 'row-a' }], trades: { caulk: {} } });
    const rows = (count: number, cells: Record<string, unknown>) => Array.from({ length: count }, (_, index) => ({ id: `row-${index}`, ...cells }));
    expect(stored({ tools: rows(FLEXIBLE_MAX_ROWS, { reach: 4 }) }, workedSchema)).toEqual({ tools: rows(FLEXIBLE_MAX_ROWS, {}) });
    expect(refusedAt({ tools: rows(FLEXIBLE_MAX_ROWS + 1, { reach: 4 }) }, workedSchema)).toEqual(['tools']);
    expect(refusedAt({ tools: rows(FLEXIBLE_MAX_ROWS + 1, {}) }, workedSchema)).toEqual(['tools']);
  });

  it('keeps nothing of it in a creature\'s values', () => {
    const values = buildCreatureValuesSchema(worked);
    if (values === null) throw new Error('the example has creatures');
    expect(stored({ knacks: [{ id: 'a', knack_name: 'Climb', value: 70, best: 71 }, { id: 'b', best: 'x' }] }, values))
      .toEqual({ knacks: [{ id: 'a', knack_name: 'Climb', value: 70 }, { id: 'b' }] });
  });

  // An update, a removal and a creature's notes ask packageColumnStored what the schema stores: the two must agree.
  it('stores a cell for exactly the columns packageColumnStored says a sheet stores', () => {
    const columns: PackageColumn[] = [
      { id: 'a', label: 'A', type: 'label' },
      { id: 'b', label: 'B', type: 'text' },
      { id: 'c', label: 'C', type: 'number', min: 0, max: 9 },
      { id: 'd', label: 'D', type: 'boolean' },
      { id: 'e', label: 'E', type: 'select', options: [{ id: 'x', label: 'X' }] },
      { id: 'f', label: 'F', type: 'computed', formula: 'c + 1' },
    ];
    const types: Record<PackageColumn['type'], true> = { label: true, text: true, number: true, boolean: true, select: true, computed: true };
    expect(columns.map((column) => column.type).sort()).toEqual(Object.keys(types).sort());
    expect(columns.map((column) => packageCell(column) !== null)).toEqual(columns.map(packageColumnStored));
  });
});
