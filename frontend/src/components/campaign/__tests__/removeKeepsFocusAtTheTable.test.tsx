/**
 * Removing something at the table keeps the keyboard beside it. The roster is
 * on the page with the session panels, of which all but the open one are there
 * and hidden, so a button of a hidden one is no place for the keyboard, nor is
 * one of another panel.
 */
import type { ReactNode } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CampaignRole, TokenLayer, TokenType, type CombatantEntry, type CreatureTemplate, type RosterMember, type Token } from '@/types';
import { useFocusAfterRemove } from '@/hooks/useFocusAfterRemove';
import { useGameStore } from '@/stores/gameStore';

const api = vi.hoisted(() => ({
  getCampaignCharacters: vi.fn(),
  assignCharacterToCampaign: vi.fn(),
  listCreatures: vi.fn(),
  getSeedStatus: vi.fn(),
  listCreatureFavorites: vi.fn(),
  deleteCreature: vi.fn(),
}));
const socket = vi.hoisted(() => ({ on: vi.fn(), off: vi.fn(), emit: vi.fn(), onChatMessage: vi.fn(), emitInitiativeRemove: vi.fn() }));
const nothing = vi.hoisted(() => () => ({ default: () => null }));

vi.mock('@/services/api', () => ({ api, default: api }));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: () => undefined }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'gm', platformRole: 'USER' } }) }));
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket, isConnected: true }) }));
vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({
    campaign: { id: 'c1', gameSystem: null, characters: [], memberships: [{ userId: 'gm', role: 'GM' }] },
    currentMap: { id: 'map-1' }, viewedMap: { id: 'map-1' }, userRole: 'GM',
  }),
}));
vi.mock('@/components/assets/AssetPicker', nothing);
vi.mock('../ChatPanel', () => ({ default: () => <textarea aria-label="Message" /> }));
vi.mock('../DiceRoller', nothing);
vi.mock('../VibeTracker', nothing);
vi.mock('../SessionControls', nothing);
vi.mock('../SessionHistory', nothing);
vi.mock('../PersonalNotes', nothing);

import CampaignRoster from '../CampaignRoster';
import CreatureLibrary from '../CreatureLibrary';
import SessionPanels from '../SessionPanels';

/** The page as the app draws it. The style sheet's own class hides a panel. */
function Table({ children }: { children?: ReactNode }) {
  useFocusAfterRemove();
  return (
    <main>
      <style>{'.invisible { visibility: hidden; }'}</style>
      <aside><CampaignRoster /></aside>
      <aside><SessionPanels /></aside>
      {children}
    </main>
  );
}

const names = ['Ash', 'Birch', 'Cedar'];
const roster = (left: string[]): RosterMember[] => [
  { userId: 'gm', userName: 'Mara', userAvatar: null, role: CampaignRole.GM, joinedAt: '2026-10-01T00:00:00.000Z', characters: [] },
  ...names.filter((name) => left.includes(name)).map((name) => ({
    userId: `u-${name}`, userName: `${name}'s player`, userAvatar: null, role: CampaignRole.PLAYER, joinedAt: '2026-10-01T00:00:00.000Z',
    characters: [{ id: name, name, tokenImageUrl: null, gameSystem: null, userId: `u-${name}`, hp: { current: 7, max: 10, temp: 0 } }],
  })),
];
const token = (id: string): Token => ({
  id, name: id, characterId: null, imageUrl: '', position: { x: 0, y: 0 }, size: { width: 1, height: 1 }, layer: TokenLayer.TOKEN, visible: true,
  controlledBy: null, rotation: 0, conditions: [], metadata: {}, type: TokenType.NPC, disposition: null, hp: null, showHpBar: false, notes: '', initiative: null, obscured: false,
});
const combatant = (id: string): CombatantEntry => ({ tokenId: id, mapId: 'map-1', name: id, imageUrl: '', initiative: 10, hp: null, type: 'npc', disposition: null, characterId: null });
const fight = (ids: string[]) => useGameStore.getState().setCombatState({ active: false, round: 0, currentTokenId: null, combatants: ids.map(combatant) });

let inRoster = names;
beforeEach(() => {
  vi.clearAllMocks();
  inRoster = names;
  useGameStore.getState().clearGameState();
  useGameStore.getState().setTokens(['Bat', 'Crow'].map(token));
  api.getCampaignCharacters.mockImplementation(async () => ({ roster: roster(inRoster) }));
  api.assignCharacterToCampaign.mockImplementation(async (id: string) => { inRoster = inRoster.filter((name) => name !== id); return {}; });
});
afterEach(() => { useGameStore.getState().clearGameState(); });

