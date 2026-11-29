/**
 * What an update of a game system package changes for the sheets already
 * stored, held to the sheet's schema: wherever a sheet the old package
 * stores would be stored differently, or refused, under the new one, the
 * report says so.
 */

import { isDeepStrictEqual } from 'util';
import { bytesOf, exampleCopy } from '../../validators/systemPackage/__fixtures__/refused/cases';
import { readSystemPackage } from '../../validators/systemPackage';
import type { SystemPackage } from '../../validators/systemPackage';
import type { JsonValue } from '../../validators/systemPackage/canonical';
import { sheetSchemaOf, buildCreatureValuesSchema } from '../packageSchema';
import {
  changesStoredCreatures, changesStoredSheets, packageChanges, showsGmOnlyValues, type PackageChangeReport, type StoredShapeChange,
} from '../packageChanges';

type Json = { [key: string]: JsonValue };

/** The sections of a package file. */
const sections = (pkg: Json): Json[] => (pkg.sheet as Json).sections as Json[];

/** The field or section of a package file with that id, and the list that holds it. */
function find(pkg: Json, id: string): { part: Json; within: Json[] } {
  for (const section of sections(pkg)) {
    if (section.id === id && section.type !== 'group') return { part: section, within: sections(pkg) };
    for (const field of (section.fields as Json[] | undefined) ?? []) if (field.id === id) return { part: field, within: section.fields as Json[] };
  }
  throw new Error(`no part ${id}`);
}

const part = (pkg: Json, id: string): Json => find(pkg, id).part;

function remove(pkg: Json, id: string): void {
  const { part: found, within } = find(pkg, id);
  within.splice(within.indexOf(found), 1);
}

const column = (pkg: Json, table: string, id: string): Json => {
  const found = (part(pkg, table).columns as Json[]).find((entry) => entry.id === id);
  if (!found) throw new Error(`no column ${id}`);
  return found;
};

/** The example with `change` made to it, read as a package file is. */
function packageWith(change: (pkg: Json) => void = () => {}): SystemPackage {
  const pkg = exampleCopy();
  change(pkg);
  const result = readSystemPackage(bytesOf(pkg));
  if (!result.ok) throw new Error(`refused: ${JSON.stringify(result.issues)}`);
  return result.definition;
}

const before = packageWith();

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
    swim: { value: 99 },
  },
  tools: [
    { id: 'row-a', tool: 'Sounding line', condition: 'sound', edge: 2 },
    { id: 'row-b' },
  ],
  cargo: [{ id: 'item-a', text: 'Tar', checked: true }, { id: 'item-b', text: 'Oakum' }],
  story: 'Came down the coast in the autumn.',
  gm_notes: 'Does not know the harbour master is her uncle.',
};

/**
 * Whether `sheet`, which the old package stores as it is, is stored
 * differently or refused under the new one.
 */
function altered(from: SystemPackage, to: SystemPackage, sheet: unknown): boolean {
  const old = sheetSchemaOf(from).schema.safeParse(sheet);
  if (!old.success) throw new Error(`the old package refuses the sheet: ${JSON.stringify(old.error.issues)}`);
  if (!isDeepStrictEqual(old.data, sheet)) throw new Error('the old package does not store the sheet as it is');
  const next = sheetSchemaOf(to).schema.safeParse(old.data);
  return !next.success || !isDeepStrictEqual(next.data, old.data);
}

const changesOf = (report: PackageChangeReport, id: string): StoredShapeChange[] => report.changed.find((entry) => entry.id === id)?.changes ?? [];

