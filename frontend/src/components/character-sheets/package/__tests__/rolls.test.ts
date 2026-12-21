/**
 * A package roll's dice as they reach the dice roller: each placeholder
 * filled with the number it stands for on the sheet, and no expression at
 * all where one stands for none or the roller would refuse what results.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { MAX_ROLL_PURPOSE_LENGTH } from '@/constants/diceLimits';
import type { CharacterData } from '@/types';
import type { SystemPackage } from '@/utils/rules/packageDefinition';
import { getCharacterRolls } from '@/utils/characterRolls';
import { characterInitiative } from '@/game-systems/initiativeRules';
import { clearInstalledSystems, holdDefinition, holdListedSystems, installedEntry } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import { ROLL_MODE_ROOM, fieldRoll, filledDice, packageRollName, rollExpression, rollPurpose, rowRoll } from '../rolls';
import { ownKeys, tableRows } from '../sheetValues';

const numbers: Record<string, number> = { grit: 41, haul: 2, low: -3, 'stamina.current': 4 };
const valueOf = (reference: string) => (Object.prototype.hasOwnProperty.call(numbers, reference) ? numbers[reference] : null);

describe('a package roll\'s dice', () => {
  it('have each placeholder filled with its number', () => {
    expect(filledDice('1d6 + {haul}', valueOf)).toBe('1d6 + 2');
    expect(filledDice('1d20 + {grit} - {stamina.current}', valueOf)).toBe('1d20 + 41 - 4');
    expect(filledDice('{haul}d6', valueOf)).toBe('2d6');
    expect(filledDice('1d100', valueOf)).toBe('1d100');
  });

  it('come to nothing where a placeholder stands for no number', () => {
    expect(filledDice('1d6 + {missing}', valueOf)).toBeNull();
    expect(filledDice('1d6 + {haul} + {missing}', valueOf)).toBeNull();
    expect(filledDice('1d6 + {constructor}', valueOf)).toBeNull();
  });

  it('roll only what the dice roller takes', () => {
    expect(rollExpression({ dice: '1d6 + {haul}' }, valueOf)).toBe('1d6 + 2');
    // A number below zero reads as a subtraction, and rolls the same.
    expect(rollExpression({ dice: '1d6 + {low}' }, valueOf)).toBe('1d6 - 3');
    expect(filledDice('1d20 - {low}', valueOf)).toBe('1d20 + 3');
    expect(rollExpression({ dice: '1d6 + {missing}' }, valueOf)).toBeNull();
    expect(rollExpression({ dice: '1d6 + {grit} * {grit} * {grit} * {grit} * {grit} * {grit}' }, valueOf)).toBeNull();
  });

  it('roll the zeroPool where every number of dice comes to 0 or below, and only what the dice roller takes of it', () => {
    expect(rollExpression({ dice: '{low}d6kh1', zeroPool: '2d6kl1' }, valueOf)).toBe('2d6kl1');
    expect(rollExpression({ dice: '{haul}d6kh1', zeroPool: '2d6kl1' }, valueOf)).toBe('2d6kh1');
    expect(rollExpression({ dice: '{low}d6kh1', zeroPool: '2d6kl1 + {low}' }, valueOf)).toBe('2d6kl1 - 3');
    expect(rollExpression({ dice: '{low}d6kh1', zeroPool: '2d6kl1 + {missing}' }, valueOf)).toBeNull();
    expect(rollExpression({ dice: '{low}d6kh1', zeroPool: '101d6' }, valueOf)).toBeNull();
  });

  it('are named within what the dice log takes, cut at a whole character', () => {
    expect(rollPurpose('Haul')).toBe('Haul');
    const exactly = 'a'.repeat(MAX_ROLL_PURPOSE_LENGTH);
    expect(rollPurpose(exactly)).toBe(exactly);
    expect(rollPurpose(`${exactly}b`)).toBe(`${'a'.repeat(MAX_ROLL_PURPOSE_LENGTH - 1)}…`);
    // A symbol written as two code units is kept whole or left out, never halved.
    const cut = rollPurpose(`${'a'.repeat(MAX_ROLL_PURPOSE_LENGTH - 2)}\u{1F3B2}tail`);
    expect(cut).toBe(`${'a'.repeat(MAX_ROLL_PURPOSE_LENGTH - 2)}…`);
    expect(cut.length).toBeLessThanOrEqual(MAX_ROLL_PURPOSE_LENGTH);
  });
});

describe('a package roll\'s name in the dice log', () => {
  it('is the roll\'s name, then the number it is held against, written as the sheet writes a number', () => {
    expect(packageRollName('Climb', 45)).toBe('Climb - target: 45');
    expect(packageRollName('Climb', -2)).toBe('Climb - target: -2');
    expect(packageRollName('Climb', 13.666)).toBe('Climb - target: 13.67');
    expect(packageRollName('Climb', null)).toBe('Climb');
  });

  it('leaves room for the longest roll mode\'s name, and never cuts the target', () => {
    expect(ROLL_MODE_ROOM).toBe(' (Disadvantage)'.length);
    const long = packageRollName('a'.repeat(400), 999_999_999);
    expect(long).toHaveLength(MAX_ROLL_PURPOSE_LENGTH - ROLL_MODE_ROOM);
    expect(long.endsWith('… - target: 999999999')).toBe(true);
    expect(`${long} (Disadvantage)`.length).toBeLessThanOrEqual(MAX_ROLL_PURPOSE_LENGTH);
    const fits = 'a'.repeat(MAX_ROLL_PURPOSE_LENGTH - ROLL_MODE_ROOM);
    expect(packageRollName(fits, null)).toBe(fits);
  });
});

/**
 * What the roll picker lists for a character of an installed package: the
 * rolls its sheet offers, by the same code as the sheet's buttons.
 */
