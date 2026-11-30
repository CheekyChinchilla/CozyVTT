/**
 * An ability score past what a sheet stores.
 *
 * A Strength of 35 showed its modifier with no word on screen. Leaving the
 * box put the score back to 30, and a Save pressed in the same click went out
 * with 30 and the modifier still worked out from 35, before the editor caught
 * up: the server refused the modifier, named by its stored path.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { FifthEditionCharacterEditor } from '../FifthEditionCharacterEditor';
import type { CharacterData } from '../../../../types';
import { SHEET_ABILITY_SCORE_MAX, SHEET_ABILITY_SCORE_MIN } from '@/constants/sheetLimits';
import { fifthEditionCharacter } from './fifthEditionFixture';

vi.mock('@/hooks/queries', () => ({
  useServerConfigQuery: () => ({ data: undefined }),
}));

type ActEnvironment = typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

function open(overrides: Record<string, unknown> = {}) {
  const onSave = vi.fn<(data: CharacterData) => Promise<void>>().mockResolvedValue(undefined);
  render(<FifthEditionCharacterEditor character={fifthEditionCharacter(overrides)} onSave={onSave} onCancel={vi.fn()} />);
  return { onSave, strength: screen.getByLabelText('Strength score') };
}

/**
 * Type a score, leave the box and press Save as a browser does, with React
 * scheduling as it does there: the click comes before work React leaves for
 * later. What Save sent.
 */
async function typeAndSave(box: HTMLElement, value: string, onSave: ReturnType<typeof open>['onSave']) {
  fireEvent.change(box, { target: { value } });
  (globalThis as ActEnvironment).IS_REACT_ACT_ENVIRONMENT = false;
  box.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  // The work React does before the next event: none of it waits for a timer.
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
  screen.getByRole('button', { name: 'Save' }).dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await waitFor(() => expect(onSave).toHaveBeenCalled());
  return onSave.mock.calls[0][0] as unknown as SavedSheet;
}

interface SavedSheet {
  stats: Record<string, { score: number; modifier: number }>;
  savingThrows: Record<string, { bonus: number }>;
  skills: Record<string, { bonus: number }>;
  initiative: number;
  spellcasting: { spellSaveDC: number; spellAttackBonus: number };
}

const BOUNDS = `Ability score must be between ${SHEET_ABILITY_SCORE_MIN} and ${SHEET_ABILITY_SCORE_MAX}`;

afterEach(() => {
  (globalThis as ActEnvironment).IS_REACT_ACT_ENVIRONMENT = true;
});

describe('a 5E ability score', () => {
  it('is held to the bounds the server takes', () => {
    const { strength } = open();
    expect(strength).toHaveAttribute('min', String(SHEET_ABILITY_SCORE_MIN));
    expect(strength).toHaveAttribute('max', String(SHEET_ABILITY_SCORE_MAX));
  });

  it('says at once that a score past them will not be kept', () => {
    const { strength } = open();
    fireEvent.change(strength, { target: { value: '35' } });
    expect(screen.getAllByText(BOUNDS).length).toBeGreaterThan(0);

    fireEvent.change(strength, { target: { value: '18' } });
    expect(screen.queryAllByText(BOUNDS)).toEqual([]);
  });

  it('is saved with its own modifier when Save is pressed straight from the box', async () => {
    const { onSave, strength } = open();
    const saved = await typeAndSave(strength, '35', onSave);
    expect(saved.stats.strength).toEqual({ score: 30, modifier: 10 });
  });

  // The totals worked out from a score went out as they were before it.
  it('is saved with the totals worked out from it when Save is pressed straight from the box', async () => {
    const { onSave } = open({ spellcasting: { ability: 'Dexterity', spells: [] } });
    const saved = await typeAndSave(screen.getByLabelText('Dexterity score'), '35', onSave);
    expect(saved.stats.dexterity).toEqual({ score: 30, modifier: 10 });
    expect(saved.savingThrows.dexterity.bonus).toBe(10);
    expect(saved.skills.acrobatics.bonus).toBe(10);
    expect(saved.skills.stealth.bonus).toBe(10);
    expect(saved.initiative).toBe(10);
    expect(saved.spellcasting.spellSaveDC).toBe(20);
    expect(saved.spellcasting.spellAttackBonus).toBe(12);
  });
});
