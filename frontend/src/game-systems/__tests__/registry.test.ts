/**
 * The game system registry: one entry for each system and one for no
 * system, with the answers the page shows and plays by, and the rolls of
 * each system's sheet beside it.
 */
import type { NpcStatBlock } from '@/types';
import { describe, it, expect, expectTypeOf, vi } from 'vitest';
import type { CharacterData } from '@/types';
import { GameSystem } from '@/types/gameSystem';
import { FIFTH_EDITION_CONDITIONS, FIFTH_EDITION_EFFECTS } from '@/utils/conditions';
import { clearInstalledSystems, holdListedSystems } from '../installedSystems';
import { BUILT_IN_ROWS, exampleRow } from '@/test/examplePackage';
import { NO_SYSTEM, GAME_CONTENT_NOTICES, SRD_CREATURES_SYSTEM, builtInEntries, isKnownSystem, perSystem, systemEntry } from '../registry';

const IDS = ['FIFTH_EDITION', 'FANTASY_D20', 'HORROR_D100'];
const NOT_SYSTEMS = [null, undefined, '', 'SOMETHING_ELSE', 'constructor', 'toString', '__proto__', 'fifth_edition'];

describe('the registry', () => {
  it('has an entry for each game system, in the order they are listed', () => {
    expect(builtInEntries().map((entry) => entry.id)).toEqual(Object.values(GameSystem));
    expect(builtInEntries().map((entry) => entry.id)).toEqual(IDS);
    for (const id of IDS) expect(systemEntry(id).id).toBe(id);
  });

  it('answers as no system for none, and for a value that is no system it knows', () => {
    for (const value of NOT_SYSTEMS) expect(systemEntry(value)).toBe(NO_SYSTEM);
    expect(NO_SYSTEM.id).toBeNull();
  });

  it('knows the three systems and nothing else', () => {
    expect(IDS.map(isKnownSystem)).toEqual([true, true, true]);
    expect([...NOT_SYSTEMS, 3, {}, ['FIFTH_EDITION']].map(isKnownSystem)).toEqual([...NOT_SYSTEMS, 3, {}, []].map(() => false));
  });

  // A package id the page does not hold yet is a string all the same, so the
  // answer says nothing of a value's type when it is no.
  it('leaves a value it does not know as the type it was', () => {
    const ids: (string | null)[] = ['not-installed', null];
    for (const id of ids) {
      if (!isKnownSystem(id)) expectTypeOf(id).toEqualTypeOf<string | null>();
      expect(isKnownSystem(id)).toBe(false);
    }
  });

  it('gives one answer for each system, keyed by the system in order', () => {
    expect(Object.entries(perSystem((entry) => entry.shortLabel))).toEqual([
      ['FIFTH_EDITION', '5E'],
      ['FANTASY_D20', 'ORC d20'],
      ['HORROR_D100', 'd100'],
    ]);
  });
});

