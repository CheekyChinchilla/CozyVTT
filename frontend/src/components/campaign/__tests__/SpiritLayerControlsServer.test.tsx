/**
 * The spirit layer panel shows what the server holds.
 *
 * Opening the veil marked the spirit realm open on the GM's page at once,
 * before the server had answered, so a refused switch (a dropped connection,
 * the flood ceiling) left the GM's page saying the players could cross while
 * they could not. A refused style change left the new style picked, though
 * the table kept the old one. The switch now waits for the server's
 * broadcast, and a refused style puts the picker back.
 */

import { it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor, act, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useGameStore } from '@/stores/gameStore';
import { TokenLayer, TokenType, type Token } from '@/types';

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

const updateCampaignSpiritLayer = vi.fn();
const veil = vi.hoisted(() => ({ open: false }));
const shown = vi.hoisted(() => ({
  map: { id: 'map-1', width: 30, height: 20, gridSize: 50, gridType: 'square', feetPerSquare: 5, distancePerCell: null, distanceUnit: 'ft' } as Record<string, unknown>,
}));
vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({
    campaign: { id: 'campaign-1', spiritLayerEnabled: veil.open, spiritLayerStyle: 'wispy' },
    // The table on another map than the one on screen.
    currentMap: { id: 'map-table' },
    viewedMap: shown.map,
    updateCampaignSpiritLayer,
    gmViewBothPlanes: true,
    setGmViewBothPlanes: vi.fn(),
  }),
}));
const emitSpiritLayerToggle = vi.fn();
const emitSpiritLayerStyleChange = vi.fn();
const emitSpiritLayerTokenToggle = vi.fn();
vi.mock('@/contexts/WebSocketContext', () => ({
  useWebSocket: () => ({ socket: { emitSpiritLayerToggle, emitSpiritLayerStyleChange, emitSpiritLayerTokenToggle } }),
}));
const updateCampaign = vi.fn();
vi.mock('@/services/campaign.service', () => ({ default: { updateCampaign: (...a: unknown[]) => updateCampaign(...a) } }));

import SpiritLayerControls from '../SpiritLayerControls';

beforeEach(() => {
  vi.clearAllMocks();
  veil.open = false;
  shown.map = { ...shown.map, gridType: 'square' };
});

const shade = (x: number, y: number): Token => ({
  id: 'shade', name: 'Shade', characterId: null, imageUrl: '', position: { x, y }, size: { width: 1, height: 1 },
  layer: TokenLayer.SPIRIT, visible: false, controlledBy: null, rotation: 0, conditions: [], metadata: {},
  type: TokenType.NPC, disposition: null, hp: null, showHpBar: false, notes: '', initiative: null, obscured: false,
});

it('asks the server to open the veil and leaves the page as it is until the server says so', async () => {
  render(<SpiritLayerControls isOpen onClose={() => {}} />);
  await userEvent.click(screen.getByTitle('Open the veil'));

  expect(emitSpiritLayerToggle).toHaveBeenCalledWith({ visible: true });
  expect(updateCampaignSpiritLayer).not.toHaveBeenCalled();
  expect(screen.getByText('Spirit realm hidden from players')).toBeInTheDocument();
});

it('leaves the switch ready for another try where nothing was sent', async () => {
  emitSpiritLayerToggle.mockReturnValueOnce(false);
  render(<SpiritLayerControls isOpen onClose={() => {}} />);
  await userEvent.click(screen.getByTitle('Open the veil'));

  expect(screen.getByTitle('Open the veil')).not.toHaveAttribute('aria-disabled', 'true');
  await userEvent.click(screen.getByTitle('Open the veil'));
  expect(emitSpiritLayerToggle).toHaveBeenCalledTimes(2);
  expect(screen.getByTitle('Open the veil')).toHaveAttribute('aria-disabled', 'true');
});

it('puts the style back when the server refuses it', async () => {
  updateCampaign.mockRejectedValue({ response: { status: 400, data: { message: 'Invalid spirit layer style' } } });
  render(<SpiritLayerControls isOpen onClose={() => {}} />);
  const shadow = screen.getByRole('button', { name: /Shadow/ });
  await userEvent.click(shadow);

  expect(await screen.findByRole('alert')).toHaveTextContent('Invalid spirit layer style');
  await waitFor(() => expect(screen.getByRole('button', { name: /Wispy/ })).toHaveAttribute('aria-pressed', 'true'));
  expect(shadow).toHaveAttribute('aria-pressed', 'false');
  expect(emitSpiritLayerStyleChange).not.toHaveBeenCalled();
});

