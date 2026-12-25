/**
 * The token editor in a campaign of an installed game system offers the
 * package's conditions, once the page holds its definition. Until then (a
 * campaign opened from a link, after a reconnect, or after an update drops
 * the definition held) it offers what a campaign with no system is offered,
 * and never another system's list, and the package's list comes when the
 * definition does. A condition the token carries that the package does not
 * list still shows, and comes off.
 */

import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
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
import type { SystemPackage } from '@/utils/rules/packageDefinition';

const cultist: Token = {
  id: 'cultist', name: 'Cultist', characterId: null, imageUrl: '', position: { x: 0, y: 0 }, size: { width: 1, height: 1 },
  layer: TokenLayer.TOKEN, visible: true, controlledBy: null, rotation: 0, conditions: [], metadata: {},
  type: TokenType.NPC, disposition: null, hp: { current: 7, max: 7, temp: 0 }, showHpBar: false, notes: '', initiative: null, obscured: false,
};

function open(token: Token = cultist) {
  useGameStore.getState().setTokens([token]);
  render(<NpcQuickEditor token={token} campaignId="campaign-1" mapId="map-1" onClose={() => {}} onTokenUpdate={(t) => useGameStore.getState().replaceToken(t)} />);
}

/** What the last save sent as the token's conditions. */
const sentConditions = () => updateToken.mock.calls[updateToken.mock.calls.length - 1]?.[3]?.conditions;

/** The names the Conditions group offers, in order; none when there is no group. */
const offered = () => {
  const group = screen.queryByRole('group', { name: 'Conditions' });
  return group ? within(group).getAllByRole('button').map((button) => button.textContent) : [];
};

/** No other system's list, condition or effect. */
function expectNoOtherSystemsList() {
  for (const name of ['Grappled', 'Prone', 'Major Wound', 'Dying', 'Hasted']) {
    expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
  }
  expect(screen.queryByRole('group', { name: 'Effects' })).not.toBeInTheDocument();
}

beforeEach(() => {
  campaign.gameSystem = EXAMPLE_ID;
  clearInstalledSystems();
  updateToken.mockReset();
  updateToken.mockImplementation((_c: string, _m: string, _id: string, changes: Partial<Token>) => Promise.resolve({ token: { ...cultist, ...changes } }));
  useGameStore.getState().clearGameState();
});

afterEach(() => clearInstalledSystems());

it("offers the package's conditions, and no effects, once its definition is held", async () => {
  holdListedSystems([exampleRow()]);
  holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
  open();
  expect(offered()).toEqual(['Soaked', 'Winded', 'Rattled']);
  expectNoOtherSystemsList();

  await userEvent.click(screen.getByRole('button', { name: 'Winded' }));
  await waitFor(() => expect(sentConditions()).toEqual(['Winded']));
  expect(within(screen.getByRole('group', { name: 'Conditions' })).getByRole('button', { name: 'Winded' })).toHaveAttribute('aria-pressed', 'true');
});

it("takes the package's spelling of a listed condition typed in the box", async () => {
  holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
  open();
  await waitForDialogFocus();
  await userEvent.type(screen.getByRole('textbox', { name: 'Add a condition' }), 'soaked{Enter}');
  await waitFor(() => expect(sentConditions()).toEqual(['Soaked']));
});

it('offers no list while the definition is not held, then the package\'s once it comes', async () => {
  holdListedSystems([exampleRow()]);
  open();
  await waitForDialogFocus();
  expect(offered()).toEqual([]);
  expectNoOtherSystemsList();
  expect(screen.getByRole('textbox', { name: 'Add a condition' })).toBeInTheDocument();

  act(() => { holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage()); });
  expect(offered()).toEqual(['Soaked', 'Winded', 'Rattled']);
});

it('offers no list before the page holds even the list of systems, as from a link, then the package\'s', async () => {
  open();
  await waitForDialogFocus();
  expect(offered()).toEqual([]);
  expectNoOtherSystemsList();

  act(() => {
    holdListedSystems([exampleRow()]);
    holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
  });
  expect(offered()).toEqual(['Soaked', 'Winded', 'Rattled']);
});

it("drops the list when an update drops the definition held, and offers the new one once it is held", () => {
  holdListedSystems([exampleRow()]);
  holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
  open();
  expect(offered()).toEqual(['Soaked', 'Winded', 'Rattled']);

  const updated = 'b'.repeat(64);
  act(() => { holdListedSystems([exampleRow({ checksum: updated })]); });
  expect(offered()).toEqual([]);
  expectNoOtherSystemsList();

  const definition: SystemPackage = examplePackage();
  definition.table = { ...definition.table, conditions: [{ name: 'Becalmed', abbreviation: 'BC' }] };
  act(() => { holdDefinition(EXAMPLE_ID, updated, definition); });
  expect(offered()).toEqual(['Becalmed']);
});

it("shows a condition the token carries that the package does not list, and takes it off", async () => {
  holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
  open({ ...cultist, conditions: ['Prone', 'soaked'] });
  // The listed one lights in any capitals; the other is shown above the list as a typed one.
  expect(within(screen.getByRole('group', { name: 'Conditions' })).getByRole('button', { name: 'Soaked' })).toHaveAttribute('aria-pressed', 'true');
  expect(offered()).not.toContain('Prone');
  await userEvent.click(screen.getByRole('button', { name: /^Prone/ }));
  await waitFor(() => expect(sentConditions()).toEqual(['soaked']));
});

it("shows a package's condition names as text, whatever they hold", () => {
  const definition: SystemPackage = examplePackage();
  const name = '<img src=x onerror="alert(1)">';
  definition.table = { ...definition.table, conditions: [{ name, abbreviation: 'IM' }] };
  holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition);
  open();
  expect(offered()).toEqual([name]);
  expect(document.querySelector('img[src="x"]')).toBeNull();
});

// A name of up to 60 characters with no space in it would otherwise widen
// the editor past the side of the screen.
it("wraps a long condition name anywhere, in the list and on the token's own", () => {
  const name = 'Saltcrustedbarnacleboundandbilgewaterlogged';
  const definition: SystemPackage = examplePackage();
  definition.table = { ...definition.table, conditions: [{ name, abbreviation: 'SB' }] };
  holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition);
  open({ ...cultist, conditions: ['Anotherverylongnamewithnospacesinitatall'] });
  const listed = within(screen.getByRole('group', { name: 'Conditions' })).getByRole('button', { name });
  const carried = screen.getByRole('button', { name: /^Anotherverylongname/ });
  for (const button of [listed, carried]) {
    expect(button.className).toContain('wrap-anywhere');
    expect(button.className).toContain('min-w-0');
  }
});
