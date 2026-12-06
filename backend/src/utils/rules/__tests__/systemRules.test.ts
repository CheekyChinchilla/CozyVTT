/**
 * What the files both projects hold answer for each game system, for no
 * system, and for a value that is not a system: initiative
 * (rules/initiative.ts), temporary hit points (rules/hitPoints.ts), where a
 * sheet keeps hit points (characterHp.ts) and the bounds on a stat block's
 * numbers (validators/statBlockLimits.ts). Each asks rules/systemRules.ts.
 */

import { systemRules } from '../systemRules';
import { resolveCharacterInitiative, resolveStatBlockInitiative } from '../initiative';
import { grantTemporaryHitPoints } from '../hitPoints';
import { extractCharacterHp } from '../../characterHp';
import { statBlockNumberBounds } from '../../../validators/statBlockLimits';
import { LEGACY_GAME_SYSTEMS } from '../../../legacy/gameSystemAliases';
import { RETIRED_GAME_SYSTEM } from '../../../__tests__/helpers/retiredGameSystem';
import type * as InitiativeRules from '../initiative';
import type * as SystemRulesFile from '../systemRules';

/** No system, and values that are not one: the retired one, an invented one, names every object has. */
const NOT_A_SYSTEM: [string, string | null | undefined][] = [
  ['null', null],
  ['undefined', undefined],
  ['an empty string', ''],
  ['a system CozyVTT no longer supports', RETIRED_GAME_SYSTEM],
  ['a system it never had', 'SOMETHING_ELSE'],
  ['a system in lower case', 'fifth_edition'],
  ['constructor', 'constructor'],
  ['toString', 'toString'],
  ['__proto__', '__proto__'],
];

/** The value each system had before 1.7.0, by its value now. */
const oldValueOf = (system: string): string => {
  const old = Object.keys(LEGACY_GAME_SYSTEMS).find((key) => LEGACY_GAME_SYSTEMS[key] === system);
  if (old === undefined) throw new Error(`no old value for ${system}`);
  return old;
};

// Dexterity 16 is +3, and the box in the sheet's header adds 2.
const fifthEditionSheet = { stats: { dexterity: { score: 16, modifier: 3 } }, initiativeBonus: 2 };

// Level 1, trained in Perception (+3) with Wisdom +3; trained in Stealth with Dexterity +1.
const fantasyD20Sheet = {
  level: 1,
  attributes: { wisdom: { modifier: 3 }, dexterity: { modifier: 1 } },
  initiative: { usedStat: 'perception', bonus: 0 },
  perception: { proficiencyRank: 'trained', itemBonus: 0, bonus: 0, senses: [] },
  skills: { stealth: { attribute: 'dexterity', proficiencyRank: 'trained', armorPenalty: 0, itemBonus: 0, bonus: 0 } },
};

const horrorD100Sheet = { characteristics: { STR: 50, CON: 50, SIZ: 50, INT: 50, POW: 50, DEX: 65, CHA: 50 } };

const SHEETS = [fifthEditionSheet, fantasyD20Sheet, horrorD100Sheet];