/** Once what was drawn has been answered. */
const settled = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 5); }); });
const row = (name: string) => screen.findByRole('button', { name });

describe.each(['chat', 'initiative'] as const)('removing a character from the roster with %s open', (tab) => {
  beforeEach(() => { useGameStore.getState().setSessionTab(tab); });

  /** Its menu, then Remove, then the question's Remove. */
  async function remove(name: string, by: 'keyboard' | 'mouse') {
    const target = await row(name);
    if (by === 'keyboard') {
      act(() => target.focus());
      fireEvent.keyDown(target, { key: 'F10', shiftKey: true });
      const item = await screen.findByRole('button', { name: /Remove from Campaign/ });
      act(() => item.focus());
      fireEvent.click(item);
      const answer = await screen.findByRole('button', { name: 'Remove' });
      act(() => answer.focus());
      fireEvent.click(answer);
    } else {
      fireEvent.contextMenu(screen.getByText(name), { clientX: 40, clientY: 40 });
      await userEvent.click(await screen.findByRole('button', { name: /Remove from Campaign/ }));
      await userEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    }
    await waitFor(() => expect(screen.queryByRole('button', { name })).not.toBeInTheDocument());
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await settled();
  }

  it.each(['keyboard', 'mouse'] as const)('goes to the next character, and from the last to the one before, by %s', async (by) => {
    render(<Table />);
    await remove('Birch', by);
    expect(await row('Cedar')).toHaveFocus();
    await remove('Cedar', by);
    expect(await row('Ash')).toHaveFocus();
  });

  it.each(['keyboard', 'mouse'] as const)("goes from the only character to the roster's heading, by %s", async (by) => {
    inRoster = ['Ash'];
    render(<Table />);
    await remove('Ash', by);
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Campaign Roster' })).toHaveFocus());
  });
});

describe('removing a combatant', () => {
  it.each(['keyboard', 'mouse'] as const)('goes to the one before from the last, and from the only one to Add Combatant, by %s', async (by) => {
    useGameStore.getState().setSessionTab('initiative');
    fight(['Bat', 'Crow']);
    render(<Table />);
    const remove = async (name: string, left: string[]) => {
      const button = screen.getByRole('button', { name: `Remove ${name} from initiative` });
      act(() => button.focus());
      fireEvent.click(button, { detail: by === 'mouse' ? 1 : 0 });
      // The server's answer.
      act(() => fight(left));
      await settled();
    };
    await remove('Crow', ['Bat']);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Remove Bat from initiative' })).toHaveFocus());
    await remove('Bat', []);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add Combatant' })).toHaveFocus());
  });
});

describe('deleting a creature', () => {
  const creature = (id: string) => ({
    id, name: id, source: 'custom', challengeRating: '1', imageUrl: null, size: { width: 1, height: 1 }, disposition: 'hostile', displayMode: 'pog', campaignId: 'c1',
    statBlock: { ac: 12, speed: '30 ft.', abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 } },
  }) as unknown as CreatureTemplate;

  it("goes to the library's own button, and to no star of another creature", async () => {
    api.listCreatures.mockResolvedValue({ creatures: ['Moth', 'Newt'].map(creature), total: 2 });
    api.getSeedStatus.mockResolvedValue({ srdCount: 1 });
    api.listCreatureFavorites.mockResolvedValue({ favoriteIds: [], creatures: [] });
    api.deleteCreature.mockResolvedValue({ message: 'ok' });
    render(<Table><CreatureLibrary isOpen onClose={() => {}} /></Table>);
    fireEvent.click(await screen.findByText('Moth'));
    const button = screen.getByRole('button', { name: 'Delete Moth' });
    act(() => button.focus());
    fireEvent.click(button);
    const answer = within(await screen.findByRole('dialog', { name: 'Delete creature' })).getByRole('button', { name: 'Delete' });
    act(() => answer.focus());
    fireEvent.click(answer);
    await waitFor(() => expect(screen.queryByText('Moth')).not.toBeInTheDocument());
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Delete creature' })).not.toBeInTheDocument());
    await waitFor(() => expect(document.body).not.toHaveFocus());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Create Custom' })).toHaveFocus());
  });
});
