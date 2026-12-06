/**
 * A Fantasy d20 ability score, and Save pressed straight from its box.
 *
 * Leaving the box puts a score past 30 back to 30. A Save in that click went
 * out with the modifier, and every total worked out from it, still from the
 * score typed: the server refused the modifier, and the totals were stored
 * from the old score.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { FantasyD20CharacterEditor } from '../FantasyD20CharacterEditor';
import type { CharacterData } from '../../../../types';
import { SHEET_ABILITY_SCORE_MAX } from '@/constants/sheetLimits';
import {
  fantasyD20ArmorClass,
  fantasyD20BulkLimits,
  fantasyD20ClassDC,
  fantasyD20PerceptionTotal,
  fantasyD20SaveTotal,
  fantasyD20SkillTotal,
  fantasyD20SpellAttack,
  fantasyD20SpellDC,
} from '@/utils/rules/fantasyD20';
import { fantasyD20Character } from './fantasyD20Fixture';

vi.mock('@/hooks/queries', () => ({
  useServerConfigQuery: () => ({ data: undefined }),
}));

type ActEnvironment = typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

interface SavedSheet {
  attributes: Record<string, { score: number; modifier: number }>;
  savingThrows: Record<'fortitude' | 'reflex' | 'will', { bonus: number }>;
  perception: { bonus: number };
  skills: Record<string, { bonus: number }>;
  armorClass: { total: number };
  classDC: { total: number };
  bulk: { encumbered: number; maximum: number };
  hp: { maximum: number };
  spellcasting: { spellAttackBonus: { bonus: number }; spellDC: { dc: number } };
}

/**
 * Type a score, leave the box and press Save as a browser does, with React
 * scheduling as it does there: the click comes before work React leaves for
 * later. What Save sent.
 */
async function typeAndSave(ability: string, overrides: Record<string, unknown> = {}): Promise<SavedSheet> {
  const onSave = vi.fn<(data: CharacterData) => Promise<void>>().mockResolvedValue(undefined);
  render(<FantasyD20CharacterEditor character={fantasyD20Character(overrides)} onSave={onSave} onCancel={vi.fn()} />);
  const box = screen.getByLabelText(`${ability} score`);
  fireEvent.change(box, { target: { value: '35' } });
  (globalThis as ActEnvironment).IS_REACT_ACT_ENVIRONMENT = false;
  box.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  // The work React does before the next event: none of it waits for a timer.
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
  screen.getByRole('button', { name: 'Save' }).dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await waitFor(() => expect(onSave).toHaveBeenCalled());
  return onSave.mock.calls[0][0] as unknown as SavedSheet;
}

afterEach(() => {
  (globalThis as ActEnvironment).IS_REACT_ACT_ENVIRONMENT = true;
});

describe('Save pressed straight from a Fantasy d20 score past the bounds', () => {
  it('sends the score held to them, with its modifier and the totals from Dexterity', async () => {
    const saved = await typeAndSave('Dexterity');
    expect(saved.attributes.dexterity).toEqual({ score: SHEET_ABILITY_SCORE_MAX, modifier: 10 });
    expect(saved.savingThrows.reflex.bonus).toBe(fantasyD20SaveTotal(saved, 'reflex'));
    expect(saved.savingThrows.reflex.bonus).toBe(10);
    expect(saved.skills.acrobatics.bonus).toBe(fantasyD20SkillTotal(saved, saved.skills.acrobatics));
    expect(saved.skills.acrobatics.bonus).toBe(10);
    expect(saved.armorClass.total).toBe(fantasyD20ArmorClass(saved));
    expect(saved.armorClass.total).toBe(20);
  });

  it('sends the totals from Strength: Athletics, the Class DC and the Bulk limits', async () => {
    const saved = await typeAndSave('Strength');
    expect(saved.attributes.strength).toEqual({ score: SHEET_ABILITY_SCORE_MAX, modifier: 10 });
    expect(saved.skills.athletics.bonus).toBe(10);
    expect(saved.classDC.total).toBe(fantasyD20ClassDC(saved));
    expect(saved.classDC.total).toBe(20);
    const { encumbered, maximum } = fantasyD20BulkLimits(10);
    expect(saved.bulk).toMatchObject({ encumbered, maximum });
  });

  it('sends the totals from Wisdom', async () => {
    const wisdom = await typeAndSave('Wisdom');
    expect(wisdom.savingThrows.will.bonus).toBe(10);
    expect(wisdom.perception.bonus).toBe(fantasyD20PerceptionTotal(wisdom));
    expect(wisdom.perception.bonus).toBe(10);
  });

  it('sends the totals from Constitution', async () => {
    const constitution = await typeAndSave('Constitution', { hp: { maximum: 18, ancestryHp: 8, classHpPerLevel: 10, current: 18, temporary: 0, resistances: [], immunities: [], weaknesses: [] } });
    expect(constitution.savingThrows.fortitude.bonus).toBe(10);
    expect(constitution.hp.maximum).toBe(28);
  });

  it('sends the spell attack and DC from the key attribute', async () => {
    const intelligence = await typeAndSave('Intelligence');
    expect(intelligence.spellcasting.spellAttackBonus.bonus).toBe(fantasyD20SpellAttack(intelligence));
    expect(intelligence.spellcasting.spellAttackBonus.bonus).toBe(10);
    expect(intelligence.spellcasting.spellDC.dc).toBe(fantasyD20SpellDC(intelligence));
    expect(intelligence.spellcasting.spellDC.dc).toBe(20);
  });
});
