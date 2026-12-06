/**
 * The game system registry: one entry for each system, and one for a
 * character or campaign with no system or with a value CozyVTT does not know.
 */

import fs from 'fs';
import path from 'path';
import { SUPPORTED_GAME_SYSTEMS } from '../index';
import { NO_SYSTEM, builtInEntries, systemEntry } from '../registry';
import { NO_SYSTEM_RULES, systemRules } from '../../utils/rules/systemRules';
import { resolveCharacterInitiative, resolveStatBlockInitiative } from '../../utils/rules/initiative';
import { getFifthEditionTemplate, getFifthEditionTemplates } from '../../utils/character-templates/fifthEdition-templates';
import { getFantasyD20Template, getFantasyD20Templates } from '../../utils/character-templates/fantasyD20-templates';
import { getHorrorD100Template, getHorrorD100Templates } from '../../utils/character-templates/horrorD100-templates';
import { fifthEditionCharacterDataSchema } from '../../validators/game-systems/fifthEdition.schema';
import { fantasyD20CharacterDataSchema } from '../../validators/game-systems/fantasyD20.schema';
import { HorrorD100SheetSchema } from '../../validators/game-systems/horrorD100Sheet.schema';
import { flexibleCharacterDataSchema } from '../../validators/game-systems/flexible.schema';
import { builtInTemplates } from '../../__tests__/helpers/builtInTemplates';

