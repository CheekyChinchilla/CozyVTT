/**
 * An open creature Roll... menu's rows keep their rolls while its list
 * changes: the token it holds is the page's, so a change of the stat block
 * made elsewhere, or a number changed in the menu, puts rolls in and out of
 * reach while it is open. Each row is keyed by the roll it is, and the focus
 * of a row that goes is put on the dialog itself.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import NpcRollPicker from '../NpcRollPicker';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import type { NpcStatBlock, Token } from '@/types';
import { TokenLayer, TokenType } from '@/types';

const NEUTRAL = { ac: 0, speed: '', abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 } };
const creature = (values: Record<string, unknown>): NpcStatBlock => ({ ...NEUTRAL, gameSystem: EXAMPLE_ID, values });
const token = (statBlock: NpcStatBlock): Token => ({
  id: 'c', name: 'Dock Crab', characterId: null, imageUrl: '', position: { x: 0, y: 0 }, size: { width: 1, height: 1 },
  layer: TokenLayer.TOKEN, visible: true, controlledBy: null, rotation: 0, conditions: [], metadata: {},
  type: TokenType.NPC, disposition: null, hp: null, showHpBar: false, notes: '', initiative: null, statBlock,
});

/** The example package, its creatures' Grit rolling a d6 for each point, so a creature without Grit lists no Grit roll. */
function hold(): void {
  const definition = examplePackage();
  const makings = definition.creatures?.sections[0];
  if (makings?.type !== 'group') throw new Error('the example creature starts with a group');
  const grit = makings.fields[0];
  if (grit.type !== 'number') throw new Error('the first is Grit');
  grit.roll = { dice: '{grit}d6' };
  holdListedSystems([exampleRow()]);
  expect(holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition)).toBe(true);
}

const FILLED = { grit: 2, knack: 45, nerve: 50 };
const GRIT = 'Grit (2d6)';
const KNACK = 'Knack (1d100, target: 45)';

async function open() {
  hold();
  const onRoll = vi.fn();
  const props = { gameSystem: EXAMPLE_ID, onRoll, onClose: () => undefined, anchorX: 0, anchorY: 0 };
  const { rerender } = render(<NpcRollPicker token={token(creature(FILLED))} {...props} />);
  await screen.findByRole('button', { name: KNACK });
  // The focus trap's own first focus, a frame after opening, is let go by first.
  await act(async () => { await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined))); });
  const change = (values: Record<string, unknown>) => rerender(<NpcRollPicker token={token(creature(values))} {...props} />);
  return { onRoll, change };
}

afterEach(() => clearInstalledSystems());

describe("an open creature Roll... menu's rows while its stat block changes", () => {
  it('keeps the focus on the same roll when a roll before it goes, and Enter rolls that roll', async () => {
    const user = userEvent.setup();
    const { onRoll, change } = await open();
    act(() => screen.getByRole('button', { name: KNACK }).focus());
    const { grit: _grit, ...withoutGrit } = FILLED;
    change(withoutGrit);
    expect(screen.queryByRole('button', { name: /^Grit/ })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: KNACK }));
    await user.keyboard('{Enter}');
    expect(onRoll).toHaveBeenCalledTimes(1);
    expect(onRoll).toHaveBeenCalledWith('1d100', 'Knack - target: 45', 'Dock Crab');
  });

  it('puts the focus on the dialog when the focused roll goes, where Enter rolls nothing', async () => {
    const user = userEvent.setup();
    const { onRoll, change } = await open();
    act(() => screen.getByRole('button', { name: GRIT }).focus());
    const { grit: _grit, ...withoutGrit } = FILLED;
    change(withoutGrit);
    expect(document.activeElement).toBe(screen.getByRole('dialog', { name: 'Roll for Dock Crab' }));
    await user.keyboard('{Enter}');
    expect(onRoll).not.toHaveBeenCalled();
  });
});