describe('a character\'s initiative, by game system', () => {
  it('is a d20 plus the Dexterity modifier and the other bonus in 5E', () => {
    expect(resolveCharacterInitiative('FIFTH_EDITION', fifthEditionSheet)).toEqual({ kind: 'roll', expression: '1d20+5', label: '1d20+5' });
  });

  it('is two d20s keeping the higher in 5E when the sheet gives advantage', () => {
    expect(resolveCharacterInitiative('FIFTH_EDITION', { ...fifthEditionSheet, initiativeAdvantage: true }))
      .toEqual({ kind: 'roll', expression: '2d20kh1+5', label: '2d20kh1+5' });
  });

  it('is one d20 in 5E when something on the sheet cancels the advantage', () => {
    expect(resolveCharacterInitiative('FIFTH_EDITION', { ...fifthEditionSheet, initiativeAdvantage: true, exhaustionLevel: 1 }))
      .toEqual({ kind: 'roll', expression: '1d20+5', label: '1d20+5' });
  });

  it('is a d20 plus Perception, or the skill the sheet names, in Fantasy d20', () => {
    expect(resolveCharacterInitiative('FANTASY_D20', fantasyD20Sheet)).toEqual({ kind: 'roll', expression: '1d20+6', label: '1d20+6' });
    expect(resolveCharacterInitiative('FANTASY_D20', { ...fantasyD20Sheet, initiative: { usedStat: 'stealth' } }))
      .toEqual({ kind: 'roll', expression: '1d20+4', label: '1d20+4' });
  });

  it('gives a Fantasy d20 sheet no advantage, whatever it holds', () => {
    expect(resolveCharacterInitiative('FANTASY_D20', { ...fantasyD20Sheet, initiativeAdvantage: true }))
      .toEqual({ kind: 'roll', expression: '1d20+6', label: '1d20+6' });
  });

  it('is the character\'s DEX in Horror d100, with nothing rolled', () => {
    expect(resolveCharacterInitiative('HORROR_D100', horrorD100Sheet)).toEqual({ kind: 'fixed', value: 65, label: 'DEX 65' });
    expect(resolveCharacterInitiative('HORROR_D100', {})).toEqual({ kind: 'fixed', value: 0, label: 'DEX 0' });
  });

  it('reads a sheet by the system asked for, not by its shape', () => {
    expect(resolveCharacterInitiative('FIFTH_EDITION', horrorD100Sheet)).toEqual({ kind: 'roll', expression: '1d20+0', label: '1d20+0' });
    expect(resolveCharacterInitiative('FANTASY_D20', {})).toEqual({ kind: 'roll', expression: '1d20+0', label: '1d20+0' });
    expect(resolveCharacterInitiative('HORROR_D100', fifthEditionSheet)).toEqual({ kind: 'fixed', value: 0, label: 'DEX 0' });
  });

  it.each(NOT_A_SYSTEM)('is null for %s', (_label, system) => {
    for (const sheet of SHEETS) expect(resolveCharacterInitiative(system, sheet)).toBeNull();
    expect(resolveCharacterInitiative(system, null)).toBeNull();
  });

  it('is null for a value a system had before 1.7.0, which is read as its new one before it is asked', () => {
    expect(resolveCharacterInitiative(oldValueOf('FIFTH_EDITION'), fifthEditionSheet)).toBeNull();
    expect(resolveCharacterInitiative(oldValueOf('HORROR_D100'), horrorD100Sheet)).toBeNull();
  });

  it.each(['FIFTH_EDITION', 'FANTASY_D20', 'HORROR_D100'])('is null in %s with no sheet', (system) => {
    for (const nothing of [null, undefined, 0, '', false]) {
      expect(resolveCharacterInitiative(system, nothing)).toBeNull();
      expect(systemRules(system).characterInitiative(nothing)).toBeNull();
    }
  });

  it('is what the rules of the system answer', () => {
    expect(systemRules('FIFTH_EDITION').characterInitiative(fifthEditionSheet)).toEqual({ kind: 'roll', expression: '1d20+5', label: '1d20+5' });
    expect(systemRules('FANTASY_D20').characterInitiative(fantasyD20Sheet)).toEqual({ kind: 'roll', expression: '1d20+6', label: '1d20+6' });
    expect(systemRules('HORROR_D100').characterInitiative(horrorD100Sheet)).toEqual({ kind: 'fixed', value: 65, label: 'DEX 65' });
    expect(systemRules(null).characterInitiative(fifthEditionSheet)).toBeNull();
  });
});

