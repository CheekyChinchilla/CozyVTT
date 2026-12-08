/**
 * What the table calls hit points: "HP" for a system CozyVTT ships and for
 * none, and an installed package's own word once the page holds its
 * definition, for a character the resource its table names and for a
 * creature its stat block's label.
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

const creature = { gameSystem: EXAMPLE_ID, values: {} };

afterEach(() => clearInstalledSystems());

describe('hit point words', () => {
  it.each(['FIFTH_EDITION', 'FANTASY_D20', 'HORROR_D100', null, undefined, 'SOMETHING_ELSE'])('are HP, Hit Points and hit points for %s', (system) => {
    expect(HIT_POINT_WORDS).toEqual({ short: 'HP', title: 'Hit Points', text: 'hit points' });
    expect(characterHitPointWords(system)).toEqual(HIT_POINT_WORDS);
    expect(creatureHitPointWords(system, null)).toEqual(HIT_POINT_WORDS);
    expect(creatureHitPointWords(system, undefined)).toEqual(HIT_POINT_WORDS);
    expect(tokenHitPointWords({ characterId: null }, system)).toEqual(HIT_POINT_WORDS);
  });

  it("are a package's own once its definition is held: its sheet's for a character, its stat block's for a creature", () => {
    holdListedSystems([exampleRow()]);
    expect(characterHitPointWords(EXAMPLE_ID)).toEqual(HIT_POINT_WORDS);
    hold();
    expect(characterHitPointWords(EXAMPLE_ID)).toEqual(VIGOR);
    expect(creatureHitPointWords(EXAMPLE_ID, creature)).toEqual(HEART);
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
    expect(creatureHitPointWords(EXAMPLE_ID, creature)).toEqual(HIT_POINT_WORDS);
    expect(creatureHitPointWords(EXAMPLE_ID, undefined)).toEqual(HIT_POINT_WORDS);
  });

  it("are a creature's by the system its stat block is read as: a built-in one's, or an unlabelled one's, says HP", () => {
    hold();
    expect(creatureHitPointWords(EXAMPLE_ID, { gameSystem: 'FIFTH_EDITION' })).toEqual(HIT_POINT_WORDS);
    expect(creatureHitPointWords(EXAMPLE_ID, { values: {} })).toEqual(HIT_POINT_WORDS);
  });

  it("are the campaign package's creatures' word for a creature whose stat block the page is not sent, as a player's is not", () => {
    hold();
    expect(creatureHitPointWords(EXAMPLE_ID, undefined)).toEqual(HEART);
    expect(creatureHitPointWords(EXAMPLE_ID, null)).toEqual(HEART);
    expect(tokenHitPointWords({ characterId: null }, EXAMPLE_ID)).toEqual(HEART);
  });

  it("are HP for such a creature while the page does not hold the campaign package's definition", () => {
    holdListedSystems([exampleRow()]);
    expect(creatureHitPointWords(EXAMPLE_ID, undefined)).toEqual(HIT_POINT_WORDS);
  });

  it("are a token's character's, or its creature's own", () => {
    hold();
    expect(tokenHitPointWords({ characterId: 'character-1', statBlock: null }, EXAMPLE_ID)).toEqual(VIGOR);
    expect(tokenHitPointWords({ characterId: null, statBlock: creature }, EXAMPLE_ID)).toEqual(HEART);
    expect(tokenHitPointWords({ characterId: null, statBlock: creature }, 'FIFTH_EDITION')).toEqual(HEART);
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
