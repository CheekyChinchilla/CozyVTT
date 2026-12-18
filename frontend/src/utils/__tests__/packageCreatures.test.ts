import { describe, it, expect } from 'vitest';
import {
  CREATURE_HIT_POINTS_MAX, buildCreatureSheet, creatureHitPointMaximum, creatureInitiative, creatureSheetDefinition, creatureValuesAsText,
  creatureValuesWithPlace,
} from '../rules/packageCreatures';
import type { PackageSheet } from '../rules/packageSheet';
import type { PackageCreatureField, PackageCreatures, PackageCreatureSection, SystemPackage } from '../rules/packageDefinition';

/**
 * A package's creatures: a small sheet of their own, read by the same
 * formulas and initiative a character's sheet is. A creature's values are a
 * stranger's, so these hold what each reads as, and that nothing reaches an
 * object's own members by a name from them.
 *
 * The frontend's copy of this file is the same text under one line importing
 * Vitest (keepInStep.test.ts), so both copies of packageCreatures.ts answer
 * to the same tests.
 */

const FIELDS: PackageCreatureField[] = [
  { id: 'grit', label: 'Grit', type: 'number', min: 1, max: 300, integer: true, roll: { dice: '1d100', target: 'grit' } },
  { id: 'nerve', label: 'Nerve', type: 'number', min: 1, max: 300, integer: true },
  { id: 'mood', label: 'Mood', type: 'select', options: [{ id: 'calm', label: 'Calm' }, { id: 'wild', label: 'Wild' }] },
  { id: 'alias', label: 'Alias', type: 'text' },
  { id: 'tame', label: 'Tame', type: 'boolean' },
  { id: 'quick', label: 'Quickness', type: 'computed', formula: 'floor(nerve / 10)' },
];

const MAKINGS: PackageCreatureSection = { id: 'makings', type: 'group', title: 'Makings', fields: FIELDS };

const KNACKS: PackageCreatureSection = {
  id: 'knacks',
  type: 'table',
  title: 'Knacks',
  rows: 'free',
  columns: [
    { id: 'knack', label: 'Knack', type: 'text' },
    { id: 'value', label: 'Value', type: 'number', min: 0, max: 999, integer: true },
  ],
  rowRoll: { dice: '1d100', target: 'value' },
};

const CREATURES: PackageCreatures = {
  sections: [
    MAKINGS,
    KNACKS,
    {
      id: 'senses',
      type: 'table',
      title: 'Senses',
      rows: 'fixed',
      columns: [
        { id: 'sense', label: 'Sense', type: 'label' },
        { id: 'keen', label: 'Keen', type: 'boolean' },
      ],
      fixedRows: [{ id: 'smell', labels: { sense: 'Smell' } }, { id: 'sight', labels: { sense: 'Sight' } }],
    },
  ],
  hitPoints: { label: 'Stamina', max: { formula: 'floor((grit + nerve) / 10)' } },
  initiative: { kind: 'roll', expression: '1d10 + {quick}' },
  texts: [{ list: 'actions', title: 'Attacks' }],
};

function pkg(creatures: PackageCreatures | null = CREATURES): SystemPackage {
  return {
    cozyVttPackage: 1,
    id: 'test-game',
    name: 'Test Game',
    version: '1.0.0',
    licence: { name: 'CC0 1.0' },
    dice: { check: 'd100-under' },
    sheet: {
      nameField: 'name',
      sections: [{ id: 'identity', type: 'group', title: 'Identity', fields: [{ id: 'name', label: 'Name', type: 'text' }, { id: 'luck', label: 'Luck', type: 'number' }] }],
    },
    table: { initiative: { kind: 'roll', expression: '1d20' } },
    lookups: { moods: [[0, 50, 'Calm'], [51, 300, 'Wild']] },
    presets: [{ name: 'blank', label: 'Blank', data: {} }],
    ...(creatures === null ? {} : { creatures }),
  };
}

function sheetOf(definition: SystemPackage): PackageSheet {
  const result = buildCreatureSheet(definition);
  if (result === null || !result.ok) throw new Error(`refused: ${JSON.stringify(result)}`);
  return result.sheet;
}