describe('a creature\'s initiative, by game system', () => {
  const creature = { abilities: { str: 10, dex: 14, con: 10, int: 10, wis: 10, cha: 10 } };

  it('is a d20 plus the Dexterity modifier in 5E', () => {
    expect(resolveStatBlockInitiative('FIFTH_EDITION', creature)).toEqual({ kind: 'roll', expression: '1d20+2', label: '1d20+2' });
    expect(resolveStatBlockInitiative('FIFTH_EDITION', { abilities: { dex: 7 } })).toEqual({ kind: 'roll', expression: '1d20-2', label: '1d20-2' });
    expect(systemRules('FIFTH_EDITION').statBlockInitiative(creature)).toEqual({ kind: 'roll', expression: '1d20+2', label: '1d20+2' });
  });

  it.each([
    ['5E', 'FIFTH_EDITION'],
    ['5E by its value before 1.7.0', oldValueOf('FIFTH_EDITION')],
    ['no system', ''],
    ['no system, as null', null],
    ['something that is not text', 5],
  ])('reads a 5E campaign\'s stat block labelled with %s', (_label, gameSystem) => {
    expect(resolveStatBlockInitiative('FIFTH_EDITION', { ...creature, gameSystem })).toEqual({ kind: 'roll', expression: '1d20+2', label: '1d20+2' });
  });

  it.each([
    ['Fantasy d20', 'FANTASY_D20'],
    ['Horror d100', 'HORROR_D100'],
    ['Horror d100 by its value before 1.7.0', oldValueOf('HORROR_D100')],
    ['a system CozyVTT no longer supports', RETIRED_GAME_SYSTEM],
    ['a system it never had', 'SOMETHING_ELSE'],
    ['5E in lower case', 'fifth_edition'],
  ])('is null in a 5E campaign for a stat block labelled with %s', (_label, gameSystem) => {
    expect(resolveStatBlockInitiative('FIFTH_EDITION', { ...creature, gameSystem })).toBeNull();
  });

  it.each([
    ['no stat block', null],
    ['no stat block, as undefined', undefined],
    ['a stat block that is not an object', 'creature'],
    ['no scores', {}],
    ['scores that are not an object', { abilities: 14 }],
    ['no Dexterity', { abilities: { str: 10 } }],
    ['a Dexterity that is not a number', { abilities: { dex: '14' } }],
  ])('is null in 5E for %s', (_label, statBlock) => {
    expect(resolveStatBlockInitiative('FIFTH_EDITION', statBlock)).toBeNull();
  });

  it('is null in Fantasy d20, whatever the stat block is labelled with', () => {
    for (const block of [creature, { ...creature, gameSystem: 'FANTASY_D20' }, { ...creature, gameSystem: 'FIFTH_EDITION' }, null]) {
      expect(resolveStatBlockInitiative('FANTASY_D20', block)).toBeNull();
      expect(systemRules('FANTASY_D20').statBlockInitiative(block)).toBeNull();
    }
  });

  // DEX is kept in Dexterity's slot, and a creature takes it as a character does: no dice.
  const scoresWithDex = (dex: number) => ({ str: 50, dex, con: 50, int: 50, wis: 50, cha: 50 });
  const horrorD100Creature = { gameSystem: 'HORROR_D100', abilities: { str: 60, dex: 70, con: 50, int: 40, wis: 55, cha: 30 } };

  it('is the DEX of a Horror d100 stat block in Horror d100, with nothing rolled', () => {
    const placed = { kind: 'fixed', value: 70, label: 'DEX 70' };
    expect(resolveStatBlockInitiative('HORROR_D100', horrorD100Creature)).toEqual(placed);
    expect(systemRules('HORROR_D100').statBlockInitiative(horrorD100Creature)).toEqual(placed);
    expect(resolveStatBlockInitiative('HORROR_D100', { ...horrorD100Creature, gameSystem: oldValueOf('HORROR_D100') })).toEqual(placed);
    expect(resolveStatBlockInitiative('HORROR_D100', { gameSystem: 'HORROR_D100', abilities: { dex: 0 } })).toEqual({ kind: 'fixed', value: 0, label: 'DEX 0' });
  });

  // A stat block that names no system was made in its own campaign.
  it.each([
    ['no system', { abilities: scoresWithDex(14) }],
    ['no system, as an empty label', { abilities: scoresWithDex(14), gameSystem: '' }],
    ['no system, as null', { abilities: scoresWithDex(14), gameSystem: null }],
    ['something that is not text', { abilities: scoresWithDex(14), gameSystem: 5 }],
  ])('is the DEX of a Horror d100 campaign\'s stat block labelled with %s, read as the campaign\'s', (_label, block) => {
    expect(resolveStatBlockInitiative('HORROR_D100', block)).toEqual({ kind: 'fixed', value: 14, label: 'DEX 14' });
    expect(systemRules('HORROR_D100').statBlockInitiative(block)).toEqual({ kind: 'fixed', value: 14, label: 'DEX 14' });
  });

  it.each([
    ['5E', { ...creature, gameSystem: 'FIFTH_EDITION' }],
    ['Fantasy d20', { ...creature, gameSystem: 'FANTASY_D20' }],
    ['5E by its value before 1.7.0', { ...creature, gameSystem: oldValueOf('FIFTH_EDITION') }],
    ['Horror d100 in lower case', { ...creature, gameSystem: 'horror_d100' }],
  ])('is null in Horror d100 for a stat block labelled with %s, whose scores are on another scale', (_label, block) => {
    expect(resolveStatBlockInitiative('HORROR_D100', block)).toBeNull();
    expect(systemRules('HORROR_D100').statBlockInitiative(block)).toBeNull();
  });

  it.each([
    ['no stat block', null],
    ['no stat block, as undefined', undefined],
    ['a stat block that is not an object', 'creature'],
    ['no scores', { gameSystem: 'HORROR_D100' }],
    ['scores that are not an object', { gameSystem: 'HORROR_D100', abilities: 70 }],
    ['no DEX', { gameSystem: 'HORROR_D100', abilities: { str: 60 } }],
    ['a DEX that is not a number', { gameSystem: 'HORROR_D100', abilities: { dex: '70' } }],
    ['a DEX that is not finite', { gameSystem: 'HORROR_D100', abilities: { dex: Number.POSITIVE_INFINITY } }],
    ['a DEX that is no number at all', { gameSystem: 'HORROR_D100', abilities: { dex: Number.NaN } }],
  ])('is null in Horror d100 for %s', (_label, statBlock) => {
    expect(resolveStatBlockInitiative('HORROR_D100', statBlock)).toBeNull();
  });

  it('is null for a Horror d100 stat block in any other campaign', () => {
    for (const system of ['FIFTH_EDITION', 'FANTASY_D20', null, 'SOMETHING_ELSE']) {
      expect(resolveStatBlockInitiative(system, horrorD100Creature)).toBeNull();
    }
  });

  it.each(NOT_A_SYSTEM)('is null for %s', (_label, system) => {
    for (const block of [creature, { ...creature, gameSystem: 'FIFTH_EDITION' }, { ...creature, gameSystem: system }, null]) {
      expect(resolveStatBlockInitiative(system, block)).toBeNull();
    }
  });

  it('is null for the value 5E had before 1.7.0, which is read as its new one before it is asked', () => {
    expect(resolveStatBlockInitiative(oldValueOf('FIFTH_EDITION'), creature)).toBeNull();
  });
});

