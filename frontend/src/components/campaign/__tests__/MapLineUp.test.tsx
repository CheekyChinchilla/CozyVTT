/**
 * Line the grid up, in Create Map and Edit Map: the grid laid over the
 * squares printed on the map's picture, from the size of one of them and
 * where the first one starts. The form works out how many squares the map
 * has, and a save sends that with the three numbers it came from.
 *
 * The picture throughout is 1464 by 845 pixels with squares of 70.4, the
 * first whole one 26 pixels in: 22 by 12 squares.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { Asset, CampaignMap, UpdateMapRequest } from '@/types';
import type { GridDetectionResult } from '@/utils/detectMapGrid';
import { recordDrawing, pictures } from '@/test/recordingCanvas';

const h = vi.hoisted(() => ({
  createMap: vi.fn(),
  updateMap: vi.fn(),
  detectMapGrid: vi.fn(),
  getAsset: vi.fn(),
  picked: { id: 'picked-asset' } as { id: string; type?: string; campaignId?: string; tags?: string[] } | null,
}));

vi.mock('@/services/api', () => {
  const client = {
    getAssetUrl: (id: string) => `/api/assets/maps/${id}`,
    getAsset: h.getAsset,
    getServerConfig: vi.fn().mockResolvedValue({ uploadLimits: { MAP: 50 * 1024 * 1024 } }),
  };
  return { api: client, default: client };
});
vi.mock('@/services/map.service', () => ({ default: { createMap: h.createMap, updateMap: h.updateMap } }));
vi.mock('@/utils/detectMapGrid', () => ({ detectMapGrid: h.detectMapGrid }));
vi.mock('@/components/assets/AssetPicker', () => ({
  default: ({ label, onSelect }: { label: string; onSelect: (a: Asset | null) => void }) => (
    <button type="button" onClick={() => onSelect(h.picked as Asset | null)}>{`Pick ${label}`}</button>
  ),
}));

import CreateMapModal from '../CreateMapModal';
import EditMapModal from '../EditMapModal';
import { DRAWN_MAP_TAG } from '@/constants/assetLimits';

const drawing = recordDrawing();
const WIDE = [1464, 845] as const;

let maps = 0;
/** A stored map, each with a picture of its own: what a picture is, is asked once a session. */
function stored(fields: Partial<CampaignMap> = {}): CampaignMap {
  maps += 1;
  return {
    id: 'map-1', name: 'The Shore', imageUrl: `/api/assets/maps/stored-${maps}`, width: 21, height: 12, gridSize: 70,
    imageCellSize: null, imageOffsetX: 0, imageOffsetY: 0, distanceUnit: 'ft', distancePerCell: null, feetPerSquare: 5, diagonalRule: 'flat',
    gridType: 'square', lightingEnabled: false, fogEnabled: true, globalIllumination: true, explorationEnabled: true, tokens: [],
    ...fields,
  } as unknown as CampaignMap;
}
const LINED_UP = { width: 22, height: 12, imageCellSize: 70.4, imageOffsetX: 26, imageOffsetY: 0 };

/** Loads the picture asked for last, or the last from an address. */
async function load([width, height]: readonly [number, number] = WIDE, address = '') {
  const picture = pictures.filter((p) => p.src.includes(address)).slice(-1)[0];
  picture.naturalWidth = width;
  picture.naturalHeight = height;
  await act(async () => { picture.load(); });
}
async function pick(id = 'picked-asset', asset: { type?: string; campaignId?: string; tags?: string[] } = {}) {
  h.picked = { id, ...asset };
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Pick Map Image' })); });
}
async function openCreate(size: readonly [number, number] | null = WIDE) {
  render(<CreateMapModal isOpen campaignId="campaign-1" gameSystem={null} onClose={vi.fn()} onCreated={vi.fn()} />);
  fireEvent.change(screen.getByRole('textbox', { name: /^Map Name/ }), { target: { value: 'The Shore' } });
  await pick();
  if (size) await load(size);
}
async function openEdit(map: CampaignMap, size: readonly [number, number] | null = WIDE) {
  await act(async () => {
    render(<EditMapModal isOpen map={map} campaignId="campaign-1" onClose={vi.fn()} onUpdated={vi.fn()} />);
  });
  if (size) await load(size);
}

const TICK = 'Line the grid up';
const tickBox = (name = TICK) => screen.getByRole<HTMLInputElement>('checkbox', { name });
const tick = async (name = TICK) => { await act(async () => { fireEvent.click(tickBox(name)); }); };
const box = (name: string) => screen.getByRole<HTMLInputElement>('spinbutton', { name });
const SIZE = 'Square Size in Picture (px)';
const LEFT = 'Offset from Left (px)';
const TOP = 'Offset from Top (px)';
const type = (name: string, text: string) => fireEvent.change(box(name), { target: { value: text } });
const leave = (name: string) => fireEvent.blur(box(name));
const press = async (name: string) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })); }); };
const save = () => press('Save Changes');
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const sent = (): UpdateMapRequest => {
  expect(h.updateMap).toHaveBeenCalledTimes(1);
  return h.updateMap.mock.calls[0][2] as UpdateMapRequest;
};
const found = (cellSize: number, firstLine: GridDetectionResult['firstLine'] = null): GridDetectionResult => ({ cellSize, confidence: 0.68, firstLine });
/** A paragraph of the page with this in it, some of it in bold. */
const words = (said: string) => screen.getByText((_t, at) => at?.tagName === 'P' && (at.textContent ?? '').includes(said));

