/**
 * A typed amount of damage or healing from the roster: a number box with
 * Damage and Heal beside a character's hit point buttons, sent as the same
 * `character.hp.update` the buttons send, with the amount as its delta.
 */

import { it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent } from '@testing-library/react';
import { CampaignRole, type RosterMember } from '@/types';
import { useGameStore } from '@/stores/gameStore';

const getCampaignCharacters = vi.fn();
const emitCharacterHpUpdate = vi.fn();
const socket = { on: vi.fn(), off: vi.fn(), emitCharacterHpUpdate: (...a: unknown[]) => emitCharacterHpUpdate(...a) };
const seat = vi.hoisted(() => ({ role: 'GM', userId: 'dm' }));

vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: () => undefined }) }));
vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({
    campaign: { id: 'c1', memberships: [{ userId: seat.userId, role: seat.role }] },
    currentMap: { id: 'map-1', width: 20, height: 20 },
    viewedMap: { id: 'map-1', width: 20, height: 20 },
    userRole: seat.role,
  }),
}));
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: seat.userId } }) }));
vi.mock('@/services/api', () => {
  const client = { getCampaignCharacters: (...a: unknown[]) => getCampaignCharacters(...a) };
  return { api: client, default: client };
});
vi.mock('../../character/CharacterSheetViewerModal', () => ({ default: () => null }));

import { watchRowDraws } from '@/test/rowDraws';
import CampaignRoster from '../CampaignRoster';

const member = (userId: string, userName: string, hp: number | null = null): RosterMember => ({
  userId, userName, userAvatar: null, role: userId === 'dm' ? CampaignRole.GM : CampaignRole.PLAYER, joinedAt: '2026-10-01T00:00:00.000Z',
  characters: hp === null ? [] : [{ id: `${userId}-char`, name: `${userName}'s hero`, tokenImageUrl: null, gameSystem: null, userId, hp: { current: hp, max: 40, temp: 0 } }],
});

beforeEach(() => {
  seat.role = 'GM';
  seat.userId = 'dm';
  emitCharacterHpUpdate.mockReset();
  getCampaignCharacters.mockReset().mockResolvedValue({ roster: [member('dm', 'Mara'), member('p1', 'Ash', 30), member('p2', 'Bryn', 30)] });
  useGameStore.getState().clearGameState();
});

it("sends a typed amount of damage for the character whose box it was typed in", async () => {
  render(<CampaignRoster />);
  await screen.findByText("Ash's hero");

  fireEvent.change(screen.getByRole('textbox', { name: "Hit points to change, Ash's hero" }), { target: { value: '23' } });
  fireEvent.click(screen.getByRole('button', { name: "Damage Ash's hero" }));

  expect(emitCharacterHpUpdate).toHaveBeenCalledWith({ characterId: 'p1-char', delta: -23 });
});

it('sends a typed amount of healing', async () => {
  render(<CampaignRoster />);
  await screen.findByText("Bryn's hero");

  fireEvent.change(screen.getByRole('textbox', { name: "Hit points to change, Bryn's hero" }), { target: { value: '8' } });
  fireEvent.click(screen.getByRole('button', { name: "Heal Bryn's hero" }));

  expect(emitCharacterHpUpdate).toHaveBeenCalledWith({ characterId: 'p2-char', delta: 8 });
});

it("gives a player the box for their own character alone, as the buttons are", async () => {
  seat.role = 'PLAYER';
  seat.userId = 'p1';
  render(<CampaignRoster />);
  await screen.findByText("Ash's hero");

  expect(screen.getAllByRole('textbox').map((el) => el.getAttribute('aria-label'))).toEqual(["Hit points to change, Ash's hero"]);
});

it("draws only the character whose hit points changed again", async () => {
  const roster = Array.from({ length: 12 }, (_, i) => member(`p${i}`, `Ash ${i}`, 30));
  const drawn = watchRowDraws(roster.flatMap((m) => m.characters), 'tokenImageUrl');
  getCampaignCharacters.mockResolvedValue({ roster });
  render(<CampaignRoster />);
  await screen.findByText("Ash 11's hero");
  drawn();

  act(() => useGameStore.getState().setCharacterHp('p3-char', { current: 12, max: 40, temp: 0 }));
  expect(screen.getByText('12')).toBeInTheDocument();
  expect(drawn()).toBeLessThanOrEqual(1);
});
