/**
 * The three Brine & Bellows files in `Examples/`: the package, a character on
 * it, and a newer version of it for trying an administrator's Update. Each is
 * read as the app reads it, and the pair of packages is held to the change
 * report an update shows, so they cannot quietly stop being a good example.
 * Kettle & Crumb, the pool game beside them, is read the same way and its
 * rolls are filled as a sheet's buttons fill them.
 * (keepInStep.test.ts holds the package to the copy the tests and the guide use.)
 */

import fs from 'fs';
import path from 'path';
import { isDeepStrictEqual } from 'util';
import { readSystemPackage } from '../../validators/systemPackage';
import type { PackageField, PackageSection, SystemPackage } from '../../validators/systemPackage';
import { packageChanges } from '../packageChanges';
import { packageEntry } from '../packageEntry';
import { sheetSchemaOf } from '../packageSchema';
import { buildPackageSheet, rollFilled } from '../../utils/rules/packageSheet';

const EXAMPLES = path.resolve(__dirname, '../../../..', 'Examples');

const bytesOf = (file: string): Buffer => fs.readFileSync(path.join(EXAMPLES, file));

function packageFile(file: string): { definition: SystemPackage; checksum: string } {
  const read = readSystemPackage(bytesOf(file));
  if (!read.ok) throw new Error(`${file} is refused: ${JSON.stringify(read.issues)}`);
  return { definition: read.definition, checksum: read.checksum };
}

describe('the example package, Examples/game_system_package.json', () => {
  it('is accepted by the reader, as version 1.0.0 of brine-and-bellows', () => {
    const { definition } = packageFile('game_system_package.json');
    expect([definition.id, definition.version]).toEqual(['brine-and-bellows', '1.0.0']);
  });
});

describe('the example package\'s pools, in the package and its update', () => {
  it.each(['game_system_package.json', 'game_system_package_update.json'])('%s: a new sheet starts the pool at 0, so its button rolls the zeroPool from the first', (file) => {
    const { definition } = packageFile(file);
    const made = packageEntry(definition);
    if (!made.ok) throw new Error(`${file} gives no entry`);
    expect(made.entry.templates.get().data).toMatchObject({ tinker: 0 });
    const tinker = definition.sheet.sections.flatMap((section) => (section.type === 'group' ? section.fields : [])).find((field) => field.id === 'tinker');
    expect(tinker).toMatchObject({ type: 'number', min: 0, default: 0, roll: { dice: '{tinker}d6kh1', zeroPool: '2d6kl1' } });
  });

  it.each(['game_system_package.json', 'game_system_package_update.json'])('%s: Hammer counts successes from a pool that starts at 0, with no roll of its own for an empty pool', (file) => {
    const { definition } = packageFile(file);
    const made = packageEntry(definition);
    if (!made.ok) throw new Error(`${file} gives no entry`);
    expect(made.entry.templates.get().data).toMatchObject({ hammer: 0 });
    const hammer = definition.sheet.sections.flatMap((section) => (section.type === 'group' ? section.fields : [])).find((field) => field.id === 'hammer');
    expect(hammer).toEqual({ id: 'hammer', label: 'Hammer', type: 'number', min: 0, max: 10, integer: true, default: 0, roll: { dice: '{hammer}d6>=5', label: 'Mend' } });
  });
});