beforeEach(() => {
  h.createMap.mockReset().mockResolvedValue(stored());
  h.updateMap.mockReset().mockResolvedValue(stored());
  h.detectMapGrid.mockReset().mockResolvedValue(null);
  h.getAsset.mockReset().mockImplementation((id: string) => Promise.resolve({ asset: { id, type: 'MAP', campaignId: 'campaign-1', tags: [] } }));
});

describe('Line the grid up in Create Map', () => {
  it('is offered once a picture is picked, and not for a map drawn here', async () => {
    render(<CreateMapModal isOpen campaignId="campaign-1" gameSystem={null} onClose={vi.fn()} onCreated={vi.fn()} />);
    expect(screen.queryByRole('checkbox', { name: TICK })).toBeNull();
    await pick();
    expect(tickBox()).not.toBeChecked();
    expect(tickBox()).toHaveAccessibleDescription('The picture is stretched to fill the squares you enter.');
    await press('Draw a map');
    expect(screen.queryByRole('checkbox', { name: TICK })).toBeNull();
  });

  it('is not offered for a picture drawn in CozyVTT, nor is a grid looked for in one', async () => {
    render(<CreateMapModal isOpen campaignId="campaign-1" gameSystem={null} onClose={vi.fn()} onCreated={vi.fn()} />);
    await pick('drawn', { type: 'MAP', campaignId: 'campaign-1', tags: [DRAWN_MAP_TAG] });
    await load();
    expect(screen.queryByRole('checkbox', { name: TICK })).toBeNull();
    expect(h.detectMapGrid).not.toHaveBeenCalled();
  });

  it('takes the place of Width and Height, and starts at the size the picture is stretched to already', async () => {
    await openCreate();
    await tick();
    expect(screen.queryByRole('spinbutton', { name: 'Width (grid squares)' })).toBeNull();
    expect(screen.queryByRole('spinbutton', { name: 'Height (grid squares)' })).toBeNull();
    expect(tickBox()).toHaveAccessibleDescription('The picture keeps its shape, and the grid is laid over the squares printed on it.');
    // 1464 pixels over the form's 20 squares.
    expect(box(SIZE)).toHaveValue('73.2');
    expect(box(LEFT)).toHaveValue('0');
    expect(box(TOP)).toHaveValue('0');
    expect(screen.getByText('How large a square is drawn on the map. It need not match the picture.')).toBeInTheDocument();
    await tick();
    expect(box('Width (grid squares)')).toHaveValue(20);
  });

  it('works out the size of the map, says it, and makes the map with it', async () => {
    await openCreate();
    await tick();
    type(SIZE, '70,4');
    type(LEFT, '26');
    expect(screen.getByText('Your picture is 20.8 squares across and 12 down. The map will be 22 by 12 squares.')).toHaveAttribute('role', 'status');
    expect(screen.getByText('Canvas will be 1100×600px')).toBeInTheDocument();
    await press('Create Map');
    expect(h.createMap).toHaveBeenCalledWith('campaign-1', expect.objectContaining({
      imageUrl: 'picked-asset', width: 22, height: 12, gridSize: 50, imageCellSize: 70.4, imageOffsetX: 26, imageOffsetY: 0,
    }));
  });

  it('makes one map for a double click on Create Map', async () => {
    h.createMap.mockReturnValue(new Promise(() => undefined));
    await openCreate();
    await tick();
    await press('Create Map');
    await press('Create Map');
    expect(h.createMap).toHaveBeenCalledTimes(1);
  });

  it('sends nothing of it for a stretched picture', async () => {
    await openCreate();
    await press('Create Map');
    const data = h.createMap.mock.calls[0][1] as Record<string, unknown>;
    expect(data).toMatchObject({ width: 20, height: 20 });
    expect(Object.keys(data).filter((key) => /^image(Cell|Offset)/.test(key))).toEqual([]);
  });

  it('brings an offset back to the first line once the box is left, or Enter is pressed', async () => {
    await openCreate();
    await tick();
    type(SIZE, '70.4');
    type(LEFT, '96.4');
    expect(box(LEFT)).toHaveValue('96.4');
    expect(screen.getByText(/The map will be 22 by 12 squares\.$/)).toBeInTheDocument();
    leave(LEFT);
    expect(box(LEFT)).toHaveValue('26');
    type(TOP, '140.8');
    fireEvent.keyDown(box(TOP), { key: 'Enter' });
    expect(box(TOP)).toHaveValue('0');
    // A square made smaller than the offset does the same.
    type(SIZE, '20');
    expect(box(LEFT)).toHaveValue('26');
    leave(SIZE);
    expect(box(LEFT)).toHaveValue('6');
  });

  it('has a button on either side of each box, which say what they do', async () => {
    await openCreate();
    await tick();
    type(SIZE, '70.45');
    await press('Square Size in Picture: 0.1 more');
    expect(box(SIZE)).toHaveValue('70.55');
    await press('Square Size in Picture: 0.1 less');
    expect(box(SIZE)).toHaveValue('70.45');
    await press('Offset from Left: 1 more');
    expect(box(LEFT)).toHaveValue('1');
    await press('Offset from Left: 1 less');
    await press('Offset from Left: 1 less');
    // One back from the edge is one short of the next printed line.
    expect(box(LEFT)).toHaveValue('69.45');
    await press('Offset from Left: 1 more');
    expect(box(LEFT)).toHaveValue('0');
    await press('Offset from Top: 1 more');
    expect(box(TOP)).toHaveValue('1');
  });

  it('moves a box by as much with the arrow keys as with its buttons', async () => {
    await openCreate();
    await tick();
    type(SIZE, '70.45');
    fireEvent.keyDown(box(SIZE), { key: 'ArrowUp' });
    expect(box(SIZE)).toHaveValue('70.55');
    fireEvent.keyDown(box(LEFT), { key: 'ArrowUp' });
    expect(box(LEFT)).toHaveValue('1');
  });

  it('offers no map while the picture loads, or for one that did not', async () => {
    await openCreate(null);
    expect(button('Create Map')).toBeEnabled();
    await tick();
    expect(screen.getByText("Reading the picture's size…")).toBeInTheDocument();
    expect(button('Create Map')).toBeDisabled();
    pictures[pictures.length - 1].fail();
    expect(screen.getByText('The picture did not load, so the grid cannot be lined up with it. Choose it again, or choose another.')).toBeInTheDocument();
    expect(button('Create Map')).toBeDisabled();
    // Chosen again, it is asked for again.
    await pick();
    await load();
    expect(box(SIZE)).toHaveValue('73.2');
    expect(button('Create Map')).toBeEnabled();
  });

  it.each([
    [[3060, 845], 'across', '612'],
    [[845, 3060], 'down', '612'],
  ] as const)('refuses more squares than a map can have: %o', async (size, way, squares) => {
    await openCreate(size);
    await tick();
    type(SIZE, '5');
    expect(screen.getByText(`At this size the map would be ${squares} squares ${way}. A map can have up to 500 on each side, so enter a larger square size.`)).toBeInTheDocument();
    expect(button('Create Map')).toBeDisabled();
    expect(screen.queryByText(/^Canvas will be/)).toBeNull();
    type(SIZE, '10');
    expect(button('Create Map')).toBeEnabled();
  });

  it("is Set the picture's scale on a map with no grid, with the size alone", async () => {
    await openCreate([5000, 3600]);
    fireEvent.click(screen.getByRole('radio', { name: 'None' }));
    await tick("Set the picture's scale");
    expect(tickBox("Set the picture's scale")).toHaveAccessibleDescription('The picture keeps its shape, at the scale you enter.');
    expect(screen.queryByRole('spinbutton', { name: LEFT })).toBeNull();
    type('Picture Pixels per 5 ft', '60');
    expect(screen.getByText("How many of the picture's pixels 5 ft is, from 4 to 2,000.")).toBeInTheDocument();
    expect(screen.getByText('Your picture is 83.33 squares of 5 ft across and 60 down. The map will be 84 by 60 squares of 5 ft.')).toBeInTheDocument();
    await press('Picture Pixels per 5 ft: 0.1 more');
    expect(box('Picture Pixels per 5 ft')).toHaveValue('60.1');
    expect(screen.queryByRole('group', { name: 'Part of the picture shown' })).toBeNull();
  });

  it('is unticked by a picture of another size, says so, and is ticked again by one of the first size', async () => {
    await openCreate();
    await tick();
    type(SIZE, '70.4');
    await pick('larger');
    await load([2928, 1690]);
    expect(tickBox()).not.toBeChecked();
    const note = 'This picture is not the size of the one before, so Line the grid up has been unticked. Tick it to line the grid up with this one.';
    expect(screen.getByText((_t, at) => at?.tagName === 'P' && at.textContent === note)).toBeInTheDocument();
    await pick('same-again');
    await load();
    expect(tickBox()).toBeChecked();
    expect(box(SIZE)).toHaveValue('70.4');
    expect(screen.getByText('This picture is the same size as the one before, so the grid stays lined up as it was.')).toBeInTheDocument();
  });

  it('says so in a place that is on the page already, which a screen reader needs to read it', async () => {
    await openCreate();
    await tick();
    const places = screen.getAllByRole('status');
    await pick('larger');
    await load([2928, 1690]);
    expect(places.filter((at) => /^This picture is not the size of the one before/.test(at.textContent ?? ''))).toHaveLength(1);
    await pick('same-again');
    await load();
    expect(places.filter((at) => /^This picture is the same size as the one before/.test(at.textContent ?? ''))).toHaveLength(1);
  });

  it('starts afresh with a picture of another size, once it is ticked for it', async () => {
    await openCreate();
    await tick();
    type(SIZE, '70.4');
    type(LEFT, '26');
    await pick('larger');
    await load([2928, 1690]);
    await tick();
    expect(box(SIZE)).toHaveValue('146.4');
    expect(box(LEFT)).toHaveValue('0');
    expect(screen.queryByText(/is not the size of the one before/)).toBeNull();
  });

  it("knows the first picture's size though another was picked before it had loaded", async () => {
    await openCreate(null);
    await tick();
    await pick('second');
    await load([2928, 1690], 'second');
    expect(screen.getByText("Reading the picture's size…")).toBeInTheDocument();
    expect(button('Create Map')).toBeDisabled();
    await load(WIDE, 'picked-asset');
    expect(tickBox()).not.toBeChecked();
    expect(button('Create Map')).toBeEnabled();
  });

  describe('used while another picture still loads', () => {
    /** The first picture lined up at 70.4 and 26, unticked again if asked, and another picked that has not loaded. */
    async function pickSlow(unticked = false) {
      await openCreate();
      await tick();
      type(SIZE, '70.4');
      type(LEFT, '26');
      if (unticked) await tick();
      await pick('slow');
      expect(screen.queryByRole('spinbutton', { name: SIZE }) !== null).toBe(!unticked);
    }

    it.each([
      ['a button pressed', () => press('Offset from Left: 1 more')],
      ['a size typed', async () => { type(SIZE, '71'); }],
      ['a box left', async () => { leave(LEFT); }],
    ])('does not take the numbers of the one before for a picture of another size: %s', async (_what, use) => {
      await pickSlow();
      await use();
      await load([2928, 1690]);
      expect(tickBox()).not.toBeChecked();
      expect(screen.getByText(/^This picture is not the size of the one before, so/)).toBeInTheDocument();
      await tick();
      expect([box(SIZE).value, box(LEFT).value]).toEqual(['146.4', '0']);
    });

    it('does not either when the box is ticked meanwhile', async () => {
      await pickSlow(true);
      await tick();
      await load([2928, 1690]);
      expect(tickBox()).not.toBeChecked();
      await tick();
      expect([box(SIZE).value, box(LEFT).value]).toEqual(['146.4', '0']);
    });

    it('keeps what was entered for a picture that turns out to be the same size', async () => {
      await pickSlow();
      type(SIZE, '71');
      await load();
      expect(tickBox()).toBeChecked();
      expect([box(SIZE).value, box(LEFT).value]).toEqual(['71', '26']);
    });

    it('nor when the new picture has loaded and the one before has not', async () => {
      await openCreate(null);
      await tick();
      await load();
      type(SIZE, '70.4');
      await pick('second');
      type(SIZE, '71');
      await pick('third');
      await load([2928, 1690], 'third');
      expect(tickBox()).not.toBeChecked();
    });

    it('is ticked for the new picture where nothing was entered before', async () => {
      await openCreate(null);
      await tick();
      await load([2928, 1690]);
      expect(tickBox()).toBeChecked();
      expect(box(SIZE)).toHaveValue('146.4');
    });
  });

  it('forgets it all when the window is closed', async () => {
    const props = { campaignId: 'campaign-1', gameSystem: null, onClose: vi.fn(), onCreated: vi.fn() };
    const { rerender } = render(<CreateMapModal isOpen {...props} />);
    await pick();
    await load();
    await tick();
    type(SIZE, '70.4');
    rerender(<CreateMapModal isOpen={false} {...props} />);
    rerender(<CreateMapModal isOpen {...props} />);
    await pick();
    await load();
    expect(tickBox()).not.toBeChecked();
    await tick();
    expect(box(SIZE)).toHaveValue('73.2');
  });
});

