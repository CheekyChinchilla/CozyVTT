/**
 * A Token Manager row's icon buttons are named as their tooltips are.
 *
 * Obscure, hide, the spirit realm and the move to another map showed only an
 * icon, with the name in a tooltip; Remove already had its own. And the
 * choices above them say which one is picked: only their colour did.
 */

import { it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Token } from '@/types';
import { TokenLayer, TokenType } from '@/types';
import { useGameStore } from '@/stores/gameStore';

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
vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({
    campaign: { id: 'campaign-1', memberships: [], maps: [{ id: 'map-1', name: 'Cave' }, { id: 'map-2', name: 'Keep' }] },
    currentMap: { id: 'map-1', width: 20, height: 20 },
    viewedMap: { id: 'map-1', width: 20, height: 20 },
  }),
}));
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket: null }) }));
vi.mock('@/components/assets/AssetGrid', () => ({ default: () => null }));

const api = vi.hoisted(() => ({ updateToken: vi.fn(), listAssets: vi.fn().mockResolvedValue({ assets: [], pagination: {} }) }));
vi.mock('@/services/api', () => ({ api, default: api }));

import TokenManager from '../TokenManager';

const goblin: Token = {
  id: 'goblin', name: 'Goblin', characterId: null, imageUrl: '', position: { x: 0, y: 0 }, size: { width: 1, height: 1 },
  layer: TokenLayer.TOKEN, visible: true, controlledBy: null, rotation: 0, conditions: [], metadata: {},
  type: TokenType.NPC, disposition: null, hp: null, showHpBar: false, notes: '', initiative: null, obscured: false,
};

it("names a row's icon buttons as their tooltips do, with the token's name", () => {
  useGameStore.getState().setTokens([goblin]);
  render(<TokenManager isOpen onClose={() => {}} />);

  for (const [title, name] of [
    ['Obscure identity', 'Obscure identity of Goblin'], ['Hide from players', 'Hide Goblin from players'],
    ['Send to Spirit Realm', 'Send Goblin to Spirit Realm'], ['Move to another map', 'Move Goblin to another map'],
  ]) {
    expect(screen.getByTitle(title)).toHaveAccessibleName(name);
  }
});

it('opens the token editor from a row, with the keyboard as well', async () => {
  const onEditToken = vi.fn();
  useGameStore.getState().setTokens([goblin]);
  render(<TokenManager isOpen onClose={() => {}} onEditToken={onEditToken} />);
  screen.getByRole('button', { name: 'Edit Goblin' }).focus();
  await userEvent.keyboard('{Enter}');
  expect(onEditToken).toHaveBeenCalledWith(goblin);
});

it('says whether the list of maps to move it to is open', async () => {
  useGameStore.getState().setTokens([goblin]);
  render(<TokenManager isOpen onClose={() => {}} />);
  const move = screen.getByTitle('Move to another map');
  expect(move).toHaveAttribute('aria-expanded', 'false');
  await userEvent.click(move);
  expect(screen.getByTitle('Move to another map')).toHaveAttribute('aria-expanded', 'true');
});

it('names them by what they would do now', () => {
  useGameStore.getState().setTokens([{ ...goblin, obscured: true, visible: false, layer: TokenLayer.SPIRIT }]);
  render(<TokenManager isOpen onClose={() => {}} />);

  for (const [title, name] of [
    ['Reveal identity', 'Reveal identity of Goblin'], ['Show to players', 'Show Goblin to players'], ['Return to Material Plane', 'Return Goblin to Material Plane'],
  ]) {
    expect(screen.getByTitle(title)).toHaveAccessibleName(name);
  }
});

it.each([
  ['Token Type', 'NPC / Creature', 'Player'],
  ['Disposition', 'Hostile', 'Neutral'],
  ['Place on Layer', 'Material Plane', 'Spirit Realm'],
])('says which %s is picked', async (label, first, next) => {
  render(<TokenManager isOpen onClose={() => {}} />);
  const picked = () => within(screen.getByRole('group', { name: label })).getAllByRole('button', { pressed: true }).map((b) => b.textContent);
  expect(picked()).toEqual([first]);
  await userEvent.click(within(screen.getByRole('group', { name: label })).getByRole('button', { name: next }));
  expect(picked()).toEqual([next]);
});

it('names the boxes of Add Token by the labels over them', async () => {
  render(<TokenManager isOpen onClose={() => {}} />);
  expect(screen.getByRole('textbox', { name: 'Token Name' })).toBeInTheDocument();
  expect(screen.getByRole('spinbutton', { name: 'HP Max (0 = no HP bar)' })).toBeInTheDocument();
  expect(screen.getByRole('spinbutton', { name: 'Initiative (optional)' })).toBeInTheDocument();
  expect(screen.getByRole('textbox', { name: 'GM Notes (not shown to players)' })).toBeInTheDocument();

  await userEvent.click(within(screen.getByRole('group', { name: 'Token Type' })).getByRole('button', { name: /Object/ }));
  expect(screen.getByRole('textbox', { name: 'GM Notes (not shown to players)' })).toBeInTheDocument();
});
