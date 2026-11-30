/**
 * The roster on a phone opens on the viewer's own characters: their card
 * comes first, under "You", and is not listed again with the players. On the
 * desktop the roster is grouped by role as it was.
 */

import { it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { CampaignRole, type RosterMember } from '@/types';
import { useGameStore } from '@/stores/gameStore';
import { LayoutProvider } from '@/contexts/LayoutContext';

const getCampaignCharacters = vi.fn();
const socket = { on: vi.fn(), off: vi.fn() };
const seat = vi.hoisted(() => ({ role: 'PLAYER', userId: 'p2' }));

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

import CampaignRoster from '../CampaignRoster';

const member = (userId: string, userName: string, role: CampaignRole, withCharacter: boolean): RosterMember => ({
  userId, userName, userAvatar: null, role, joinedAt: '2026-10-01T00:00:00.000Z',
  characters: withCharacter ? [{ id: `${userId}-char`, name: `${userName}'s hero`, tokenImageUrl: null, gameSystem: null, userId, hp: { current: 5, max: 10, temp: 0 } }] : [],
});

const TABLE = [
  member('dm', 'Mara', CampaignRole.GM, true),
  member('p1', 'Cal', CampaignRole.PLAYER, true),
  member('p2', 'Ash', CampaignRole.PLAYER, true),
];

beforeEach(() => {
  seat.role = 'PLAYER';
  seat.userId = 'p2';
  getCampaignCharacters.mockReset().mockResolvedValue({ roster: TABLE });
  useGameStore.getState().clearGameState();
});

/** The characters' names and the You heading, in the order the roster draws them. */
const drawn = () =>
  [...document.querySelectorAll('h4, p')].map((el) => el.textContent ?? '').filter((text) => text === 'You' || text.endsWith("'s hero"));

it("starts with the viewer's own characters under You, on a phone", async () => {
  render(<LayoutProvider compact><CampaignRoster /></LayoutProvider>);
  await screen.findByText("Ash's hero");

  const order = drawn();
  expect(order[0]).toBe('You');
  expect(order[1]).toBe("Ash's hero");
  expect(order.filter((text) => text === "Ash's hero")).toHaveLength(1);
  expect(order.slice(2)).toEqual(expect.arrayContaining(["Mara's hero", "Cal's hero"]));
});

it('is grouped by role, as it was, on the desktop', async () => {
  render(<CampaignRoster />);
  await screen.findByText("Ash's hero");

  expect(screen.queryByText('You')).toBeNull();
  expect(drawn().indexOf("Mara's hero")).toBeLessThan(drawn().indexOf("Ash's hero"));
});

it('keeps the usual order for someone with no character of their own', async () => {
  seat.userId = 'p3';
  getCampaignCharacters.mockResolvedValue({ roster: [...TABLE, member('p3', 'Dov', CampaignRole.PLAYER, false)] });
  render(<LayoutProvider compact><CampaignRoster /></LayoutProvider>);
  await screen.findByText("Ash's hero");

  expect(screen.queryByText('You')).toBeNull();
});
