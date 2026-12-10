/**
 * Rolling from an installed game system's sheet with the keyboard. Each roll
 * is a button of its own (RollButton), so it takes the focus in the tab
 * order, is named for what it rolls, and rolls on Enter or Space as on a
 * click, once, in the window's Roll mode where the package rolls with
 * advantage.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Character, CharacterData } from '@/types';
import type { SystemPackage } from '@/utils/rules/packageDefinition';
import type { RollMode } from '@/utils/rollModes';
import { clearInstalledSystems, holdDefinition, holdListedSystems, installedEntry } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import { PackageSheetView } from '../PackageSheetView';

beforeEach(() => clearInstalledSystems());

type User = ReturnType<typeof userEvent.setup>;

/** Presses Tab until `element` has the focus, as a keyboard user reaches it. */
async function tabTo(user: User, element: HTMLElement) {
  for (let presses = 0; presses < 300 && document.activeElement !== element; presses += 1) await user.tab();
  expect(element).toHaveFocus();
}

/** The example package, rolling with advantage, with a d20 roll on each row of its tools. */
function withAdvantage(): SystemPackage {
  const definition = examplePackage();
  definition.dice = { ...definition.dice, advantage: true };
  const tools = definition.sheet.sections.find((each) => each.id === 'tools');
  if (tools?.type === 'table') tools.rowRoll = { dice: '1d20 + {edge}', label: 'Strike' };
  return definition;
}

function sheet(rollMode: RollMode = 'normal') {
  const definition = withAdvantage();
  holdListedSystems([exampleRow()]);
  expect(holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition)).toBe(true);
  const entry = installedEntry(EXAMPLE_ID);
  if (entry === undefined) throw new Error('The definition was not held');
  const character: Character = {
    id: 'char-1', userId: 'owner', campaignId: 'camp-1', gameSystem: EXAMPLE_ID, name: 'Wren Tallow', tokenImageUrl: null,
    data: { name: 'Wren Tallow', grit: 41, tools: [{ id: 'a', tool: 'Adze', edge: 3 }] } as CharacterData,
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  };
  const onRoll = vi.fn();
  render(<PackageSheetView character={character} entry={entry} onRoll={onRoll} rollMode={rollMode} />);
  return onRoll;
}

describe('the rolls of an installed game system\'s sheet, from the keyboard', () => {
  // A button clicks itself on every repeat of a held Enter; the browser
  // does that unless the repeated key is refused.
  it('refuse the repeats of a held Enter, which would each roll, and no other key', () => {
    sheet();
    const grit = screen.getByRole('button', { name: 'Roll Grit' });
    expect(fireEvent.keyDown(grit, { key: 'Enter', repeat: true })).toBe(false);
    expect(fireEvent.keyDown(grit, { key: 'Enter' })).toBe(true);
    expect(fireEvent.keyDown(grit, { key: 'Tab', repeat: true })).toBe(true);
  });

  it('are reached with Tab, each named for what it rolls', async () => {
    const user = userEvent.setup();
    sheet();
    await tabTo(user, screen.getByRole('button', { name: 'Roll Grit' }));
    await tabTo(user, screen.getByRole('button', { name: 'Roll Strike: Adze' }));
  });

  it('roll on Enter and on Space, once each, in the Roll mode set', async () => {
    const user = userEvent.setup();
    const onRoll = sheet('advantage');
    screen.getByRole('button', { name: 'Roll Strike: Adze' }).focus();
    await user.keyboard('{Enter}');
    await user.keyboard(' ');
    screen.getByRole('button', { name: 'Roll Grit' }).focus();
    await user.keyboard('{Enter}');

    expect(onRoll.mock.calls).toEqual([
      ['2d20kh1 + 3', 'Strike: Adze (Advantage)'],
      ['2d20kh1 + 3', 'Strike: Adze (Advantage)'],
      // A d100 roll is rolled as written in any mode.
      ['1d100', 'Grit — target: 41'],
    ]);
  });

  it('roll once for a click', async () => {
    const user = userEvent.setup();
    const onRoll = sheet();
    await user.click(screen.getByRole('button', { name: 'Roll Strike: Adze' }));
    expect(onRoll.mock.calls).toEqual([['1d20 + 3', 'Strike: Adze']]);
  });

  it('are buttons, which bring the keyboard with them', () => {
    sheet();
    for (const roll of screen.getAllByRole('button', { name: /^Roll / })) {
      expect(roll.tagName).toBe('BUTTON');
      expect(roll).toHaveAttribute('type', 'button');
    }
  });
});
