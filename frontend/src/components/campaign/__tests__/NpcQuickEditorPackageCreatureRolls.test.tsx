/**
 * Edit Token's stat block for a creature of an installed game system
 * package rolls from its buttons as the map's Roll... does: under the name
 * the table may see, with the target in the roll's name, and to the GM
 * alone while the GM prepares a map the table is not on.
 */

import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { DiceRolledEvent, Token } from '@/types';
import { rolledEvent, showDiceLog } from '@/test/diceLog';
import { TokenLayer, TokenType } from '@/types';
import { useGameStore } from '@/stores/gameStore';

const h = vi.hoisted(() => ({ preparing: false, rolled: [] as unknown[], showToast: vi.fn(), heard: new Map<string, (roll: DiceRolledEvent) => void>() }));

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
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: h.showToast }) }));
vi.mock('@/contexts/WebSocketContext', () => ({
  useWebSocket: () => ({ socket: { rollDice: (roll: unknown) => { h.rolled.push(roll); return Promise.resolve({ ok: true, id: 'roll-1' }); }, on: (event: string, fn: (roll: DiceRolledEvent) => void) => { h.heard.set(event, fn); }, off: vi.fn() } }),
}));
vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({
    campaign: { id: 'campaign-1', memberships: [], gameSystem: 'brine-and-bellows' },
    currentMap: { id: 'map-1', distanceUnit: 'ft', distancePerCell: null, feetPerSquare: 5 }, viewedMap: { id: 'map-1', distanceUnit: 'ft', distancePerCell: null, feetPerSquare: 5 }, isPreparing: h.preparing,
  }),
}));
vi.mock('@/services/api', () => {
  const client = { updateToken: vi.fn(), listAssets: vi.fn().mockResolvedValue({ assets: [], pagination: {} }) };
  return { api: client, default: client };
});
vi.mock('@/components/assets/AssetGrid', () => ({ default: () => null }));

import NpcQuickEditor from '../NpcQuickEditor';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';

const crab = (extra: Partial<Token> = {}): Token => ({
  id: 'crab', name: 'Dock Crab', characterId: null, imageUrl: '', position: { x: 0, y: 0 }, size: { width: 1, height: 1 },
  layer: TokenLayer.TOKEN, visible: true, controlledBy: null, rotation: 0, conditions: [], metadata: {},
  type: TokenType.NPC, disposition: null, hp: { current: 7, max: 7, temp: 0 }, showHpBar: false, notes: '', initiative: null, obscured: false,
  statBlock: {
    ac: 0, speed: '', abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    gameSystem: EXAMPLE_ID, values: { grit: 60, knack: 45, nerve: 50 },
  },
  ...extra,
});

function open(token: Token) {
  useGameStore.getState().setTokens([token]);
  render(<NpcQuickEditor token={token} campaignId="campaign-1" mapId="map-1" onClose={() => {}} onTokenUpdate={() => {}} />);
}

beforeEach(() => {
  h.preparing = false;
  h.rolled.length = 0;
  clearInstalledSystems();
  holdListedSystems([exampleRow()]);
  holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
  useGameStore.getState().clearGameState();
});

// Unmounted first: dropping the definition under a mounted editor would draw the not-held notice, which asks for the definition.
afterEach(() => {
  cleanup();
  clearInstalledSystems();
});

it("rolls a package creature's roll from its stat block under the token's name, with the target in the roll's name", async () => {
  open(crab());
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Roll Grit' })); });
  expect(h.rolled).toEqual([{ expression: '1d100', purpose: 'Grit - target: 60', characterName: 'Dock Crab', tokenId: 'crab', mapId: 'map-1' }]);
});

it("says a roll's result with the Dice log on the screen too, which the editor covers", async () => {
  showDiceLog();
  open(crab());
  h.showToast.mockClear();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Roll Grit' })); });
  act(() => { h.heard.get('dice.rolled')?.(rolledEvent('roll-1', 42)); });
  expect(h.showToast.mock.calls).toEqual([['Grit - target: 60: 42', 'info', 4000]]);
});

it('shows the number of the token it is switched to, with no number held from the token before', async () => {
  // The example's creatures given Extra dice (0 to 3), which goes back after a roll and which Pool reads.
  const definition = examplePackage();
  const makings = definition.creatures?.sections[0];
  if (makings?.type !== 'group') throw new Error('the example creature starts with a group');
  makings.fields.push(
    { id: 'extra_dice', label: 'Extra dice', type: 'number', min: 0, max: 3, integer: true, default: 0, afterRoll: 'reset' },
    { id: 'pool', label: 'Pool', type: 'computed', formula: 'knack_tens + extra_dice', roll: { dice: '{pool}d6kh1' } },
  );
  clearInstalledSystems();
  holdListedSystems([exampleRow()]);
  expect(holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition)).toBe(true);
  const withExtra = (id: string, name: string, extra: number) => {
    const base = crab();
    if (!base.statBlock) throw new Error('the crab has a stat block');
    return crab({ id, name, statBlock: { ...base.statBlock, values: { grit: 60, knack: 45, nerve: 50, extra_dice: extra } } });
  };
  const first = withExtra('crab', 'Dock Crab', 1);
  const second = withExtra('eel', 'Harbour Eel', 0);
  useGameStore.getState().setTokens([first, second]);
  const editor = (token: Token) => <NpcQuickEditor token={token} campaignId="campaign-1" mapId="map-1" onClose={() => {}} onTokenUpdate={() => {}} />;
  const { rerender } = render(editor(first));
  const box = () => screen.getByRole('spinbutton', { name: 'Extra dice' });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'One more: Extra dice' })); });
  expect(box()).toHaveValue(2);
  rerender(editor(second));
  expect(box()).toHaveValue(0);
});

it('names an obscured creature as the table sees it, and rolls to the GM alone on a map being prepared', async () => {
  h.preparing = true;
  open(crab({ obscured: true }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Roll Knack' })); });
  expect(h.rolled).toEqual([{ expression: '1d100', purpose: 'Knack - target: 45', characterName: 'Unknown creature', secret: true, tokenId: 'crab', mapId: 'map-1' }]);
});
