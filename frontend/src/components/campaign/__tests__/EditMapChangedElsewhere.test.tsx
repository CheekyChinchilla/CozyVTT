/**
 * Edit Map while its map is changed on another screen: another tab of the
 * GM's, or a script. The form keeps what the GM changed in it and shows the
 * map as it now is for the rest, and what a save sends, says and asks is
 * worked out from the map as it now is.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { Asset, CampaignMap, UpdateMapRequest } from '@/types';
import { recordDrawing, pictures } from '@/test/recordingCanvas';

const h = vi.hoisted(() => ({ updateMap: vi.fn(), pickedId: null as string | null }));

vi.mock('@/services/api', () => {
  const client = {
    getAssetUrl: (id: string) => `/api/assets/maps/${id}`,
    getAsset: (id: string) => Promise.resolve({ asset: { id, type: 'MAP', campaignId: 'campaign-1', tags: [] } }),
  };
  return { api: client, default: client };
});
vi.mock('@/services/map.service', () => ({ default: { updateMap: h.updateMap } }));
vi.mock('@/utils/detectMapGrid', () => ({ detectMapGrid: vi.fn().mockResolvedValue(null) }));
vi.mock('@/components/assets/AssetPicker', () => ({
  default: ({ label, selectedAssetId, onSelect }: { label: string; selectedAssetId: string | null; onSelect: (a: Asset | null) => void }) => (
    <button type="button" onClick={() => onSelect(h.pickedId === null ? null : { id: h.pickedId } as Asset)}>{`${label}: ${selectedAssetId}`}</button>
  ),
}));

import EditMapModal from '../EditMapModal';

recordDrawing();

const STORED = {
  id: 'map-1', name: 'The Shore', imageUrl: '/api/assets/maps/stored', width: 21, height: 12, gridSize: 70,
  imageCellSize: null, imageOffsetX: 0, imageOffsetY: 0, distanceUnit: 'ft', distancePerCell: null, feetPerSquare: 5, diagonalRule: 'flat',
  gridType: 'square', lightingEnabled: false, fogEnabled: true, globalIllumination: true, explorationEnabled: true, tokens: [],
} as unknown as CampaignMap;
const LINED_UP = { width: 22, height: 12, imageCellSize: 70.4, imageOffsetX: 26, imageOffsetY: 0 };
const STRETCHED = { imageCellSize: null, imageOffsetX: 0, imageOffsetY: 0 };
const WIDE: [number, number] = [1464, 845];

/** Loads the last picture asked for from this asset. */
async function load(id: string, [width, height]: [number, number] = WIDE) {
  const picture = pictures.filter((p) => p.src.endsWith(`/${id}`)).slice(-1)[0];
  [picture.naturalWidth, picture.naturalHeight] = [width, height];
  await act(async () => { picture.load(); });
}

/** Opens the form, and answers with a way to change its map from elsewhere. */
async function open(fields: Partial<CampaignMap> = {}) {
  let map = { ...STORED, ...fields };
  const form = () => <EditMapModal isOpen map={map} campaignId="campaign-1" onClose={vi.fn()} onUpdated={vi.fn()} />;
  let view!: ReturnType<typeof render>;
  await act(async () => { view = render(form()); });
  await load('stored');
  return async (changed: Partial<CampaignMap>) => {
    map = { ...map, ...changed };
    await act(async () => { view.rerender(form()); });
  };
}
const click = async (at: HTMLElement) => { await act(async () => { fireEvent.click(at); }); };
const picker = (label: string) => screen.getByRole('button', { name: new RegExp(`^${label}`) });
async function pick(id: string | null, label = 'Map Image') {
  h.pickedId = id;
  await click(picker(label));
}
const box = (name: string) => screen.getByRole<HTMLInputElement>('spinbutton', { name });
const type = (at: HTMLElement, text: string) => fireEvent.change(at, { target: { value: text } });
const mapName = () => screen.getByRole('textbox', { name: /^Map Name/ });
const tickBox = () => screen.getByRole('checkbox', { name: 'Line the grid up' });
const fog = () => screen.getByRole('checkbox', { name: 'Fog of war on this map' });
const WIDTH = 'Width (grid squares)';
const HEIGHT = 'Height (grid squares)';
const GRID_SIZE = 'Grid Size (px/square)';
const SIZE = 'Square Size in Picture (px)';
const LEFT = 'Offset from Left (px)';
const save = () => click(screen.getByRole('button', { name: 'Save Changes' }));
const question = () => screen.queryByRole('dialog', { name: 'Move what is on this map?' });
const agree = () => click(screen.getByRole('button', { name: 'Move and Save' }));
const sent = (): UpdateMapRequest => {
  expect(h.updateMap).toHaveBeenCalledTimes(1);
  return h.updateMap.mock.calls[0][2] as UpdateMapRequest;
};

