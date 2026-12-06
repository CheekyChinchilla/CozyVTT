/**
 * What the functions that ask the registry answer for a value that is no
 * game system, which the types forbid and a stored row or a script could
 * still hold, and that each system's answers are its entry's.
 */

import { SUPPORTED_GAME_SYSTEMS, type SupportedGameSystem } from '../index';
import { NO_SYSTEM, builtInEntries, systemEntry } from '../registry';
import { getBlankTemplate, getCharacterTemplate } from '../../utils/character-templates';
import {
  applyIdentityToSheet, getBlankCharacterTemplate, sheetNameFor, validateCharacterData, validateFlexibleSheet,
} from '../../validators/game-systems';

/** A value the type says cannot be there. */
const stray = 'SOMETHING_ELSE' as unknown as SupportedGameSystem;

describe('a sheet checked for a game system', () => {
  it.each(SUPPORTED_GAME_SYSTEMS)('is parsed by the schema of %s', (id) => {
    const blank = structuredClone(getBlankTemplate(id).data);
    const result = validateCharacterData(id, blank);
    expect(result).toEqual({ success: true, data: systemEntry(id).sheetSchema.parse(blank) });
    expect(getBlankCharacterTemplate(id)).toEqual(systemEntry(id).sheetSchema.parse(blank));
  });

  it.each(SUPPORTED_GAME_SYSTEMS)('is refused for %s with the problems its schema finds', (id) => {
    const result = validateCharacterData(id, 'not a sheet');
    const parsed = systemEntry(id).sheetSchema.safeParse('not a sheet');
    if (result.success || parsed.success) throw new Error('a string passed as a sheet');
    expect(result.errors.issues.map((issue) => [issue.path, issue.code])).toEqual(parsed.error.issues.map((issue) => [issue.path, issue.code]));
  });

  it('is refused, naming the value, for a value that is no game system', () => {
    const result = validateCharacterData(stray, {});
    if (result.success) throw new Error('an unknown system passed');
    expect(result.errors.issues).toEqual([
      expect.objectContaining({ code: 'custom', message: 'Unknown game system: SOMETHING_ELSE', path: ['gameSystem'] }),
    ]);
    expect(result.errors.issues).toHaveLength(1);
  });

  it('is held to the Flexible layout with no system', () => {
    const sheet = { sections: [], anything: 'kept' };
    expect(validateFlexibleSheet(sheet)).toEqual({ success: true, data: NO_SYSTEM.sheetSchema.parse(sheet) });
    expect(validateFlexibleSheet('not a sheet').success).toBe(false);
    expect(validateFlexibleSheet(null).success).toBe(false);
  });
});

describe('a starter template', () => {
  it('is the one its system\'s entry gives', () => {
    for (const { id, templates } of builtInEntries()) {
      expect(getCharacterTemplate(id)).toBe(templates.get());
      expect(getBlankTemplate(id)).toBe(templates.get('blank'));
      for (const template of templates.all()) expect(getCharacterTemplate(id, template.name)).toBe(templates.get(template.name));
    }
  });

  it('is refused, naming the value, for a value that is no game system', () => {
    expect(() => getCharacterTemplate(stray)).toThrow(new Error('Unsupported game system: SOMETHING_ELSE'));
    expect(() => getCharacterTemplate(stray, 'blank')).toThrow(new Error('Unsupported game system: SOMETHING_ELSE'));
    expect(() => getBlankTemplate(stray)).toThrow(new Error('Unsupported game system: SOMETHING_ELSE'));
    expect(() => getBlankCharacterTemplate(stray)).toThrow(new Error('Unsupported game system: SOMETHING_ELSE'));
  });
});

describe('the name on a sheet', () => {
  it.each(SUPPORTED_GAME_SYSTEMS)('is read from and written to the name field of %s', (id) => {
    const field = systemEntry(id).rules.nameField;
    if (field === null) throw new Error(`${id} has no name field`);
    expect(sheetNameFor(id, { [field]: '  Imra Vale ' })).toBe('Imra Vale');
    expect(sheetNameFor(id, { [field]: '   ' })).toBeUndefined();
    expect(applyIdentityToSheet(id, { kept: 1 }, ' Imra Vale ', 'Tovin')).toEqual({ kept: 1, [field]: 'Imra Vale', playerName: 'Tovin' });
  });

  it('is not read or written with no system', () => {
    expect(sheetNameFor(null, { characterName: 'Imra Vale' })).toBeUndefined();
    expect(sheetNameFor(undefined, { characterName: 'Imra Vale' })).toBeUndefined();
    expect(applyIdentityToSheet(null, { kept: 1 }, 'Imra Vale', 'Tovin')).toEqual({ kept: 1 });
  });

  it('is not read or written for a value that is no game system, which still gets its player\'s name', () => {
    expect(sheetNameFor(stray, { characterName: 'Imra Vale' })).toBeUndefined();
    expect(applyIdentityToSheet(stray, { kept: 1 }, 'Imra Vale', 'Tovin')).toEqual({ kept: 1, playerName: 'Tovin' });
  });
});