describe('the example update, Examples/game_system_package_update.json', () => {
  const installed = packageFile('game_system_package.json').definition;
  const update = packageFile('game_system_package_update.json').definition;

  it('is accepted by the reader, as version 1.1.0 of the same package', () => {
    expect([update.id, update.version]).toEqual([installed.id, '1.1.0']);
  });

  it('changes one thing of each kind an update handles, and no more', () => {
    const report = packageChanges(installed, update);
    expect(report).toEqual({
      added: [{ id: 'harbour', type: 'text', label: 'Home harbour', section: 'Identity' }],
      removed: [{ id: 'luck', type: 'number', label: 'Luck', section: 'Wear', stored: true }],
      changed: [
        { id: 'calling', type: 'select', label: 'Calling', section: 'Identity', changes: [{ kind: 'optionsRemoved', options: [{ id: 'chandler', label: 'Chandler' }] }] },
        { id: 'motto', type: 'text', label: 'Motto', section: 'Identity', changes: [{ kind: 'type', from: 'text', to: 'longtext' }] },
        { id: 'knack', type: 'number', label: 'Knack', section: 'Makings', changes: [{ kind: 'bounds', min: 1, max: 80, integer: true }] },
        { id: 'trades', type: 'table', label: 'Trades', section: null, changes: [{ kind: 'rowsRemoved', rows: [{ id: 'swim', label: 'Swim' }] }] },
        { id: 'tools', type: 'table', label: 'Tools', section: null, changes: [{ kind: 'columnsRemoved', columns: [{ id: 'edge', label: 'Edge' }] }] },
      ],
      widened: [{ id: 'trades', type: 'table', label: 'Trades', section: null, widenings: [{ kind: 'rowsAdded', rows: [{ id: 'sail', label: 'Sail' }] }] }],
      gmOnlyChanged: [{ id: 'gm_notes', label: "GM's notes", section: null, gmOnly: false }],
      creatures: {
        added: [],
        removed: [{ id: 'nerve', type: 'number', label: 'Nerve', section: 'Makings', stored: true }],
        changed: [{ id: 'grit', type: 'number', label: 'Grit', section: 'Makings', changes: [{ kind: 'bounds', min: 1, max: 200, integer: true }] }],
      },
    });
  });

  it('adds a row to the fixed table, named under widened, and a condition, which the report leaves out as it changes nothing stored', () => {
    const rows = (definition: SystemPackage): string[] =>
      definition.sheet.sections.flatMap((section) => (section.type === 'table' && section.id === 'trades' ? (section.fixedRows ?? []).map((row) => row.id) : []));
    expect(rows(installed)).toContain('swim');
    expect(rows(update)).toEqual([...rows(installed).filter((id) => id !== 'swim'), 'sail']);
    const conditions = (definition: SystemPackage): string[] => (definition.table?.conditions ?? []).map((condition) => condition.name);
    expect(conditions(update)).toEqual([...conditions(installed), 'Fouled']);
  });
});

describe('the example character, Examples/game_system_package_character.json', () => {
  const { definition, checksum } = packageFile('game_system_package.json');
  const parsed: unknown = JSON.parse(bytesOf('game_system_package_character.json').toString('utf8'));
  const file = parsed as {
    cozyVttVersion: string;
    exportedAt: string;
    character: { name: string; gameSystem: string; systemPackage: { id: string; version: string; checksum: string }; data: Record<string, unknown> };
  };

  it('is stamped with the package it is on, by the checksum the reader gives the package file', () => {
    expect(file.character.gameSystem).toBe(definition.id);
    expect(file.character.systemPackage).toEqual({ id: definition.id, version: definition.version, checksum });
  });

  it('names the character as its sheet does', () => {
    expect(file.character.name).toBe(file.character.data[definition.sheet.nameField]);
  });

  it('is a sheet the package\'s schema accepts and keeps whole', () => {
    const result = sheetSchemaOf(definition).schema.safeParse(file.character.data);
    if (!result.success) throw new Error(JSON.stringify(result.error.issues.slice(0, 4)));
    expect(isDeepStrictEqual(result.data, file.character.data)).toBe(true);
  });

  it('fills every part the package stores, the GM-only section left empty', () => {
    const parts = definition.sheet.sections.flatMap((section): (PackageField | Exclude<PackageSection, { type: 'group' }>)[] => (section.type === 'group' ? section.fields : [section]));
    const stored = parts.filter((part) => part.type !== 'computed');
    for (const part of stored) {
      const value = file.character.data[part.id];
      if (part.gmOnly === true) expect([part.id, value]).toEqual([part.id, '']);
      else expect([part.id, value === undefined || value === '']).toEqual([part.id, false]);
    }
    // Every kind of part the package has is among them.
    expect(new Set(stored.map((part) => part.type))).toEqual(new Set(['text', 'select', 'boolean', 'number', 'resource', 'longtext', 'table', 'list']));
    // Both kinds of table are filled: every fixed row, and at least one the player added.
    expect(Object.keys(file.character.data.trades as object)).toHaveLength(5);
    expect((file.character.data.tools as unknown[]).length).toBeGreaterThan(0);
  });

  it('holds, in the places the update changes, values the update has to move', () => {
    const data = file.character.data;
    expect([data.calling, data.luck, data.knack]).toEqual(['chandler', 12, 85]);
    expect(Object.keys(data.trades as object)).toContain('swim');
  });
});

