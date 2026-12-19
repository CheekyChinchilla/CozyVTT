/**
 * An open Roll... menu's rows keep their rolls while the list follows the
 * character. Keyed by their place, a roll earlier in the list going put every
 * later roll under the button the keyboard's focus was on, so Enter sent a
 * roll nobody picked; and a focused row that went left the focus on the page
 * behind the dialog. Each row is now keyed by the roll it is, and the focus
 * of a row that goes is put on the dialog itself.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Character, CharacterData, SystemId } from '@/types';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import CharacterRollPicker from '../CharacterRollPicker';

type Handler = (payload: unknown) => void;

const h = vi.hoisted(() => ({
  getCharacter: vi.fn(),
  handlers: new Map<string, (payload: unknown) => void>(),
}));

vi.mock('@/services/api', () => {
  const client = {
    getCharacter: (id: string) => h.getCharacter(id),
    updateCharacter: () => new Promise(() => undefined),
    getGameSystemDefinition: () => new Promise(() => undefined),
    listGameSystems: async () => [],
  };
  return { api: client, default: client };
});
vi.mock('@/contexts/WebSocketContext', () => ({
  useOptionalWebSocket: () => ({
    socket: {
      on: (event: string, handler: Handler) => h.handlers.set(event, handler),
      off: (event: string, handler?: Handler) => {
        if (handler === undefined || h.handlers.get(event) === handler) h.handlers.delete(event);
      },
    },
  }),
}));

// Haul reads Grit, so a sheet without Grit lists no Haul (nor Heave, which reads Haul), and Tinker and Mend come after them.
const SHEET = { name: 'Wren Tallow', grit: 41, knack: 30, nerve: 50, tinker: 2, hammer: 1 };
const at = (minute: number) => `2026-01-01T00:${String(minute).padStart(2, '0')}:00.000Z`;
const character = (data: Record<string, unknown>, minute: number): Character => ({
  id: 'char-1', userId: 'owner', campaignId: 'camp-1', gameSystem: EXAMPLE_ID as SystemId, name: 'Wren Tallow', tokenImageUrl: null,
  data: data as CharacterData, createdAt: at(0), updatedAt: at(minute),
  user: { id: 'owner', displayName: 'Owner', avatarUrl: null },
});

const hear = (payload: Character) => act(() => { h.handlers.get('character.updated')?.({ characterId: payload.id, character: payload }); });
const HAUL = 'Haul (1d6 + 2)';
const TINKER = 'Tinker (2d6kh1)';
const rollButton = (name: string) => screen.getByRole('button', { name });

async function open() {
  h.getCharacter.mockResolvedValue({ character: character(SHEET, 1) });
  const onRoll = vi.fn().mockResolvedValue(true);
  render(<CharacterRollPicker characterId="char-1" onRoll={onRoll} onClose={() => undefined} anchorX={0} anchorY={0} />);
  await screen.findByRole('button', { name: TINKER });
  // The focus trap's own first focus, a frame after opening, is let go by first.
  await act(async () => { await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined))); });
  return onRoll;
}

beforeEach(() => {
  clearInstalledSystems();
  holdListedSystems([exampleRow()]);
  expect(holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage())).toBe(true);
  h.getCharacter.mockReset();
  h.handlers.clear();
});

describe("an open Roll... menu's rows while its character changes", () => {
  it('keeps the focus on the same roll when a roll before it goes, and Enter rolls that roll', async () => {
    const user = userEvent.setup();
    const onRoll = await open();
    act(() => rollButton(TINKER).focus());
    const { grit: _grit, ...withoutGrit } = SHEET;
    hear(character(withoutGrit, 5));
    expect(screen.queryByRole('button', { name: HAUL })).toBeNull();
    expect(document.activeElement).toBe(rollButton(TINKER));
    await user.keyboard('{Enter}');
    expect(onRoll).toHaveBeenCalledTimes(1);
    expect(onRoll).toHaveBeenCalledWith('2d6kh1', 'Tinker', 'Wren Tallow');
  });

  it('puts the focus on the dialog when the focused roll goes, where Enter rolls nothing', async () => {
    const user = userEvent.setup();
    const onRoll = await open();
    act(() => rollButton(HAUL).focus());
    const { grit: _grit, ...withoutGrit } = SHEET;
    hear(character(withoutGrit, 5));
    expect(screen.queryByRole('button', { name: HAUL })).toBeNull();
    const dialog = screen.getByRole('dialog', { name: 'Roll for Wren Tallow' });
    expect(document.activeElement).toBe(dialog);
    await user.keyboard('{Enter}');
    expect(onRoll).not.toHaveBeenCalled();
  });

  it('keeps the focus where it is when the same list is drawn again', async () => {
    const onRoll = await open();
    act(() => rollButton(TINKER).focus());
    const focused = document.activeElement;
    hear(character(SHEET, 5));
    expect(document.activeElement).toBe(focused);
    expect(document.activeElement).toBe(rollButton(TINKER));
    expect(onRoll).not.toHaveBeenCalled();
  });
});
