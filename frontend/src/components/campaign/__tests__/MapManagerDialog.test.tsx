/**
 * The Map Library is a dialog: announced by name, closed by Escape and a
 * named Close button. Escape in Create Map or Edit Map closes only that one.
 * A map card's icon buttons are named as their tooltips are, and on a phone
 * each card has a row of its own.
 */

import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { AxiosAdapter, AxiosInstance, AxiosResponse } from 'axios';
import MapManager from '../MapManager';
import { api } from '@/services/api';

vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({
    campaign: { id: 'campaign-1', name: 'The Hollow Crown', currentMapId: null },
    currentMap: null,
    viewedMap: null,
    setCurrentMap: () => {},
    isPreparing: false,
    updateMap: () => {},
    showTableMap: () => {},
    openToPrepare: () => Promise.resolve(true),
    mayChangeViewedMap: () => Promise.resolve(true),
    upsertCampaignMap: () => {},
    removeCampaignMap: () => {},
  }),
}));
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket: null }) }));
vi.mock('@/components/assets/AssetPicker', () => ({ default: () => null }));

const client = (api as unknown as { client: AxiosInstance }).client;
const cave = {
  id: 'map-1', campaignId: 'campaign-1', name: 'Cave', imageUrl: '', width: 10, height: 10, gridSize: 50, tokens: [],
  distanceUnit: 'ft', distancePerCell: null, feetPerSquare: 5,
};

const listMaps: AxiosAdapter = (config) =>
  Promise.resolve({ data: { maps: [cave] }, status: 200, statusText: '', headers: {}, config } as AxiosResponse);

let browserAdapter: typeof client.defaults.adapter;

beforeEach(() => {
  browserAdapter = client.defaults.adapter;
  client.defaults.adapter = listMaps;
});

afterEach(() => {
  client.defaults.adapter = browserAdapter;
});

it('is announced by name, and Escape and its Close button close it', async () => {
  const onClose = vi.fn();
  render(<MapManager isOpen onClose={onClose} />);
  const dialog = screen.getByRole('dialog', { name: 'Map Library' });
  await screen.findByText('Cave');

  fireEvent.keyDown(dialog, { key: 'Escape' });
  expect(onClose).toHaveBeenCalledTimes(1);

  fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
  expect(onClose).toHaveBeenCalledTimes(2);
});

it.each([
  ['Create Map', () => fireEvent.click(screen.getAllByRole('button', { name: /Create Map/ })[0])],
  ['Edit Map', () => fireEvent.click(screen.getByTitle('Edit map'))],
])('closes only %s on Escape', async (name, open) => {
  const onClose = vi.fn();
  render(<MapManager isOpen onClose={onClose} />);
  await screen.findByText('Cave');
  open();
  const child = await screen.findByRole('dialog', { name });

  fireEvent.keyDown(child, { key: 'Escape' });

  await waitFor(() => expect(screen.queryByRole('dialog', { name })).toBeNull());
  expect(onClose).not.toHaveBeenCalled();
  expect(screen.getByRole('dialog', { name: 'Map Library' })).toBeInTheDocument();
});

// The Close button was past the edge of a screen 360 px wide, and part of
// Create Map past one of 320.
it('gives its two buttons a row of their own on a phone, under the title and Close', async () => {
  render(<MapManager isOpen onClose={() => {}} />);
  await screen.findByText('Cave');
  const classes = (element: Element | null) => (element?.className ?? '').split(/\s+/);

  const close = screen.getByRole('button', { name: 'Close' });
  const buttons = screen.getAllByRole('button', { name: /Create Map/ })[0].parentElement;
  expect(within(buttons as HTMLElement).getByRole('button', { name: /Import UVTT/ })).toBeInTheDocument();
  expect(buttons).not.toContainElement(close);
  expect(close.parentElement).toBe(buttons?.parentElement);
  expect(classes(close.parentElement)).toContain('flex-wrap');
  expect(classes(buttons)).toEqual(expect.arrayContaining(['order-last', 'w-full', 'sm:order-none', 'sm:w-auto']));
  // The title gives way, so Close stays on its line.
  expect(classes(close.parentElement?.firstElementChild ?? null)).toEqual(expect.arrayContaining(['flex-1', 'min-w-0']));
});