describe('the pool game, Examples/game_system_package_dice_pool.json', () => {
  const FILE = 'game_system_package_dice_pool.json';

  function tableOf(id: string): Extract<PackageSection, { type: 'table' }> {
    const section = packageFile(FILE).definition.sheet.sections.find((candidate) => candidate.id === id);
    if (section?.type !== 'table') throw new Error(`${FILE} has no table ${id}`);
    return section;
  }

  const withPool = (pool: number) => (placeholder: string): number | null => (placeholder === 'pool' ? pool : null);

  it('is accepted by the reader, as version 1.0.0 of kettle-and-crumb', () => {
    const { definition } = packageFile(FILE);
    expect([definition.id, definition.version]).toEqual(['kettle-and-crumb', '1.0.0']);
  });

  it('gives an entry, and a new sheet starts Extra dice at 0', () => {
    const made = packageEntry(packageFile(FILE).definition);
    if (!made.ok) throw new Error(`${FILE} gives no entry`);
    expect(made.entry.templates.get().data).toMatchObject({ extra_dice: 0 });
  });

  it('keeps Extra dice for one roll', () => {
    const fields = packageFile(FILE).definition.sheet.sections.flatMap((section) => (section.type === 'group' ? section.fields : []));
    expect(fields.find((field) => field.id === 'extra_dice')).toMatchObject({ type: 'number', default: 0, afterRoll: 'reset' });
  });

  it('sets Extra dice back after every roll of either table, since each reads it through its Dice column', () => {
    const built = buildPackageSheet(packageFile(FILE).definition);
    if (!built.ok) throw new Error(`${FILE} builds no sheet`);
    const back = [{ field: 'extra_dice', value: 0 }];
    expect([built.sheet.resets('crafts'), built.sheet.resets('labours', 0), built.sheet.resets('labours', 1)]).toEqual([back, back, back]);
  });

  it('works each pool out from the row\'s rating and Extra dice', () => {
    expect(tableOf('crafts').columns.find((column) => column.id === 'pool')).toMatchObject({ type: 'computed', formula: 'rating + extra_dice' });
    expect(tableOf('labours').columns.find((column) => column.id === 'pool')).toMatchObject({ type: 'computed', formula: 'rating + extra_dice' });
  });

  it('rolls a craft\'s highest die, and the lower of two dice when the pool is empty', () => {
    const roll = tableOf('crafts').rowRoll;
    if (!roll) throw new Error('Crafts has no row roll');
    expect(rollFilled(roll, withPool(3))).toBe('3d6kh1');
    expect(rollFilled(roll, withPool(0))).toBe('2d6kl1');
  });

  it('offers a starting sheet whose every row has a roll button: a rating in each craft, 0 included, and two labours', () => {
    const made = packageEntry(packageFile(FILE).definition);
    if (!made.ok) throw new Error(`${FILE} gives no entry`);
    const ready = made.entry.templates.get('stallholder').data;
    expect(ready).toMatchObject({
      extra_dice: 0,
      crafts: { knead: { rating: 3 }, proof: { rating: 2 }, glaze: { rating: 1 }, barter: { rating: 2 }, bluff: { rating: 0 } },
      labours: [{ labour: 'Morning loaves', rating: 6 }, { labour: 'Fair day pies', rating: 10 }],
    });
  });

  it('counts a labour\'s successes two ways, each under its own name', () => {
    const rolls = tableOf('labours').rowRolls ?? [];
    expect(rolls.map((roll) => roll.label)).toEqual(['Bake', 'Rush']);
    expect(rolls.map((roll) => rollFilled(roll, withPool(10)))).toEqual(['10d6=2,4,6x2', '10d6>=5']);
  });

  it('gives a rival baker Extra dice for one roll, and crafts rolled as the sheet rolls them', () => {
    const { definition } = packageFile(FILE);
    const creatures = definition.creatures;
    if (creatures === undefined) throw new Error(`${FILE} has no creatures`);
    const fields = creatures.sections.flatMap((section) => (section.type === 'group' ? section.fields : []));
    expect(fields.find((field) => field.id === 'extra_dice')).toMatchObject({ type: 'number', default: 0, afterRoll: 'reset' });
    const crafts = creatures.sections.find((section) => section.id === 'crafts');
    if (crafts?.type !== 'table') throw new Error(`${FILE}'s creatures have no table of crafts`);
    expect(crafts.columns.find((column) => column.id === 'pool')).toMatchObject({ type: 'computed', formula: 'rating + extra_dice' });
    expect(crafts.rowRoll).toEqual(tableOf('crafts').rowRoll);
  });

  it('sets a rival\'s Extra dice back after a craft\'s roll, which a new rival starts at 0', () => {
    const made = packageEntry(packageFile(FILE).definition);
    if (!made.ok) throw new Error(`${FILE} gives no entry`);
    const creatures = made.entry.creatures;
    if (creatures === null) throw new Error(`${FILE} gives no creatures`);
    expect(creatures.sheet.resets('crafts')).toEqual([{ field: 'extra_dice', value: 0 }]);
    const values = creatures.sheet.over({ crafts: { knead: { rating: 2 } } });
    expect(values.placeholder('pool', { table: 'crafts', row: 'knead' })).toBe(2);
  });
});
