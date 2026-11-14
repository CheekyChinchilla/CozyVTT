/**
 * The registry's answers about stored sheets: the conversion of a sheet an
 * older version stored, the move of fields from before 1.3.0, and the
 * fields that are the GM's alone.
 */

import fs from 'fs';
import path from 'path';
import type { Prisma } from '@prisma/client';
import { SUPPORTED_GAME_SYSTEMS, type GameSystem } from '../index';
import { NO_SYSTEM, builtInEntries, systemEntry } from '../registry';
import {
  sheetAsRead, sheetAsSent, sheetKeepingConversionRecord, sheetWithoutConversionRecord, sheetWithoutKeptPlayerName,
} from '../../legacy/sheetConversion';
import { KEPT_PLAYER_LABEL } from '../../legacy/horrorD100Sheet';
import { isJsonValue } from '../../utils/prisma-json';
import {
  migrateFantasyD20, migrateFifthEdition, migrateHorrorD100, migrateLegacySheetFields,
} from '../../utils/sheetFieldMigrations';
import { characterForReader, hasGmNotes, sheetKeepingGmNotes, sheetWithoutGmNotes } from '../../utils/gmNotes';

const FIXTURES = path.join(__dirname, '../../legacy/__fixtures__/horror-d100-sheets');
const OLD_SHEETS = ['v1.3.0-detective', 'v1.5.0-blank', 'v1.6.0-detective-played', 'v1.6.0-example', 'v1.6.0-example-minimal', 'pre-1.3.0-player', 'malformed'];
const NOW = new Date('2026-11-12T08:00:00.000Z');

function fixture(name: string): Prisma.JsonValue {
  const parsed: unknown = JSON.parse(fs.readFileSync(path.join(FIXTURES, `${name}.json`), 'utf8'));
  if (!isJsonValue(parsed)) throw new Error(`${name}.json is not JSON`);
  return parsed;
}

/** A value the type says cannot be there. */
const stray = 'SOMETHING_ELSE' as unknown as GameSystem;

describe('a Horror d100 sheet in the shape before 1.7.0, through the registry', () => {
  const conversion = systemEntry('HORROR_D100').sheetConversion;
  if (!conversion) throw new Error('the Horror d100 entry converts no sheets');

  it.each(OLD_SHEETS)('is read converted as the conversion reads it: %s', (name) => {
    const stored = fixture(name);
    const read = conversion.asRead(stored, NOW);
    expect(read).toEqual(sheetAsRead('HORROR_D100', stored, NOW));
    expect(stored).toEqual(fixture(name));
  });

  it('is read converted, not as stored', () => {
    const stored = fixture('v1.6.0-example');
    expect(conversion.asRead(stored, NOW)).not.toEqual(stored);
    expect(conversion.asRead(stored, NOW)).toHaveProperty('converted');
  });

  it.each(OLD_SHEETS)('is taken from a request, and saved with the stored record, as the conversion does: %s', (name) => {
    const stored = fixture(name);
    const sent = conversion.asSent(stored, NOW);
    expect(sent).toEqual(sheetAsSent('HORROR_D100', stored, NOW));
    const saved = conversion.keepingRecord({ ...Object(sent), converted: { from: 9 } }, stored, NOW);
    expect(saved).toEqual(sheetKeepingConversionRecord('HORROR_D100', { ...Object(sent), converted: { from: 9 } }, stored, NOW));
    expect(conversion.withoutRecord(sent)).toEqual(sheetWithoutConversionRecord('HORROR_D100', sent));
    expect(conversion.withoutKeptPlayerName(sent)).toEqual(sheetWithoutKeptPlayerName('HORROR_D100', sent));
  });

  it('leaves a sheet already in the new shape as it is, the same value', () => {
    const sheet = { characterName: 'Imra Vale', hitPoints: { maximum: 11, current: 9 } };
    expect(conversion.asRead(sheet)).toBe(sheet);
    expect(conversion.asSent(sheet)).toBe(sheet);
    expect(conversion.withoutRecord(sheet)).toBe(sheet);
    expect(conversion.withoutKeptPlayerName(sheet)).toBe(sheet);
    for (const nothing of [null, undefined]) expect(conversion.asSent(nothing)).toBe(nothing);
    expect(conversion.asRead(null)).toBeNull();
  });

  it('sends a template without a player\'s name its record kept', () => {
    const sheet = { converted: { from: 1, kept: [`${KEPT_PLAYER_LABEL}: Tovin`, 'Other: kept'] } };
    expect(conversion.withoutKeptPlayerName(sheet)).toEqual({ converted: { from: 1, kept: ['Other: kept'] } });
  });

  it('is converted for no other system, and not with no system', () => {
    expect(builtInEntries().filter((entry) => entry.sheetConversion).map((entry) => entry.id)).toEqual(['HORROR_D100']);
    expect(NO_SYSTEM.sheetConversion).toBeNull();
  });
});

