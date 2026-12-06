/**
 * The installed game systems the page holds: each package the server lists,
 * and the definitions fetched for a sheet, which the registry answers from
 * after the built-in systems and before the entry for no system.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import {
  clearInstalledSystems, heldDefinition, holdDefinition, holdListedSystems, installedSystemsVersion, listedSystem,
  packageShortLabel, previewEntry, subscribeInstalledSystems,
} from '../installedSystems';
import { NO_SYSTEM, isBuiltInSystem, isKnownSystem, offeredSystems, systemEntry } from '../registry';
import { BUILT_IN_ROWS, EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';

beforeEach(() => clearInstalledSystems());

describe('the installed systems', () => {
  it('answer a listed package\'s label, tint and notice, and the entry for no system for an id they do not hold', () => {
    holdListedSystems([...BUILT_IN_ROWS, exampleRow()]);
    const entry = systemEntry(EXAMPLE_ID);
    expect(entry.kind).toBe('package');
    if (entry.kind !== 'package') return;
    expect(entry.label).toBe('Brine & Bellows');
    expect(entry.shortLabel).toBe('B&B');
    expect(entry.tint).toEqual({ bg: 'bg-info/10', text: 'text-info-ink', border: 'border-info/30' });
    expect(entry.licence).toEqual({
      name: 'AGPL-3.0',
      notice: "Brine & Bellows is an invented game that shows the package format. It is part of CozyVTT's documentation, under CozyVTT's own licence.",
    });
    expect(entry.description).toBe('A small game of harbour smiths who mend ships between storms.');
    expect(entry.checksum).toBe(EXAMPLE_CHECKSUM);
    expect(entry.definition).toBeNull();
    expect(entry.sheet).toBeNull();
    for (const other of ['another-game', 'constructor', '__proto__', 'toString', null, undefined, '']) {
      expect(systemEntry(other)).toBe(NO_SYSTEM);
    }
  });

  // The list is the server's, but a row is held only by an id a package can have.
  it('drop a listed row whose id no package can have', () => {
    holdListedSystems([...BUILT_IN_ROWS, exampleRow(), exampleRow({ id: '../admin' }), exampleRow({ id: 'Upper-Case' }), exampleRow({ id: 'ab' })]);
    expect(listedSystem(EXAMPLE_ID)).toBeDefined();
    for (const id of ['../admin', 'Upper-Case', 'ab']) {
      expect(listedSystem(id)).toBeUndefined();
      expect(isKnownSystem(id)).toBe(false);
    }
    expect(offeredSystems().map((entry) => entry.id)).toEqual(['FIFTH_EDITION', 'FANTASY_D20', 'HORROR_D100', EXAMPLE_ID]);
  });

  it('leave the built-in rows to the built-in entries', () => {
    holdListedSystems(BUILT_IN_ROWS);
    expect(listedSystem('FIFTH_EDITION')).toBeUndefined();
    expect(systemEntry('FIFTH_EDITION').kind).toBe('builtIn');
  });

  it('answer every entry\'s questions for a package before its definition is held, as for no system where it says nothing', () => {
    holdListedSystems([exampleRow()]);
    const entry = systemEntry(EXAMPLE_ID);
    expect(entry.starterPresets).toEqual([{ value: 'blank', label: 'Blank sheet', description: '' }]);
    expect(entry.rollModes).toBeNull();
    expect(entry.conditions).toEqual([]);
    expect(entry.effects).toEqual([]);
    expect(entry.abilitiesTitle).toBe('Abilities');
    expect(entry.coneRule).toBe(NO_SYSTEM.coneRule);
    expect(entry.diagonalRule).toBe(NO_SYSTEM.diagonalRule);
    expect(entry.creatureModel).toBe(NO_SYSTEM.creatureModel);
    expect(entry.creatureScoreNames).toEqual(NO_SYSTEM.creatureScoreNames);
    expect(entry.creatureRollsModelled).toBe(NO_SYSTEM.creatureRollsModelled);
    const sheet = { name: 'Wren' };
    expect(entry.sheetForNewCharacter(sheet)).toBe(sheet);
  });

  it('answer from the definition once it is held: its presets, conditions, roll modes and read formulas', () => {
    holdListedSystems([exampleRow()]);
    expect(holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage())).toBe(true);
    const entry = systemEntry(EXAMPLE_ID);
    if (entry.kind !== 'package') throw new Error('not a package entry');
    expect(entry.definition?.id).toBe(EXAMPLE_ID);
    expect(entry.sheet?.order.length).toBeGreaterThan(0);
    // The example names its own blank sheet, so it is not added again: the server's templates route answers the same.
    expect(entry.starterPresets).toEqual([
      { value: 'blank', label: 'Blank sheet', description: '' },
      { value: 'pilot', label: 'Harbour pilot', description: 'Quick hands and a steady eye for weather.' },
    ]);
    expect(entry.conditions).toEqual(['Soaked', 'Winded', 'Rattled']);
    expect(entry.rollModes).toBeNull();
    expect(heldDefinition(EXAMPLE_ID)?.checksum).toBe(EXAMPLE_CHECKSUM);
  });

  it('leave a package template\'s values no longer on the sheet out of the sheet a new character starts from, and nothing else', () => {
    holdListedSystems([exampleRow()]);
    const sheet = { name: 'Harbour pilot', retired: { motto: { label: 'Motto', value: 'Read the water first.', version: '1.0.0', retiredAt: '2026-11-29T12:00:00.000Z', type: 'text' } } };
    expect(systemEntry(EXAMPLE_ID).sheetForNewCharacter(sheet)).toEqual({ name: 'Harbour pilot' });
    const plain = { name: 'Harbour pilot' };
    expect(systemEntry(EXAMPLE_ID).sheetForNewCharacter(plain)).toBe(plain);
    expect(systemEntry(EXAMPLE_ID).sheetForNewCharacter('text')).toBe('text');
  });

  it('put a blank sheet first where the package names none, and name the roll modes where it rolls twice', () => {
    const definition = examplePackage();
    definition.presets = (definition.presets ?? []).filter((preset) => preset.name !== 'blank');
    definition.dice = { ...definition.dice, advantage: true };
    expect(holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition)).toBe(true);
    const entry = systemEntry(EXAMPLE_ID);
    expect(entry.starterPresets.map((preset) => preset.value)).toEqual(['blank', 'pilot']);
    expect(entry.rollModes).toEqual({ normal: 'Normal', advantage: 'Advantage', disadvantage: 'Disadvantage' });
  });

  it('build a package\'s entry from its definition alone when the list leaves it out, as a disabled one', () => {
    holdListedSystems(BUILT_IN_ROWS);
    expect(holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage())).toBe(true);
    const entry = systemEntry(EXAMPLE_ID);
    if (entry.kind !== 'package') throw new Error('not a package entry');
    expect(entry.label).toBe('Brine & Bellows');
    expect(entry.tint?.text).toBe('text-info-ink');
    expect(entry.licence.name).toBe('AGPL-3.0');
    expect(entry.checksum).toBe(EXAMPLE_CHECKSUM);
  });

  it('drop the held definition when the list names a new checksum for it', () => {
    holdListedSystems([exampleRow()]);
    holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
    holdListedSystems([exampleRow()]);
    expect(heldDefinition(EXAMPLE_ID)).toBeDefined();
    holdListedSystems([exampleRow({ checksum: 'b'.repeat(64), version: '1.1.0' })]);
    expect(heldDefinition(EXAMPLE_ID)).toBeUndefined();
    const entry = systemEntry(EXAMPLE_ID);
    if (entry.kind !== 'package') throw new Error('not a package entry');
    expect(entry.definition).toBeNull();
    expect(entry.checksum).toBe('b'.repeat(64));
  });

  it('keep a held definition when the list leaves its package out, as when it is disabled', () => {
    holdListedSystems([exampleRow()]);
    holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
    holdListedSystems(BUILT_IN_ROWS);
    expect(heldDefinition(EXAMPLE_ID)).toBeDefined();
  });

  it('refuse a definition of another id, of a checksum the list does not name, or whose formulas cannot be read', () => {
    holdListedSystems([exampleRow()]);
    expect(holdDefinition('another-game', EXAMPLE_CHECKSUM, examplePackage())).toBe(false);
    expect(holdDefinition(EXAMPLE_ID, 'b'.repeat(64), examplePackage())).toBe(false);
    const unreadable = examplePackage();
    const group = unreadable.sheet.sections.find((section) => section.type === 'group');
    if (group?.type !== 'group') throw new Error('the example has no group');
    group.fields.push({ id: 'broken', label: 'Broken', type: 'computed', formula: 'nothing_here + 1' });
    expect(holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, unreadable)).toBe(false);
    expect(heldDefinition(EXAMPLE_ID)).toBeUndefined();
  });

  it('hold a package\'s creatures with their formulas read, none for a package without the block, and refuse creatures whose formulas cannot be read', () => {
    holdListedSystems([exampleRow()]);
    expect(systemEntry(EXAMPLE_ID)).toMatchObject({ kind: 'package', creatureSheet: null });
    expect(holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage())).toBe(true);
    const entry = systemEntry(EXAMPLE_ID);
    if (entry.kind !== 'package') throw new Error('not a package entry');
    expect(entry.creatureSheet?.compute({ knack: 65 }).get('knack_tens')).toBe(6);
    expect(heldDefinition(EXAMPLE_ID)?.creatureSheet).toBe(entry.creatureSheet);

    clearInstalledSystems();
    const without = examplePackage();
    delete without.creatures;
    expect(holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, without)).toBe(true);
    expect(systemEntry(EXAMPLE_ID)).toMatchObject({ kind: 'package', creatureSheet: null });

    clearInstalledSystems();
    const unreadable = examplePackage();
    const group = unreadable.creatures?.sections.find((section) => section.type === 'group');
    if (group?.type !== 'group') throw new Error('the example\'s creatures have no group');
    group.fields.push({ id: 'broken', label: 'Broken', type: 'computed', formula: 'luck + 1' });
    expect(holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, unreadable)).toBe(false);
    expect(previewEntry(unreadable, EXAMPLE_CHECKSUM)).toBeNull();
  });

  // The Admin Panel draws a package file's blank sheet before it is imported, from the file itself.
  it('build an entry for a package file being previewed, as for a held one, and hold nothing', () => {
    let heard = 0;
    const stop = subscribeInstalledSystems(() => { heard += 1; });
    const entry = previewEntry(examplePackage(), EXAMPLE_CHECKSUM);
    stop();
    if (entry === null) throw new Error('no entry');
    expect(entry.kind).toBe('package');
    expect(entry.label).toBe('Brine & Bellows');
    expect(entry.tint?.text).toBe('text-info-ink');
    expect(entry.definition?.id).toBe(EXAMPLE_ID);
    expect(entry.sheet?.over({ grit: 41 })).not.toBeNull();
    expect(entry.starterPresets.map((preset) => preset.value)).toEqual(['blank', 'pilot']);
    expect(heard).toBe(0);
    expect(heldDefinition(EXAMPLE_ID)).toBeUndefined();
    expect(systemEntry(EXAMPLE_ID)).toBe(NO_SYSTEM);

    const unreadable = examplePackage();
    const group = unreadable.sheet.sections.find((section) => section.type === 'group');
    if (group?.type !== 'group') throw new Error('the example has no group');
    group.fields.push({ id: 'broken', label: 'Broken', type: 'computed', formula: 'nothing_here + 1' });
    expect(previewEntry(unreadable, EXAMPLE_CHECKSUM)).toBeNull();
  });

  it('tell those listening when what they hold changes, and not when the list is the same', () => {
    let heard = 0;
    const stop = subscribeInstalledSystems(() => { heard += 1; });
    const before = installedSystemsVersion();
    holdListedSystems([exampleRow()]);
    holdListedSystems([exampleRow()]);
    expect(heard).toBe(1);
    holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
    expect(heard).toBe(2);
    expect(installedSystemsVersion()).not.toBe(before);
    stop();
    clearInstalledSystems();
    expect(heard).toBe(2);
  });
});

describe('the registry with a package held', () => {
  it('asks the built-in systems first, then the installed ones, then answers no system', () => {
    holdListedSystems([exampleRow()]);
    expect(systemEntry('FIFTH_EDITION').kind).toBe('builtIn');
    expect(systemEntry(EXAMPLE_ID).kind).toBe('package');
    expect(systemEntry('not-installed').kind).toBe('none');
    expect(systemEntry(null).kind).toBe('none');
  });

  it('knows a held package, and tells a built-in system from it', () => {
    expect(isKnownSystem(EXAMPLE_ID)).toBe(false);
    holdListedSystems([exampleRow()]);
    expect(isKnownSystem(EXAMPLE_ID)).toBe(true);
    expect(isBuiltInSystem(EXAMPLE_ID)).toBe(false);
    expect(isBuiltInSystem('FIFTH_EDITION')).toBe(true);
    clearInstalledSystems();
    holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
    expect(isKnownSystem(EXAMPLE_ID)).toBe(true);
  });

  it('gives the same entry each time it is asked while nothing changes', () => {
    holdListedSystems([exampleRow()]);
    expect(systemEntry(EXAMPLE_ID)).toBe(systemEntry(EXAMPLE_ID));
  });
});

describe('a package\'s short label', () => {
  it('is its name up to 12 characters, and otherwise the first letters of its first three words', () => {
    expect(packageShortLabel('Brine & Bellows')).toBe('B&B');
    expect(packageShortLabel('Tidewardens')).toBe('Tidewardens');
    expect(packageShortLabel('Twelve chars')).toBe('Twelve chars');
    expect(packageShortLabel('Salt and Iron and Stars')).toBe('SaI');
    expect(packageShortLabel('Lighthousekeepers')).toBe('L');
    expect(packageShortLabel('  Old   Harbour   Tales of Rope  ')).toBe('OHT');
  });
});

describe('a package\'s tint', () => {
  it('takes the theme\'s danger, info, success, warning and accent colours, and none draws plain', () => {
    const tints = (['red', 'blue', 'green', 'amber', 'purple', null] as const).map((tint) => {
      holdListedSystems([exampleRow({ tint })]);
      const entry = systemEntry(EXAMPLE_ID);
      return entry.tint;
    });
    expect(tints).toEqual([
      systemEntry('FIFTH_EDITION').tint,
      systemEntry('FANTASY_D20').tint,
      systemEntry('HORROR_D100').tint,
      { bg: 'bg-warning/10', text: 'text-warning-ink', border: 'border-warning/30' },
      { bg: 'bg-accent/10', text: 'text-accent-ink', border: 'border-accent/30' },
      null,
    ]);
    holdListedSystems([exampleRow({ tint: 'chartreuse' })]);
    expect(systemEntry(EXAMPLE_ID).tint).toBeNull();
  });
});
