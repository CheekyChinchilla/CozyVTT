/**
 * Edit Token shows a creature's Temp HP box only where the campaign's game
 * system has temporary hit points, by the hit point rules the rest of the
 * table reads (utils/temporaryHp.ts).
 *
 * A Horror d100 sheet keeps no temporary hit points and no menu offers them
 * there, so the box is not shown, unless the token already carries some
 * (from before the campaign changed system), which it shows so the GM can
 * take them off. 5E and Fantasy d20 show it. A campaign with no system says
 * nothing against a token's, and keeps the box. An installed package shows it
 * where its hit points have temporary points, and not where they have none,
 * once the page holds its definition.
 */

import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { waitForDialogFocus } from '@/test/dialogFocus';
import type { Token } from '@/types';
import { TokenLayer, TokenType } from '@/types';
import { useGameStore } from '@/stores/gameStore';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const campaign = vi.hoisted(() => ({ gameSystem: 'HORROR_D100' as string | null }));
const updateToken = vi.hoisted(() => vi.fn());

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
// A package's stat block offers its rolls, which read who is signed in.
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'gm' } }) }));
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

const ghoul: Token = {
  id: 'ghoul', name: 'Ghoul', characterId: null, imageUrl: '', position: { x: 0, y: 0 }, size: { width: 1, height: 1 },
  layer: TokenLayer.TOKEN, visible: true, controlledBy: null, rotation: 0, conditions: [], metadata: {},
  type: TokenType.NPC, disposition: null, hp: { current: 12, max: 12, temp: 0 }, showHpBar: false, notes: '', initiative: null, obscured: false,
};

function open(token: Token = ghoul) {
  useGameStore.getState().setTokens([token]);
  render(<NpcQuickEditor token={token} campaignId="campaign-1" mapId="map-1" onClose={() => {}} onTokenUpdate={(t) => useGameStore.getState().replaceToken(t)} />);
}

const tempHpBox = () => screen.queryByText('Temp HP:');

/** The example package with hit points that have temporary points, or none. */
function packageWith(temporary: boolean): SystemPackage {
  const definition = examplePackage();
  definition.sheet.sections[3] = { id: 'stamina', type: 'resource', title: 'Stamina', max: 12, temporary };
  return definition;
}

beforeEach(() => {
  clearInstalledSystems();
  // The server answers with the token as changed, which the editor takes.
  updateToken.mockReset().mockImplementation((_c: string, _m: string, _id: string, changes: Partial<Token>) => {
    const stored = { ...(useGameStore.getState().tokens.ghoul ?? ghoul), ...changes };
    return Promise.resolve({ token: stored });
  });
  useGameStore.getState().clearGameState();
});

afterEach(() => clearInstalledSystems());

it('has no Temp HP box in a Horror d100 campaign', () => {
  campaign.gameSystem = 'HORROR_D100';
  open();
  expect(screen.getByText('12 / 12')).toBeInTheDocument();
  expect(tempHpBox()).not.toBeInTheDocument();
});

it('shows the box in a Horror d100 campaign for a token that already carries temporary hit points, so they can come off', () => {
  campaign.gameSystem = 'HORROR_D100';
  open({ ...ghoul, hp: { current: 12, max: 12, temp: 4 } });
  expect(tempHpBox()).toBeInTheDocument();
});

it('keeps the box while the GM clears those temporary hit points in a Horror d100 campaign', async () => {
  campaign.gameSystem = 'HORROR_D100';
  open({ ...ghoul, hp: { current: 12, max: 12, temp: 4 } });
  // The editor puts focus in itself as it opens; type once it has.
  await waitForDialogFocus();
  const box = screen.getByDisplayValue('4');
  await userEvent.clear(box);
  await waitFor(() => expect(updateToken).toHaveBeenCalled());
  await waitFor(() => expect(useGameStore.getState().tokens.ghoul?.hp?.temp).toBe(0));
  expect(tempHpBox()).toBeInTheDocument();
  // The same box, still being typed in.
  expect(box).toBeInTheDocument();
  expect(box).toHaveValue(0);
  expect(box).toHaveFocus();
});

it('names the box for a screen reader, its visible label first', () => {
  campaign.gameSystem = 'FIFTH_EDITION';
  open({ ...ghoul, hp: { current: 12, max: 12, temp: 4 } });
  const box = screen.getByRole('spinbutton', { name: /Temp HP/ });
  expect(box).toHaveValue(4);
  expect(box).toHaveAccessibleName('Temp HP (temporary hit points)');
});

it.each(['FIFTH_EDITION', 'FANTASY_D20', null])('shows the box in a campaign of %s', (system) => {
  campaign.gameSystem = system;
  open();
  expect(tempHpBox()).toBeInTheDocument();
});

it("follows an installed package's hit points once its definition is held", () => {
  campaign.gameSystem = EXAMPLE_ID;
  holdListedSystems([exampleRow()]);
  holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, packageWith(true));
  open();
  // Named by the package's word for a creature's hit points.
  expect(screen.getByText('Temp Stamina:')).toBeInTheDocument();
  expect(screen.getByRole('spinbutton', { name: 'Temp Stamina (temporary Stamina)' })).toBeInTheDocument();
});

it("has no box for a package whose hit points have no temporary points, once the definition comes", () => {
  campaign.gameSystem = EXAMPLE_ID;
  holdListedSystems([exampleRow()]);
  open();
  // Until the definition is held the package is answered as no system.
  expect(tempHpBox()).toBeInTheDocument();
  act(() => { holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, packageWith(false)); });
  expect(tempHpBox()).not.toBeInTheDocument();
  expect(screen.queryByText(/^Temp /)).not.toBeInTheDocument();
});

it("calls a package creature's hit points by the package's own word", () => {
  campaign.gameSystem = EXAMPLE_ID;
  holdListedSystems([exampleRow()]);
  holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, packageWith(false));
  // A package's stat block asks for its definition, through React Query.
  const token: Token = { ...ghoul, statBlock: { gameSystem: EXAMPLE_ID, values: {} } as Token['statBlock'] };
  useGameStore.getState().setTokens([token]);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NpcQuickEditor token={token} campaignId="campaign-1" mapId="map-1" onClose={() => {}} onTokenUpdate={() => {}} />
    </QueryClientProvider>,
  );
  expect(screen.getByText('Show Stamina bar to players')).toBeInTheDocument();
  expect(screen.getByRole('textbox', { name: 'Stamina to change, Ghoul' })).toHaveAttribute('placeholder', 'Stamina');
});

it("calls a creature with no stat block in a package campaign by the package creatures' word, as a player's page does", () => {
  campaign.gameSystem = EXAMPLE_ID;
  holdListedSystems([exampleRow()]);
  holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, packageWith(false));
  open();
  expect(screen.getByText('Show Stamina bar to players')).toBeInTheDocument();
});
