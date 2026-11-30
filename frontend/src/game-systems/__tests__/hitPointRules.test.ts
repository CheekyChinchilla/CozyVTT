/**
 * The hit point rules the page holds for a game system: a built-in system's
 * from the shared rules, an installed package's from its definition once it
 * is held (read by the shared rules/packageSheet.ts, as the server's entry
 * reads them), and none for anything else.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { hitPointRules } from '../hitPointRules';
import { systemRules } from '@/utils/rules/systemRules';
import { extractCharacterHp } from '@/utils/characterHp';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '../installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import type { SystemPackage } from '@/utils/rules/packageDefinition';

/** The example package with its hit points' resource replaced by `stamina`. */
function withStamina(stamina: Record<string, unknown>): SystemPackage {
  const definition = examplePackage();
  definition.sheet.sections[3] = { id: 'stamina', type: 'resource', title: 'Stamina', ...stamina } as SystemPackage['sheet']['sections'][number];
  return definition;
}

function hold(definition: SystemPackage = examplePackage()): void {
  holdListedSystems([exampleRow()]);
  expect(holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition)).toBe(true);
}

afterEach(() => clearInstalledSystems());

describe('hitPointRules', () => {
  it.each(['FIFTH_EDITION', 'FANTASY_D20', 'HORROR_D100', null, undefined, 'SOMETHING_ELSE'])('answers as the shared rules do for %s', (system) => {
    const rules = hitPointRules(system);
    expect(rules.hitPoints).toEqual(systemRules(system).hitPoints);
    const sheet = { hp: { maximum: 27, current: 11, temporary: 4 }, hitPoints: { maximum: 12, current: 3 } };
    expect(rules.hitPointMaximum(sheet)).toBe(systemRules(system).hitPointMaximum(sheet));
  });

  it("is a package's resource, with the maximum its formula comes to, once its definition is held", () => {
    hold();
    const rules = hitPointRules(EXAMPLE_ID);
    expect(rules.hitPoints).toEqual({ field: 'stamina', temporary: false, stopsAtZero: true });
    expect(rules.hitPointMaximum({ grit: 40, nerve: 55 })).toBe(9);
    expect(extractCharacterHp(rules, { grit: 40, nerve: 55, stamina: { current: 6 } })).toEqual({ current: 6, max: 9, temp: 0 });
    // A resource not written yet is full.
    expect(extractCharacterHp(rules, { grit: 40, nerve: 55 })).toEqual({ current: 9, max: 9, temp: 0 });
  });

  it("reads a package's own maximum, and a stored one with temporary points", () => {
    hold(withStamina({ max: 12 }));
    expect(extractCharacterHp(hitPointRules(EXAMPLE_ID), { stamina: { current: 6, maximum: 99 } })).toEqual({ current: 6, max: 12, temp: 0 });
    clearInstalledSystems();
    hold(withStamina({ temporary: true }));
    expect(hitPointRules(EXAMPLE_ID).hitPoints).toEqual({ field: 'stamina', temporary: true, stopsAtZero: true });
    expect(extractCharacterHp(hitPointRules(EXAMPLE_ID), { stamina: { current: 6, maximum: 9, temporary: 2 } })).toEqual({ current: 6, max: 9, temp: 2 });
  });

  it('does not stop at 0 where the resource says belowZero, so the roster and the token bar show hit points below zero', () => {
    hold(withStamina({ max: 12, belowZero: true }));
    expect(hitPointRules(EXAMPLE_ID).hitPoints).toEqual({ field: 'stamina', temporary: false, stopsAtZero: false });
    expect(extractCharacterHp(hitPointRules(EXAMPLE_ID), { stamina: { current: -4 } })).toEqual({ current: -4, max: 12, temp: 0 });
  });

  it('has no maximum where the package gives 0, which leaves nothing to track', () => {
    hold(withStamina({ max: 0 }));
    expect(hitPointRules(EXAMPLE_ID).hitPointMaximum({})).toBeNull();
    expect(extractCharacterHp(hitPointRules(EXAMPLE_ID), { stamina: { current: 0 } })).toBeNull();
  });

  it('is none for a package whose definition is not held, or that names no hit points', () => {
    holdListedSystems([exampleRow()]);
    expect(hitPointRules(EXAMPLE_ID).hitPoints).toBeNull();
    const definition = examplePackage();
    delete definition.table?.hitPoints;
    hold(definition);
    expect(hitPointRules(EXAMPLE_ID).hitPoints).toBeNull();
    expect(hitPointRules(EXAMPLE_ID).hitPointMaximum({ grit: 40, nerve: 55 })).toBeNull();
  });
});
