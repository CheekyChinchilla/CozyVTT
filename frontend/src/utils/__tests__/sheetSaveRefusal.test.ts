import { describe, it, expect } from 'vitest';
import { fieldInWords, fieldSentence } from '../rules/fieldInWords';
import { refusedSaveMessage, REFUSED_BOXES_NAMED } from '../sheetSaveRefusal';
import { SHEET_ISSUES_LISTED_MAX } from '@/constants/sheetLimits';

const issue = (path: string, message = 'Too long') => ({ path, message });

describe('refusedSaveMessage', () => {
  it('names a single box with its reason', () => {
    expect(refusedSaveMessage([issue('backstory', 'Can be at most 100,000 characters')], 'schema', 'x')).toBe(
      'Not saved. Backstory can be at most 100,000 characters'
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

  it('says at least so many more when the server sent as many as it ever lists', () => {
    const issues = Array.from({ length: SHEET_ISSUES_LISTED_MAX }, (_unused, i) => issue(`box${i}`));
    expect(refusedSaveMessage(issues, 'schema', 'x')).toMatch(new RegExp(` and at least ${SHEET_ISSUES_LISTED_MAX - REFUSED_BOXES_NAMED} more\\.$`));
    expect(refusedSaveMessage(issues.slice(1), 'schema', 'x')).toMatch(new RegExp(` and ${SHEET_ISSUES_LISTED_MAX - 1 - REFUSED_BOXES_NAMED} more\\.$`));
  });

  it('uses the server message, then the fallback, when no box was named', () => {
    expect(refusedSaveMessage([], 'Sheet refused', 'x')).toBe('Sheet refused');
    expect(refusedSaveMessage([], undefined, 'Failed to save')).toBe('Failed to save');
  });

  it('names each field and its bound in a player\'s words', () => {
    expect(refusedSaveMessage([
      issue('stats.strength.modifier', 'Can be at most 10'),
      issue('attributes.dexterity.score', 'Must be at least 1'),
      issue('hitDice.0.remaining', 'Can be at most 3'),
      issue('spellcasting.cantrips', 'Can hold at most 500 entries'),
    ], 'schema', 'x')).toBe(
      'Not saved. Strength modifier can be at most 10; Dexterity score must be at least 1; '
      + 'Hit dice 1 remaining can be at most 3; Spellcasting cantrips can hold at most 500 entries'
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
    ['statBlock.abilities.str', 'Stat block STR'],
    ['statBlock.traits.0.description', 'Stat block traits 1 description'],
    [`notes.${'x'.repeat(500)}`, `Notes ${'x'.repeat(60)}…`],
  ])('reads %j as %j', (path, words) => {
    expect(fieldInWords(path)).toBe(words);
  });
});

describe('fieldSentence', () => {
  it.each([
    ['notes', 'Can be at most 5,000 characters', 'Notes can be at most 5,000 characters'],
    ['position.x', 'must be a whole number of squares', 'Position x must be a whole number of squares'],
    ['traits', 'Only the first three are used', 'Traits: Only the first three are used'],
    ['name', 'Name is required', 'Name is required'],
    ['', 'must be an object', 'Must be an object'],
  ])('of %j and %j says %j', (path, reason, sentence) => {
    expect(fieldSentence(path, reason)).toBe(sentence);
  });
});