describe('each entry', () => {
  it('names its system, in full and in short', () => {
    expect(builtInEntries().map((entry) => entry.label)).toEqual(['5E (SRD 5.1)', 'Fantasy d20 (ORC)', 'Horror d100']);
    expect(builtInEntries().map((entry) => entry.shortLabel)).toEqual(['5E', 'ORC d20', 'd100']);
    expect(systemEntry(null).label).toBe('Flexible');
    expect(NO_SYSTEM.shortLabel).toBe('Flexible');
  });

  it('describes its system and tints its badge; no system has neither', () => {
    expect(builtInEntries().map((entry) => entry.description)).toEqual([
      'Heroic fantasy with classes, levels and a d20. Compatible with fifth edition.',
      'Tactical fantasy with three actions a turn, proficiency ranks and four degrees of success.',
      'Investigative horror on percentile dice, with Sanity and Luck.',
    ]);
    expect(builtInEntries().map((entry) => entry.tint)).toEqual([
      { bg: 'bg-danger/10', text: 'text-danger-ink', border: 'border-danger/30' },
      { bg: 'bg-info/10', text: 'text-info-ink', border: 'border-info/30' },
      { bg: 'bg-success/10', text: 'text-success-ink', border: 'border-success/30' },
    ]);
    expect(NO_SYSTEM.description).toBeNull();
    expect(NO_SYSTEM.tint).toBeNull();
  });

  it('carries the credits of its rules; no system has none', () => {
    expect(builtInEntries().map((entry) => entry.notice.length)).toEqual([3, 4, 4]);
    expect(NO_SYSTEM.notice).toBeNull();
    expect(GAME_CONTENT_NOTICES.map((notice) => notice.system)).toEqual(['5E (SRD 5.1)', 'Fantasy d20 (ORC)', 'Horror d100']);
    expect(GAME_CONTENT_NOTICES.map((notice) => notice.lines)).toEqual(builtInEntries().map((entry) => entry.notice));
    expect(GAME_CONTENT_NOTICES[0].lines[0]).toMatch(/^This work includes material taken from the System Reference Document 5\.1/);
    expect(GAME_CONTENT_NOTICES[1].lines[1]).toBe('This product is based on the following Licensed Material:');
    expect(GAME_CONTENT_NOTICES[2].lines[3]).toBe("CozyVTT's Horror d100 sheet follows this document's rules for a character, in CozyVTT's own words.");
  });

  // An installed package's notice is its own, shown apart in About CozyVTT;
  // these are CozyVTT's credits, which the backend holds to its notices file.
  it('lists the credits of the built-in systems alone, with a package installed', () => {
    holdListedSystems([...BUILT_IN_ROWS, exampleRow()]);
    try {
      expect(GAME_CONTENT_NOTICES.map((notice) => notice.system)).toEqual(['5E (SRD 5.1)', 'Fantasy d20 (ORC)', 'Horror d100']);
    } finally {
      clearInstalledSystems();
    }
  });

  it('lists the starting sheets a new character is offered', () => {
    expect(builtInEntries().map((entry) => entry.starterPresets)).toEqual([
      [
        { value: 'blank', label: 'Blank Character Sheet', description: 'Start with an empty Level 1 character' },
        { value: 'fighter', label: 'Level 1 Fighter (Example)', description: 'A pre-built Fighter with standard array stats' },
      ],
      [
        { value: 'blank', label: 'Blank Character Sheet', description: 'Start with an empty Level 1 character' },
        { value: 'fighter', label: 'Level 1 Fighter (Example)', description: 'A pre-built Dwarf Fighter' },
      ],
      [
        { value: 'blank', label: 'Blank Character Sheet', description: 'Start with an empty character' },
        { value: 'privateinvestigator', label: 'Private Detective (Example)', description: 'A gritty private eye ready for mysteries' },
      ],
    ]);
    expect(NO_SYSTEM.starterPresets).toEqual([
      { value: 'blank', label: 'Blank Character', description: 'Start with an empty flexible character sheet' },
      { value: 'basic', label: 'Basic Template', description: 'Attributes, Skills, Inventory, and Background sections' },
    ]);
  });

  it('names the roll modes where a d20 is rolled twice, and has none elsewhere', () => {
    expect(systemEntry('FIFTH_EDITION').rollModes).toEqual({ normal: 'Normal', advantage: 'Advantage', disadvantage: 'Disadvantage' });
    expect(systemEntry('FANTASY_D20').rollModes).toEqual({ normal: 'Normal', advantage: 'Fortune', disadvantage: 'Misfortune' });
    expect(systemEntry('HORROR_D100').rollModes).toBeNull();
    expect(NO_SYSTEM.rollModes).toBeNull();
  });

  it('titles the first group of a character\'s rolls', () => {
    expect([...IDS, null].map((id) => systemEntry(id).abilitiesTitle)).toEqual(['Abilities', 'Abilities', 'Characteristics', 'Abilities']);
  });

  it('lists the conditions and effects the token editor offers', () => {
    expect(systemEntry('FIFTH_EDITION').conditions).toBe(FIFTH_EDITION_CONDITIONS);
    expect(systemEntry('FIFTH_EDITION').effects).toBe(FIFTH_EDITION_EFFECTS);
    expect(systemEntry('FANTASY_D20').conditions).toEqual([]);
    expect(systemEntry('HORROR_D100').conditions).toEqual(['Major Wound', 'Dying', 'Unconscious', 'Temporary Insanity']);
    expect(NO_SYSTEM.conditions).toEqual([]);
    expect(['FANTASY_D20', 'HORROR_D100', null].map((id) => systemEntry(id).effects)).toEqual([[], [], []]);
  });

  it('shapes a cone: a quarter circle in Fantasy d20, as wide as it is long elsewhere', () => {
    expect([...IDS, null, 'SOMETHING_ELSE'].map((id) => systemEntry(id).coneRule)).toEqual([
      'width-equals-distance', 'quarter-circle', 'width-equals-distance', 'width-equals-distance', 'width-equals-distance',
    ]);
  });

  it('names the diagonal rule a map\'s settings call its default, where they call either so', () => {
    expect([...IDS, null, 'SOMETHING_ELSE'].map((id) => systemEntry(id).diagonalRule)).toEqual(['flat', 'alternating', null, null, null]);
  });

  it('says how a creature\'s numbers are written: no system\'s as 5E\'s', () => {
    expect([...IDS, null, 'SOMETHING_ELSE'].map((id) => systemEntry(id).creatureModel))
      .toEqual(['derived', 'fantasyD20', 'printed', 'derived', 'derived']);
  });

  it('names a stat block\'s score slots where they are not the slots\' own: POW for Wisdom\'s in Horror d100', () => {
    expect([...IDS, null].map((id) => systemEntry(id).creatureScoreNames)).toEqual([{}, {}, { wis: 'POW' }, {}]);
  });

  it('says whether a stat block\'s rolls have a structure of its own', () => {
    expect([...IDS, null, 'SOMETHING_ELSE'].map((id) => systemEntry(id).creatureRollsModelled)).toEqual([true, true, true, false, false]);
  });

  it('gives no system the creatures of 5E, which the bundled ones are written for', () => {
    expect(NO_SYSTEM.creatureSystem).toBe('FIFTH_EDITION');
    expect(SRD_CREATURES_SYSTEM).toBe(systemEntry('FIFTH_EDITION'));
  });

  it('leaves a Horror d100 template\'s conversion record out of the sheet a new character starts from, and nothing else', () => {
    const record = { from: 1, at: '2026-11-12T08:30:00.000Z' };
    const sheet = { characterName: 'Old template', converted: record };
    expect(systemEntry('HORROR_D100').sheetForNewCharacter(sheet)).toEqual({ characterName: 'Old template' });
    for (const id of ['FIFTH_EDITION', 'FANTASY_D20', null]) expect(systemEntry(id).sheetForNewCharacter(sheet)).toBe(sheet);
    const plain = { characterName: 'New template' };
    expect(systemEntry('HORROR_D100').sheetForNewCharacter(plain)).toBe(plain);
    expect(systemEntry('HORROR_D100').sheetForNewCharacter(null)).toBeNull();
    expect(systemEntry('HORROR_D100').sheetForNewCharacter('text')).toBe('text');
  });
});

