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

function open() {
  const onSave = vi.fn<(data: CharacterData) => Promise<void>>().mockResolvedValue(undefined);
  render(<FifthEditionCharacterEditor character={fifthEditionCharacter({})} onSave={onSave} onCancel={vi.fn()} />);
  return { onSave, strength: screen.getByLabelText('Strength score') };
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

  // Events dispatched as a browser does, with React scheduling as it does
  // there: the click comes before work React leaves for later.
  it('is saved with its own modifier when Save is pressed straight from the box', async () => {
    const { onSave, strength } = open();
    fireEvent.change(strength, { target: { value: '35' } });

    (globalThis as ActEnvironment).IS_REACT_ACT_ENVIRONMENT = false;
    strength.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    // The work React does before the next event: none of it waits for a timer.
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
    screen.getByRole('button', { name: 'Save' }).dispatchEvent(new MouseEvent('click', { bubbles: true }));

    await waitFor(() => expect(onSave).toHaveBeenCalled());
    const saved = onSave.mock.calls[0][0] as unknown as { stats: Record<string, { score: number; modifier: number }> };
    expect(saved.stats.strength).toEqual({ score: 30, modifier: 10 });
  });
});