describe('a package character\'s rolls, as the roll picker lists them', () => {
  afterEach(() => clearInstalledSystems());

  function hold(definition: SystemPackage = examplePackage()): void {
    holdListedSystems([exampleRow()]);
    expect(holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition)).toBe(true);
  }

  /** The example package with `change` made to a copy of it. */
  function changed(change: (definition: SystemPackage) => void): SystemPackage {
    const definition = examplePackage();
    change(definition);
    return definition;
  }

  // A second row with the first's id has no roll of its own: it would roll the first row's numbers.
  const sheet = {
    name: 'Wren', grit: 41, knack: 65, nerve: 55,
    trades: { caulk: { value: 30 } },
    tools: [{ id: 'a', tool: 'Adze', edge: 3 }, { id: 'b', tool: 'Mallet' }, { id: 'a', tool: 'Twin', edge: 1 }],
  };
  const rollsOf = (data: object) => getCharacterRolls(EXAMPLE_ID, data as CharacterData);
  const listed = (data: object) => rollsOf(data).groups?.map((group) => [group.title, group.rolls.map((roll) => roll.label)]);

  it('are under the titles of the sheet\'s sections, each labelled with its filled dice and its target', () => {
    hold();
    expect(listed(sheet)).toEqual([
      // Heave reads Extra dice, which this sheet holds nothing for: it reads as its starting value, 0.
      ['Makings', ['Grit (1d100, target: 41)', 'Knack (1d100, target: 65)', 'Nerve (1d100, target: 55)', 'Hard going (1d100, target: 20)', 'Haul (1d6 + 2)', 'Heave (2d6kh1)']],
      ['Trades', ['Caulk (1d100, target: 30)', 'Rig (1d100)', 'Haggle (1d100)', 'Forecast (1d100)', 'Swim (1d100)']],
      ['Tools', ['Adze (1d6 + 3)']],
    ]);
    const rolls = rollsOf(sheet);
    expect(rolls.groups?.[0].rolls[0]).toEqual({ key: 'field:grit', label: 'Grit (1d100, target: 41)', expression: '1d100', purpose: 'Grit - target: 41', supportsAdvantage: false });
    expect(rolls.groups?.[0].rolls[4]).toEqual({ key: 'field:haul', label: 'Haul (1d6 + 2)', expression: '1d6 + 2', purpose: 'Haul', supportsAdvantage: false });
    // Each roll is known by its field, or its row and its place in the row, and each heading by its section.
    expect(rolls.groups?.map((group) => [group.key, group.rolls.map((roll) => roll.key)])).toEqual([
      ['makings', ['field:grit', 'field:knack', 'field:nerve', 'field:grit_half', 'field:haul', 'field:heave']],
      ['trades', ['row:caulk:0', 'row:rig:0', 'row:haggle:0', 'row:forecast:0', 'row:swim:0']],
      // The second row with the first's id is not listed, so no two rolls of a heading share a key here.
      ['tools', ['row:a:0']],
    ]);
    expect([rolls.abilities, rolls.skills, rolls.savingThrows, rolls.combat, rolls.hitDice]).toEqual([[], [], [], [], []]);
  });

  it('leave out a roll whose placeholder has no whole number on the sheet', () => {
    hold();
    const makings = rollsOf({ ...sheet, grit: undefined }).groups?.[0];
    expect(makings?.rolls.map((roll) => roll.label)).toEqual(['Grit (1d100)', 'Knack (1d100, target: 65)', 'Nerve (1d100, target: 55)', 'Hard going (1d100)']);
  });

  it('fill a placeholder whose number has a fraction with it rounded down, as initiative does, so the roll stays', () => {
    const definition = changed((pkg) => {
      const makings = pkg.sheet.sections.find((each) => each.id === 'makings');
      if (makings?.type === 'group') {
        makings.fields.push({ id: 'reach', label: 'Reach', type: 'computed', formula: 'knack / 10', roll: { dice: '1d10 + {reach}' } });
      }
      pkg.table = { ...pkg.table, initiative: { kind: 'roll', expression: '1d10 + {reach}' } };
    });
    hold(definition);
    // knack 65 is 6.5 tenths.
    const makings = rollsOf(sheet).groups?.[0];
    expect(makings?.rolls.find((roll) => roll.label.startsWith('Reach'))?.expression).toBe('1d10 + 6');
    expect(characterInitiative(EXAMPLE_ID, sheet)).toMatchObject({ kind: 'roll', expression: '1d10 + 6' });
  });

  it('write a number below zero in the dice as a subtraction, and name a row\'s roll by its label and the row', () => {
    hold(changed((definition) => {
      const tools = definition.sheet.sections.find((each) => each.id === 'tools');
      if (tools?.type === 'table') tools.rowRoll = { dice: '1d6 - {edge}', label: 'Strike' };
    }));
    const tools = rollsOf(sheet).groups?.find((group) => group.title === 'Tools');
    expect(tools?.rolls.map((roll) => [roll.label, roll.expression, roll.purpose])).toEqual([['Strike: Adze (1d6 - 3)', '1d6 - 3', 'Strike: Adze']]);
  });

  it('list a part for the GM alone only where the server sent it', () => {
    hold(changed((definition) => {
      const makings = definition.sheet.sections.find((each) => each.id === 'makings');
      if (makings?.type === 'group') makings.fields.push({ id: 'secret', label: 'Secret', type: 'number', gmOnly: true, roll: { dice: '1d100', target: 'secret' } });
    }));
    const labels = (data: object) => rollsOf(data).groups?.[0].rolls.map((roll) => roll.label);
    // A roll with no placeholder is otherwise listed whether or not its field holds a number.
    expect(labels(sheet)).not.toContain('Secret (1d100)');
    expect(labels({ ...sheet, secret: 12 })).toContain('Secret (1d100, target: 12)');
  });

  it('mark a roll of a part for the GM alone secret, a field\'s and a table row\'s', () => {
    hold(changed((definition) => {
      const makings = definition.sheet.sections.find((each) => each.id === 'makings');
      if (makings?.type === 'group') makings.fields.push({ id: 'secret', label: 'Secret', type: 'number', gmOnly: true, roll: { dice: '1d100', target: 'secret' } });
      const tools = definition.sheet.sections.find((each) => each.id === 'tools');
      if (tools?.type === 'table') tools.gmOnly = true;
    }));
    const rolls = rollsOf({ ...sheet, secret: 12 }).groups?.flatMap((group) => group.rolls) ?? [];
    expect(rolls.filter((roll) => roll.secret === true).map((roll) => roll.label)).toEqual(['Secret (1d100, target: 12)', 'Adze (1d6 + 3)']);
    expect(rolls.find((roll) => roll.label === 'Grit (1d100, target: 41)')).not.toHaveProperty('secret');
  });

  it('mark a pool of a part for the GM alone secret, its dice and its zeroPool, a field\'s and a table row\'s', () => {
    hold(changed((definition) => {
      definition.dice = { ...definition.dice, advantage: true };
      const makings = definition.sheet.sections.find((each) => each.id === 'makings');
      if (makings?.type === 'group') {
        makings.fields.push(
          { id: 'deep', label: 'Deep', type: 'number', min: 0, max: 10, gmOnly: true, roll: { dice: '{deep}d6kh1', zeroPool: '2d6kl1' } },
          { id: 'shallow', label: 'Shallow', type: 'number', min: 0, max: 10, gmOnly: true, roll: { dice: '{shallow}d6kh1', zeroPool: '2d6kl1' } },
        );
      }
      const tools = definition.sheet.sections.find((each) => each.id === 'tools');
      if (tools?.type === 'table') {
        tools.gmOnly = true;
        tools.rowRoll = { dice: '{edge}d6kh1', zeroPool: '2d6kl1' };
      }
    }));
    const data = { ...sheet, deep: 2, shallow: 0, tools: [{ id: 'a', tool: 'Adze', edge: 2 }, { id: 'b', tool: 'Mallet', edge: 0 }] };
    const rolls = getCharacterRolls(EXAMPLE_ID, data as CharacterData, true).groups?.flatMap((group) => group.rolls) ?? [];
    const pools = rolls.filter((roll) => /^(Deep|Shallow|Adze|Mallet) /.test(roll.label));
    expect(pools).toEqual([
      { key: 'field:deep', label: 'Deep (2d6kh1)', expression: '2d6kh1', purpose: 'Deep', supportsAdvantage: false, secret: true },
      { key: 'field:shallow', label: 'Shallow (2d6kl1)', expression: '2d6kl1', purpose: 'Shallow', supportsAdvantage: false, secret: true },
      { key: 'row:a:0', label: 'Adze (2d6kh1)', expression: '2d6kh1', purpose: 'Adze', supportsAdvantage: false, secret: true },
      { key: 'row:b:0', label: 'Mallet (2d6kl1)', expression: '2d6kl1', purpose: 'Mallet', supportsAdvantage: false, secret: true },
    ]);
  });

  it('list a worked-out field for the GM alone for the campaign\'s GM, and not for a player', () => {
    hold(changed((definition) => {
      const makings = definition.sheet.sections.find((each) => each.id === 'makings');
      if (makings?.type === 'group') {
        makings.fields.push({ id: 'knack_half', label: 'Knack, quietly', type: 'computed', formula: 'floor(knack / 2)', gmOnly: true, roll: { dice: '1d100', target: 'knack_half' } });
      }
    }));
    // Nothing worked out is stored, so the sheet holds nothing of the GM's to tell a player from the GM.
    const labels = (readerIsGm: boolean) => getCharacterRolls(EXAMPLE_ID, sheet as CharacterData, readerIsGm).groups?.[0].rolls.map((roll) => roll.label);
    expect(labels(true)).toContain('Knack, quietly (1d100, target: 32)');
    expect(labels(false)).not.toContain('Knack, quietly (1d100, target: 32)');
  });

  it('may take a roll mode where the package allows advantage', () => {
    hold(changed((definition) => { definition.dice = { ...definition.dice, advantage: true }; }));
    const modes = rollsOf(sheet).groups?.flatMap((group) => group.rolls).map((roll) => [roll.label, roll.supportsAdvantage]);
    // Heave's pool takes its number of dice from the sheet, so no roll mode changes it.
    expect(modes?.filter(([, takes]) => takes !== true)).toEqual([['Heave (2d6kh1)', false]]);
  });

  /** The example with a rating that takes fractions, rolled as a pool, and its tools' rows rolled as a pool of their edge. */
  function holdPools(advantage = false, zeroPool?: string): void {
    const pool = zeroPool === undefined ? {} : { zeroPool };
    hold(changed((definition) => {
      definition.dice = { ...definition.dice, advantage };
      const makings = definition.sheet.sections.find((each) => each.id === 'makings');
      if (makings?.type === 'group') {
        makings.fields.push({ id: 'rating', label: 'Rating', type: 'number', integer: false, min: -5, max: 200, roll: { dice: '{rating}d6kh1', ...pool } });
        makings.fields.push({ id: 'aim', label: 'Aim', type: 'number', roll: { dice: '1d20 + {grit}' } });
      }
      const tools = definition.sheet.sections.find((each) => each.id === 'tools');
      if (tools?.type === 'table') {
        tools.rowRoll = { dice: '{edge}d6kh1', label: 'Pool', ...pool };
        const edge = tools.columns.find((column) => column.id === 'edge');
        if (edge?.type === 'number') {
          edge.integer = false;
          edge.min = -5;
          edge.max = 200;
        }
      }
    }));
  }

  /** The roll of a field of Makings, and of the first row of Tools, on `data`. */
  function poolRolls(data: Record<string, unknown>) {
    const entry = installedEntry(EXAMPLE_ID);
    if (entry?.kind !== 'package' || entry.definition === null || entry.sheet === null) throw new Error('The definition was not held');
    const values = entry.sheet.over(data);
    const makings = entry.definition.sheet.sections.find((each) => each.id === 'makings');
    const tools = entry.definition.sheet.sections.find((each) => each.id === 'tools');
    if (makings?.type !== 'group' || tools?.type !== 'table') throw new Error('The example has no Makings or Tools');
    const field = (id: string) => {
      const found = makings.fields.find((each) => each.id === id);
      if (found?.type !== 'number') throw new Error(`No number field ${id}`);
      return fieldRoll(found, values);
    };
    const [row] = tableRows(tools, ownKeys(data));
    return { field, row: row === undefined ? null : rowRoll(tools, row, values) };
  }

  it('roll a pool sized by the sheet: none at 0, the number rounded down, and no roll past 100 dice or with no number', () => {
    holdPools();
    for (const [rating, expression] of [[3, '3d6kh1'], [0, '0d6kh1'], [-2, '0d6kh1'], [2.9, '2d6kh1']] as const) {
      const rolls = poolRolls({ ...sheet, rating, tools: [{ id: 'a', tool: 'Adze', edge: rating }] });
      expect([rating, rolls.field('rating')?.expression, rolls.row?.expression]).toEqual([rating, expression, expression]);
    }
    const past = poolRolls({ ...sheet, rating: 101, tools: [{ id: 'a', tool: 'Adze', edge: 101 }] });
    expect([past.field('rating'), past.row]).toEqual([null, null]);
    const none = poolRolls({ ...sheet, rating: undefined, tools: [{ id: 'a', tool: 'Adze' }] });
    expect([none.field('rating'), none.row]).toEqual([null, null]);
  });

  it('say a roll that takes its dice from the sheet takes no roll mode, and any other roll may', () => {
    holdPools(true);
    const rolls = poolRolls({ ...sheet, rating: 1, tools: [{ id: 'a', tool: 'Adze', edge: 1 }] });
    expect(rolls.field('rating')?.rollMode).toBe(false);
    expect(rolls.row?.rollMode).toBe(false);
    expect(rolls.field('aim')?.rollMode).toBe(true);
    expect(rolls.field('grit')?.rollMode).toBe(true);
    const listed = rollsOf({ ...sheet, rating: 1, aim: 1 }).groups?.flatMap((group) => group.rolls) ?? [];
    expect(listed.find((roll) => roll.label.startsWith('Rating'))?.supportsAdvantage).toBe(false);
    expect(listed.find((roll) => roll.label.startsWith('Pool: Adze'))?.supportsAdvantage).toBe(false);
    expect(listed.find((roll) => roll.label.startsWith('Aim'))?.supportsAdvantage).toBe(true);
  });

  it('roll a pool\'s zeroPool where the sheet leaves it no dice, under the roll\'s own name and with no roll mode', () => {
    holdPools(true, '2d6kl1');
    for (const [rating, expression] of [[3, '3d6kh1'], [1, '1d6kh1'], [0.9, '2d6kl1'], [0, '2d6kl1'], [-2, '2d6kl1']] as const) {
      const rolls = poolRolls({ ...sheet, rating, tools: [{ id: 'a', tool: 'Adze', edge: rating }] });
      expect([rating, rolls.field('rating')?.expression, rolls.row?.expression]).toEqual([rating, expression, expression]);
      expect([rating, rolls.field('rating')?.rollMode, rolls.row?.rollMode]).toEqual([rating, false, false]);
    }
    const empty = poolRolls({ ...sheet, rating: 0, tools: [{ id: 'a', tool: 'Adze', edge: 0 }] });
    expect([empty.field('rating')?.purpose, empty.row?.purpose]).toEqual(['Rating', 'Pool: Adze']);
    const none = poolRolls({ ...sheet, rating: undefined, tools: [{ id: 'a', tool: 'Adze' }] });
    expect([none.field('rating'), none.row]).toEqual([null, null]);
    const listed = rollsOf({ ...sheet, rating: 0, tools: [{ id: 'a', tool: 'Adze', edge: 0 }] }).groups?.flatMap((group) => group.rolls) ?? [];
    expect(listed.filter((roll) => roll.expression === '2d6kl1').map((roll) => [roll.label, roll.purpose, roll.supportsAdvantage])).toEqual([
      ['Rating (2d6kl1)', 'Rating', false], ['Pool: Adze (2d6kl1)', 'Pool: Adze', false],
    ]);
  });

  it('say a roll that counts successes takes no roll mode, its dice fixed or from the sheet, its zeroPool included', () => {
    hold(changed((definition) => {
      definition.dice = { ...definition.dice, advantage: true };
      const makings = definition.sheet.sections.find((each) => each.id === 'makings');
      if (makings?.type === 'group') {
        makings.fields.push({ id: 'rating', label: 'Rating', type: 'number', min: 0, max: 10, roll: { dice: '{rating}d6>=5', zeroPool: '1d6>=6' } });
        makings.fields.push({ id: 'aim', label: 'Aim', type: 'number', roll: { dice: '1d20 + 6d6=2,4,6x2' } });
      }
    }));
    const rolls = poolRolls({ ...sheet, rating: 3, aim: 1 });
    expect([rolls.field('rating')?.expression, rolls.field('rating')?.rollMode]).toEqual(['3d6>=5', false]);
    expect([rolls.field('aim')?.expression, rolls.field('aim')?.rollMode]).toEqual(['1d20 + 6d6=2,4,6x2', false]);
    const empty = poolRolls({ ...sheet, rating: 0, aim: 1 });
    expect([empty.field('rating')?.expression, empty.field('rating')?.rollMode]).toEqual(['1d6>=6', false]);
    const listed = rollsOf({ ...sheet, rating: 3, aim: 1 }).groups?.flatMap((group) => group.rolls) ?? [];
    expect(listed.filter((roll) => /^(Rating|Aim) /.test(roll.label)).map((roll) => [roll.label, roll.supportsAdvantage])).toEqual([
      ['Rating (3d6>=5)', false], ['Aim (1d20 + 6d6=2,4,6x2)', false],
    ]);
  });

  it('are none while the definition is not held, nor for a sheet that is no object', () => {
    holdListedSystems([exampleRow()]);
    expect(rollsOf(sheet)).toEqual({ abilities: [], skills: [], savingThrows: [], combat: [], hitDice: [] });
    hold();
    expect(getCharacterRolls(EXAMPLE_ID, [] as unknown as CharacterData).groups?.map((group) => group.title)).toEqual(['Makings', 'Trades']);
  });
});