describe('temporary hit points granted, by game system', () => {
  it.each(['FIFTH_EDITION', 'FANTASY_D20'])('are kept or taken in %s', (system) => {
    expect(grantTemporaryHitPoints(10, 12, systemRules(system))).toEqual({ keep: 10, take: 12 });
    expect(grantTemporaryHitPoints(0, 12, systemRules(system))).toEqual({ keep: null, take: 12 });
    expect(grantTemporaryHitPoints(12, 12, systemRules(system))).toEqual({ keep: null, take: 12 });
    expect(grantTemporaryHitPoints(-3, 5, systemRules(system))).toEqual({ keep: null, take: 5 });
    expect(systemRules(system).hitPoints).toEqual({ field: 'hp', temporary: true, stopsAtZero: true });
  });

  it('are refused in Horror d100, whose hit points also go below 0', () => {
    expect(grantTemporaryHitPoints(0, 5, systemRules('HORROR_D100'))).toBeNull();
    expect(grantTemporaryHitPoints(10, 12, systemRules('HORROR_D100'))).toBeNull();
    expect(systemRules('HORROR_D100').hitPoints).toEqual({ field: 'hitPoints', temporary: false, stopsAtZero: false });
  });

  it.each(NOT_A_SYSTEM)('are refused for %s', (_label, system) => {
    expect(grantTemporaryHitPoints(0, 5, systemRules(system))).toBeNull();
    expect(grantTemporaryHitPoints(10, 12, systemRules(system))).toBeNull();
    expect(systemRules(system).hitPoints).toBeNull();
  });

  it('are refused for a value a system had before 1.7.0', () => {
    expect(grantTemporaryHitPoints(0, 5, systemRules(oldValueOf('FIFTH_EDITION')))).toBeNull();
  });
});