// A built page throws where an entry is read before its file has run, which
// happens when a file an entry imports asks the registry back and is the
// first to load. So an entry imports only files that import nothing that
// runs, the list of systems, and the entry type's file.
describe('what the entries import', () => {
  /** The registry's files and those outside its folder the entries and the store import, as text, by path. */
  const SOURCES = import.meta.glob<string>(
    ['/src/game-systems/*.{ts,tsx}', '/src/constants/gameContentNotices.ts', '/src/constants/sheetLimits.ts', '/src/types/gameSystem.ts', '/src/utils/rules/packageSheet.ts', '/src/utils/rules/packageCreatures.ts',
      '/src/utils/rules/packageInitiative.ts', '/src/utils/rules/packageRetired.ts', '/src/utils/rules/hitPoints.ts', '/src/utils/dice-parser.ts', '/src/utils/formula.ts'],
    { query: '?raw', import: 'default', eager: true },
  );
  const text = (file: string): string => {
    const source = SOURCES[`/src/${file}`];
    if (source === undefined) throw new Error(`${file} is not where this test reads it`);
    return source;
  };
  /** The modules a file imports for more than their types. */
  const runtimeImports = (file: string): string[] =>
    [...text(file).matchAll(/^(?:import|export)\s+(type\s+)?(?:[^;]*?\sfrom\s+)?'([^']+)';/gm)]
      .filter((match) => !match[1])
      .map((match) => match[2]);

  it.each(['fifthEdition.ts', 'fantasyD20.ts', 'horrorD100.ts', 'noSystem.ts'])('%s imports nothing that could ask the registry back', (entry) => {
    const allowed = ['@/types/gameSystem', '@/constants/gameContentNotices', './conditionLists', './entry'];
    expect(runtimeImports(`game-systems/${entry}`).filter((module) => !allowed.includes(module))).toEqual([]);
  });

  it.each([
    ['game-systems/entry.ts'],
    ['game-systems/conditionLists.ts'],
    ['constants/gameContentNotices.ts'],
    ['types/gameSystem.ts'],
  ])('%s imports nothing that runs', (file) => {
    expect(runtimeImports(file)).toEqual([]);
  });

  it('the registry imports the entries, the list of systems and the installed packages alone', () => {
    expect(runtimeImports('game-systems/registry.ts').sort())
      .toEqual(['./fantasyD20', './fifthEdition', './horrorD100', './installedSystems', './noSystem', '@/types/gameSystem']);
  });

  // The packages' store is loaded with the registry, so with the sign-in page.
  it('the installed packages\' store imports the entry type\'s file, no system\'s entry, the sheet limits and the shared rules files alone', () => {
    expect(runtimeImports('game-systems/installedSystems.ts').sort())
      .toEqual(['./entry', './noSystem', '@/constants/sheetLimits', '@/utils/rules/packageCreatures', '@/utils/rules/packageRetired', '@/utils/rules/packageSheet']);
    expect(runtimeImports('constants/sheetLimits.ts')).toEqual([]);
    expect(runtimeImports('utils/rules/packageRetired.ts')).toEqual([]);
    expect(runtimeImports('utils/rules/packageSheet.ts').sort()).toEqual(['../formula', './hitPoints']);
    expect(runtimeImports('utils/rules/hitPoints.ts')).toEqual([]);
    expect(runtimeImports('utils/rules/packageCreatures.ts').sort()).toEqual(['./packageInitiative', './packageSheet']);
    expect(runtimeImports('utils/rules/packageInitiative.ts').sort()).toEqual(['../dice-parser', './packageSheet']);
    expect(runtimeImports('utils/dice-parser.ts')).toEqual([]);
    expect(runtimeImports('utils/formula.ts')).toEqual([]);
  });
});