it('saves a custom hue once it is picked, and nothing when its box is passed through', async () => {
  updateCampaign.mockResolvedValue({});
  render(<SpiritLayerControls isOpen onClose={() => {}} />);
  await userEvent.click(screen.getByRole('button', { name: /Custom/ }));
  await waitFor(() => expect(emitSpiritLayerStyleChange).toHaveBeenCalledTimes(1));
  const hue = screen.getByLabelText('Hue');

  fireEvent.focus(hue);
  fireEvent.blur(hue);
  expect(updateCampaign).toHaveBeenCalledTimes(1);

  fireEvent.change(hue, { target: { value: '#123456' } });
  fireEvent.blur(hue);
  expect(updateCampaign).toHaveBeenLastCalledWith('campaign-1', { spiritLayerStyle: 'custom:#123456:wispy' });
  fireEvent.blur(hue);
  expect(updateCampaign).toHaveBeenCalledTimes(2);
  await waitFor(() => expect(emitSpiritLayerStyleChange).toHaveBeenCalledTimes(2));
});

// The save's answer put the veil back to how it was when the save began: a
// veil opened by the server meanwhile showed closed again on the GM's page.
it('keeps a veil opened while a style was being saved', async () => {
  let answer: () => void = () => {};
  updateCampaign.mockReturnValue(new Promise<void>((resolve) => { answer = resolve; }));
  const { rerender } = render(<SpiritLayerControls isOpen onClose={() => {}} />);
  await userEvent.click(screen.getByRole('button', { name: /Shadow/ }));

  veil.open = true;
  rerender(<SpiritLayerControls isOpen onClose={() => {}} />);
  await act(async () => { answer(); });
  expect(updateCampaignSpiritLayer).toHaveBeenLastCalledWith(true, 'shadow');
});

it('is announced by name, and Escape and its Close button close it', async () => {
  const onClose = vi.fn();
  render(<SpiritLayerControls isOpen onClose={onClose} />);
  const dialog = screen.getByRole('dialog', { name: 'Spirit Layer' });

  fireEvent.keyDown(dialog, { key: 'Escape' });
  expect(onClose).toHaveBeenCalledTimes(1);

  fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
  expect(onClose).toHaveBeenCalledTimes(2);
});

// A GM preparing a map shows or hides a spirit token of that map, not of the
// table's.
it("toggles a spirit token of the map on screen", async () => {
  useGameStore.getState().setTokens([shade(1, 1)], 'map-1');
  render(<SpiritLayerControls isOpen onClose={() => {}} />);
  await userEvent.click(screen.getByTitle('Show token'));
  expect(emitSpiritLayerTokenToggle).toHaveBeenCalledWith('map-1', 'shade', true);
});

// The map's cards name a square on a map of squares, and with no grid how far
// a token is from the map's edges; the panel says the same of its spirits.
it('says where a spirit token stands as the map does', () => {
  useGameStore.getState().setTokens([shade(3, 4)], 'map-1');
  const { unmount } = render(<SpiritLayerControls isOpen onClose={() => {}} />);
  expect(screen.getByText('(3, 4)')).toBeInTheDocument();
  unmount();

  shown.map = { ...shown.map, gridType: 'none' };
  useGameStore.getState().setTokens([shade(3.5, 4.25)], 'map-1');
  render(<SpiritLayerControls isOpen onClose={() => {}} />);
  expect(screen.getByText('20 ft across, 76 ft down')).toBeInTheDocument();
});

it('says a spirit token whose stored position cannot be read has no place', () => {
  shown.map = { ...shown.map, gridType: 'square' };
  useGameStore.getState().setTokens([{ ...shade(3, 4), position: JSON.parse('{"x":null}') }], 'map-1');
  render(<SpiritLayerControls isOpen onClose={() => {}} />);
  expect(screen.getByText('No place on the map')).toBeInTheDocument();
});

it('follows a spirit token that moves while the panel is open', () => {
  useGameStore.getState().setTokens([shade(3, 4)], 'map-1');
  render(<SpiritLayerControls isOpen onClose={() => {}} />);
  act(() => { useGameStore.getState().patchToken('shade', { position: { x: 7, y: 2 } }); });
  expect(screen.getByText('(7, 2)')).toBeInTheDocument();
});

// The sentence beside each switch filled its row up to the button, and the two
// touched. jsdom lays nothing out, so the classes are what is checked.
it('keeps a space between each switch and the words beside it', () => {
  render(<SpiritLayerControls isOpen onClose={() => {}} />);
  for (const title of ['Open the veil', 'Switch to single-plane view']) {
    const button = screen.getByTitle(title);
    expect(button.className.split(/\s+/)).toContain('shrink-0');
    expect(button.parentElement?.className.split(/\s+/)).toContain('gap-4');
  }
});
