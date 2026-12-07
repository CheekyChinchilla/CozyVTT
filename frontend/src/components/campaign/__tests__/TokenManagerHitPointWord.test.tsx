/**
 * The Token Manager's hit point fields for a new creature are named as the
 * campaign's game system calls a creature's hit points: an installed
 * package's own word once the page holds its definition, and HP for a
 * system CozyVTT ships or none.
 */

import { it, expect, vi, afterEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';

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
const campaign = vi.hoisted(() => ({ id: 'campaign-1', memberships: [], maps: [], gameSystem: 'FIFTH_EDITION' as string | null }));
vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({ campaign, currentMap: { id: 'map-1', width: 20, height: 20 }, viewedMap: { id: 'map-1', width: 20, height: 20 } }),
}));
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket: null }) }));
vi.mock('@/components/assets/AssetGrid', () => ({ default: () => null }));
const api = vi.hoisted(() => ({ listAssets: vi.fn().mockResolvedValue({ assets: [], pagination: {} }) }));
vi.mock('@/services/api', () => ({ api, default: api }));

import TokenManager from '../TokenManager';

afterEach(() => clearInstalledSystems());

/** Gives the new creature hit points, which shows the bar's box. */
function withHitPoints(maxLabel: RegExp) {
  render(<TokenManager isOpen onClose={() => {}} />);
  const max = screen.getByText(maxLabel).closest('div')!.querySelector('input')!;
  fireEvent.change(max, { target: { value: '12' } });
}

it("calls a new creature's hit points by the package's word for a creature's", () => {
  holdListedSystems([exampleRow()]);
  holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
  campaign.gameSystem = EXAMPLE_ID;
  withHitPoints(/^Stamina Max/);

  expect(screen.getByText('(0 = no Stamina bar)')).toBeInTheDocument();
  expect(screen.getByText('Show Stamina bar to players')).toBeInTheDocument();
});

it.each(['FIFTH_EDITION', 'HORROR_D100', null])('says HP in a campaign on %s', (system) => {
  campaign.gameSystem = system;
  withHitPoints(/^HP Max/);

  expect(screen.getByText('(0 = no HP bar)')).toBeInTheDocument();
  expect(screen.getByText('Show HP bar to players')).toBeInTheDocument();
});