describe('the grid found in the picture', () => {
  const LINE = /Squares of 70.4 px in the picture, about 20.8 across and 12 down \(68% confidence in the size\)/;

  it('lines the grid up once it is applied, and sets Grid Size in Create Map', async () => {
    h.detectMapGrid.mockResolvedValue(found(70.4));
    await openCreate();
    expect(screen.getByText(LINE)).toBeInTheDocument();
    await press('Apply');
    expect(tickBox()).toBeChecked();
    expect(box(SIZE)).toHaveValue('70.4');
    expect(box('Grid Size (px/square)')).toHaveValue(70);
    expect(screen.queryByText('Grid detected')).toBeNull();
    await press('Create Map');
    expect(h.createMap).toHaveBeenCalledWith('campaign-1', expect.objectContaining({ width: 21, height: 12, gridSize: 70, imageCellSize: 70.4, imageOffsetX: 0, imageOffsetY: 0 }));
  });

  it('fills in the offsets with the size where it knows where the first line lies, and says so', async () => {
    h.detectMapGrid.mockResolvedValue(found(70.4, { x: 26, y: 0 }));
    await openCreate();
    expect(words('The first whole one seems to start 26 px from the left and 0 px from the top. Apply fills in the size and both offsets.')).toBeInTheDocument();
    await press('Apply');
    expect([SIZE, LEFT, TOP].map((name) => box(name).value)).toEqual(['70.4', '26', '0']);
    expect(screen.queryByText('Grid detected')).toBeNull();
    await press('Create Map');
    expect(h.createMap).toHaveBeenCalledWith('campaign-1', expect.objectContaining({ width: 22, height: 12, imageCellSize: 70.4, imageOffsetX: 26, imageOffsetY: 0 }));
  });

  it('says that it fills in the size alone where it knows no more', async () => {
    h.detectMapGrid.mockResolvedValue(found(70.4));
    await openCreate();
    expect(words('Apply fills in the size alone, so set the offsets by hand.')).toBeInTheDocument();
    expect(screen.queryByText(/first whole one/)).toBeNull();
  });

  it('is what Line the grid up starts from, offsets and all', async () => {
    h.detectMapGrid.mockResolvedValue(found(70.4, { x: 26, y: 3 }));
    await openCreate();
    await tick();
    expect([SIZE, LEFT, TOP].map((name) => box(name).value)).toEqual(['70.4', '26', '3']);
    expect(screen.queryByText('Grid detected')).toBeNull();
  });

  it('is not offered again once Line the grid up has started from it, whatever is set by hand after', async () => {
    h.detectMapGrid.mockResolvedValue(found(70.4, { x: 26, y: 0 }));
    await openCreate();
    await tick();
    await press('Offset from Left: 1 more');
    expect(box(LEFT)).toHaveValue('27');
    expect(screen.queryByText('Grid detected')).toBeNull();
    type(LEFT, '40');
    type(SIZE, '60');
    expect(screen.queryByText('Grid detected')).toBeNull();
    // Unticked and ticked again, it is lined up as it was left.
    await tick();
    expect(screen.queryByText('Grid detected')).toBeNull();
    await tick();
    expect([box(SIZE).value, box(LEFT).value]).toEqual(['60', '40']);
    expect(screen.queryByText('Grid detected')).toBeNull();
  });

  it('is offered while an offset is a pixel or more from the one found, and not again once it was set by hand', async () => {
    h.detectMapGrid.mockResolvedValue(found(70.4, { x: 26, y: 0 }));
    await openEdit(stored());
    await tick();
    type(SIZE, '70.4');
    type(LEFT, '40');
    expect(screen.getByText('Grid detected')).toBeInTheDocument();
    type(LEFT, '26.4');
    expect(screen.queryByText('Grid detected')).toBeNull();
    type(LEFT, '40');
    expect(screen.queryByText('Grid detected')).toBeNull();
  });

  it('is what the picture is lined up with where an offset is just short of the next line', async () => {
    h.detectMapGrid.mockResolvedValue(found(70.4, { x: 0, y: 3 }));
    await openEdit(stored());
    await tick();
    type(SIZE, '70.4');
    type(LEFT, '69');
    type(TOP, '3');
    expect(screen.getByText('Grid detected')).toBeInTheDocument();
    type(LEFT, '70');
    expect(screen.queryByText('Grid detected')).toBeNull();
  });

  it('gives a map in Edit Map its offsets too', async () => {
    h.detectMapGrid.mockResolvedValue(found(70.4, { x: 26, y: 0 }));
    await openEdit(stored());
    await tick();
    expect(box(LEFT)).toHaveValue('0');
    await press('Apply');
    expect([SIZE, LEFT, TOP].map((name) => box(name).value)).toEqual(['70.4', '26', '0']);
    await save();
    await press('Move and Save');
    expect(sent()).toMatchObject({ imageCellSize: 70.4, imageOffsetX: 26, imageOffsetY: 0 });
  });

  it('is the size Line the grid up starts from, and leaves Grid Size alone then', async () => {
    h.detectMapGrid.mockResolvedValue(found(70.4));
    await openCreate();
    await tick();
    expect(box(SIZE)).toHaveValue('70.4');
    expect(box('Grid Size (px/square)')).toHaveValue(50);
    expect(screen.queryByText('Grid detected')).toBeNull();
  });

  it('is not used once it was dismissed, nor over a size that was typed', async () => {
    h.detectMapGrid.mockResolvedValue(found(70.4));
    await openCreate();
    await press('Dismiss suggestion');
    expect(screen.queryByText('Grid detected')).toBeNull();
    await tick();
    expect(box(SIZE)).toHaveValue('73.2');
    type(SIZE, '71');
    await tick();
    await tick();
    expect(box(SIZE)).toHaveValue('71');
  });

  /** Picks a picture, which loads with this size. */
  const pickAndLoad = async (id: string, size: readonly [number, number] = WIDE) => {
    await pick(id);
    await load(size, id);
  };
  const isOffered = () => screen.queryByText('Grid detected') !== null;

  it.each([
    ['Create Map', () => openCreate(null)],
    ['Edit Map', () => openEdit(stored())],
  ])('stays dismissed for a picture that is picked again after another, in %s', async (_form, open) => {
    h.detectMapGrid.mockResolvedValue(found(70.4));
    await open();
    await pickAndLoad('the-shore');
    await press('Dismiss suggestion');
    await pickAndLoad('the-harbour');
    expect(isOffered()).toBe(true);
    await press('Dismiss suggestion');
    await pickAndLoad('the-shore');
    expect(isOffered()).toBe(false);
    await pickAndLoad('the-harbour');
    expect(isOffered()).toBe(false);
  });

  it('is not offered again for a picture whose own lines come back with it, set by hand since', async () => {
    h.detectMapGrid.mockResolvedValue(found(70.4, { x: 26, y: 0 }));
    await openCreate(null);
    await pickAndLoad('the-shore');
    await press('Apply');
    type(LEFT, '40');
    leave(LEFT);
    await pickAndLoad('the-harbour', [900, 900]);
    expect(isOffered()).toBe(true);
    await pickAndLoad('the-shore');
    expect(box(LEFT)).toHaveValue('40');
    expect(isOffered()).toBe(false);
  });

  it('is not offered again for a picture whose lines were changed under another one of its size', async () => {
    h.detectMapGrid.mockResolvedValue(found(70.4, { x: 26, y: 0 }));
    await openCreate(null);
    await pickAndLoad('the-shore');
    await press('Apply');
    await pickAndLoad('the-harbour');
    expect(isOffered()).toBe(false);
    type(LEFT, '40');
    leave(LEFT);
    await pickAndLoad('the-shore');
    expect(box(LEFT)).toHaveValue('40');
    expect(isOffered()).toBe(false);
  });

  it('is offered again for a picture whose lines went to another one, so it can be applied', async () => {
    h.detectMapGrid.mockResolvedValue(found(70.4, { x: 26, y: 0 }));
    await openCreate(null);
    await pickAndLoad('the-shore');
    await press('Apply');
    await pickAndLoad('the-harbour', [900, 900]);
    await press('Apply');
    expect(isOffered()).toBe(false);
    await pickAndLoad('the-shore');
    expect(tickBox()).not.toBeChecked();
    expect(isOffered()).toBe(true);
  });

  it('is offered afresh in Create Map opened again', async () => {
    h.detectMapGrid.mockResolvedValue(found(70.4));
    const form = (isOpen: boolean) => <CreateMapModal isOpen={isOpen} campaignId="campaign-1" gameSystem={null} onClose={vi.fn()} onCreated={vi.fn()} />;
    const { rerender } = render(form(true));
    await pickAndLoad('the-shore');
    await press('Dismiss suggestion');
    rerender(form(false));
    rerender(form(true));
    await pickAndLoad('the-shore');
    expect(isOffered()).toBe(true);
  });

  it('keeps an offset that was set when it is applied without one', async () => {
    h.detectMapGrid.mockResolvedValue(found(70.4));
    await openEdit(stored());
    await tick();
    type(SIZE, '60');
    type(LEFT, '26');
    await press('Apply');
    expect(box(SIZE)).toHaveValue('70.4');
    expect(box(LEFT)).toHaveValue('26');
  });

  it('says what to do where there is none, unticked and ticked', async () => {
    await openCreate();
    expect(screen.getByText((_t, at) => at?.tagName === 'P' && at.textContent === 'No grid detected automatically. Tick Line the grid up to set it by hand.')).toBeInTheDocument();
    await tick();
    expect(screen.getByText('No grid found in this picture. Enter the size of its squares, and check it here.')).toBeInTheDocument();
    expect(screen.queryByText(/No grid detected automatically/)).toBeNull();
  });

  it('is looked for in Edit Map once Line the grid up is ticked, or another picture is picked', async () => {
    h.detectMapGrid.mockResolvedValue(found(70.4));
    await openEdit(stored());
    expect(h.detectMapGrid).not.toHaveBeenCalled();
    await tick();
    expect(h.detectMapGrid).toHaveBeenCalledTimes(1);
    expect(box(SIZE)).toHaveValue('69.71');
    await press('Apply');
    expect(box(SIZE)).toHaveValue('70.4');
    expect(box('Grid Size (px/square)')).toHaveValue(70);
    await pick();
    await load();
    expect(h.detectMapGrid).toHaveBeenCalledTimes(2);
  });

  it('is not looked for in a map that is lined up already and opened', async () => {
    await openEdit(stored(LINED_UP));
    expect(h.detectMapGrid).not.toHaveBeenCalled();
  });
});

