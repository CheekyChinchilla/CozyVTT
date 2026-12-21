/**
 * What an update of a game system package changes for the sheets already
 * stored, held to the sheet's schema: wherever a sheet the old package
 * stores would be stored differently, or refused, under the new one, the
 * report says so.
 */

import { isDeepStrictEqual } from 'util';
import { bytesOf, exampleCopy, push, put } from '../../validators/systemPackage/__fixtures__/refused/cases';
import { readSystemPackage } from '../../validators/systemPackage';
import type { SystemPackage } from '../../validators/systemPackage';
import type { JsonValue } from '../../validators/systemPackage/canonical';
import { sheetSchemaOf, buildCreatureValuesSchema } from '../packageSchema';
import {
  changesStoredCreatures, changesStoredSheets, packageChanges, type PackageChangeReport, type PackageNamed, type StoredShapeChange,
  type StoredShapeWidening,
} from '../packageChanges';
import { retireForDefinition } from '../retiredValues';
import { PACKAGE_RETIRED_KEY } from '../../utils/rules/packageRetired';
import { SHEET_NAME_MAX } from '../../validators/game-systems/sheetLimits';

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
  tinker: 2,
  hammer: 3,
  extra_dice: 1,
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
  weapons: [{ id: 'row-w', weapon: 'Boat hook', skill: 45, dice: 1, die: 6, bonus: 1 }],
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

/** A choice, a column or a row, as the report names it. */
const named = (id: string, label: string): PackageNamed => ({ id, label });

const changesOf = (report: PackageChangeReport, id: string): StoredShapeChange[] => report.changed.find((entry) => entry.id === id)?.changes ?? [];