const definition = pkg();
const sheet = sheetOf(definition);
const block = (values: unknown, gameSystem: unknown = 'test-game') => ({ gameSystem, ac: 0, speed: '', values });
const labelled = (values: unknown, gameSystem: unknown) => ({ gameSystem, ac: 0, speed: '', values });

describe('a package\'s creature as a package of its own', () => {
  it('is the creatures block\'s sections as the sheet, its initiative as the table\'s, and the package\'s lookups', () => {
    const creature = creatureSheetDefinition(definition);
    expect(creature?.sheet.sections).toBe(CREATURES.sections);
    expect(creature?.table).toEqual({ initiative: CREATURES.initiative });
    expect(creature?.lookups).toBe(definition.lookups);
    expect(creature?.id).toBe('test-game');
    // No starting sheets, no conditions and no creatures of its own.
    expect(creature).not.toHaveProperty('presets');
    expect(creature).not.toHaveProperty('creatures');
    expect(creature?.sheet.nameField).toBe('');
  });

  it('has no initiative where the creatures give none, even when the sheet does', () => {
    const { initiative: _left, ...rest } = CREATURES;
    expect(creatureSheetDefinition(pkg(rest))).not.toHaveProperty('table');
  });

  it('is none for a package without creatures', () => {
    expect(creatureSheetDefinition(pkg(null))).toBeNull();
    expect(buildCreatureSheet(pkg(null))).toBeNull();
  });
});

describe('buildCreatureSheet', () => {
  it('reads the creature\'s formulas over its values', () => {
    expect(sheet.compute({ nerve: 64 }).get('quick')).toBe(6);
    expect(sheet.rollTarget('grit', { grit: 60 })).toBe(60);
    expect(sheet.rollTarget('knacks', { knacks: [{ id: 'a', knack: 'Climb', value: 70 }] }, 'a')).toBe(70);
  });

  it('gives each issue its place in the creatures block, the maximum of the hit points among them', () => {
    const broken = pkg({
      ...CREATURES,
      sections: [MAKINGS, { ...KNACKS, rowRoll: { dice: '1d100', target: 'luck' } }],
      hitPoints: { max: { formula: 'grit +' } },
    });
    expect(buildCreatureSheet(broken)).toEqual({
      ok: false,
      issues: [
        { path: ['creatures', 'sections', 1, 'rowRoll', 'target'], reason: '"luck" names no part of the sheet.' },
        { path: ['creatures', 'hitPoints', 'max', 'formula'], reason: 'A number, a name, a function or an opening bracket belongs here, at character 7.' },
      ],
    });
  });

  it('names the numbers that go back after a roll each roll reads, through a computed field or a computed column, with the value each goes back to', () => {
    const extra: PackageCreatureField = { id: 'extra', label: 'Extra dice', type: 'number', min: 0, max: 3, integer: true, default: 0, afterRoll: 'reset' };
    const help: PackageCreatureField = { id: 'help', label: 'Help', type: 'number', min: 0, max: 2, integer: true, afterRoll: 'reset' };
    const resetting = sheetOf(pkg({
      ...CREATURES,
      sections: [
        { ...MAKINGS, fields: [...FIELDS, extra, help, { id: 'pool', label: 'Pool', type: 'computed', formula: 'nerve + extra', roll: { dice: '{pool}d6kh1' } }] },
        { ...KNACKS, columns: [...KNACKS.columns, { id: 'dice', label: 'Dice', type: 'computed', formula: 'value + help' }], rowRoll: { dice: '{dice}d6' } },
      ],
    }));
    expect(resetting.resets('pool')).toEqual([{ field: 'extra', value: 0 }]);
    expect(resetting.resets('knacks')).toEqual([{ field: 'help', value: 0 }]);
    expect(resetting.resets('grit')).toEqual([]);
    // A stat block that holds none reads the value it goes back to.
    expect(resetting.placeholder('pool', { nerve: 2 })).toBe(2);
    expect(resetting.placeholder('pool', { nerve: 2, extra: 3 })).toBe(5);
  });

  it('reads such a number a stat block holds none of as the value it goes back to, in the initiative and the hit points', () => {
    const edge: PackageCreatureField = { id: 'edge', label: 'Edge', type: 'number', min: 0, max: 9, integer: true, default: 3, afterRoll: 'reset' };
    const reading = pkg({
      ...CREATURES,
      sections: [{ ...MAKINGS, fields: [...FIELDS, edge] }, ...CREATURES.sections.slice(1)],
      hitPoints: { label: 'Stamina', max: { formula: 'grit + edge' } },
      initiative: { kind: 'roll', expression: '1d10 + {edge}' },
    });
    const built = sheetOf(reading);
    expect(creatureHitPointMaximum(reading, built, { grit: 10 })).toBe(13);
    expect(creatureHitPointMaximum(reading, built, { grit: 10, edge: null })).toBe(13);
    expect(creatureHitPointMaximum(reading, built, { grit: 10, edge: 1 })).toBe(11);
    expect(creatureInitiative(reading, built)(block({ grit: 10 }))).toMatchObject({ kind: 'roll', expression: '1d10 + 3' });
  });

  it('names no part a package can name by its hit points', () => {
    const naming = pkg({ ...CREATURES, sections: [{ ...MAKINGS, fields: [...FIELDS, { id: 'hp', label: 'HP', type: 'computed', formula: 'hit_points.maximum' }] }] });
    expect(buildCreatureSheet(naming)).toMatchObject({ ok: false, issues: [{ reason: '"hit_points.maximum" names no part of a resource.' }] });
  });
});