describe('an update that changes nothing a sheet stores', () => {
  it('reports nothing for the same package', () => {
    const report = packageChanges(before, packageWith());
    expect(report).toEqual({ added: [], removed: [], changed: [], gmOnlyChanged: [], creatures: { added: [], removed: [], changed: [] } });
    expect(changesStoredSheets(report)).toBe(false);
    expect(changesStoredCreatures(report)).toBe(false);
  });

  it.each<[string, (pkg: Json) => void]>([
    ['a new version, name and description', (pkg) => {
      pkg.version = '1.1.0';
      pkg.name = 'Brine and Bellows';
      pkg.description = 'Told again.';
    }],
    ['labels, titles and option labels', (pkg) => {
      part(pkg, 'grit').label = 'Sinew';
      part(pkg, 'cargo').title = 'Hold';
      (part(pkg, 'calling').options as Json[])[0].label = 'Builder of ships';
      column(pkg, 'trades', 'value').label = 'Score';
      (part(pkg, 'trades').fixedRows as Json[])[0].labels = { trade: 'Caulking' };
    }],
    ['the order of sections, fields, columns, options and rows', (pkg) => {
      sections(pkg).reverse();
      for (const section of sections(pkg)) (section.fields as Json[] | undefined)?.reverse();
      (part(pkg, 'tools').columns as Json[]).reverse();
      (part(pkg, 'calling').options as Json[]).reverse();
      (part(pkg, 'trades').fixedRows as Json[]).reverse();
    }],
    ['formulas, rolls, lookups, conditions and starting sheets', (pkg) => {
      part(pkg, 'grit_half').formula = 'ceil(grit / 2)';
      part(pkg, 'grit').roll = { dice: '2d100' };
      delete part(pkg, 'trades').rowRoll;
      (pkg.lookups as Json).strain_table = [[0, 5, 'Fresh'], [6, 10, 'Spent']];
      (pkg.table as Json).conditions = [];
      pkg.presets = [];
    }],
    ['wider bounds, and a default', (pkg) => {
      Object.assign(part(pkg, 'grit'), { min: 0, max: 100, default: 10 });
      delete part(pkg, 'luck').integer;
      delete part(pkg, 'luck').max;
      delete column(pkg, 'tools', 'edge').integer;
      column(pkg, 'trades', 'value').max = 200;
    }],
    ['more options, columns, rows, fields and sections', (pkg) => {
      (part(pkg, 'calling').options as Json[]).push({ id: 'cooper', label: 'Cooper' });
      (column(pkg, 'tools', 'condition').options as Json[]).push({ id: 'broken', label: 'Broken' });
      (part(pkg, 'tools').columns as Json[]).push({ id: 'maker', label: 'Maker', type: 'text' });
      (part(pkg, 'trades').columns as Json[]).push({ id: 'taught_by', label: 'Taught by', type: 'text' });
      (part(pkg, 'trades').fixedRows as Json[]).push({ id: 'splice', labels: { trade: 'Splice' } });
      (sections(pkg)[0].fields as Json[]).push({ id: 'berth', label: 'Berth', type: 'text' });
      sections(pkg).push({ id: 'oaths', type: 'list', title: 'Oaths' });
    }],
    ['a field moved to another group', (pkg) => {
      const motto = part(pkg, 'motto');
      remove(pkg, 'motto');
      (sections(pkg)[1].fields as Json[]).push(motto);
    }],
  ])('%s: every stored sheet is kept as it is, and nothing is held back', (_name, change) => {
    const after = packageWith(change);
    const report = packageChanges(before, after);
    expect(report.removed).toEqual([]);
    expect(report.changed).toEqual([]);
    expect(changesStoredSheets(report)).toBe(false);
    expect(altered(before, after, filled)).toBe(false);
    expect(altered(before, after, {})).toBe(false);
  });

  it('a list that gains its ticks keeps every entry', () => {
    const plain = packageWith((pkg) => { delete part(pkg, 'cargo').checkable; });
    const report = packageChanges(plain, before);
    expect(changesStoredSheets(report)).toBe(false);
    expect(altered(plain, before, { cargo: [{ id: 'item-a', text: 'Tar' }] })).toBe(false);
  });

  it('lists the parts added, with their types', () => {
    const report = packageChanges(before, packageWith((pkg) => {
      (sections(pkg)[0].fields as Json[]).push({ id: 'berth', label: 'Berth', type: 'text' });
      (sections(pkg)[0].fields as Json[]).push({ id: 'grit_third', label: 'A third', type: 'computed', formula: 'floor(grit / 3)' });
      sections(pkg).push({ id: 'oaths', type: 'list', title: 'Oaths' });
    }));
    expect(report.added).toEqual([{ id: 'berth', type: 'text' }, { id: 'grit_third', type: 'computed' }, { id: 'oaths', type: 'list' }]);
    expect(changesStoredSheets(report)).toBe(false);
  });

  it('a computed field taken away loses nothing stored, and is listed as such', () => {
    const after = packageWith((pkg) => remove(pkg, 'strain_level'));
    const report = packageChanges(before, after);
    expect(report.removed).toEqual([{ id: 'strain_level', type: 'computed', stored: false }]);
    expect(changesStoredSheets(report)).toBe(false);
    expect(altered(before, after, filled)).toBe(false);
  });

  it('says which parts the GM alone now reads, and which everyone now does', () => {
    const report = packageChanges(before, packageWith((pkg) => {
      delete part(pkg, 'gm_notes').gmOnly;
      part(pkg, 'debts').gmOnly = true;
      part(pkg, 'cargo').gmOnly = false;
    }));
    expect(report.gmOnlyChanged).toEqual([{ id: 'debts', gmOnly: true }, { id: 'gm_notes', gmOnly: false }]);
    expect(changesStoredSheets(report)).toBe(false);
  });

  it('a part of the GM\'s that everyone would read shows what the GM wrote; a part made the GM\'s shows nothing', () => {
    const opened = packageChanges(before, packageWith((pkg) => { delete part(pkg, 'gm_notes').gmOnly; }));
    expect(opened.gmOnlyChanged).toEqual([{ id: 'gm_notes', gmOnly: false }]);
    expect(showsGmOnlyValues(opened)).toBe(true);

    const closed = packageChanges(before, packageWith((pkg) => { part(pkg, 'debts').gmOnly = true; }));
    expect(closed.gmOnlyChanged).toEqual([{ id: 'debts', gmOnly: true }]);
    expect(showsGmOnlyValues(closed)).toBe(false);
    expect(showsGmOnlyValues(packageChanges(before, before))).toBe(false);
  });
});

