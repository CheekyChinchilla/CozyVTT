/**
 * How a creature's stat block is read (statBlockReading): as the system its
 * label names, in any campaign; an unlabelled block as the campaign's
 * system where CozyVTT ships it, and as 5E's otherwise, a package campaign
 * included; a package's creature only where its label names a package the
 * page holds with creatures; and a package it does not hold as not held.
 * Row by row against the table the server's reading is held to as well
 * (test/fixtures/statBlockReadings.json, the same file as the server's).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { statBlockReading, type StatBlockReading } from '../statBlockSystem';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '../installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import { LEGACY_GAME_SYSTEMS } from '@/legacy/gameSystemAliases';
import table from '@/test/fixtures/statBlockReadings.json';
import { creatureTemporaryHp } from '@/utils/temporaryHp';

afterEach(() => clearInstalledSystems());

/** A reading as the table writes it. */
function written(reading: StatBlockReading): string {
  if (reading.kind === 'builtIn') return `${reading.named ? 'builtIn' : 'fallback'}:${reading.system}`;
  return reading.kind;
}

/** Holds the table's package as `state` says, as the page holds one: a disabled package is neither listed nor held. */
function hold(state: string): void {
  clearInstalledSystems();
  if (state === 'absent' || state === 'disabled') return;
  holdListedSystems([exampleRow()]);
  if (state === 'listed') return;
  const definition = examplePackage();
  if (state === 'noCreatures') delete definition.creatures;
  expect(holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition)).toBe(true);
}

describe('how a stat block is read on the page', () => {
  it('names the example package in its table', () => {
    expect(table.package).toBe(EXAMPLE_ID);
  });

  it.each(table.rows.map((row) => [row.case, row] as const))('%s', (_case, row) => {
    hold(row.state);
    const statBlock = {
      ...(row.label !== null ? { gameSystem: row.label } : {}),
      ...(row.values ? { values: { knack: 65 } } : {}),
    };
    expect(written(statBlockReading(row.campaign, statBlock))).toBe(row.page);
  });

  it.each(table.rows.map((row) => [row.case, row] as const))('keeps temporary hit points as the table says: %s', (_case, row) => {
    hold(row.state);
    const statBlock = {
      ...(row.label !== null ? { gameSystem: row.label } : {}),
      ...(row.values ? { values: { knack: 65 } } : {}),
    };
    expect(creatureTemporaryHp(row.campaign, statBlock)).toBe(row.temporary);
  });

  it('reads no stat block, or an empty label, as an unlabelled one', () => {
    expect(statBlockReading('HORROR_D100', null)).toEqual({ kind: 'builtIn', system: 'HORROR_D100', named: true });
    expect(statBlockReading('HORROR_D100', { gameSystem: '' })).toEqual({ kind: 'builtIn', system: 'HORROR_D100', named: true });
    expect(statBlockReading(null, undefined)).toEqual({ kind: 'builtIn', system: 'FIFTH_EDITION', named: false });
  });

  it('reads a label an older version wrote as the system it names now', () => {
    const old = Object.keys(LEGACY_GAME_SYSTEMS);
    expect(old.length).toBeGreaterThan(0);
    for (const label of old) {
      for (const campaign of ['FIFTH_EDITION', 'FANTASY_D20', 'HORROR_D100', null, EXAMPLE_ID]) {
        expect(statBlockReading(campaign, { gameSystem: label })).toEqual({ kind: 'builtIn', system: LEGACY_GAME_SYSTEMS[label], named: true });
      }
    }
  });

  it('gives a package not held by its id, and a package held with creatures by its entry', () => {
    expect(statBlockReading('FIFTH_EDITION', { gameSystem: EXAMPLE_ID })).toEqual({ kind: 'notHeld', id: EXAMPLE_ID });
    hold('creatures');
    const reading = statBlockReading('FIFTH_EDITION', { gameSystem: EXAMPLE_ID });
    expect(reading.kind === 'package' && reading.entry.id).toBe(EXAMPLE_ID);
  });
});