describe('creatureInitiative', () => {
  const initiative = creatureInitiative(definition, sheet);

  it('rolls the creatures\' initiative with the stat block\'s values in its placeholders', () => {
    expect(initiative(block({ nerve: 64 }))).toEqual({ kind: 'roll', expression: '1d10 + 6', label: '1d10 + 6' });
  });

  it('settles nothing where a placeholder has no number: a value out of its bounds, or none', () => {
    expect(initiative(block({ nerve: 400 }))).toBeNull();
    expect(initiative(block(undefined))).toBeNull();
    expect(initiative(block({}))).toBeNull();
  });

  it('settles nothing for a stat block that names another system, or none', () => {
    for (const other of ['FIFTH_EDITION', 'another-game', undefined, null]) expect(initiative(labelled({ nerve: 64 }, other))).toBeNull();
    for (const odd of [null, undefined, 7, 'block', []]) expect(initiative(odd)).toBeNull();
  });

  it('reads a stat block\'s own keys alone', () => {
    const inherited = Object.create({ gameSystem: 'test-game', values: { nerve: 64 } }) as object;
    expect(initiative(inherited)).toBeNull();
  });

  it('settles a field\'s value, and nothing for a package with no rule or no creatures', () => {
    const byField = pkg({ ...CREATURES, initiative: { kind: 'field', field: 'nerve' } });
    expect(creatureInitiative(byField, sheetOf(byField))(block({ nerve: 64 }))).toEqual({ kind: 'fixed', value: 64, label: 'Nerve 64' });
    const { initiative: _left, ...rest } = CREATURES;
    const none = pkg(rest);
    expect(creatureInitiative(none, sheetOf(none))(block({ nerve: 64 }))).toBeNull();
    expect(creatureInitiative(pkg(null), null)(block({ nerve: 64 }))).toBeNull();
  });
});

describe('creatureHitPointMaximum', () => {
  it('is what the package\'s formula comes to over the values', () => {
    expect(creatureHitPointMaximum(definition, sheet, { grit: 60, nerve: 45 })).toBe(10);
  });

  it('is the number the package fixes', () => {
    const fixed = pkg({ ...CREATURES, hitPoints: { max: 12 } });
    expect(creatureHitPointMaximum(fixed, sheetOf(fixed), {})).toBe(12);
  });

  it('is none where the package gives none, and where the values give no answer from 1 up to what a stat block holds', () => {
    const typed = pkg({ ...CREATURES, hitPoints: { label: 'Stamina' } });
    expect(creatureHitPointMaximum(typed, sheetOf(typed), { grit: 60 })).toBeNull();
    expect(creatureHitPointMaximum(definition, sheet, {})).toBeNull();
    expect(creatureHitPointMaximum(definition, sheet, { grit: 5, nerve: 4 })).toBeNull();
    expect(creatureHitPointMaximum(definition, sheet, 'values')).toBeNull();
    const large = pkg({ ...CREATURES, hitPoints: { max: { formula: 'grit * 1000' } } });
    expect(creatureHitPointMaximum(large, sheetOf(large), { grit: 99 })).toBe(99_000);
    expect(creatureHitPointMaximum(large, sheetOf(large), { grit: 100 })).toBeNull();
    expect(CREATURE_HIT_POINTS_MAX).toBe(99_999);
  });
});