describe('a part taken away', () => {
  // Every part of the example that stores a value and that nothing else in the example reads.
  it.each(['motto', 'veteran', 'luck', 'debts', 'tools', 'cargo', 'story', 'gm_notes', 'trades'])('%s: its value would be dropped, and the report names it', (id) => {
    const after = packageWith((pkg) => remove(pkg, id));
    const report = packageChanges(before, after);
    expect(report.removed).toEqual([{ id, type: part(exampleCopy(), id).type, stored: true }]);
    expect(changesStoredSheets(report)).toBe(true);
    expect(altered(before, after, { [id]: (filled as Record<string, unknown>)[id] })).toBe(true);
  });

  it('every stored key of a filled sheet is one the report would name if its part went', () => {
    const emptied = packageWith((pkg) => {
      (pkg.sheet as Json).sections = [{ id: 'identity', type: 'group', title: 'Identity', fields: [{ id: 'name', label: 'Name', type: 'text' }] }];
      delete pkg.table;
      delete pkg.lookups;
      delete pkg.presets;
    });
    const report = packageChanges(before, emptied);
    const kept = sheetSchemaOf(emptied).schema.parse(filled) as Record<string, unknown>;
    const dropped = Object.keys(filled).filter((key) => !(key in kept));
    expect(report.removed.filter((entry) => entry.stored).map((entry) => entry.id).sort()).toEqual(dropped.sort());
  });
});