const OTHER_PICTURE = 'This map was given another picture on another screen, and this form now shows it. Check the numbers and the preview before you save.';
const LIES_OTHERWISE = "This map's picture, or how it lies on the map, was changed on another screen. What you changed here is kept, and the rest of this form shows the map as it is now. Check the preview before you save.";
const told = () => [OTHER_PICTURE, LIES_OTHERWISE].filter((text) => screen.queryByText(text) !== null);

beforeEach(() => {
  h.updateMap.mockReset().mockResolvedValue(STORED);
});

describe('a map changed elsewhere while Edit Map is open', () => {
  it('shows in each field the GM has not touched, and a save sends the others alone', async () => {
    const elsewhere = await open();
    await click(fog());
    await elsewhere({ name: 'The Shore at Night', width: 30, height: 14, gridSize: 90, distanceUnit: 'm', feetPerSquare: 2, gridType: 'none', lightingEnabled: true });
    expect(mapName()).toHaveValue('The Shore at Night');
    expect(screen.getByRole('spinbutton', { name: 'Width (squares of 2 m)' })).toHaveValue(30);
    expect(screen.getByRole('combobox', { name: 'Distance Unit' })).toHaveValue('m');
    expect(screen.getByRole('button', { name: '2 m' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('radio', { name: 'None' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Enable dynamic lighting' })).toBeChecked();
    expect(fog()).not.toBeChecked();
    expect(told()).toEqual([]);
    await save();
    expect(sent()).toEqual({ fogEnabled: false });
  });

  it('does not take the place of what the GM typed', async () => {
    const elsewhere = await open();
    type(mapName(), 'The Harbour');
    type(box(GRID_SIZE), '100');
    fireEvent.change(screen.getByRole('combobox', { name: 'Distance Unit' }), { target: { value: 'm' } });
    await pick('mist', 'Spirit Layer Image');
    await elsewhere({ name: 'The Shore at Night', gridSize: 90, feetPerSquare: 10, spiritLayerUrl: '/api/assets/maps/ghosts', fogEnabled: false });
    expect(mapName()).toHaveValue('The Harbour');
    expect(box(GRID_SIZE)).toHaveValue(100);
    expect(picker('Spirit Layer Image')).toHaveTextContent('mist');
    expect(fog()).not.toBeChecked();
    expect(told()).toEqual([]);
    await save();
    expect(sent()).toEqual({ name: 'The Harbour', gridSize: 100, distanceUnit: 'm', distancePerCell: 1.5, spiritLayerUrl: 'mist' });
  });

  it('shows in a field the GM put back as it was', async () => {
    const elsewhere = await open({ spiritLayerUrl: '/api/assets/maps/ghosts' });
    type(box(GRID_SIZE), '100');
    type(box(GRID_SIZE), '70');
    await click(screen.getByRole('button', { name: '10 ft' }));
    await click(screen.getByRole('button', { name: '5 ft' }));
    await click(fog());
    await click(fog());
    await pick('mist', 'Spirit Layer Image');
    await pick('ghosts', 'Spirit Layer Image');
    await elsewhere({ gridSize: 90, feetPerSquare: 10, fogEnabled: false, spiritLayerUrl: '/api/assets/maps/shades' });
    expect(picker('Spirit Layer Image')).toHaveTextContent('shades');
    expect(box(GRID_SIZE)).toHaveValue(90);
    expect(screen.getByRole('button', { name: '10 ft' })).toHaveAttribute('aria-pressed', 'true');
    expect(fog()).not.toBeChecked();
  });

  it('shows in a field once it was saved elsewhere as typed here, and is not sent back over a later change', async () => {
    const elsewhere = await open();
    type(mapName(), 'The Harbour');
    type(box(WIDTH), '30');
    type(box(GRID_SIZE), '100');
    await click(screen.getByRole('button', { name: '10 ft' }));
    await click(screen.getByRole('checkbox', { name: 'Enable dynamic lighting' }));
    await pick('mist', 'Spirit Layer Image');
    await elsewhere({ name: 'The Harbour', width: 30, gridSize: 100, feetPerSquare: 10, lightingEnabled: true, spiritLayerUrl: '/api/assets/maps/mist' });
    await elsewhere({ name: 'The Quay', width: 25, gridSize: 90, feetPerSquare: 15, lightingEnabled: false, spiritLayerUrl: '/api/assets/maps/ghosts' });
    expect(mapName()).toHaveValue('The Quay');
    expect([box(WIDTH), box(GRID_SIZE)].map((at) => at.value)).toEqual(['25', '90']);
    expect(screen.getByRole('button', { name: '10 ft' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('checkbox', { name: 'Enable dynamic lighting' })).not.toBeChecked();
    expect(picker('Spirit Layer Image')).toHaveTextContent('ghosts');
    expect(told()).toEqual([]);
    await click(fog());
    await save();
    expect(sent()).toEqual({ fogEnabled: false });
  });

  it('shows in a field saved elsewhere as typed here, beside others that are still the GM\'s own', async () => {
    const elsewhere = await open();
    type(box(WIDTH), '30');
    type(box(HEIGHT), '14');
    await elsewhere({ width: 30 });
    await elsewhere({ width: 25 });
    expect([box(WIDTH).value, box(HEIGHT).value]).toEqual(['25', '14']);
    expect(told()).toEqual([LIES_OTHERWISE]);
  });

  it('shows the picture and the scale it has now, once both were saved elsewhere as chosen here', async () => {
    const elsewhere = await open();
    await pick('other');
    await load('other', [3000, 3000]);
    fireEvent.change(screen.getByRole('combobox', { name: 'Distance Unit' }), { target: { value: 'm' } });
    await elsewhere({ imageUrl: '/api/assets/maps/other', distanceUnit: 'm', distancePerCell: 1.5, feetPerSquare: 2 });
    await elsewhere({ imageUrl: '/api/assets/maps/third', distanceUnit: 'km', distancePerCell: 3 });
    expect(picker('Map Image')).toHaveTextContent('third');
    expect(screen.getByRole('combobox', { name: 'Distance Unit' })).toHaveValue('km');
    await load('third');
    await click(fog());
    await save();
    expect(sent()).toEqual({ fogEnabled: false });
  });

  it('starts again from the map as it is when it is opened again', async () => {
    const form = (isOpen: boolean) => <EditMapModal isOpen={isOpen} map={STORED} campaignId="campaign-1" onClose={vi.fn()} onUpdated={vi.fn()} />;
    const view = render(form(true));
    type(mapName(), 'The Harbour');
    view.rerender(form(false));
    view.rerender(form(true));
    expect(mapName()).toHaveValue('The Shore');
  });
});

describe('how its picture lies, changed elsewhere', () => {
  it('is what the form shows and compares with, while the GM has changed none of it here', async () => {
    const elsewhere = await open();
    type(mapName(), 'The Harbour');
    await elsewhere(LINED_UP);
    expect(tickBox()).toBeChecked();
    expect([box(SIZE).value, box(LEFT).value]).toEqual(['70.4', '26']);
    await elsewhere({ imageOffsetX: 30 });
    expect(box(LEFT)).toHaveValue('30');
    expect(told()).toEqual([]);
    await save();
    expect(question()).toBeNull();
    expect(sent()).toEqual({ name: 'The Harbour' });
  });

  it('is shown where its kind of grid is another, and told only while something of it was changed here', async () => {
    const elsewhere = await open(LINED_UP);
    await elsewhere({ gridType: 'hex-columns' });
    expect(screen.getByRole('radio', { name: 'Hexes in columns (flat sides up)' })).toBeChecked();
    expect(told()).toEqual([]);
    // As it is saved now, a change of its offset elsewhere is still nobody's here.
    await elsewhere({ width: 23, imageOffsetX: 90 });
    expect(box(LEFT)).toHaveValue('90');
    expect(told()).toEqual([]);
    type(box(LEFT), '91');
    await elsewhere({ gridType: 'square', width: 22, imageOffsetX: 26 });
    expect(told()).toEqual([LIES_OTHERWISE]);
  });

  it('is told while a size typed here is not saved, and the save is asked about as one that moves the map', async () => {
    const elsewhere = await open();
    type(box(WIDTH), '30');
    await elsewhere(LINED_UP);
    expect(told()).toEqual([LIES_OTHERWISE]);
    expect(tickBox()).not.toBeChecked();
    expect([box(WIDTH).value, box(HEIGHT).value]).toEqual(['30', '12']);
    await save();
    expect(question()).toHaveTextContent('The map goes from 22 by 12 squares to 30 by 12');
    await agree();
    expect(sent()).toEqual({ width: 30, height: 12, ...STRETCHED });
  });

  it('is told while the numbers typed here are not saved, and no longer once they are put back', async () => {
    const elsewhere = await open(LINED_UP);
    type(box(LEFT), '27');
    await elsewhere({ imageOffsetX: 30 });
    expect(told()).toEqual([LIES_OTHERWISE]);
    expect(box(LEFT)).toHaveValue('27');
    type(box(LEFT), '30');
    expect(told()).toEqual([]);
    type(box(LEFT), '27');
    await save();
    await agree();
    expect(sent()).toEqual({ ...LINED_UP, imageOffsetX: 27 });
  });

  it('is told beside a picture picked here, which is kept', async () => {
    const elsewhere = await open();
    await pick('other');
    await load('other', [3000, 3000]);
    await elsewhere(LINED_UP);
    expect(told()).toEqual([LIES_OTHERWISE]);
    expect(picker('Map Image')).toHaveTextContent('other');
    await save();
    expect(question()).toBeNull();
    expect(sent()).toEqual({ imageUrl: 'other', width: 22, height: 12, ...STRETCHED });
  });

  it('is not told where the same was done here', async () => {
    const elsewhere = await open(LINED_UP);
    type(box(LEFT), '27');
    await click(fog());
    await elsewhere({ imageOffsetX: 27 });
    expect(told()).toEqual([]);
    await save();
    expect(question()).toBeNull();
    expect(sent()).toEqual({ fogEnabled: false });
  });

  it('takes back the question asked before a save, which was about the map as it was', async () => {
    const elsewhere = await open(LINED_UP);
    type(box(LEFT), '27');
    await save();
    expect(question()).toBeInTheDocument();
    const answer = screen.getByRole('button', { name: 'Move and Save' });
    await elsewhere({ imageOffsetX: 30 });
    await click(answer);
    expect(h.updateMap).not.toHaveBeenCalled();
    expect(told()).toEqual([LIES_OTHERWISE]);
  });
});

describe('another picture given to it elsewhere', () => {
  it('is what the form shows, and nothing is said of it while nothing of it was changed here', async () => {
    const elsewhere = await open(LINED_UP);
    await elsewhere({ imageUrl: '/api/assets/maps/new', ...STRETCHED });
    await load('new', [3000, 3000]);
    expect(picker('Map Image')).toHaveTextContent('new');
    expect(tickBox()).not.toBeChecked();
    expect(screen.queryByText(/^This picture is not the size/)).toBeNull();
    expect(told()).toEqual([]);
    await click(fog());
    await save();
    expect(sent()).toEqual({ fogEnabled: false });
  });

  it('puts the map as it is saved in the place of a square size typed for a picture of another size, once it has loaded', async () => {
    const elsewhere = await open(LINED_UP);
    type(box(SIZE), '71');
    await elsewhere({ imageUrl: '/api/assets/maps/new', width: 30, height: 30, imageCellSize: 100, imageOffsetX: 5 });
    expect(told()).toEqual([OTHER_PICTURE]);
    expect(screen.getByRole('button', { name: 'Save Changes' })).toBeDisabled();
    await load('new', [3000, 3000]);
    expect(tickBox()).toBeChecked();
    expect([box(SIZE).value, box(LEFT).value]).toEqual(['100', '5']);
    expect(told()).toEqual([OTHER_PICTURE]);
    await click(fog());
    await save();
    expect(question()).toBeNull();
    expect(sent()).toEqual({ fogEnabled: false });
  });

  it('keeps a square size typed here where it is the same size, worked out on it and asked about', async () => {
    const elsewhere = await open(LINED_UP);
    type(box(SIZE), '141');
    await elsewhere({ imageUrl: '/api/assets/maps/new' });
    await load('new');
    expect(told()).toEqual([OTHER_PICTURE]);
    expect(box(SIZE)).toHaveValue('141');
    await save();
    expect(question()).toHaveTextContent('The map goes from 22 by 12 squares to 12 by 6');
    await agree();
    expect(sent()).toEqual({ width: 12, height: 6, imageCellSize: 141, imageOffsetX: 26, imageOffsetY: 0 });
  });
});

describe("the map's own picture, picked again after another was lined up", () => {
  it('lies as the map is saved, and a save sends none of it', async () => {
    await open(LINED_UP);
    await pick('other');
    await load('other', [3000, 3000]);
    await click(tickBox());
    type(box(SIZE), '150');
    await pick('stored');
    await load('stored');
    expect(tickBox()).toBeChecked();
    expect([box(SIZE).value, box(LEFT).value]).toEqual(['70.4', '26']);
    expect(screen.queryByText(/^This picture is not the size/)).toBeNull();
    await click(fog());
    await save();
    expect(question()).toBeNull();
    expect(sent()).toEqual({ fogEnabled: false });
  });
});