describe('the preview with the grid lined up', () => {
  it('is not drawn again by a key typed in Map Name', async () => {
    await openCreate();
    await tick();
    const canvas = screen.getByLabelText<HTMLCanvasElement>('Grid alignment preview');
    expect(drawing.take(canvas)).not.toHaveLength(0);
    fireEvent.change(screen.getByRole('textbox', { name: /^Map Name/ }), { target: { value: 'The Shore at Night' } });
    expect(drawing.take(canvas)).toHaveLength(0);
    type(SIZE, '70.4');
    expect(drawing.take(canvas)).not.toHaveLength(0);
  });

  it('shows the middle or a corner, and zooms on until two squares fill it', async () => {
    await openCreate([5000, 3000]);
    const zoom = screen.getByRole<HTMLInputElement>('slider', { name: 'Preview zoom level' });
    expect(zoom).toHaveAttribute('max', '2');
    expect(zoom).toHaveAttribute('aria-valuetext', '1.00×');
    expect(screen.queryByRole('group', { name: 'Part of the picture shown' })).toBeNull();
    await tick();
    type(SIZE, '50');
    const parts = within(screen.getByRole('group', { name: 'Part of the picture shown' }));
    expect(parts.getAllByRole('button').map((b) => [b.textContent, b.getAttribute('aria-pressed')])).toEqual([
      ['Middle', 'true'], ['Top left', 'false'], ['Top right', 'false'], ['Bottom left', 'false'], ['Bottom right', 'false'],
    ]);
    // 100 squares across, so 50 times: 2 to the 5.6 is the next tenth of a doubling below it.
    expect(Number(zoom.max)).toBeCloseTo(5.7, 5);
    fireEvent.change(zoom, { target: { value: '5' } });
    expect(screen.getByText('32.00×')).toBeInTheDocument();
    fireEvent.click(parts.getByRole('button', { name: 'Bottom right' }));
    expect(parts.getByRole('button', { name: 'Bottom right' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText("Zoom in and look at each corner. The grid's lines should sit on your picture's own in all four.")).toBeInTheDocument();
    const drawn = drawing.take(screen.getByLabelText<HTMLCanvasElement>('Grid alignment preview')).filter((c) => c.method === 'drawImage').slice(-1)[0];
    // The last corner of the picture, cut to what the preview shows.
    const [, sx, sy, sw, sh] = drawn.args as number[];
    expect(sx + sw).toBeCloseTo(5000, 6);
    expect(sy + sh).toBeCloseTo(3000, 6);
    // Unticked, it is back in the middle and no closer than before.
    await tick();
    expect(screen.getByText('4.00×')).toBeInTheDocument();
  });
});

describe('Line the grid up in Edit Map', () => {
  it('opens as the map is saved, and a save that renames it sends the name alone', async () => {
    await openEdit(stored(LINED_UP));
    expect(tickBox()).toBeChecked();
    expect([SIZE, LEFT, TOP].map((name) => box(name).value)).toEqual(['70.4', '26', '0']);
    fireEvent.change(screen.getByPlaceholderText('Map name...'), { target: { value: 'The Long Shore' } });
    await save();
    expect(sent()).toEqual({ name: 'The Long Shore' });
  });

  it.each([['still loads', false], ['did not load', true]])('lets a lined-up map be renamed while its picture %s', async (_which, fails) => {
    await openEdit(stored(LINED_UP), null);
    if (fails) pictures[pictures.length - 1].fail();
    fireEvent.change(screen.getByPlaceholderText('Map name...'), { target: { value: 'The Long Shore' } });
    await save();
    expect(sent()).toEqual({ name: 'The Long Shore' });
  });

  it('keeps the size of a lined-up map that is larger than its picture needs, until the grid is moved', async () => {
    await openEdit(stored({ ...LINED_UP, width: 30, height: 20 }));
    expect(screen.getByText('Your picture is 20.8 squares across and 12 down. The map will be 30 by 20 squares.')).toBeInTheDocument();
    type(TOP, '1');
    expect(screen.getByText(/The map will be 22 by 13 squares\.$/)).toBeInTheDocument();
    type(TOP, '0');
    expect(screen.getByText(/The map will be 30 by 20 squares\.$/)).toBeInTheDocument();
  });

  it.each([
    ['junk', { imageCellSize: 'wide', imageOffsetX: {}, imageOffsetY: null }],
    ['a size of 0', { imageCellSize: 0, imageOffsetX: 0, imageOffsetY: 0 }],
    ['an offset past its square', { imageCellSize: 10, imageOffsetX: 40, imageOffsetY: 0 }],
    ['nothing', { imageCellSize: undefined, imageOffsetX: undefined, imageOffsetY: undefined }],
  ])('opens a map stored with %s as a stretched one', async (_what, fields) => {
    await openEdit(stored(fields as unknown as Partial<CampaignMap>));
    expect(tickBox()).not.toBeChecked();
    expect(box('Width (grid squares)')).toHaveValue(21);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Fog of war on this map' }));
    await save();
    expect(sent()).toEqual({ fogEnabled: false });
  });

  it("is not offered on a map drawn in CozyVTT, whose size is its own", async () => {
    h.getAsset.mockResolvedValue({ asset: { id: 'x', type: 'MAP', campaignId: 'campaign-1', tags: [DRAWN_MAP_TAG] } });
    await openEdit(stored());
    expect(screen.queryByRole('checkbox', { name: TICK })).toBeNull();
    expect(box('Width (grid squares)')).toHaveValue(21);
  });

  it('is offered where the server does not say what the picture is', async () => {
    h.getAsset.mockRejectedValue(new Error('refused'));
    await openEdit(stored());
    expect(tickBox()).not.toBeChecked();
  });
});

describe('Line the grid up on a map of hexes', () => {
  const HEX_SIZE = 'Hex Size in Picture (px)';
  const choose = (name: string) => fireEvent.click(screen.getByRole('radio', { name }));
  const ROWS = 'Hexes in rows (points up)';
  const COLUMNS = 'Hexes in columns (flat sides up)';

  it('says where to measure in rows, and works out the size of a picture that starts with a whole hex', async () => {
    await openCreate([1435, 869]);
    choose(ROWS);
    await tick();
    expect(tickBox()).toHaveAccessibleDescription('The picture keeps its shape, and the grid is laid over the hexes printed on it.');
    expect(box(HEX_SIZE)).toHaveAccessibleDescription("How many of the picture's pixels from the middle of one printed hex to the middle of the next in its row, from 4 to 2,000. Measure ten hexes along a row and divide by ten.");
    for (const name of [LEFT, TOP]) {
      expect(box(name)).toHaveAccessibleDescription('Where a printed hex starts in the picture: its left side, and its top point. Any whole hex will do: the numbers are brought back to the first one.');
    }
    expect(screen.getByText('How large a hex is drawn on the map, from the middle of one to the middle of the next. It need not match the picture.')).toBeInTheDocument();
    type(HEX_SIZE, '70');
    expect(screen.getByText('Your picture is 20.5 squares of 5 ft across and 12.41 down. The map will be 21 by 13 squares of 5 ft.')).toBeInTheDocument();
    expect(screen.getByText('That is 14 rows of hexes, 21 in one and 20 in the next.')).toBeInTheDocument();
    await press('Hex Size in Picture: 0.1 more');
    expect(box(HEX_SIZE)).toHaveValue('70.1');
  });

  it('says where to measure in columns', async () => {
    await openCreate([869, 1435]);
    choose(COLUMNS);
    await tick();
    expect(box(HEX_SIZE)).toHaveAccessibleDescription("How many of the picture's pixels from the middle of one printed hex to the middle of the next in its column, from 4 to 2,000. Measure ten hexes down a column and divide by ten.");
    expect(box(LEFT)).toHaveAccessibleDescription('Where a printed hex starts in the picture: its left point, and its top side. Any whole hex will do: the numbers are brought back to the first one.');
    type(HEX_SIZE, '70');
    expect(screen.getByText(/The map will be 13 by 21 squares of 5 ft\.$/)).toBeInTheDocument();
    expect(screen.getByText('That is 14 columns of hexes, 21 in one and 20 in the next.')).toBeInTheDocument();
  });

  it('takes the same map from any whole hex of the picture', async () => {
    await openCreate([1600, 1100]);
    choose(ROWS);
    await tick();
    type(HEX_SIZE, '64');
    // The first hex of a row, one further along it, and one two rows down.
    for (const [left, top, shown] of [['20', '90', ['20', '90']], ['84', '90', ['20', '90']], ['20', '200.85', ['20', '90']]] as const) {
      type(LEFT, left);
      type(TOP, top);
      leave(TOP);
      expect([box(LEFT).value, box(TOP).value]).toEqual(shown);
      expect(screen.getByText(/The map will be 26 by 18 squares of 5 ft\.$/)).toBeInTheDocument();
    }
    expect(screen.getByText('That is 20 rows of hexes, 26 in one and 25 in the next.')).toBeInTheDocument();
    await press('Create Map');
    expect(h.createMap).toHaveBeenCalledWith('campaign-1', expect.objectContaining({
      gridType: 'hex-rows', width: 26, height: 18, imageCellSize: 64, imageOffsetX: 20, imageOffsetY: 90,
    }));
  });

  it('steps back from the edge of the picture to one short of where the hexes repeat', async () => {
    await openCreate([1600, 1100]);
    choose(ROWS);
    await tick();
    type(HEX_SIZE, '64');
    await press('Offset from Left: 1 less');
    await press('Offset from Top: 1 less');
    expect([box(LEFT).value, box(TOP).value]).toEqual(['63', '109.85']);
  });

  it('asks for a larger hex size where the map would be too large', async () => {
    await openCreate([3060, 845]);
    choose(ROWS);
    await tick();
    type(HEX_SIZE, '5');
    expect(screen.getByText('At this size the map would be 612 squares of 5 ft across. A map can have up to 500 on each side, so enter a larger hex size.')).toBeInTheDocument();
    expect(screen.queryByText(/of hexes, /)).toBeNull();
  });

  it('brings an offset back to where the kind of grid chosen repeats, and gives it back with the kind it was entered for', async () => {
    await openCreate([1600, 1100]);
    choose(ROWS);
    await tick();
    type(HEX_SIZE, '64');
    type(TOP, '90');
    choose('Square');
    expect(box(TOP)).toHaveValue('26');
    leave(TOP);
    choose(ROWS);
    expect(box(TOP)).toHaveValue('90');
    choose('Square');
    await press('Offset from Top: 1 more');
    expect(box(TOP)).toHaveValue('27');
    choose(ROWS);
    expect(box(TOP)).toHaveValue('27');
  });
});
