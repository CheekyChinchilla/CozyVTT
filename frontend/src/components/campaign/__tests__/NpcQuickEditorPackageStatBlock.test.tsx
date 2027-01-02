/**
 * The token editor's stat block in a campaign of an installed game system
 * with a `creatures` block: Add Stat Block makes the package's own blank
 * creature (the neutral envelope, the defaults of its numbers and the hit
 * points they give, named for the package), saves it, and opens it in the
 * package's editor. Before the page holds the definition, and in a campaign
 * of a built-in system, it makes the blank stat block it always has.
 */

import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { waitForDialogFocus } from '@/test/dialogFocus';
import type { Token } from '@/types';
import { TokenLayer, TokenType } from '@/types';
import { useGameStore } from '@/stores/gameStore';

const updateToken = vi.fn();
const campaign = vi.hoisted(() => ({ gameSystem: 'brine-and-bellows' as string | null }));

vi.mock('framer-motion', () => {
  const MotionDiv = (props: Record<string, unknown>) => {
    const { children, ...rest } = props as { children?: unknown } & Record<string, unknown>;
    const plain = Object.fromEntries(Object.entries(rest).filter(([k]) => !/^(initial|animate|exit|transition|layout|whileHover|whileTap)$/.test(k)));
    return <div {...(plain as Record<string, unknown>)}>{children as never}</div>;
  };
  return {
    useReducedMotionConfig: () => false,
    useIsPresent: () => true,
    motion: new Proxy({}, { get: () => MotionDiv }),
    AnimatePresence: ({ children }: { children?: unknown }) => <>{children as never}</>,
  };
});
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket: null }) }));
vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({ campaign: { id: 'campaign-1', memberships: [], gameSystem: campaign.gameSystem }, currentMap: { id: 'map-1', distanceUnit: 'ft', distancePerCell: null, feetPerSquare: 5 }, viewedMap: { id: 'map-1', distanceUnit: 'ft', distancePerCell: null, feetPerSquare: 5 } }),
}));
vi.mock('@/services/api', () => {
  const client = { updateToken: (...args: unknown[]) => updateToken(...args), listAssets: vi.fn().mockResolvedValue({ assets: [], pagination: {} }) };
  return { api: client, default: client };
});
vi.mock('@/components/assets/AssetGrid', () => ({ default: () => null }));

import NpcQuickEditor from '../NpcQuickEditor';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';

const cultist: Token = {
  id: 'cultist', name: 'Cultist', characterId: null, imageUrl: '', position: { x: 0, y: 0 }, size: { width: 1, height: 1 },
  layer: TokenLayer.TOKEN, visible: true, controlledBy: null, rotation: 0, conditions: [], metadata: {},
  type: TokenType.NPC, disposition: null, hp: { current: 7, max: 7, temp: 0 }, showHpBar: false, notes: '', initiative: null, obscured: false,
};

function open(token: Token = cultist) {
  useGameStore.getState().setTokens([token]);
  render(<NpcQuickEditor token={token} campaignId="campaign-1" mapId="map-1" onClose={() => {}} onTokenUpdate={(t) => useGameStore.getState().replaceToken(t)} />);
}


const savedStatBlock = () => updateToken.mock.calls[updateToken.mock.calls.length - 1]?.[3]?.statBlock;

beforeEach(() => {
  campaign.gameSystem = EXAMPLE_ID;
  clearInstalledSystems();
  updateToken.mockReset();
  updateToken.mockImplementation((_c: string, _m: string, _id: string, changes: Partial<Token>) => Promise.resolve({ token: { ...cultist, ...changes } }));
  useGameStore.getState().clearGameState();
});

// The editor goes before the package does: dropping a package under a
// stat block it labels draws the stat block's loading notice.
afterEach(() => {
  cleanup();
  clearInstalledSystems();
});

async function addBlank() {
  open();
  await waitForDialogFocus();
  await userEvent.click(screen.getByRole('button', { name: 'Add Stat Block' }));
  await userEvent.click(screen.getByRole('button', { name: 'Create Blank' }));
  await waitFor(() => expect(updateToken).toHaveBeenCalled());
}

it('makes and saves the package\'s blank creature, and opens it in the package\'s editor', async () => {
  holdListedSystems([exampleRow()]);
  holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
  await addBlank();
  expect(savedStatBlock()).toEqual({
    gameSystem: EXAMPLE_ID, ac: 0, speed: '', abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    hpMax: 10, values: { grit: 50, knack: 50, nerve: 50 },
  });
  expect(await screen.findByRole('spinbutton', { name: 'Grit' })).toBeInTheDocument();
  expect(screen.queryByRole('spinbutton', { name: 'STR' })).not.toBeInTheDocument();
});

it.each([
  ['before the package\'s definition is held', EXAMPLE_ID],
  ['in a campaign of a built-in system', 'HORROR_D100'],
])('makes the blank stat block it always has %s', async (_case, system) => {
  campaign.gameSystem = system;
  holdListedSystems([exampleRow()]);
  await addBlank();
  expect(savedStatBlock()).toEqual({ ac: 10, speed: '30 ft.', abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 } });
});
