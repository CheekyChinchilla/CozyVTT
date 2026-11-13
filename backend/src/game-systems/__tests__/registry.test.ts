/**
 * The game system registry: one entry for each system, and one for a
 * character or campaign with no system or with a value CozyVTT does not know.
 */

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
    for (const block of blocks) expect(NO_SYSTEM.rules.statBlockInitiative(block)).toBeNull();
  });
});
