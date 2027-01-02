/**
 * A creature's values held to another version of their package
 * (game-systems/creatureValues.ts): each kind of change a new version can
 * make to a creature's parts, what of the values stays and what leaves,
 * and that what leaves is written into the stat block so that no value is
 * lost: every value stored before is either kept or found in the notes and
 * traits after.
 */

import { z } from 'zod';
import { creatureForVersion, creatureValuesText, splitCreatureValues } from '../creatureValues';
import * as packageSchema from '../packageSchema';
import { creatureValuesAsText } from '../../utils/rules/packageCreatures';
import { readSystemPackage, type SystemPackage } from '../../validators/systemPackage';
import { bytesOf, exampleCopy } from '../../validators/systemPackage/__fixtures__/refused/cases';
import type { JsonValue } from '../../validators/systemPackage/canonical';
import { STAT_BLOCK_LIMITS } from '../../validators/statBlockLimits';
import { MAX_STAT_BLOCK_LENGTH } from '../../validators/statBlock';
import { PACKAGE_MAX_CREATURE_ROWS } from '../../validators/game-systems/sheetLimits';
import {
  CREATURE_CHANGES, CREATURE_VALUES, creatureField, creatureSection, valuesLost, withCreature,
} from '../../__tests__/helpers/creaturePackage';

type Json = { [key: string]: JsonValue };

/** The example package with the test creature, `change` made to it, as the reader accepts it. */
function version(versionNumber: string, change: (creatures: Json, pkg: Json) => void = () => {}): SystemPackage {
  const pkg = exampleCopy();
  pkg.version = versionNumber;
  withCreature(change)(pkg);
  const read = readSystemPackage(bytesOf(pkg));
  if (!read.ok) throw new Error(`refused: ${JSON.stringify(read.issues)}`);
  return read.definition;
}

const BEFORE = version('1.0.0');

/** When the change is made, from which version. */
const MADE = { beforeVersion: '1.0.0', at: '2026-12-01T10:00:00.000Z' };
const LEAD = 'Values from version 1.0.0 that version 2.0.0 has no place for (2026-12-01):';

describe('each kind of change to a creature\'s parts', () => {
  it.each(CREATURE_CHANGES)('%s: that value leaves, under the label it was stored under, and every other stays the same', (_name, change, left, text) => {
    const after = version('2.0.0', change);
    const values = CREATURE_VALUES();
    const split = splitCreatureValues(values, after, BEFORE);
    expect(split.left).toEqual(left);
    const written = creatureValuesText(split.left, BEFORE, values);
    expect(written).toBe(text);
    // Every value that fits whole is the stored one, the same value.
    for (const [key, value] of Object.entries(split.kept)) {
      if (!Object.prototype.hasOwnProperty.call(left, key)) expect(value).toBe(values[key]);
    }
    expect(valuesLost(values, split.kept, written)).toEqual([]);
  });

  it('the whole creatures block taken away: every value leaves', () => {
    const after = version('2.0.0', (_creatures, pkg) => { delete pkg.creatures; });
    const values = CREATURE_VALUES();
    const split = splitCreatureValues(values, after, BEFORE);
    expect(split.kept).toEqual({});
    expect(split.left).toEqual(values);
    expect(valuesLost(values, split.kept, creatureValuesText(split.left, BEFORE, values))).toEqual([]);
  });

  it('a version that changes only labels, bounds made wider and parts added keeps every value as it is', () => {
    const after = version('2.0.0', (creatures) => {
      creatureField(creatures, 'grit').label = 'Sinew';
      creatureField(creatures, 'nerve').max = 400;
      (creatureField(creatures, 'temper').options as Json[]).push({ id: 'sly', label: 'Sly' });
      (creatureSection(creatures, 'makings').fields as Json[]).push({ id: 'heft', label: 'Heft', type: 'number' });
    });
    const values = CREATURE_VALUES();
    expect(splitCreatureValues(values, after, BEFORE)).toEqual({ kept: values, left: {} });
  });

  it('with the version it was stored under unknown, a part of another type keeps a value that fits it, and one that does not leaves by its key', () => {
    const after = version('2.0.0', (creatures) => {
      const temper = creatureField(creatures, 'temper');
      delete temper.options;
      temper.type = 'text';
      creatureField(creatures, 'habitat').type = 'number';
    });
    const values = CREATURE_VALUES();
    const unknown = splitCreatureValues(values, after, null);
    expect(unknown.kept.temper).toBe('wild');
    expect(unknown.left).toEqual({ habitat: 'Under the pier' });
    expect(creatureValuesText(unknown.left, null)).toBe('habitat: Under the pier');
    // Known, the retyped part's value leaves even where it would fit.
    expect(splitCreatureValues(values, after, BEFORE).left).toEqual({ temper: 'wild', habitat: 'Under the pier' });
  });

  it('a free table keeps a creature\'s most rows, and the rest leave', () => {
    const rows = Array.from({ length: PACKAGE_MAX_CREATURE_ROWS + 2 }, (_, at) => ({ id: `row-${at}`, knack_name: `Knack ${at}` }));
    const split = splitCreatureValues({ knacks: rows }, BEFORE, BEFORE);
    expect((split.kept.knacks as unknown[]).length).toBe(PACKAGE_MAX_CREATURE_ROWS);
    expect(split.left).toEqual({ knacks: rows.slice(PACKAGE_MAX_CREATURE_ROWS) });
  });
});