// The registry's files and the helpers that ask it import one another, so
// each has to load whichever of them a page happens to import first. This
// runner gives undefined where a built page throws, so the check above is
// the stricter one for the entries.
describe('whichever file is loaded first', () => {
  it.each([
    '@/game-systems/registry',
    '@/game-systems/fifthEdition',
    '@/game-systems/fantasyD20',
    '@/game-systems/horrorD100',
    '@/game-systems/noSystem',
    '@/game-systems/installedSystems',
    '@/game-systems/entry',
    '@/game-systems/conditionLists',
    '@/game-systems/sheetRolls',
    '@/game-systems/creatureRolls',
    '@/game-systems/statBlocks',
    '@/components/campaign/npc-stat-blocks/creatureModel',
    '@/utils/npcRolls',
    '@/constants/game-systems',
    '@/constants/gameContentNotices',
    '@/utils/characterRolls',
    '@/utils/rollModes',
    '@/utils/conditions',
    '@/utils/rules/systemRules',
    '@/utils/rules/initiative',
    '@/utils/temporaryHp',
  ])('%s loads, and the registry answers', async (first) => {
    vi.resetModules();
    await import(/* @vite-ignore */ first);
    const registry = await import('../registry');
    const constants = await import('@/constants/game-systems');
    expect(registry.builtInEntries().map((entry) => entry.label)).toEqual(['5E (SRD 5.1)', 'Fantasy d20 (ORC)', 'Horror d100']);
    for (const entry of [...registry.builtInEntries(), registry.NO_SYSTEM]) {
      const answers: Record<string, unknown> = { ...entry, conditions: entry.conditions, effects: entry.effects };
      expect(Object.keys(answers).filter((member) => answers[member] === undefined)).toEqual([]);
    }
    expect(registry.builtInEntries().map((entry) => [entry.conditions.length, entry.effects.length, entry.notice.length]))
      .toEqual([[15, 8, 3], [0, 0, 4], [4, 0, 4]]);
    expect(Object.values(constants.GAME_SYSTEM_SHORT_LABELS)).toEqual(['5E', 'ORC d20', 'd100']);
    const { sheetRolls } = await import('../sheetRolls');
    const { getCharacterRolls } = await import('@/utils/characterRolls');
    for (const id of ['FIFTH_EDITION', 'FANTASY_D20', 'HORROR_D100', null]) {
      expect(sheetRolls(id, { sections: [] }).hitDice).toEqual([]);
      expect(getCharacterRolls(id, { sections: [] }).hitDice).toEqual([]);
    }
    const { creatureRolls } = await import('../creatureRolls');
    const { statBlockReading } = await import('../statBlockSystem');
    const { buildNpcRolls } = await import('@/utils/npcRolls');
    const block: NpcStatBlock = { ac: 10, speed: '30 ft.', abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 } };
    for (const id of ['FIFTH_EDITION', 'FANTASY_D20', 'HORROR_D100', null]) {
      expect(creatureRolls(statBlockReading(id, block), block).abilities).toHaveLength(6);
      expect(buildNpcRolls(block, id)).toEqual(creatureRolls(statBlockReading(id, block), block));
    }
    expect(constants.diagonalRuleNote('flat')).toBe('5E default');
  });
});

