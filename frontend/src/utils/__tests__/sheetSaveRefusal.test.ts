import { describe, it, expect } from 'vitest';
import { fieldInWords, refusedSaveMessage, REFUSED_BOXES_NAMED } from '../sheetSaveRefusal';

const issue = (path: string, message = 'Too long') => ({ path, message });

describe('refusedSaveMessage', () => {
  it('names a single box with its reason', () => {
    expect(refusedSaveMessage([issue('backstory', 'Can be at most 100,000 characters')], 'schema', 'x')).toBe(
      'Not saved. Backstory: Can be at most 100,000 characters'
    );
  });

  it('names all of the boxes up to the limit, separated by semicolons', () => {
    const issues = Array.from({ length: REFUSED_BOXES_NAMED }, (_unused, i) => issue(`box${i}`));
    const text = refusedSaveMessage(issues, 'schema', 'x');
    expect(text.split('; ')).toHaveLength(REFUSED_BOXES_NAMED);
    expect(text).not.toContain('more');
  });

  it('counts the boxes past the limit', () => {
    const issues = Array.from({ length: REFUSED_BOXES_NAMED + 2 }, (_unused, i) => issue(`box${i}`));
    expect(refusedSaveMessage(issues, 'schema', 'x')).toMatch(/ and 2 more\.$/);
  });

  it('uses the server message, then the fallback, when no box was named', () => {
    expect(refusedSaveMessage([], 'Sheet refused', 'x')).toBe('Sheet refused');
    expect(refusedSaveMessage([], undefined, 'Failed to save')).toBe('Failed to save');
  });

  // A 5E Strength of 35 was refused as "stats.strength.modifier: Too big:
  // expected number to be <=10", the server's path and words.
  it('names each field and its bound in a player\'s words', () => {
    expect(refusedSaveMessage([
      issue('stats.strength.modifier', 'Too big: expected number to be <=10'),
      issue('attributes.dexterity.score', 'Too small: expected number to be >=1'),
      issue('hitDice.0.remaining', 'Too big: expected number to be <=3'),
      issue('spellcasting.cantrips', 'Can hold at most 500 entries'),
    ], 'schema', 'x')).toBe(
      'Not saved. Strength modifier: Can be at most 10; Dexterity score: Must be at least 1; '
      + 'Hit dice 1 remaining: Can be at most 3; Spellcasting cantrips: Can hold at most 500 entries'
    );
  });

  it('gives a reason about the whole sheet without a field name', () => {
    expect(refusedSaveMessage([issue('', 'Unknown key')], 'schema', 'x')).toBe('Not saved. Unknown key');
  });
});

describe('fieldInWords', () => {
  it.each([
    ['spellcasting.spellSaveDC', 'Spellcasting spell save DC'],
    ['hp.maximum', 'HP maximum'],
    ['armorClass.total', 'Armor class total'],
    ['spellcasting.spellAttackBonus.bonus', 'Spellcasting spell attack bonus'],
    ['skills.sleightOfHand.bonus', 'Sleight of Hand bonus'],
    ['skills.animalHandling.otherBonus', 'Animal Handling other bonus'],
    ['skills.crafting.bonus', 'Crafting bonus'],
    ['experiencePoints', 'Experience points'],
  ])('reads %j as %j', (path, words) => {
    expect(fieldInWords(path)).toBe(words);
  });
});
