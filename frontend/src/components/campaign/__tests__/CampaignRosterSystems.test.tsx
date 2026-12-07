/**
 * The roster's label for a character's game system is the one the rest of the
 * app shows: GAME_SYSTEM_SHORT_LABELS. The roster kept a third copy of the
 * labels, which named one system differently from every other place.
 */

import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { CampaignRole, GameSystem, type RosterMember } from '@/types';
import { GAME_SYSTEM_SHORT_LABELS } from '@/constants/game-systems';
import { useGameStore } from '@/stores/gameStore';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';

const getCampaignCharacters = vi.fn();
const socket = { on: vi.fn(), off: vi.fn() };

vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: () => undefined }) }));
vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({ campaign: { id: 'c1', memberships: [] }, currentMap: null, viewedMap: null, userRole: 'GM' }),
}));
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'dm' } }) }));
vi.mock('@/services/api', () => {
  const client = { getCampaignCharacters: (...a: unknown[]) => getCampaignCharacters(...a) };
  return { api: client, default: client };
});

import CampaignRoster from '../CampaignRoster';

const systems = Object.values(GameSystem);

beforeEach(() => {
  getCampaignCharacters.mockReset();
  useGameStore.getState().clearGameState();
});

it('labels each character with its system\'s short name, as everywhere else', async () => {
  getCampaignCharacters.mockResolvedValue({
    roster: [{
      userId: 'p1', userName: 'Ash', userAvatar: null, role: CampaignRole.PLAYER, joinedAt: '2026-10-01T00:00:00.000Z',
      characters: systems.map((gameSystem, i) => ({ id: `c${i}`, name: `Hero ${i}`, tokenImageUrl: null, gameSystem, userId: 'p1', hp: null })),
    } satisfies RosterMember],
  });
  render(<CampaignRoster />);

  await screen.findByText('Hero 0');
  for (const system of systems) expect(screen.getByText(GAME_SYSTEM_SHORT_LABELS[system])).toBeTruthy();
});

afterEach(() => clearInstalledSystems());

it("names a package character's hit point buttons by the package's own word, and a built-in one's HP", async () => {
  const definition = examplePackage();
  definition.sheet.sections[3] = { id: 'stamina', type: 'resource', title: 'Vigor', max: 12 };
  holdListedSystems([exampleRow()]);
  holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition);
  getCampaignCharacters.mockResolvedValue({
    roster: [{
      userId: 'p1', userName: 'Ash', userAvatar: null, role: CampaignRole.PLAYER, joinedAt: '2026-10-01T00:00:00.000Z',
      characters: [
        { id: 'own', name: 'Tamsin Reed', tokenImageUrl: null, gameSystem: EXAMPLE_ID, userId: 'p1', hp: { current: 9, max: 12, temp: 0 } },
        { id: 'shipped', name: 'Oren Vale', tokenImageUrl: null, gameSystem: GameSystem.FIFTH_EDITION, userId: 'p1', hp: { current: 9, max: 12, temp: 0 } },
      ],
    } satisfies RosterMember],
  });
  render(<CampaignRoster />);

  await screen.findByText('Tamsin Reed');
  expect(screen.getAllByTitle('−5 Vigor')).toHaveLength(1);
  expect(screen.getAllByTitle('−5 HP')).toHaveLength(1);
  expect(screen.getByRole('textbox', { name: 'Vigor to change, Tamsin Reed' })).toHaveAttribute('placeholder', 'Vigor');
  expect(screen.getByRole('textbox', { name: 'Hit points to change, Oren Vale' })).toHaveAttribute('placeholder', 'HP');
});

it("cuts a long word for hit points to 24 characters in the buttons' tooltips", async () => {
  const word = 'Resolve '.repeat(25).trim();
  const definition = examplePackage();
  definition.sheet.sections[3] = { id: 'stamina', type: 'resource', title: word, max: 12 };
  holdListedSystems([exampleRow()]);
  holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition);
  getCampaignCharacters.mockResolvedValue({
    roster: [{
      userId: 'p1', userName: 'Ash', userAvatar: null, role: CampaignRole.PLAYER, joinedAt: '2026-10-01T00:00:00.000Z',
      characters: [{ id: 'own', name: 'Tamsin Reed', tokenImageUrl: null, gameSystem: EXAMPLE_ID, userId: 'p1', hp: { current: 9, max: 12, temp: 0 } }],
    } satisfies RosterMember],
  });
  render(<CampaignRoster />);

  await screen.findByText('Tamsin Reed');
  for (const step of ['−5', '−1', '+1', '+5']) expect(screen.getByTitle(`${step} Resolve Resolve Resolve…`)).toBeTruthy();
});