describe('the hit points a sheet holds, by game system', () => {
  // A sheet holding both blocks shows which one each system reads.
  const sheet = {
    hp: { maximum: 27, current: 11, temporary: 4 },
    hitPoints: { maximum: 12, current: -2, temporary: 3 },
  };

  it.each(['FIFTH_EDITION', 'FANTASY_D20'])('are read from hp in %s, temporary ones with them', (system) => {
    expect(extractCharacterHp(systemRules(system), sheet)).toEqual({ current: 11, max: 27, temp: 4 });
    expect(extractCharacterHp(systemRules(system), { hitPoints: sheet.hitPoints })).toBeNull();
  });

  it('are read from hitPoints in Horror d100, below 0 as they are and with no temporary ones', () => {
    expect(extractCharacterHp(systemRules('HORROR_D100'), sheet)).toEqual({ current: -2, max: 12, temp: 0 });
    expect(extractCharacterHp(systemRules('HORROR_D100'), { hp: sheet.hp })).toBeNull();
  });

  it.each(NOT_A_SYSTEM.filter(([, system]) => system !== undefined))('are null for %s', (_label, system) => {
    expect(extractCharacterHp(systemRules(system ?? null), sheet)).toBeNull();
  });

  it('are null for a value a system had before 1.7.0', () => {
    expect(extractCharacterHp(systemRules(oldValueOf('FIFTH_EDITION')), sheet)).toBeNull();
    expect(extractCharacterHp(systemRules(oldValueOf('HORROR_D100')), sheet)).toBeNull();
  });

  it.each(['FIFTH_EDITION', 'FANTASY_D20', 'HORROR_D100'])('are null in %s with no sheet', (system) => {
    expect(extractCharacterHp(systemRules(system), null)).toBeNull();
    expect(extractCharacterHp(systemRules(system), undefined)).toBeNull();
  });
});