describe('values written as lines', () => {
  it('are written as creatureValuesAsText writes them wherever the version labels every value', () => {
    const values = CREATURE_VALUES();
    expect(creatureValuesText(values, BEFORE)).toBe(creatureValuesAsText(BEFORE, { values }));
  });

  it('write each piece the version cannot label by its stored key: a key it has no part for, a column, a fixed row or a choice it does not have, a value of another kind', () => {
    const values = {
      grit: 'sixty',
      temper: 'sly',
      mystery: 5,
      knacks: [{ id: 'row-a', knack_name: 'Climb rigging', depth: 3 }],
      senses: { sight: { keen: 17, colour: 'Grey' }, hearing: { keen: 40 } },
      deep: [1, { a: [2, 3] }],
    };
    expect(creatureValuesText(values, BEFORE)).toBe([
      'Knacks: Knack Climb rigging',
      'Senses, Sight: Keenness 17',
      'grit: sixty',
      'temper: sly',
      'knacks: depth 3',
      'senses, sight: colour Grey',
      'senses, hearing: keen 40',
      'mystery: 5',
      'deep: 1',
      'deep: a 2\n3',
    ].join('\n'));
  });
});

describe('a stat block brought to a new version', () => {
  const statBlock = (values: unknown, more: Record<string, unknown> = {}): Record<string, unknown> => ({
    gameSystem: 'brine-and-bellows', ac: 0, speed: '', abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    hpMax: 34, notes: 'Lurks under the pier.', values, ...more,
  });

  it('stays as it is where every value fits', () => {
    expect(creatureForVersion(statBlock(CREATURE_VALUES()), BEFORE, BEFORE, MADE)).toEqual({ kind: 'unchanged' });
    expect(creatureForVersion({ gameSystem: 'brine-and-bellows', ac: 0 }, BEFORE, BEFORE, MADE)).toEqual({ kind: 'unchanged' });
  });

  it('keeps what fits, its label and its most hit points, and writes the rest after its notes', () => {
    const after = version('2.0.0', (creatures) => { creatureField(creatures, 'nerve').max = 200; });
    const result = creatureForVersion(statBlock(CREATURE_VALUES()), after, BEFORE, MADE);
    const { nerve: _moved, ...kept } = CREATURE_VALUES();
    expect(result).toEqual({
      kind: 'changed', cut: false, statBlock: statBlock(kept, { notes: `Lurks under the pier.\n\n${LEAD}\nNerve: 283` }), bare: statBlock(kept),
    });
  });

  it('keeps no values where none fits', () => {
    const after = version('2.0.0', (_creatures, pkg) => { delete pkg.creatures; });
    const result = creatureForVersion(statBlock({ grit: 61 }), after, BEFORE, MADE);
    expect(result).toMatchObject({ kind: 'changed', cut: false });
    if (result.kind !== 'changed') return;
    expect(result.statBlock).not.toHaveProperty('values');
    expect(result.statBlock).toMatchObject({ gameSystem: 'brine-and-bellows', notes: `Lurks under the pier.\n\n${LEAD}\nGrit: 61` });
  });

  it('goes on into further traits past its notes, and cuts only past what a stat block holds, saying so', () => {
    const after = version('2.0.0', (_creatures, pkg) => { delete pkg.creatures; });
    const long = Array.from({ length: PACKAGE_MAX_CREATURE_ROWS }, (_, at) => ({ id: `row-${at}`, knack_name: `K${7_100_000 + at} `.padEnd(900, 'x') }));
    const traits = Array.from({ length: 3 }, (_, at) => ({ name: `Habit ${at}`, description: 'Bites.' }));
    const fits = creatureForVersion(statBlock({ knacks: long.slice(0, 20) }, { traits }), after, BEFORE, MADE);
    if (fits.kind !== 'changed') throw new Error('nothing moved');
    expect(fits.cut).toBe(false);
    const kept = fits.statBlock as { notes: string; traits: { name: string; description: string }[] };
    expect(kept.notes.length).toBeLessThanOrEqual(STAT_BLOCK_LIMITS.maxNotesLength);
    expect(kept.traits.slice(0, 3)).toEqual(traits);
    expect(kept.traits.slice(3).map((trait) => trait.name)).toEqual(kept.traits.slice(3).map((_, at) => `Values (part ${at + 2})`));
    const written = JSON.stringify(kept);
    expect(long.slice(0, 20).filter((row) => !written.includes(row.knack_name.slice(0, 9)))).toEqual([]);

    const tooMuch = creatureForVersion(statBlock({ knacks: long, more: long.map((row) => row.knack_name) }), after, BEFORE, MADE);
    if (tooMuch.kind !== 'changed') throw new Error('nothing moved');
    expect(tooMuch.cut).toBe(true);
    expect(JSON.stringify(tooMuch.statBlock).length).toBeLessThanOrEqual(MAX_STAT_BLOCK_LENGTH);
  });

  it('numbers the traits a second change writes on from the first change\'s, so no two have one name', () => {
    const after = version('2.0.0', (_creatures, pkg) => { delete pkg.creatures; });
    const long = Array.from({ length: 20 }, (_, at) => ({ id: `row-${at}`, knack_name: `K${7_100_000 + at} `.padEnd(900, 'x') }));
    const first = creatureForVersion(statBlock({ knacks: long }), after, BEFORE, MADE);
    if (first.kind !== 'changed') throw new Error('nothing moved');
    const firstNames = (first.statBlock.traits as { name: string }[]).map((trait) => trait.name);
    expect(firstNames.length).toBeGreaterThan(1);
    const second = creatureForVersion({ ...first.statBlock, values: { knacks: long } }, after, BEFORE, MADE);
    if (second.kind !== 'changed') throw new Error('nothing moved');
    const names = (second.statBlock.traits as { name: string }[]).map((trait) => trait.name);
    expect(second.cut).toBe(false);
    expect(names.slice(0, firstNames.length)).toEqual(firstNames);
    expect(names).toEqual(names.map((_, at) => `Values (part ${at + 2})`));
  });

  it('is not stored where what it would keep is not values the new version takes as they are', () => {
    const after = version('2.0.0', (creatures) => { creatureField(creatures, 'nerve').max = 200; });
    const schema = jest.spyOn(packageSchema, 'buildCreatureValuesSchema');
    try {
      schema.mockReturnValue(z.strictObject({}));
      expect(creatureForVersion(statBlock(CREATURE_VALUES()), after, BEFORE, MADE)).toEqual({ kind: 'failed' });
      // Taken, but not as they are.
      schema.mockReturnValue(z.record(z.string(), z.unknown()).transform(() => ({ grit: 1 })));
      expect(creatureForVersion(statBlock(CREATURE_VALUES()), after, BEFORE, MADE)).toEqual({ kind: 'failed' });
    } finally {
      schema.mockRestore();
    }
    expect(creatureForVersion(statBlock(CREATURE_VALUES()), after, BEFORE, MADE)).toMatchObject({ kind: 'changed' });
  });

  it('writes values that are no object under their key', () => {
    const result = creatureForVersion(statBlock('grit 61'), BEFORE, BEFORE, MADE);
    // From a version of the same number, which goes unsaid.
    expect(result).toMatchObject({ kind: 'changed', statBlock: { notes: 'Lurks under the pier.\n\nValues that version 1.0.0 has no place for (2026-12-01):\nvalues: grit 61' } });
    if (result.kind === 'changed') expect(result.statBlock).not.toHaveProperty('values');
  });
});
