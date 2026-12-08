/**
 * What the table calls hit points: "HP" for a system CozyVTT ships and for
 * none, and an installed package's own word once the page holds its
 * definition, for a character the resource its table names and for a
 * creature the campaign's package's label for a creature's, the same for
 * the GM and for a player, whatever the creature's stat block.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { characterHitPointWords, creatureHitPointWords, HIT_POINT_WORDS, shownWord, temporaryItem, tokenHitPointWords } from '../hitPointWords';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '../installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import type { SystemPackage } from '@/utils/rules/packageDefinition';

const VIGOR = { short: 'Vigor', title: 'Vigor', text: 'Vigor' };
const HEART = { short: 'Heart', title: 'Heart', text: 'Heart' };

/** The example package, its hit points' resource titled Vigor and its creatures' labelled Heart. */
function ownWords(): SystemPackage {
  const definition = examplePackage();
  definition.sheet.sections[3] = { id: 'stamina', type: 'resource', title: 'Vigor', max: 12 };
  definition.creatures!.hitPoints = { ...definition.creatures!.hitPoints, label: 'Heart' };
  return definition;
}

function hold(definition: SystemPackage = ownWords()): void {
  holdListedSystems([exampleRow()]);
  expect(holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition)).toBe(true);
}

afterEach(() => clearInstalledSystems());

describe('hit point words', () => {
  it.each(['FIFTH_EDITION', 'FANTASY_D20', 'HORROR_D100', null, undefined, 'SOMETHING_ELSE'])('are HP, Hit Points and hit points for %s', (system) => {
    expect(HIT_POINT_WORDS).toEqual({ short: 'HP', title: 'Hit Points', text: 'hit points' });
    expect(characterHitPointWords(system)).toEqual(HIT_POINT_WORDS);
    expect(creatureHitPointWords(system)).toEqual(HIT_POINT_WORDS);
    expect(tokenHitPointWords({ characterId: null }, system)).toEqual(HIT_POINT_WORDS);
  });

  it("are a package's own once its definition is held: its sheet's for a character, its creatures' for a creature", () => {
    holdListedSystems([exampleRow()]);
    expect(characterHitPointWords(EXAMPLE_ID)).toEqual(HIT_POINT_WORDS);
    hold();
    expect(characterHitPointWords(EXAMPLE_ID)).toEqual(VIGOR);
    expect(creatureHitPointWords(EXAMPLE_ID)).toEqual(HEART);
  });

  it('read a resource field in a group by its label', () => {
    const definition = ownWords();
    delete definition.table!.hitPoints;
    definition.table!.hitPoints = 'strain';
    hold(definition);
    expect(characterHitPointWords(EXAMPLE_ID)).toEqual({ short: 'Strain', title: 'Strain', text: 'Strain' });
  });

  it('are HP where the package names no hit points, or its creatures have no label', () => {
    const definition = ownWords();
    delete definition.table!.hitPoints;
    delete definition.creatures!.hitPoints!.label;
    hold(definition);
    expect(characterHitPointWords(EXAMPLE_ID)).toEqual(HIT_POINT_WORDS);
    expect(creatureHitPointWords(EXAMPLE_ID)).toEqual(HIT_POINT_WORDS);
  });

  it("are the campaign's for every creature on its table, the GM's page and a player's alike, whatever its stat block", () => {
    hold();
    // A player's page is sent no stat block; the GM's holds it.
    expect(tokenHitPointWords({ characterId: null }, EXAMPLE_ID)).toEqual(HEART);
    for (const statBlock of [{ gameSystem: EXAMPLE_ID, values: {} }, { gameSystem: 'FIFTH_EDITION' }, { values: {} }, null]) {
      const token = { characterId: null, statBlock };
      expect(tokenHitPointWords(token, EXAMPLE_ID)).toEqual(HEART);
      expect(tokenHitPointWords(token, 'FIFTH_EDITION')).toEqual(HIT_POINT_WORDS);
    }
  });

  it("are HP for such a creature while the page does not hold the campaign package's definition", () => {
    holdListedSystems([exampleRow()]);
    expect(creatureHitPointWords(EXAMPLE_ID)).toEqual(HIT_POINT_WORDS);
  });

  it("are a token's character's, or the campaign's creatures'", () => {
    hold();
    expect(tokenHitPointWords({ characterId: 'character-1' }, EXAMPLE_ID)).toEqual(VIGOR);
    expect(tokenHitPointWords({ characterId: null }, EXAMPLE_ID)).toEqual(HEART);
  });
});

describe('a word where room is short', () => {
  it('is shown whole up to 24 characters', () => {
    expect(shownWord('HP')).toBe('HP');
    expect(shownWord('x'.repeat(24))).toBe('x'.repeat(24));
  });

  it('is cut at 24 characters, at a whole character, with an ellipsis in what is cut', () => {
    expect(shownWord('x'.repeat(200))).toBe(`${'x'.repeat(23)}…`);
    expect(shownWord('🛡'.repeat(30))).toBe(`${'🛡'.repeat(23)}…`);
  });
});

describe('the Temporary item of a menu', () => {
  it('ends in three dots, as an item that opens a window does', () => {
    expect(temporaryItem('HP')).toEqual({ label: 'Temporary HP...' });
    expect(temporaryItem('Vigor')).toEqual({ label: 'Temporary Vigor...' });
  });

  it('ends at the cut of a long word, with the whole name as its title', () => {
    const long = 'x'.repeat(40);
    expect(temporaryItem(long)).toEqual({ label: `Temporary ${'x'.repeat(23)}…`, title: `Temporary ${long}...` });
  });
});
