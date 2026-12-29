/**
 * Removing something at the table keeps the keyboard beside it. The session
 * panels are all on the page, and a panel's tab is no opener of what is in it.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TokenLayer, TokenType, type CombatantEntry, type Token } from '@/types';
import { useFocusAfterRemove } from '@/hooks/useFocusAfterRemove';
import { useGameStore } from '@/stores/gameStore';

const socket = vi.hoisted(() => ({ on: vi.fn(), off: vi.fn(), emit: vi.fn(), onChatMessage: vi.fn(), emitInitiativeRemove: vi.fn() }));
const nothing = vi.hoisted(() => () => ({ default: () => null }));

vi.mock('@/services/api', () => ({ api: {} }));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: () => undefined }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'gm', platformRole: 'USER' } }) }));
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket, isConnected: true }) }));
vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({
    campaign: { id: 'c1', gameSystem: null, characters: [], memberships: [{ userId: 'gm', role: 'GM' }] },
    currentMap: { id: 'map-1' }, viewedMap: { id: 'map-1' }, userRole: 'GM',
  }),
}));
vi.mock('../ChatPanel', () => ({ default: () => <textarea aria-label="Message" /> }));
vi.mock('../DiceRoller', nothing);
vi.mock('../VibeTracker', nothing);
vi.mock('../SessionControls', nothing);
vi.mock('../SessionHistory', nothing);
vi.mock('../PersonalNotes', nothing);

import SessionPanels from '../SessionPanels';

/** The page as the app draws it. The style sheet's own class hides a panel. */
function Table() {
  useFocusAfterRemove();
  return (
    <main>
      <style>{'.invisible { visibility: hidden; }'}</style>
      <aside><SessionPanels /></aside>
    </main>
  );
}

const token = (id: string): Token => ({
  id, name: id, characterId: null, imageUrl: '', position: { x: 0, y: 0 }, size: { width: 1, height: 1 }, layer: TokenLayer.TOKEN, visible: true,
  controlledBy: null, rotation: 0, conditions: [], metadata: {}, type: TokenType.NPC, disposition: null, hp: null, showHpBar: false, notes: '', initiative: null, obscured: false,
});
const combatant = (id: string): CombatantEntry => ({ tokenId: id, mapId: 'map-1', name: id, imageUrl: '', initiative: 10, hp: null, type: 'npc', disposition: null, characterId: null });
const fight = (ids: string[]) => useGameStore.getState().setCombatState({ active: false, round: 0, currentTokenId: null, combatants: ids.map(combatant) });

beforeEach(() => {
  vi.clearAllMocks();
  useGameStore.getState().clearGameState();
  useGameStore.getState().setTokens(['Bat', 'Crow'].map(token));
});
afterEach(() => { useGameStore.getState().clearGameState(); });

/** Once what was drawn has been answered. */
const settled = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 5); }); });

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