describe('the rolls of a sheet', () => {
  it('are each system\'s own, and none for no system or a value that is no system', async () => {
    const { sheetRolls } = await import('../sheetRolls');
    const empty = { abilities: [], skills: [], savingThrows: [], combat: [], hitDice: [] };
    const sheet = (data: object) => data as CharacterData;
    expect(sheetRolls('FIFTH_EDITION', sheet({ stats: { strength: { modifier: 3 } } })).abilities[0])
      .toEqual({ label: 'STR +3', expression: '1d20+3', purpose: 'Strength Check', supportsAdvantage: true });
    expect(sheetRolls('FANTASY_D20', sheet({ attributes: { strength: { modifier: 4 } } })).abilities[0].expression).toBe('1d20+4');
    expect(sheetRolls('HORROR_D100', sheet({ characteristics: { STR: 12 } })).abilities[0].expression).toBe('1d100');
    for (const value of NOT_SYSTEMS) expect(sheetRolls(value, sheet({ stats: { strength: { modifier: 3 } } }))).toEqual(empty);
  });
});

describe('the rolls of a creature\'s stat block', () => {
  it('are each system\'s own, and 5E\'s for no system or a value that is no system', async () => {
    const { creatureRolls } = await import('../creatureRolls');
    const { statBlockReading } = await import('../statBlockSystem');
    const block: NpcStatBlock = { ac: 12, speed: '30 ft.', abilities: { str: 16, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, savingThrows: { will: 4 } };
    const rollsIn = (system: string | null | undefined) => creatureRolls(statBlockReading(system, block), block);
    const saves = (system: string | null | undefined) => rollsIn(system).savingThrows.map((roll) => roll.label);
    const fifthEdition = ['Strength Save +3', 'Dexterity Save +0', 'Constitution Save +0', 'Intelligence Save +0', 'Wisdom Save +0', 'Charisma Save +0'];
    expect(saves('FIFTH_EDITION')).toEqual(fifthEdition);
    expect(saves('FANTASY_D20')).toEqual(['Will +4']);
    expect(rollsIn('HORROR_D100').savingThrows).toEqual([]);
    expect(rollsIn('HORROR_D100').abilities[0]).toEqual({
      label: 'Effort (STR×5, target: 80%)', expression: '1d100', purpose: 'Effort (STR×5) - target: 80%', supportsAdvantage: false,
    });
    for (const value of NOT_SYSTEMS) expect(saves(value)).toEqual(fifthEdition);
  });

  it('are offered in the roll modes of the system the stat block belongs to: 5E\'s for no system or a value that is no system', async () => {
    const { creatureRollModes } = await import('../creatureRolls');
    const { statBlockReading } = await import('../statBlockSystem');
    const modesIn = (system: string | null | undefined) => creatureRollModes(statBlockReading(system, {}));
    const standard = { normal: 'Normal', advantage: 'Advantage', disadvantage: 'Disadvantage' };
    expect(modesIn('FIFTH_EDITION')).toEqual(standard);
    expect(modesIn('FANTASY_D20')).toEqual({ normal: 'Normal', advantage: 'Fortune', disadvantage: 'Misfortune' });
    expect(modesIn('HORROR_D100')).toBeNull();
    for (const value of NOT_SYSTEMS) expect(modesIn(value)).toEqual(standard);
  });

  it('are offered, for a package\'s creature, in the package\'s roll modes, which wait for its definition', async () => {
    const { creatureRollModes } = await import('../creatureRolls');
    const { statBlockReading } = await import('../statBlockSystem');
    // The module the dynamic import above loaded, which a reset earlier in the file made anew.
    const { clearInstalledSystems, holdDefinition, holdListedSystems } = await import('../installedSystems');
    const { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage } = await import('@/test/examplePackage');
    for (const advantage of [true, false]) {
      clearInstalledSystems();
      holdListedSystems([exampleRow()]);
      expect(creatureRollModes(statBlockReading(EXAMPLE_ID, { gameSystem: EXAMPLE_ID }))).toBeNull();
      const definition = examplePackage();
      definition.dice = { ...definition.dice, advantage };
      expect(holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition)).toBe(true);
      expect(creatureRollModes(statBlockReading(EXAMPLE_ID, { gameSystem: EXAMPLE_ID }))).toEqual(advantage ? { normal: 'Normal', advantage: 'Advantage', disadvantage: 'Disadvantage' } : null);
    }
    clearInstalledSystems();
  });
});

describe('the note under a diagonal rule', () => {
  it('names the systems whose default the rule is', async () => {
    const { diagonalRuleNote } = await import('@/constants/game-systems');
    expect(diagonalRuleNote('flat')).toBe('5E default');
    expect(diagonalRuleNote('alternating')).toBe('Fantasy d20 default');
  });
});