describe('creatureValuesAsText', () => {
  it('writes each value under its label, a choice by its option\'s label and a table a row to a line', () => {
    const values = {
      grit: 60,
      nerve: 45,
      mood: 'wild',
      alias: 'The Grey',
      tame: false,
      quick: 4,
      knacks: [{ id: 'a', knack: 'Climb', value: 70 }, { id: 'b' }, { id: 'c', value: 20 }],
      senses: { smell: { keen: true }, sight: {} },
    };
    expect(creatureValuesAsText(definition, block(values))).toBe([
      'Grit: 60',
      'Nerve: 45',
      'Mood: Wild',
      'Alias: The Grey',
      'Tame: No',
      'Knacks: Knack Climb, Value 70',
      'Knacks: Value 20',
      'Senses, Smell: Keen Yes',
    ].join('\n'));
  });

  it('leaves out what no part stores, a choice there is none of, and what is of the wrong kind', () => {
    const values = { grit: '60', mood: 'sleepy', alias: '', tame: 'yes', heft: 4, knacks: 'Climb', senses: { taste: { keen: true } } };
    expect(creatureValuesAsText(definition, block(values))).toBe('');
  });

  it('reads the values\' own keys alone', () => {
    const values = JSON.parse('{"__proto__": {"grit": 60}, "nerve": 45}') as unknown;
    expect(creatureValuesAsText(definition, block(values))).toBe('Nerve: 45');
    expect(creatureValuesAsText(definition, Object.create({ values: { grit: 60 } }) as object)).toBe('');
  });

  it('is empty with no values and for a package without creatures', () => {
    expect(creatureValuesAsText(definition, block(undefined))).toBe('');
    expect(creatureValuesAsText(pkg(null), block({ grit: 60 }))).toBe('');
    expect(creatureValuesAsText(definition, null)).toBe('');
  });
});

describe('creatureValuesWithPlace', () => {
  it('keeps every value a part stores, a computed field\'s included, and says nothing was taken out', () => {
    const values = { grit: 60, mood: 'wild', quick: 9, knacks: [{ id: 'a', knack: 'Climb', value: 70 }], senses: { smell: { keen: true } } };
    expect(creatureValuesWithPlace(definition, values)).toEqual({ kept: values, dropped: false });
  });

  it('takes out a key with no part, a cell of a column the table does not store, and a row it does not fix', () => {
    const values = {
      grit: 60,
      gone: 5,
      knacks: [{ id: 'a', knack: 'Climb', value: 70, depth: 3 }, 'not a row'],
      senses: { smell: { keen: true, sense: 'Smell' }, taste: { keen: false } },
    };
    expect(creatureValuesWithPlace(definition, values)).toEqual({
      kept: { grit: 60, knacks: [{ id: 'a', knack: 'Climb', value: 70 }, 'not a row'], senses: { smell: { keen: true } } },
      dropped: true,
    });
  });

  // A save holding one was not drawn on another version: the values schema drops the cell with no word, and the save goes on.
  it('keeps a cell sent for a worked-out column, as a computed field\'s value, and says nothing was taken out', () => {
    const worked = pkg({ ...CREATURES, sections: [MAKINGS, { ...KNACKS, columns: [...KNACKS.columns, { id: 'power', label: 'Power', type: 'computed', formula: 'value + grit' }] }] });
    const values = { grit: 60, knacks: [{ id: 'a', knack: 'Climb', value: 70, power: 999 }] };
    expect(creatureValuesWithPlace(worked, values)).toEqual({ kept: values, dropped: false });
    expect(creatureValuesAsText(worked, block(values))).toBe('Grit: 60\nKnacks: Knack Climb, Value 70');
  });

  it('keeps nothing for a package without creatures', () => {
    expect(creatureValuesWithPlace(pkg(null), { grit: 60 })).toEqual({ kept: {}, dropped: true });
    expect(creatureValuesWithPlace(pkg(null), {})).toEqual({ kept: {}, dropped: false });
  });
});