describe('the most hit points a sheet says its character has, by game system', () => {
  // A sheet holding both blocks shows which one each system reads.
  const sheet = {
    hp: { maximum: 27, current: 11, temporary: 4 },
    hitPoints: { maximum: 12, current: -2, temporary: 3 },
  };

  it.each(['FIFTH_EDITION', 'FANTASY_D20'])('is the maximum of hp in %s', (system) => {
    expect(systemRules(system).hitPointMaximum(sheet)).toBe(27);
    expect(systemRules(system).hitPointMaximum({ hitPoints: sheet.hitPoints })).toBeNull();
  });

  it('is the maximum of hitPoints in Horror d100', () => {
    expect(systemRules('HORROR_D100').hitPointMaximum(sheet)).toBe(12);
    expect(systemRules('HORROR_D100').hitPointMaximum({ hp: sheet.hp })).toBeNull();
  });

  it.each(['FIFTH_EDITION', 'FANTASY_D20', 'HORROR_D100'])('is the number as %s stores it, and null where the sheet gives none', (system) => {
    const field = systemRules(system).hitPoints?.field ?? '';
    const maximum = (block: unknown) => systemRules(system).hitPointMaximum({ [field]: block });
    expect(maximum({ maximum: 0 })).toBe(0);
    expect(maximum({ maximum: 7.5 })).toBe(7.5);
    for (const block of [{}, { maximum: '27' }, { maximum: null }, { maximum: NaN }, { maximum: Infinity }, { current: 5 }, null, 27, 'hp', [27]]) {
      expect(maximum(block)).toBeNull();
    }
    for (const data of [null, undefined, 27, 'sheet', [], [sheet]]) expect(systemRules(system).hitPointMaximum(data)).toBeNull();
    // A value a sheet's object inherits is not the sheet's.
    expect(systemRules(system).hitPointMaximum(Object.create(sheet))).toBeNull();
    expect(maximum(Object.create({ maximum: 27 }))).toBeNull();
  });

  it.each(NOT_A_SYSTEM)('is null for %s', (_label, system) => {
    expect(systemRules(system).hitPointMaximum(sheet)).toBeNull();
  });

  it('agrees with the hit points read off the sheet wherever those are read', () => {
    for (const system of ['FIFTH_EDITION', 'FANTASY_D20', 'HORROR_D100']) {
      expect(systemRules(system).hitPointMaximum(sheet)).toBe(extractCharacterHp(systemRules(system), sheet)?.max);
    }
  });
});

describe('the bounds on a stat block\'s numbers, by game system', () => {
  const standard = { minScore: 0, maxScore: 30, minSkill: -50, maxSkill: 50 };

  it.each(['FIFTH_EDITION', 'FANTASY_D20'])('are 5E\'s scores and the shared skill bound in %s', (system) => {
    expect(statBlockNumberBounds(system)).toEqual(standard);
    expect(systemRules(system).statBlockScale).toBe('standard');
  });

  it('are three digits for a Horror d100 creature\'s characteristics and skills', () => {
    expect(statBlockNumberBounds('HORROR_D100')).toEqual({ minScore: 0, maxScore: 999, minSkill: -50, maxSkill: 999 });
    expect(systemRules('HORROR_D100').statBlockScale).toBe('percentile');
  });

  it.each(NOT_A_SYSTEM)('are the standard ones for %s', (_label, system) => {
    expect(statBlockNumberBounds(system)).toEqual(standard);
  });

  it('are the standard ones for the value Horror d100 had before 1.7.0', () => {
    expect(statBlockNumberBounds(oldValueOf('HORROR_D100'))).toEqual(standard);
  });
});

describe('rules/initiative.ts and rules/systemRules.ts, which import each other', () => {
  const sheet = { stats: { dexterity: { score: 16 } } };
  const roll = { kind: 'roll', expression: '1d20+3', label: '1d20+3' };
  const loadInitiative = () => require('../initiative') as typeof InitiativeRules;
  const loadSystemRules = () => require('../systemRules') as typeof SystemRulesFile;

  it('answer when the initiative rules are loaded first', () => {
    jest.isolateModules(() => {
      const initiative = loadInitiative();
      const rules = loadSystemRules();
      expect(initiative.resolveCharacterInitiative('FIFTH_EDITION', sheet)).toEqual(roll);
      expect(rules.systemRules('FIFTH_EDITION').characterInitiative(sheet)).toEqual(roll);
    });
  });

  it('answer when the systems\' rules are loaded first', () => {
    jest.isolateModules(() => {
      const rules = loadSystemRules();
      const initiative = loadInitiative();
      expect(rules.systemRules('FIFTH_EDITION').characterInitiative(sheet)).toEqual(roll);
      expect(initiative.resolveCharacterInitiative('FIFTH_EDITION', sheet)).toEqual(roll);
    });
  });
});