describe('the fields a sheet carried before 1.3.0', () => {
  const old = {
    FIFTH_EDITION: { sheet: { features: ['Second Wind'], languages: ['Common'] }, migrate: migrateFifthEdition },
    FANTASY_D20: { sheet: { attacks: [{ name: 'Longsword', type: 'melee' }], senses: ['darkvision'], perception: { senses: [] } }, migrate: migrateFantasyD20 },
    HORROR_D100: { sheet: { player: 'Tovin' }, migrate: migrateHorrorD100 },
  };

  it.each(SUPPORTED_GAME_SYSTEMS)('are moved for %s as its migration moves them', (id) => {
    const { sheet, migrate } = old[id];
    const moved = migrateLegacySheetFields(id, sheet);
    expect(moved).not.toBe(sheet);
    expect(moved).toEqual(migrate(sheet, []));
    const { oldFields } = systemEntry(id);
    expect(oldFields?.has(sheet)).toBe(true);
    expect(oldFields?.migrate(sheet)).toEqual(moved);
  });

  it.each(SUPPORTED_GAME_SYSTEMS)('leave a sheet of %s with none of them the same value', (id) => {
    const sheet = { characterName: 'Imra Vale' };
    expect(systemEntry(id).oldFields?.has(sheet)).toBe(false);
    expect(migrateLegacySheetFields(id, sheet)).toBe(sheet);
    for (const notASheet of [null, undefined, 'text', 7, ['features']]) expect(migrateLegacySheetFields(id, notASheet)).toBe(notASheet);
  });

  it('are left alone with no system, and for a value that is no game system', () => {
    for (const { sheet } of Object.values(old)) {
      expect(migrateLegacySheetFields(null, sheet)).toBe(sheet);
      expect(migrateLegacySheetFields(undefined, sheet)).toBe(sheet);
      expect(migrateLegacySheetFields('', sheet)).toBe(sheet);
      expect(migrateLegacySheetFields('SOMETHING_ELSE', sheet)).toBe(sheet);
    }
  });
});

describe('the fields that are the GM\'s alone', () => {
  it('are one at most in every system, which is what the GM\'s Notes functions handle', () => {
    for (const entry of [...builtInEntries(), NO_SYSTEM]) expect(entry.rules.gmOnlyFields.length).toBeLessThanOrEqual(1);
  });

  it.each(SUPPORTED_GAME_SYSTEMS)('are taken out, kept and offered for %s by its entry\'s field', (id) => {
    const [field] = systemEntry(id).rules.gmOnlyFields;
    expect(hasGmNotes(id)).toBe(field !== undefined);
    const sheet: Record<string, string> = { characterName: 'Imra Vale', notes: 'the GM wrote this', backstory: 'hers' };
    const stored = { gameSystem: id, data: sheet };
    if (field === undefined) {
      expect(sheetWithoutGmNotes(id, sheet)).toBe(sheet);
      expect(sheetKeepingGmNotes(id, sheet, { notes: 'stored' })).toBe(sheet);
      expect(characterForReader(stored, false)).toBe(stored);
      expect(characterForReader(stored, true)).toBe(stored);
      return;
    }
    const { [field]: _taken, ...without } = sheet;
    expect(sheetWithoutGmNotes(id, sheet)).toEqual(without);
    expect(sheetKeepingGmNotes(id, sheet, { [field]: 'stored' })).toEqual({ ...without, [field]: 'stored' });
    expect(sheetKeepingGmNotes(id, sheet, {})).toEqual(without);
    expect(characterForReader(stored, false).data).toEqual(without);
    expect(characterForReader(stored, true)).toBe(stored);
    expect(characterForReader({ gameSystem: id, data: without }, true).data).toEqual({ ...without, [field]: '' });
  });

  it('are none with no system, and for a value that is no game system', () => {
    const sheet = { notes: 'kept' };
    for (const system of [null, stray]) {
      expect(hasGmNotes(system)).toBe(false);
      expect(sheetWithoutGmNotes(system, sheet)).toBe(sheet);
      expect(sheetKeepingGmNotes(system, sheet, { notes: 'stored' })).toBe(sheet);
      const stored = { gameSystem: system, data: sheet };
      if (system === null) {
        expect(characterForReader(stored, false)).toBe(stored);
      } else {
        // A row with such a value names an installed system the registry
        // does not hold: its sheet is sent to the GM alone.
        expect(characterForReader(stored, false)).toEqual({ gameSystem: system, data: {} });
        expect(characterForReader(stored, true)).toBe(stored);
      }
    }
  });

  it('are taken from a sheet in the shape before 1.7.0 once it is read converted', () => {
    const stored = { gameSystem: 'HORROR_D100' as const, data: fixture('v1.6.0-detective-played') };
    // Each read converts afresh and its record carries the time: one clock for both.
    jest.useFakeTimers({ now: NOW });
    const asPlayer = characterForReader(stored, false);
    const asGm = characterForReader(stored, true);
    jest.useRealTimers();
    expect(asPlayer.data).toHaveProperty('converted');
    expect(asPlayer.data).not.toHaveProperty('notes');
    expect(asGm.data).toHaveProperty('notes');
    expect(asPlayer.data).toEqual(sheetWithoutGmNotes('HORROR_D100', asGm.data));
  });
});