describe('a part whose stored shape changes', () => {
  interface Case {
    name: string;
    change: (pkg: Json) => void;
    id: string;
    changes: StoredShapeChange[];
    /** A sheet the old package stores as it is and the new one would not; null where every stored value still fits. */
    witness: Record<string, unknown> | null;
  }

  const cases: Case[] = [
    {
      name: 'a number made a text',
      change: (pkg) => { const found = part(pkg, 'luck'); delete found.min; delete found.max; delete found.integer; found.type = 'text'; },
      id: 'luck',
      changes: [{ kind: 'type', from: 'number', to: 'text' }],
      witness: { luck: 12 },
    },
    {
      name: 'a number made a computed field',
      change: (pkg) => { const found = part(pkg, 'luck'); delete found.min; delete found.max; delete found.integer; Object.assign(found, { type: 'computed', formula: 'grit + 1' }); },
      id: 'luck',
      changes: [{ kind: 'type', from: 'number', to: 'computed' }],
      witness: { luck: 12 },
    },
    {
      name: 'a computed field made a number',
      change: (pkg) => { const found = part(pkg, 'knack_tens'); delete found.formula; found.type = 'number'; },
      id: 'knack_tens',
      changes: [{ kind: 'type', from: 'computed', to: 'number' }],
      witness: null,
    },
    {
      name: 'a text made a long text',
      change: (pkg) => { part(pkg, 'motto').type = 'longtext'; },
      id: 'motto',
      changes: [{ kind: 'type', from: 'text', to: 'longtext' }],
      witness: null,
    },
    {
      name: 'a long text made a text',
      change: (pkg) => { part(pkg, 'debts').type = 'text'; },
      id: 'debts',
      changes: [{ kind: 'type', from: 'longtext', to: 'text' }],
      witness: { debts: 'x'.repeat(1001) },
    },
    {
      name: 'a list made a long text',
      change: (pkg) => { const found = part(pkg, 'cargo'); delete found.checkable; found.type = 'longtext'; },
      id: 'cargo',
      changes: [{ kind: 'type', from: 'list', to: 'longtext' }],
      witness: { cargo: filled.cargo },
    },
    {
      name: 'a text that becomes the name',
      change: (pkg) => { (pkg.sheet as Json).nameField = 'motto'; },
      id: 'motto',
      changes: [{ kind: 'nameField' }],
      witness: { motto: '' },
    },
    {
      name: 'an option taken from a select',
      change: (pkg) => {
        (part(pkg, 'calling').options as Json[]).splice(2, 1);
        pkg.presets = [];
      },
      id: 'calling',
      changes: [{ kind: 'optionsRemoved', options: ['pilot'] }],
      witness: { calling: 'pilot' },
    },
    {
      name: 'a higher lowest number',
      change: (pkg) => { part(pkg, 'luck').min = 5; },
      id: 'luck',
      changes: [{ kind: 'bounds' }],
      witness: { luck: 4 },
    },
    {
      name: 'a lower highest number',
      change: (pkg) => { part(pkg, 'luck').max = 50; },
      id: 'luck',
      changes: [{ kind: 'bounds' }],
      witness: { luck: 51 },
    },
    {
      name: 'a highest number where there was none',
      change: (pkg) => { column(pkg, 'tools', 'edge').max = 10; },
      id: 'tools',
      changes: [{ kind: 'bounds', column: 'edge' }],
      witness: { tools: [{ id: 'row-a', edge: 20 }] },
    },
    {
      name: 'a number that must now be whole',
      change: (pkg) => { part(pkg, 'nerve').integer = true; },
      id: 'nerve',
      changes: [{ kind: 'bounds' }],
      witness: { nerve: 55.5 },
    },
    {
      name: 'a resource whose maximum the package now gives',
      change: (pkg) => { delete part(pkg, 'strain').max; },
      id: 'strain',
      changes: [{ kind: 'resourceParts', gained: ['maximum'], lost: [] }],
      witness: null,
    },
    {
      name: 'a resource that gains temporary points',
      change: (pkg) => { part(pkg, 'stamina').temporary = true; },
      id: 'stamina',
      changes: [{ kind: 'resourceParts', gained: ['temporary'], lost: [] }],
      witness: null,
    },
    {
      name: 'a list that loses its ticks',
      change: (pkg) => { delete part(pkg, 'cargo').checkable; },
      id: 'cargo',
      changes: [{ kind: 'checkableRemoved' }],
      witness: { cargo: filled.cargo },
    },
    {
      name: 'a column taken from a table',
      change: (pkg) => { const columns = part(pkg, 'tools').columns as Json[]; columns.splice(columns.indexOf(column(pkg, 'tools', 'tool')), 1); },
      id: 'tools',
      changes: [{ kind: 'columnsRemoved', columns: ['tool'] }],
      witness: { tools: [{ id: 'row-a', tool: 'Sounding line' }] },
    },
    {
      name: 'a column made a label',
      change: (pkg) => {
        column(pkg, 'trades', 'practised').type = 'label';
        for (const row of part(pkg, 'trades').fixedRows as Json[]) (row.labels as Json).practised = 'Yes';
      },
      id: 'trades',
      changes: [{ kind: 'columnsRemoved', columns: ['practised'] }],
      witness: { trades: { caulk: { practised: true } } },
    },
    {
      name: 'a column of another type',
      change: (pkg) => { column(pkg, 'tools', 'tool').type = 'boolean'; },
      id: 'tools',
      changes: [{ kind: 'columnType', column: 'tool', from: 'text', to: 'boolean' }],
      witness: { tools: [{ id: 'row-a', tool: 'Sounding line' }] },
    },
    {
      name: 'an option taken from a column',
      change: (pkg) => { (column(pkg, 'tools', 'condition').options as Json[]).shift(); },
      id: 'tools',
      changes: [{ kind: 'optionsRemoved', options: ['worn'], column: 'condition' }],
      witness: { tools: [{ id: 'row-a', condition: 'worn' }] },
    },
    {
      name: 'a row taken from a table',
      change: (pkg) => { (part(pkg, 'trades').fixedRows as Json[]).pop(); },
      id: 'trades',
      changes: [{ kind: 'rowsRemoved', rows: ['swim'] }],
      witness: { trades: { swim: { value: 99 } } },
    },
    {
      name: 'a table whose rows the player now adds',
      change: (pkg) => {
        const found = part(pkg, 'trades');
        found.rows = 'free';
        delete found.fixedRows;
        column(pkg, 'trades', 'trade').type = 'text';
      },
      id: 'trades',
      changes: [{ kind: 'tableRows', from: 'fixed', to: 'free' }],
      witness: { trades: {} },
    },
    {
      name: 'a table whose rows the package now fixes',
      change: (pkg) => {
        const found = part(pkg, 'tools');
        found.rows = 'fixed';
        found.fixedRows = [{ id: 'first', labels: { tool: 'Sounding line' } }];
        column(pkg, 'tools', 'tool').type = 'label';
      },
      id: 'tools',
      changes: [{ kind: 'tableRows', from: 'free', to: 'fixed' }],
      witness: { tools: [] },
    },
  ];

  it.each(cases)('$name is named, and holds the update back', ({ change, id, changes, witness }) => {
    const after = packageWith(change);
    const report = packageChanges(before, after);
    expect(changesOf(report, id)).toEqual(changes);
    expect(report.changed.map((entry) => entry.id)).toEqual([id]);
    expect(report.removed).toEqual([]);
    expect(changesStoredSheets(report)).toBe(true);
    if (witness !== null) expect(altered(before, after, witness)).toBe(true);
  });

  it('a resource that loses what it stored is named, and its value would be dropped', () => {
    const withBoth = packageWith((pkg) => { const found = part(pkg, 'strain'); delete found.max; found.temporary = true; });
    const report = packageChanges(withBoth, before);
    expect(changesOf(report, 'strain')).toEqual([{ kind: 'resourceParts', gained: [], lost: ['maximum', 'temporary'] }]);
    expect(changesStoredSheets(report)).toBe(true);
    expect(altered(withBoth, before, { strain: { current: 2, maximum: 9 } })).toBe(true);
    expect(altered(withBoth, before, { strain: { current: 2, temporary: 3 } })).toBe(true);
  });

  it('names every change of one part, and every part changed', () => {
    const after = packageWith((pkg) => {
      const columns = part(pkg, 'tools').columns as Json[];
      columns.splice(columns.indexOf(column(pkg, 'tools', 'tool')), 1);
      (column(pkg, 'tools', 'condition').options as Json[]).shift();
      column(pkg, 'tools', 'edge').max = 10;
      part(pkg, 'luck').max = 50;
    });
    const report = packageChanges(before, after);
    expect(report.changed).toEqual([
      { id: 'luck', type: 'number', changes: [{ kind: 'bounds' }] },
      {
        id: 'tools',
        type: 'table',
        changes: [
          { kind: 'columnsRemoved', columns: ['tool'] },
          { kind: 'optionsRemoved', options: ['worn'], column: 'condition' },
          { kind: 'bounds', column: 'edge' },
        ],
      },
    ]);
  });

  it('reads ids that are the names of an object\'s own parts as ids, should a stored package hold them', () => {
    // The reader refuses these ids; a row written some other way is still compared safely.
    const odd = structuredClone(before);
    const identity = odd.sheet.sections[0];
    if (identity.type !== 'group') throw new Error('the first section is a group');
    identity.fields.push({ id: 'constructor', label: 'Maker', type: 'text' }, { id: '__proto__', label: 'Said', type: 'number' });
    const calling = identity.fields.find((field) => field.id === 'calling');
    if (calling?.type !== 'select') throw new Error('calling is a select');
    calling.options.push({ id: 'valueOf', label: 'Worth' }, { id: 'hasOwnProperty', label: 'Owned' });

    const report = packageChanges(odd, before);
    expect(report.removed.map((entry) => entry.id)).toEqual(['constructor', '__proto__']);
    expect(changesOf(report, 'calling')).toEqual([{ kind: 'optionsRemoved', options: ['valueOf', 'hasOwnProperty'] }]);
    expect(packageChanges(before, odd).added.map((entry) => entry.id)).toEqual(['constructor', '__proto__']);
  });
});