describe('the game system registry', () => {
  it('has one entry for each supported system, in their order', () => {
    expect(builtInEntries().map((entry) => entry.id)).toEqual([...SUPPORTED_GAME_SYSTEMS]);
    for (const id of SUPPORTED_GAME_SYSTEMS) {
      expect(systemEntry(id).id).toBe(id);
      expect(builtInEntries()).toContain(systemEntry(id));
    }
  });

  it('answers as no system for none, and for a value it does not know', () => {
    expect(systemEntry(null)).toBe(NO_SYSTEM);
    expect(systemEntry(undefined)).toBe(NO_SYSTEM);
    expect(systemEntry('SOMETHING_ELSE')).toBe(NO_SYSTEM);
    expect(systemEntry('')).toBe(NO_SYSTEM);
    // Names every object has are not systems.
    expect(systemEntry('constructor')).toBe(NO_SYSTEM);
    expect(systemEntry('__proto__')).toBe(NO_SYSTEM);
    expect(NO_SYSTEM.id).toBeNull();
  });

  it('gives each entry the rules of its system', () => {
    for (const entry of builtInEntries()) expect(entry.rules).toBe(systemRules(entry.id));
    expect(NO_SYSTEM.rules).toBe(NO_SYSTEM_RULES);
    expect(systemRules(null)).toBe(NO_SYSTEM_RULES);
    expect(systemRules(undefined)).toBe(NO_SYSTEM_RULES);
    expect(systemRules('SOMETHING_ELSE')).toBe(NO_SYSTEM_RULES);
    expect(systemRules('constructor')).toBe(NO_SYSTEM_RULES);
  });

  it('keeps the character\'s name in characterName in every system, and nowhere with none', () => {
    for (const entry of builtInEntries()) expect(entry.rules.nameField).toBe('characterName');
    expect(NO_SYSTEM.rules.nameField).toBeNull();
  });

  it('keeps a GM-only field on the Horror d100 sheet alone', () => {
    expect(systemEntry('HORROR_D100').rules.gmOnlyFields).toEqual(['notes']);
    expect(systemEntry('FIFTH_EDITION').rules.gmOnlyFields).toEqual([]);
    expect(systemEntry('FANTASY_D20').rules.gmOnlyFields).toEqual([]);
    expect(NO_SYSTEM.rules.gmOnlyFields).toEqual([]);
  });

  it('says where each system keeps hit points and how they change', () => {
    expect(systemEntry('FIFTH_EDITION').rules.hitPoints).toEqual({ field: 'hp', temporary: true, stopsAtZero: true });
    expect(systemEntry('FANTASY_D20').rules.hitPoints).toEqual({ field: 'hp', temporary: true, stopsAtZero: true });
    expect(systemEntry('HORROR_D100').rules.hitPoints).toEqual({ field: 'hitPoints', temporary: false, stopsAtZero: false });
    expect(NO_SYSTEM.rules.hitPoints).toBeNull();
  });

  it('tracks hit dice in 5E alone', () => {
    expect(builtInEntries().filter((entry) => entry.rules.hitDice).map((entry) => entry.id)).toEqual(['FIFTH_EDITION']);
    expect(NO_SYSTEM.rules.hitDice).toBe(false);
  });

  it('bounds a stat block on the percentile scale in Horror d100 alone', () => {
    expect(builtInEntries().filter((entry) => entry.rules.statBlockScale === 'percentile').map((entry) => entry.id)).toEqual(['HORROR_D100']);
    expect(systemEntry('FIFTH_EDITION').rules.statBlockScale).toBe('standard');
    expect(systemEntry('FANTASY_D20').rules.statBlockScale).toBe('standard');
    expect(NO_SYSTEM.rules.statBlockScale).toBe('standard');
  });

  it('holds the very schema each system\'s sheet is checked by, and the Flexible one for none', () => {
    expect(systemEntry('FIFTH_EDITION').sheetSchema).toBe(fifthEditionCharacterDataSchema);
    expect(systemEntry('FANTASY_D20').sheetSchema).toBe(fantasyD20CharacterDataSchema);
    expect(systemEntry('HORROR_D100').sheetSchema).toBe(HorrorD100SheetSchema);
    expect(NO_SYSTEM.sheetSchema).toBe(flexibleCharacterDataSchema);
  });

  it('gives each system\'s starter templates, and none with no system', () => {
    const shipped = {
      FIFTH_EDITION: { all: getFifthEditionTemplates, get: getFifthEditionTemplate },
      FANTASY_D20: { all: getFantasyD20Templates, get: getFantasyD20Template },
      HORROR_D100: { all: getHorrorD100Templates, get: getHorrorD100Template },
    };
    for (const { id, templates } of builtInEntries()) {
      expect(templates.all()).toEqual(shipped[id].all());
      expect(templates.all().length).toBeGreaterThan(1);
      expect(templates.all().every((template) => template.gameSystem === id)).toBe(true);
      expect(templates.get()).toBe(shipped[id].get('blank'));
      expect(templates.get('blank')).toBe(shipped[id].get('blank'));
      expect(templates.get('blank')).toBe(templates.all()[0]);
    }
    expect(NO_SYSTEM.templates).toBeNull();
  });

  it('converts stored sheets for Horror d100 alone', () => {
    expect(builtInEntries().filter((entry) => entry.sheetConversion !== null).map((entry) => entry.id)).toEqual(['HORROR_D100']);
    expect(NO_SYSTEM.sheetConversion).toBeNull();
  });

  it('moves old fields for every system, and for none with no system', () => {
    for (const entry of builtInEntries()) expect(entry.oldFields).not.toBeNull();
    expect(NO_SYSTEM.oldFields).toBeNull();
  });

  it('resolves a character\'s initiative as the initiative rules do', () => {
    for (const id of SUPPORTED_GAME_SYSTEMS) {
      const { rules } = systemEntry(id);
      for (const template of builtInTemplates(id)) {
        const resolved = rules.characterInitiative(template.data);
        expect(resolved).not.toBeNull();
        expect(resolved).toEqual(resolveCharacterInitiative(id, template.data));
      }
      expect(rules.characterInitiative(null)).toBeNull();
      expect(rules.characterInitiative(undefined)).toBeNull();
    }
    expect(NO_SYSTEM.rules.characterInitiative(builtInTemplates('FIFTH_EDITION')[0].data)).toBeNull();
  });

  it('resolves a stat block\'s initiative as the initiative rules do', () => {
    const blocks = [
      { abilities: { dex: 16 } },
      { abilities: { dex: 7 }, gameSystem: 'FIFTH_EDITION' },
      { abilities: { dex: 80 }, gameSystem: 'HORROR_D100' },
      { abilities: {} },
      null,
    ];
    for (const id of SUPPORTED_GAME_SYSTEMS) {
      for (const block of blocks) {
        expect(systemEntry(id).rules.statBlockInitiative(block)).toEqual(resolveStatBlockInitiative(id, block));
      }
    }
    expect(systemEntry('FIFTH_EDITION').rules.statBlockInitiative(blocks[0])).toEqual({ kind: 'roll', expression: '1d20+3', label: '1d20+3' });
    expect(systemEntry('HORROR_D100').rules.statBlockInitiative(blocks[2])).toEqual({ kind: 'fixed', value: 80, label: 'DEX 80' });
    for (const block of blocks) expect(NO_SYSTEM.rules.statBlockInitiative(block)).toBeNull();
  });

  it('says how far a sheet looks like one of each system, a signature before a looser likeness', () => {
    const [fifthEdition, fantasyD20, horrorD100] = builtInEntries();
    expect(fifthEdition.looksLike({ stats: { strength: { score: 10 }, dexterity: { score: 12 } }, proficiencyBonus: 2, class: 'Wizard', level: 3, race: 'Elf' }))
      .toEqual({ confidence: 'high', reason: 'Has stats.strength.score, stats.dexterity, and proficiencyBonus (5E signature)' });
    expect(fifthEdition.looksLike({ class: 'Wizard', level: 3, race: 'Elf', stats: {} }))
      .toEqual({ confidence: 'medium', reason: 'Has class, level, race, and stats (likely 5E)' });
    expect(fantasyD20.looksLike({ ancestry: 'Elf', heritage: 'Woodland', attributes: {} }))
      .toEqual({ confidence: 'medium', reason: 'Has ancestry, heritage, and attributes (likely Fantasy d20)' });
    expect(horrorD100.looksLike({ characteristics: { STR: { regular: 50, half: 25, fifth: 10 } } })?.confidence).toBe('high');
    expect(horrorD100.looksLike({ profession: 'Sailor', era: '1920s', characteristics: {} })?.confidence).toBe('medium');
    for (const entry of builtInEntries()) {
      expect(entry.looksLike({})).toBeNull();
      expect(entry.looksLike([])).toBeNull();
    }
  });

  it('lists what moving old fields did when it is handed a list, and moves them the same without one', () => {
    const sheet = { personalityTraits: 'Brave.' };
    const notes: string[] = [];
    const moved = systemEntry('FIFTH_EDITION').oldFields?.migrate(sheet, notes);
    expect(moved).toEqual({ personality: { traits: 'Brave.' } });
    expect(notes).toEqual(['moved 1 personality field(s)']);
    expect(systemEntry('FIFTH_EDITION').oldFields?.migrate(sheet)).toEqual(moved);
  });

  it('converts a Horror d100 sheet in the older shape with what it kept listed, and hands any other back as it is', () => {
    const conversion = systemEntry('HORROR_D100').sheetConversion;
    // A sheet in the older shape, from the server's fixtures of it, given a second player name to keep.
    const parsed: unknown = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../legacy/__fixtures__/horror-d100-sheets/pre-1.3.0-player.json'), 'utf8'));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('pre-1.3.0-player.json holds no sheet');
    const old = { ...parsed, playerName: 'First' };
    const now = new Date('2026-01-02T03:04:05.000Z');
    expect(conversion?.converting(old, now)).toEqual({
      sheet: expect.objectContaining({ characterName: 'Nell Ashby', playerName: 'First', converted: expect.objectContaining({ from: 1, at: '2026-01-02T03:04:05.000Z' }) }),
      kept: ['player: "  Sam Okafor "'],
    });
    const rebuilt = { characterName: 'Ilse' };
    expect(conversion?.converting(rebuilt, now).sheet).toBe(rebuilt);
    expect(conversion?.converting(rebuilt, now).kept).toEqual([]);
    expect(conversion?.note).toBe('converted to the rebuilt Horror d100 sheet');
  });
});