describe('an update that changes nothing a sheet stores', () => {
  it('reports nothing for the same package', () => {
    const report = packageChanges(before, packageWith());
    expect(report).toEqual({ added: [], removed: [], changed: [], widened: [], gmOnlyChanged: [], creatures: { added: [], removed: [], changed: [] } });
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

  it('a zeroPool added or changed, and a roll\'s dice made a pool, keep every stored sheet and creature as it is', () => {
    const pools = (zeroPool?: string) => (pkg: Json) => {
      part(pkg, 'haul').roll = { dice: '{haul}d6kh1', ...(zeroPool === undefined ? {} : { zeroPool }) };
      part(pkg, 'tools').rowRoll = { dice: '{edge}d6kh1', ...(zeroPool === undefined ? {} : { zeroPool: `${zeroPool} + {edge}` }) };
      const creatureFields = (((pkg.creatures as Json).sections as Json[])[0].fields as Json[]);
      creatureFields[0].roll = { dice: '{grit}d6kh1', ...(zeroPool === undefined ? {} : { zeroPool }) };
    };
    const steps = [before, packageWith(pools()), packageWith(pools('2d6kl1')), packageWith(pools('3d6kl1'))];
    for (let at = 1; at < steps.length; at++) {
      const report = packageChanges(steps[at - 1], steps[at]);
      expect(report).toEqual({ added: [], removed: [], changed: [], widened: [], gmOnlyChanged: [], creatures: { added: [], removed: [], changed: [] } });
      expect(changesStoredSheets(report)).toBe(false);
      expect(changesStoredCreatures(report)).toBe(false);
      expect(altered(steps[at - 1], steps[at], filled)).toBe(false);
      expect(altered(steps[at - 1], steps[at], {})).toBe(false);
    }
    expect(packageChanges(steps[3], before).changed).toEqual([]);
  });

  it('a number made to go back after a roll, and back again, a creature\'s among them, keeps every stored sheet and creature as it is and is named nowhere', () => {
    const resets = packageWith((pkg) => {
      part(pkg, 'grit').afterRoll = 'reset';
      part(pkg, 'luck').afterRoll = 'reset';
      (((pkg.creatures as Json).sections as Json[])[0].fields as Json[])[0].afterRoll = 'reset';
    });
    const nothing = { added: [], removed: [], changed: [], widened: [], gmOnlyChanged: [], creatures: { added: [], removed: [], changed: [] } };
    for (const [from, to] of [[before, resets], [resets, before]]) {
      expect(packageChanges(from, to)).toEqual(nothing);
      expect(changesStoredCreatures(packageChanges(from, to))).toBe(false);
      expect(altered(from, to, filled)).toBe(false);
      expect(altered(from, to, {})).toBe(false);
    }
  });

  it('a rowRoll made rowRolls and back, and rolls added, taken away, reordered or relabelled, keep every stored sheet and creature as it is', () => {
    const rolls = (table: JsonValue[], creature: JsonValue[] | null) => (pkg: Json) => {
      const tools = part(pkg, 'tools');
      delete tools.rowRoll;
      tools.rowRolls = table;
      const knacks = ((pkg.creatures as Json).sections as Json[])[1];
      if (creature !== null) {
        delete knacks.rowRoll;
        knacks.rowRolls = creature;
      }
    };
    const strike = { dice: '1d6 + {edge}', label: 'Strike' };
    const parry = { dice: '{edge}d6kh1', zeroPool: '2d6kl1', target: 'edge * 2', label: 'Parry' };
    const use = { dice: '1d100', target: 'value', label: 'Use' };
    const steps = [
      before,
      packageWith(rolls([strike], null)),
      packageWith(rolls([strike, parry], [use])),
      packageWith(rolls([parry, strike], [use, { dice: '1d10', label: 'Count' }])),
      packageWith(rolls([{ ...parry, label: 'Guard' }, { ...strike, label: 'Hew' }], [{ ...use, label: 'Try' }])),
      packageWith(rolls([{ ...strike, label: 'Hew' }], null)),
      before,
    ];
    for (let at = 1; at < steps.length; at++) {
      const report = packageChanges(steps[at - 1], steps[at]);
      expect([at, report]).toEqual([at, { added: [], removed: [], changed: [], widened: [], gmOnlyChanged: [], creatures: { added: [], removed: [], changed: [] } }]);
      expect(changesStoredSheets(report)).toBe(false);
      expect(changesStoredCreatures(report)).toBe(false);
      expect(altered(steps[at - 1], steps[at], filled)).toBe(false);
      expect(altered(steps[at - 1], steps[at], {})).toBe(false);
      const creature = { knacks: [{ id: 'a', knack_name: 'Climb rigging', value: 75 }] };
      const kept = buildCreatureValuesSchema(steps[at - 1])?.safeParse(creature);
      const next = buildCreatureValuesSchema(steps[at])?.safeParse(creature);
      expect([kept?.success && kept.data, next?.success && next.data]).toEqual([creature, creature]);
    }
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
    expect(report.added).toEqual([
      { id: 'berth', type: 'text', label: 'Berth', section: 'Identity' },
      { id: 'grit_third', type: 'computed', label: 'A third', section: 'Identity' },
      { id: 'oaths', type: 'list', label: 'Oaths', section: null },
    ]);
    expect(changesStoredSheets(report)).toBe(false);
  });

  it('a computed field taken away loses nothing stored, and is listed as such', () => {
    const after = packageWith((pkg) => remove(pkg, 'strain_level'));
    const report = packageChanges(before, after);
    expect(report.removed).toEqual([{ id: 'strain_level', type: 'computed', label: 'How it shows', section: 'Wear', stored: false }]);
    expect(changesStoredSheets(report)).toBe(false);
    expect(altered(before, after, filled)).toBe(false);
  });

  it('says which parts the GM alone now reads, and which everyone now does', () => {
    const report = packageChanges(before, packageWith((pkg) => {
      delete part(pkg, 'gm_notes').gmOnly;
      part(pkg, 'debts').gmOnly = true;
      part(pkg, 'cargo').gmOnly = false;
    }));
    expect(report.gmOnlyChanged).toEqual([
      { id: 'debts', label: 'Debts', section: 'Wear', gmOnly: true },
      { id: 'gm_notes', label: "GM's notes", section: null, gmOnly: false },
    ]);
    expect(changesStoredSheets(report)).toBe(false);
  });

  it('names a part of the GM\'s that everyone now reads, and a part made the GM\'s, each once', () => {
    const opened = packageChanges(before, packageWith((pkg) => { delete part(pkg, 'gm_notes').gmOnly; }));
    expect(opened.gmOnlyChanged).toEqual([{ id: 'gm_notes', label: "GM's notes", section: null, gmOnly: false }]);

    const closed = packageChanges(before, packageWith((pkg) => { part(pkg, 'debts').gmOnly = true; }));
    expect(closed.gmOnlyChanged).toEqual([{ id: 'debts', label: 'Debts', section: 'Wear', gmOnly: true }]);
    expect(packageChanges(before, before).gmOnlyChanged).toEqual([]);
  });
});

describe('a part taken away', () => {
  // Every part of the example that stores a value and that nothing else in the example reads.
  it.each(['motto', 'veteran', 'tinker', 'hammer', 'luck', 'debts', 'tools', 'cargo', 'story', 'gm_notes', 'trades', 'weapons'])('%s: its value would be dropped, and the report names it', (id) => {
    const after = packageWith((pkg) => remove(pkg, id));
    const report = packageChanges(before, after);
    expect(report.removed).toEqual([expect.objectContaining({ id, type: part(exampleCopy(), id).type, stored: true })]);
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
      changes: [{ kind: 'optionsRemoved', options: [named('pilot', 'Pilot')] }],
      witness: { calling: 'pilot' },
    },
    {
      name: 'a higher lowest number',
      change: (pkg) => { part(pkg, 'luck').min = 5; },
      id: 'luck',
      changes: [{ kind: 'bounds', min: 5, max: 99, integer: true }],
      witness: { luck: 4 },
    },
    {
      name: 'a lower highest number',
      change: (pkg) => { part(pkg, 'luck').max = 50; },
      id: 'luck',
      changes: [{ kind: 'bounds', min: 0, max: 50, integer: true }],
      witness: { luck: 51 },
    },
    {
      name: 'a highest number where there was none',
      change: (pkg) => { column(pkg, 'tools', 'edge').max = 10; },
      id: 'tools',
      changes: [{ kind: 'bounds', column: named('edge', 'Edge'), min: 0, max: 10, integer: true }],
      witness: { tools: [{ id: 'row-a', edge: 20 }] },
    },
    {
      name: 'a number that must now be whole',
      change: (pkg) => { part(pkg, 'nerve').integer = true; },
      id: 'nerve',
      changes: [{ kind: 'bounds', min: 1, max: 99, integer: true }],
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
      changes: [{ kind: 'columnsRemoved', columns: [named('tool', 'Tool')] }],
      witness: { tools: [{ id: 'row-a', tool: 'Sounding line' }] },
    },
    {
      name: 'a column made a label',
      change: (pkg) => {
        column(pkg, 'trades', 'practised').type = 'label';
        // Total reads Practised, which a label is not.
        column(pkg, 'trades', 'total').formula = 'value';
        for (const row of part(pkg, 'trades').fixedRows as Json[]) (row.labels as Json).practised = 'Yes';
      },
      id: 'trades',
      changes: [{ kind: 'columnsRemoved', columns: [named('practised', 'Practised')] }],
      witness: { trades: { caulk: { practised: true } } },
    },
    {
      name: 'a column of another type',
      change: (pkg) => { column(pkg, 'tools', 'tool').type = 'boolean'; },
      id: 'tools',
      changes: [{ kind: 'columnType', column: named('tool', 'Tool'), from: 'text', to: 'boolean' }],
      witness: { tools: [{ id: 'row-a', tool: 'Sounding line' }] },
    },
    {
      name: 'an option taken from a column',
      change: (pkg) => { (column(pkg, 'tools', 'condition').options as Json[]).shift(); },
      id: 'tools',
      changes: [{ kind: 'optionsRemoved', options: [named('worn', 'Worn')], column: named('condition', 'Condition') }],
      witness: { tools: [{ id: 'row-a', condition: 'worn' }] },
    },
    {
      name: 'a row taken from a table',
      change: (pkg) => { (part(pkg, 'trades').fixedRows as Json[]).pop(); },
      id: 'trades',
      changes: [{ kind: 'rowsRemoved', rows: [named('swim', 'Swim')] }],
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

  it('a resource that no longer goes below zero says what it now takes: whole numbers from 0', () => {
    const belowZero = packageWith((pkg) => { part(pkg, 'stamina').belowZero = true; });
    const report = packageChanges(belowZero, before);
    expect(report.changed).toEqual([{
      id: 'stamina', type: 'resource', label: 'Stamina', section: null, changes: [{ kind: 'bounds', min: 0, integer: true }],
    }]);
  });

  it('a number with no bounds of its own that must now be whole says only that', () => {
    const after = packageWith((pkg) => { const found = part(pkg, 'nerve'); delete found.min; delete found.max; found.integer = true; });
    const loose = packageWith((pkg) => { const found = part(pkg, 'nerve'); delete found.min; delete found.max; });
    expect(changesOf(packageChanges(loose, after), 'nerve')).toEqual([{ kind: 'bounds', integer: true }]);
  });

  it('names a row taken away by the texts of every label column', () => {
    const grouped = (pkg: Json) => {
      const trades = part(pkg, 'trades');
      (trades.columns as Json[]).unshift({ id: 'group', label: 'Group', type: 'label' });
      for (const row of trades.fixedRows as Json[]) (row.labels as Json).group = 'Deck';
    };
    const report = packageChanges(
      packageWith(grouped),
      packageWith((pkg) => { grouped(pkg); (part(pkg, 'trades').fixedRows as Json[]).splice(1, 2); }),
    );
    expect(changesOf(report, 'trades')).toEqual([{ kind: 'rowsRemoved', rows: [named('rig', 'Deck Rig'), named('haggle', 'Deck Haggle')] }]);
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
      { id: 'luck', type: 'number', label: 'Luck', section: 'Wear', changes: [{ kind: 'bounds', min: 0, max: 50, integer: true }] },
      {
        id: 'tools',
        type: 'table',
        label: 'Tools',
        section: null,
        changes: [
          { kind: 'columnsRemoved', columns: [named('tool', 'Tool')] },
          { kind: 'optionsRemoved', options: [named('worn', 'Worn')], column: named('condition', 'Condition') },
          { kind: 'bounds', column: named('edge', 'Edge'), min: 0, max: 10, integer: true },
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
    expect(changesOf(report, 'calling')).toEqual([{ kind: 'optionsRemoved', options: [named('valueOf', 'Worth'), named('hasOwnProperty', 'Owned')] }]);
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
    expect(report.creatures.added).toEqual([{ id: 'motto', type: 'text', label: 'Motto', section: 'Makings' }]);
    expect(report.added).toEqual([]);
    expect(changesStoredCreatures(report)).toBe(false);
  });

  it.each<[string, (pkg: Json) => void, string, StoredShapeChange[] | 'removed']>([
    ['a table taken away', (pkg) => { creatures(pkg).sections = [creatureSections(pkg)[0]]; }, 'knacks', 'removed'],
    ['a number whose highest is lower', (pkg) => { creaturePart(pkg, 'grit').max = 50; }, 'grit', [{ kind: 'bounds', min: 1, max: 50, integer: true }]],
    ['a choice taken away', (pkg) => { creaturePart(pkg, 'temper').options = [{ id: 'calm', label: 'Calm' }]; }, 'temper', [{ kind: 'optionsRemoved', options: [named('wild', 'Wild')] }]],
    ['a part of another kind', (pkg) => { creaturePart(pkg, 'temper').type = 'number'; delete creaturePart(pkg, 'temper').options; }, 'temper', [{ kind: 'type', from: 'select', to: 'number' }]],
    ['a column taken away', (pkg) => { creaturePart(pkg, 'knacks').columns = [creatureColumn(pkg, 'value')]; }, 'knacks', [{ kind: 'columnsRemoved', columns: [named('knack_name', 'Knack')] }]],
    ['a column of another kind', (pkg) => { Object.assign(creatureColumn(pkg, 'knack_name'), { type: 'number' }); }, 'knacks', [{ kind: 'columnType', column: named('knack_name', 'Knack'), from: 'text', to: 'number' }]],
    ['rows that become the package\'s', (pkg) => {
      (creaturePart(pkg, 'knacks').columns as Json[]).unshift({ id: 'kind', label: 'Kind', type: 'label' });
      Object.assign(creaturePart(pkg, 'knacks'), { rows: 'fixed', fixedRows: [{ id: 'climb', labels: { kind: 'Climb' } }] });
    }, 'knacks', [{ kind: 'tableRows', from: 'free', to: 'fixed' }]],
  ])('%s: a stored creature would be kept differently, and the report names it', (_name, change, id, expected) => {
    const after = packageWith((pkg) => { withTemper(pkg); change(pkg); });
    const report = packageChanges(tempered, after);
    if (expected === 'removed') expect(report.creatures.removed).toEqual([{ id, type: 'table', label: 'Knacks', section: null, stored: true }]);
    else expect(report.creatures.changed).toEqual([expect.objectContaining({ id, type: creaturePart(exampleCopyWithTemper(), id).type, changes: expected })]);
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
      { id: 'grit', type: 'number', label: 'Grit', section: 'Makings', stored: true },
      { id: 'knack', type: 'number', label: 'Knack', section: 'Makings', stored: true },
      { id: 'nerve', type: 'number', label: 'Nerve', section: 'Makings', stored: true },
      { id: 'knack_tens', type: 'computed', label: 'Quickness', section: 'Makings', stored: false },
      { id: 'knacks', type: 'table', label: 'Knacks', section: null, stored: true },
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

describe('a part that takes more than it did', () => {
  /**
   * The sheet `sheet` is stored under `wide`, an update to `narrow` moves a
   * value of it to the record of values no longer on the sheet, and going
   * back to `wide` (a restore, or a later update) brings it back. The report
   * of going back names the part as taking more, and every value that comes
   * back comes back to a part the report names: the preview lists what the
   * restore does.
   */
  interface Case {
    name: string;
    narrow: (pkg: Json) => void;
    wide?: (pkg: Json) => void;
    sheet: Record<string, unknown>;
    id: string;
    widening: StoredShapeWidening;
  }

  const cases: Case[] = [
    {
      name: 'a number whose range widens',
      narrow: (pkg) => { part(pkg, 'grit').max = 50; },
      sheet: { grit: 65 }, id: 'grit',
      widening: { kind: 'bounds', min: 1, max: 99, integer: true },
    },
    {
      name: 'a number that takes fractions again',
      narrow: (pkg) => { delete part(pkg, 'nerve').integer; },
      sheet: { nerve: 55.5 }, id: 'nerve',
      widening: { kind: 'bounds', min: 1, max: 99, integer: false },
    },
    {
      name: 'a choice given back',
      narrow: (pkg) => { (part(pkg, 'calling').options as Json[]).splice(1, 1); },
      sheet: { calling: 'chandler' }, id: 'calling',
      widening: { kind: 'optionsAdded', options: [named('chandler', 'Chandler')] },
    },
    {
      name: 'a column given back',
      narrow: (pkg) => { (part(pkg, 'tools').columns as Json[]).shift(); },
      sheet: { tools: [{ id: 'row-a', tool: 'Sounding line', edge: 2 }] }, id: 'tools',
      widening: { kind: 'columnsAdded', columns: [named('tool', 'Tool')] },
    },
    {
      name: 'a choice of a column given back',
      narrow: (pkg) => { (column(pkg, 'tools', 'condition').options as Json[]).splice(1, 1); },
      sheet: { tools: [{ id: 'row-a', tool: 'Sounding line', condition: 'sound' }] }, id: 'tools',
      widening: { kind: 'optionsAdded', options: [named('sound', 'Sound')], column: named('condition', 'Condition') },
    },
    {
      name: 'a column whose range widens',
      narrow: (pkg) => { column(pkg, 'trades', 'value').max = 20; },
      sheet: { trades: { caulk: { value: 30 } } }, id: 'trades',
      widening: { kind: 'bounds', column: named('value', 'Value'), min: 0, max: 99, integer: true },
    },
    {
      name: 'a row given back',
      narrow: (pkg) => { (part(pkg, 'trades').fixedRows as Json[]).pop(); },
      sheet: { trades: { swim: { value: 99 } } }, id: 'trades',
      widening: { kind: 'rowsAdded', rows: [named('swim', 'Swim')] },
    },
    {
      name: 'ticks given back',
      narrow: (pkg) => { delete part(pkg, 'cargo').checkable; },
      sheet: { cargo: [{ id: 'item-a', text: 'Tar', checked: true }] }, id: 'cargo',
      widening: { kind: 'checkableAdded' },
    },
    {
      name: 'a text that no longer holds the name',
      narrow: (pkg) => { (pkg.sheet as Json).nameField = 'motto'; },
      sheet: { name: 'Maren Tolk', motto: 'm'.repeat(SHEET_NAME_MAX + 1) }, id: 'motto',
      widening: { kind: 'nameFieldLeft' },
    },
  ];

  const AT = '2026-12-07T12:00:00.000Z';

  /** What a report names, by id: every part it has a line for. */
  const namedIn = (report: PackageChangeReport): Set<string> => new Set([
    ...report.added, ...report.changed, ...report.widened, ...report.gmOnlyChanged,
  ].map((entry) => entry.id));

  it.each(cases)('$name: the value comes back, and the report names the part as taking more', ({ narrow, wide, sheet, id, widening }) => {
    const widePackage = packageWith(wide);
    const narrowPackage = packageWith((pkg) => { wide?.(pkg); narrow(pkg); });

    const update = retireForDefinition({ sheet, before: widePackage, after: narrowPackage, version: '1.0.0', retiredAt: AT });
    if (update.kind !== 'changed') throw new Error(`the update kept the sheet: ${update.kind}`);
    expect(update.moved).toBe(true);

    const restore = retireForDefinition({ sheet: update.sheet, before: narrowPackage, after: widePackage, version: '1.1.0', retiredAt: AT });
    if (restore.kind !== 'changed') throw new Error(`the restore kept the sheet: ${restore.kind}`);
    expect(restore.back).toBe(true);
    const cameBack = Object.keys(restore.sheet).filter((key) => key !== PACKAGE_RETIRED_KEY && !isDeepStrictEqual(restore.sheet[key], update.sheet[key]));
    expect(cameBack).toContain(id);

    const report = packageChanges(narrowPackage, widePackage);
    expect(report.widened.find((entry) => entry.id === id)?.widenings).toEqual([widening]);
    expect(cameBack.filter((key) => !namedIn(report).has(key))).toEqual([]);
    // Nothing stored changes on the way back, so no sheet is held back for it.
    expect(report.changed.filter((entry) => entry.id === id)).toEqual([]);
  });

  it('names nothing as taking more where nothing does', () => {
    expect(packageChanges(before, before).widened).toEqual([]);
    const relabelled = packageWith((pkg) => {
      part(pkg, 'grit').label = 'Sinew';
      (part(pkg, 'calling').options as Json[])[0].label = 'Builder of ships';
    });
    expect(packageChanges(before, relabelled).widened).toEqual([]);
  });

  it('names a range made both wider and narrower once, among the changes', () => {
    const shifted = packageWith((pkg) => Object.assign(part(pkg, 'grit'), { min: 10, max: 200 }));
    const report = packageChanges(before, shifted);
    expect(changesOf(report, 'grit')).toEqual([{ kind: 'bounds', min: 10, max: 200, integer: true }]);
    expect(report.widened).toEqual([]);
  });

  it('names a resource that may go below zero again', () => {
    const below = packageWith((pkg) => { part(pkg, 'stamina').belowZero = true; });
    expect(packageChanges(before, below).widened).toEqual([
      { id: 'stamina', type: 'resource', label: 'Stamina', section: null, widenings: [{ kind: 'belowZero' }] },
    ]);
  });

  it('gives a creature no line for a part that takes more: its values never come back from its notes', () => {
    const report = packageChanges(before, packageWith((pkg) => {
      for (const group of ((pkg.creatures as Json).sections as Json[])) {
        for (const field of (group.fields as Json[] | undefined) ?? []) if (field.id === 'grit') field.max = 200;
      }
    }));
    expect(report.creatures).not.toHaveProperty('widened');
  });
});

describe('a column worked out for each row, which a sheet stores nothing for', () => {
  /** The example with the Tools table's Edge column worked out from Grit. */
  const workedEdge = (pkg: Json): void => put(pkg, 'sheet.sections.5.columns.2', { id: 'edge', label: 'Edge', type: 'computed', formula: 'floor(grit / 10)' });
  const worked = packageWith(workedEdge);

  it('a number column made one: named as a column the table no longer stores, so its cells leave the sheets', () => {
    const report = packageChanges(before, worked);
    expect(report.changed).toEqual([
      { id: 'tools', type: 'table', label: 'Tools', section: null, changes: [{ kind: 'columnsRemoved', columns: [named('edge', 'Edge')] }] },
    ]);
    expect(report.widened).toEqual([]);
    expect(changesStoredSheets(report)).toBe(true);
    expect(altered(before, worked, filled)).toBe(true);
  });

  it('one made a number column: named as a column the table now stores, and no sheet stored is changed', () => {
    const report = packageChanges(worked, before);
    expect(report.changed).toEqual([]);
    expect(report.widened).toEqual([
      { id: 'tools', type: 'table', label: 'Tools', section: null, widenings: [{ kind: 'columnsAdded', columns: [named('edge', 'Edge')] }] },
    ]);
    expect(changesStoredSheets(report)).toBe(false);
    const { tools: _tools, ...rest } = filled;
    expect(altered(worked, before, { ...rest, tools: [{ id: 'row-a', tool: 'Sounding line', condition: 'sound' }] })).toBe(false);
  });

  it.each<[string, () => SystemPackage, (pkg: Json) => void]>([
    ['one added to a table with fixed rows and to one with rows a player adds', () => before, (pkg) => {
      push(pkg, 'sheet.sections.4.columns', { id: 'sum', label: 'Sum', type: 'computed', formula: 'value + 5' });
      push(pkg, 'sheet.sections.5.columns', { id: 'reach', label: 'Reach', type: 'computed', formula: 'edge * 2' });
    }],
    ['one whose formula and label change', () => worked, (pkg) => {
      put(pkg, 'sheet.sections.5.columns.2', { id: 'edge', label: 'Bite', type: 'computed', formula: 'floor(grit / 20) + 1' });
    }],
  ])('%s: nothing a sheet stores changes, and nothing is named', (_name, from, change) => {
    const report = packageChanges(from(), packageWith(change));
    expect(report).toEqual({ added: [], removed: [], changed: [], widened: [], gmOnlyChanged: [], creatures: { added: [], removed: [], changed: [] } });
  });

  it('a creature\'s number column made one: named among the creature\'s changes', () => {
    const report = packageChanges(before, packageWith((pkg) => put(pkg, 'creatures.sections.1.columns.1', { id: 'value', label: 'Value', type: 'computed', formula: 'grit' })));
    expect(report.creatures.changed).toEqual([
      { id: 'knacks', type: 'table', label: 'Knacks', section: null, changes: [{ kind: 'columnsRemoved', columns: [named('value', 'Value')] }] },
    ]);
    expect(changesStoredCreatures(report)).toBe(true);
  });
});
