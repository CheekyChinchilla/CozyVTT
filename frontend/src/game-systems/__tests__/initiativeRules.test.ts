/**
 * What the page says a character's initiative is: a built-in system's from
 * the shared rules, an installed package's from its definition once it is
 * held (read by the shared rules/packageInitiative.ts, as the server's entry
 * reads it), and none for anything else.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { characterInitiative } from '../initiativeRules';
import { resolveCharacterInitiative } from '@/utils/rules/initiative';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '../installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import type { PackageInitiative, SystemPackage } from '@/utils/rules/packageDefinition';

function hold(definition: SystemPackage = examplePackage()): void {
  holdListedSystems([exampleRow()]);
  expect(holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition)).toBe(true);
}

/** The example package with its initiative replaced by `initiative`. */
function withInitiative(initiative: PackageInitiative): SystemPackage {
  const definition = examplePackage();
  definition.table = { ...definition.table, initiative };
  return definition;
}

afterEach(() => clearInstalledSystems());

describe('characterInitiative', () => {
  const sheets = [
    { stats: { dexterity: { score: 14, modifier: 2 } }, initiativeAdvantage: true },
    { initiative: { usedStat: 'perception' }, level: 3 },
    { characteristics: { DEX: 65 } },
    null,
  ];

  it.each(['FIFTH_EDITION', 'FANTASY_D20', 'HORROR_D100', null, undefined, 'SOMETHING_ELSE'])('answers as the shared rules do for %s', (system) => {
    for (const sheet of sheets) expect(characterInitiative(system, sheet)).toEqual(resolveCharacterInitiative(system, sheet));
  });

  it("is a package's roll with the sheet's numbers in it, once its definition is held", () => {
    hold();
    // knack 65: the package's Quickness, floor(knack / 10), is 6.
    expect(characterInitiative(EXAMPLE_ID, { knack: 65 })).toEqual({ kind: 'roll', expression: '1d10 + 6', label: '1d10 + 6' });
    // A placeholder with no number on the sheet counts as 0.
    expect(characterInitiative(EXAMPLE_ID, {})).toEqual({ kind: 'roll', expression: '1d10 + 0', label: '1d10 + 0' });
  });

  it("is a package field's number, named as the package names the field", () => {
    hold(withInitiative({ kind: 'field', field: 'knack' }));
    expect(characterInitiative(EXAMPLE_ID, { knack: 65 })).toEqual({ kind: 'fixed', value: 65, label: 'Knack 65' });
    expect(characterInitiative(EXAMPLE_ID, { knack: 'quick' })).toBeNull();
  });

  it('is none for a package that gives no initiative rule, or whose definition is not held', () => {
    holdListedSystems([exampleRow()]);
    expect(characterInitiative(EXAMPLE_ID, { knack: 65 })).toBeNull();
    hold(withInitiative({ kind: 'none' }));
    expect(characterInitiative(EXAMPLE_ID, { knack: 65 })).toBeNull();
  });
});