// They showed only an icon, with the name in a tooltip.
it("names a map card's buttons as their tooltips and words do, with the map's name", async () => {
  render(<MapManager isOpen onClose={() => {}} />);
  await screen.findByText('Cave');

  for (const [title, name] of [['Edit map', 'Edit map Cave'], ['Export as .uvtt file', 'Export Cave as .uvtt file'], ['Delete map', 'Delete map Cave']]) {
    expect(screen.getByTitle(title)).toHaveAccessibleName(name);
  }
  // The buttons with words on them, which are on every card too.
  expect(screen.getByRole('button', { name: 'Set Active: Cave' })).toHaveTextContent('Set Active');
  expect(screen.getByRole('button', { name: 'Open to prepare: Cave' })).toHaveTextContent('Open to prepare');
});

it('puts one map card to a row on a phone, so every button of a card is on it', async () => {
  // Two to a row on a phone 360 px wide left each card about 150 px, and
  // Set Active, Edit, Export and Delete ran past its edge: Delete was cut off.
  render(<MapManager isOpen onClose={() => {}} />);
  await screen.findByText('Cave');
  const grid = screen.getByTitle('Delete map').closest('.grid');
  expect(grid?.className.split(/\s+/)).toEqual(expect.arrayContaining(['grid-cols-1', 'sm:grid-cols-2']));
  expect(grid?.className.split(/\s+/)).not.toContain('grid-cols-2');
});

// The empty table's Create Map button opens the Library with Create Map on top.
it('opens Create Map over itself when asked to on opening', async () => {
  render(<MapManager isOpen createOnOpen onClose={() => {}} />);
  expect(await screen.findByRole('dialog', { name: 'Create Map' })).toBeInTheDocument();
  expect(screen.getByRole('dialog', { name: 'Map Library' })).toBeInTheDocument();
});

it('opens no Create Map of its own accord otherwise', async () => {
  render(<MapManager isOpen onClose={() => {}} />);
  await screen.findByText('Cave');
  expect(screen.queryByRole('dialog', { name: 'Create Map' })).toBeNull();
});

it("says each map's size by its kind of grid: in grid squares, or in squares of the scale where it has none, or hexes", async () => {
  const shore = { ...cave, id: 'map-2', name: 'Shore', width: 30, height: 20, gridType: 'none', feetPerSquare: 10, distancePerCell: null, distanceUnit: 'ft' };
  const vale = { ...shore, id: 'map-4', name: 'Vale', gridType: 'hex-rows', feetPerSquare: 6, distancePerCell: 6, distanceUnit: 'mi' };
  const moor = { ...shore, id: 'map-3', name: 'Moor', feetPerSquare: 2, distancePerCell: 1.5, distanceUnit: 'm' };
  client.defaults.adapter = (config) =>
    Promise.resolve({ data: { maps: [{ ...cave, gridType: 'square' }, shore, moor, vale] }, status: 200, statusText: '', headers: {}, config } as AxiosResponse);
  render(<MapManager isOpen onClose={vi.fn()} />);
  await screen.findByText('Shore');
  expect(screen.getByText('10×10 grid · 50px/sq')).toBeInTheDocument();
  expect(screen.getByText('Hexes · 30×20 squares of 6 mi · 50px/hex')).toBeInTheDocument();
  expect(screen.getByText('30×20 squares of 10 ft · 50px per 10 ft')).toBeInTheDocument();
  expect(screen.getByText('30×20 squares of 1.5 m · 50px per 1.5 m')).toBeInTheDocument();
});
