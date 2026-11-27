/**
 * The conditions of an installed game system: the token editor lists the
 * package's names in a campaign of it, and a token's badge shows the
 * abbreviation the package gives each. Until the page holds the package's
 * definition, and for a package it does not hold at all, both answer as for
 * no system. The built-in systems' lists and badges are pinned in
 * conditions.test.ts.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { CONDITION_ABBREVIATIONS, conditionAbbreviation, conditionsOffered, effectsOffered } from '../conditions';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '@/game-systems/installedSystems';
import { NO_SYSTEM, builtInEntries, systemEntry } from '@/game-systems/registry';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import type { SystemPackage } from '@/utils/rules/packageDefinition';

/** The example package with its conditions replaced. */
function withConditions(conditions: { name: string; abbreviation: string }[]): SystemPackage {
  const definition = examplePackage();
  definition.table = { ...definition.table, conditions };
  return definition;
}

beforeEach(() => clearInstalledSystems());

describe("a package campaign's conditions", () => {
  it("are the package's names once its definition is held, with no effects", () => {
    holdListedSystems([exampleRow()]);
    holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
    expect(conditionsOffered(EXAMPLE_ID)).toEqual(['Soaked', 'Winded', 'Rattled']);
    expect(effectsOffered(EXAMPLE_ID)).toEqual([]);
  });

  it('are none while the definition is not held, and none for a package the page does not hold at all', () => {
    expect(conditionsOffered(EXAMPLE_ID)).toEqual([]);
    holdListedSystems([exampleRow()]);
    expect(conditionsOffered(EXAMPLE_ID)).toEqual([]);
    expect(effectsOffered(EXAMPLE_ID)).toEqual([]);
  });

  it('are none again once an update drops the held definition, and the new ones once it is held', () => {
    holdListedSystems([exampleRow()]);
    holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
    const updated = 'b'.repeat(64);
    holdListedSystems([exampleRow({ checksum: updated })]);
    expect(conditionsOffered(EXAMPLE_ID)).toEqual([]);
    holdDefinition(EXAMPLE_ID, updated, withConditions([{ name: 'Becalmed', abbreviation: 'BC' }]));
    expect(conditionsOffered(EXAMPLE_ID)).toEqual(['Becalmed']);
  });
});

describe("a package condition's badge", () => {
  it("is the package's abbreviation, however the name is typed", () => {
    holdListedSystems([exampleRow()]);
    holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
    const entry = systemEntry(EXAMPLE_ID);
    expect(conditionAbbreviation('Soaked', entry)).toBe('SK');
    expect(conditionAbbreviation('  winded ', entry)).toBe('WD');
    expect(conditionAbbreviation('RATTLED', entry)).toBe('RT');
  });

  it('is up to four characters, as the package gives it', () => {
    holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, withConditions([
      { name: 'Storm-tossed', abbreviation: 'STRM' },
      { name: 'Ember', abbreviation: '\u{1f525}' },
    ]));
    const entry = systemEntry(EXAMPLE_ID);
    expect(conditionAbbreviation('Storm-tossed', entry)).toBe('STRM');
    expect(conditionAbbreviation('Ember', entry)).toBe('\u{1f525}');
  });

  // A token keeps what it carries when the package changes, or from before
  // the campaign's package listed it, and the GM can type any condition.
  it("is the first two letters for a condition the package does not list, never another system's code", () => {
    holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
    const entry = systemEntry(EXAMPLE_ID);
    expect(conditionAbbreviation('Invisible', entry)).toBe('IN');
    expect(conditionAbbreviation('Major Wound', entry)).toBe('MA');
    expect(conditionAbbreviation('Old Mark', entry)).toBe('OL');
    expect(conditionAbbreviation('', entry)).toBe('?');
  });

  it('finds only a listed name of its own, however the condition is named', () => {
    holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, withConditions([{ name: 'Soaked', abbreviation: 'SK' }]));
    const entry = systemEntry(EXAMPLE_ID);
    for (const name of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
      expect(conditionAbbreviation(name, entry)).toBe(name.slice(0, 2).toUpperCase());
    }
  });

  it('answers as for no system while the definition is not held, and the abbreviation once it is', () => {
    holdListedSystems([exampleRow()]);
    const waiting = systemEntry(EXAMPLE_ID);
    expect(conditionAbbreviation('Soaked', waiting)).toBe('SO');
    expect(conditionAbbreviation('Invisible', waiting)).toBe(conditionAbbreviation('Invisible', NO_SYSTEM));
    holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
    expect(conditionAbbreviation('Soaked', systemEntry(EXAMPLE_ID))).toBe('SK');
  });

  it("leaves another package's and every built-in system's badges as they were", () => {
    holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
    const names = [...CONDITION_ABBREVIATIONS.keys(), 'Soaked', 'Cursed', 'Frightened 2', ''];
    for (const entry of [...builtInEntries(), NO_SYSTEM, systemEntry('another-game')]) {
      for (const name of names) expect(conditionAbbreviation(name, entry)).toBe(conditionAbbreviation(name));
    }
  });
});