describe('the parts of a creature', () => {
  /** The creatures block of a package file. */
  const creatures = (pkg: Json): Json => pkg.creatures as Json;
  const creatureSections = (pkg: Json): Json[] => creatures(pkg).sections as Json[];
  const creaturePart = (pkg: Json, id: string): Json => {
    for (const section of creatureSections(pkg)) {
      if (section.id === id && section.type !== 'group') return section;
      const found = ((section.fields as Json[] | undefined) ?? []).find((field) => field.id === id);
      if (found) return found;
    }
    throw new Error(`no creature part ${id}`);
  };
  const creatureColumn = (pkg: Json, id: string): Json => {
    const found = (creaturePart(pkg, 'knacks').columns as Json[]).find((entry) => entry.id === id);
    if (!found) throw new Error(`no column ${id}`);
    return found;
  };
  /** A creature select, so options can be taken away. */
  const withTemper = (pkg: Json) => {
    (creatureSections(pkg)[0].fields as Json[]).push({
      id: 'temper', label: 'Temper', type: 'select', options: [{ id: 'calm', label: 'Calm' }, { id: 'wild', label: 'Wild' }],
    });
  };
  const tempered = packageWith(withTemper);

  /** Values every stored part of the example's creature holds. */
  const values = { grit: 60, knack: 40, nerve: 55, temper: 'wild', knacks: [{ id: 'row-a', knack_name: 'Climb rigging', value: 70 }] };

  /** Whether `stored`, which the old package keeps as it is, is kept differently or refused under the new one. */
  function creatureAltered(from: SystemPackage, to: SystemPackage, stored: Record<string, unknown>): boolean {
    const old = buildCreatureValuesSchema(from)?.safeParse(stored);
    if (!old?.success || !isDeepStrictEqual(old.data, stored)) throw new Error('the old package does not keep the values as they are');
    const next = buildCreatureValuesSchema(to)?.safeParse(old.data);
    return next === undefined || !next.success || !isDeepStrictEqual(next.data, old.data);
  }

  it.each<[string, (pkg: Json) => void]>([
    ['labels, titles, formulas, rolls, hit points, initiative and the lists', (pkg) => {
      creaturePart(pkg, 'grit').label = 'Sinew';
      creaturePart(pkg, 'knacks').title = 'Tricks';
      creaturePart(pkg, 'knack_tens').formula = 'ceil(knack / 10)';
      delete creaturePart(pkg, 'grit').roll;
      creatures(pkg).hitPoints = { label: 'Stamina', max: 12 };
      creatures(pkg).initiative = { kind: 'roll', expression: '1d6 + {knack_tens}' };
      creatures(pkg).texts = [{ list: 'traits', title: 'Ways' }];
    }],
    ['wider bounds and more options', (pkg) => {
      creaturePart(pkg, 'grit').max = 400;
      creatureColumn(pkg, 'value').min = -10;
      (creaturePart(pkg, 'temper').options as Json[]).push({ id: 'sly', label: 'Sly' });
    }],
    ['a part and a column added', (pkg) => {
      (creatureSections(pkg)[0].fields as Json[]).push({ id: 'heft', label: 'Heft', type: 'number' });
      (creaturePart(pkg, 'knacks').columns as Json[]).push({ id: 'taught', label: 'Taught', type: 'boolean' });
    }],
  ])('%s: every stored creature is kept as it is, and nothing is held back', (_name, change) => {
    const after = packageWith((pkg) => { withTemper(pkg); change(pkg); });
    const report = packageChanges(tempered, after);
    expect(report.creatures.removed).toEqual([]);
    expect(report.creatures.changed).toEqual([]);
    expect(changesStoredCreatures(report)).toBe(false);
    expect(creatureAltered(tempered, after, values)).toBe(false);
  });

  it('lists a creature part added, apart from the sheet\'s, though its id is the sheet\'s', () => {
    const report = packageChanges(before, packageWith((pkg) => {
      (creatureSections(pkg)[0].fields as Json[]).push({ id: 'motto', label: 'Motto', type: 'text' });
    }));
    expect(report.creatures.added).toEqual([{ id: 'motto', type: 'text' }]);
    expect(report.added).toEqual([]);
    expect(changesStoredCreatures(report)).toBe(false);
  });

  it.each<[string, (pkg: Json) => void, string, StoredShapeChange[] | 'removed']>([
    ['a table taken away', (pkg) => { creatures(pkg).sections = [creatureSections(pkg)[0]]; }, 'knacks', 'removed'],
    ['a number whose highest is lower', (pkg) => { creaturePart(pkg, 'grit').max = 50; }, 'grit', [{ kind: 'bounds' }]],
    ['a choice taken away', (pkg) => { creaturePart(pkg, 'temper').options = [{ id: 'calm', label: 'Calm' }]; }, 'temper', [{ kind: 'optionsRemoved', options: ['wild'] }]],
    ['a part of another kind', (pkg) => { creaturePart(pkg, 'temper').type = 'number'; delete creaturePart(pkg, 'temper').options; }, 'temper', [{ kind: 'type', from: 'select', to: 'number' }]],
    ['a column taken away', (pkg) => { creaturePart(pkg, 'knacks').columns = [creatureColumn(pkg, 'value')]; }, 'knacks', [{ kind: 'columnsRemoved', columns: ['knack_name'] }]],
    ['a column of another kind', (pkg) => { Object.assign(creatureColumn(pkg, 'knack_name'), { type: 'number' }); }, 'knacks', [{ kind: 'columnType', column: 'knack_name', from: 'text', to: 'number' }]],
    ['rows that become the package\'s', (pkg) => {
      (creaturePart(pkg, 'knacks').columns as Json[]).unshift({ id: 'kind', label: 'Kind', type: 'label' });
      Object.assign(creaturePart(pkg, 'knacks'), { rows: 'fixed', fixedRows: [{ id: 'climb', labels: { kind: 'Climb' } }] });
    }, 'knacks', [{ kind: 'tableRows', from: 'free', to: 'fixed' }]],
  ])('%s: a stored creature would be kept differently, and the report names it', (_name, change, id, expected) => {
    const after = packageWith((pkg) => { withTemper(pkg); change(pkg); });
    const report = packageChanges(tempered, after);
    if (expected === 'removed') expect(report.creatures.removed).toEqual([{ id, type: 'table', stored: true }]);
    else expect(report.creatures.changed).toEqual([{ id, type: creaturePart(exampleCopyWithTemper(), id).type, changes: expected }]);
    expect(changesStoredCreatures(report)).toBe(true);
    expect(changesStoredSheets(report)).toBe(false);
    expect(creatureAltered(tempered, after, values)).toBe(true);
  });

  function exampleCopyWithTemper(): Json {
    const pkg = exampleCopy();
    withTemper(pkg);
    return pkg;
  }

  it('a creatures block taken away takes every part of it away', () => {
    const report = packageChanges(before, packageWith((pkg) => { delete pkg.creatures; }));
    expect(report.creatures.removed).toEqual([
      { id: 'grit', type: 'number', stored: true },
      { id: 'knack', type: 'number', stored: true },
      { id: 'nerve', type: 'number', stored: true },
      { id: 'knack_tens', type: 'computed', stored: false },
      { id: 'knacks', type: 'table', stored: true },
    ]);
    expect(changesStoredCreatures(report)).toBe(true);
  });

  it('a creatures block added adds its parts and holds nothing back', () => {
    const report = packageChanges(packageWith((pkg) => { delete pkg.creatures; }), before);
    expect(report.creatures.added.map((entry) => entry.id)).toEqual(['grit', 'knack', 'nerve', 'knack_tens', 'knacks']);
    expect(changesStoredCreatures(report)).toBe(false);
  });

  it('a change to the sheet alone holds no creature back', () => {
    const report = packageChanges(before, packageWith((pkg) => remove(pkg, 'motto')));
    expect(changesStoredSheets(report)).toBe(true);
    expect(changesStoredCreatures(report)).toBe(false);
  });
});
