/**
 * What Edit Map sends, says and asks when the way a map's picture lies under
 * its grid changes.
 *
 * The server moves what is on the map with the same picture, and leaves it on
 * its squares with a new one. Neither is undone by changing it back, so the
 * form says which it will be, and asks before a save that moves anything. The
 * map's size and the three numbers of its picture are sent together or not at
 * all, since one of them alone would be stored beside what another tab saved
 * a moment before. EditMapChangedElsewhere.test.tsx has the form following
 * such a save.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { Asset, CampaignMap, UpdateMapRequest } from '@/types';
import { recordDrawing, pictures } from '@/test/recordingCanvas';

const h = vi.hoisted(() => ({ updateMap: vi.fn(), pickedId: 'picked-asset' as string | null, tags: {} as Record<string, string[]> }));

vi.mock('@/services/api', () => {
  const client = {
    getAssetUrl: (id: string) => `/api/assets/maps/${id}`,
    getAsset: (id: string) => Promise.resolve({ asset: { id, type: 'MAP', campaignId: 'campaign-1', tags: h.tags[id] ?? [] } }),
  };
  return { api: client, default: client };
});
vi.mock('@/services/map.service', () => ({ default: { updateMap: h.updateMap } }));
vi.mock('@/utils/detectMapGrid', () => ({ detectMapGrid: vi.fn().mockResolvedValue(null) }));
vi.mock('@/components/assets/AssetPicker', () => ({
  default: ({ label, onSelect }: { label: string; onSelect: (a: Asset | null) => void }) => (
    <button type="button" onClick={() => onSelect(h.pickedId === null ? null : { id: h.pickedId } as Asset)}>{`Pick ${label}`}</button>
  ),
}));

import EditMapModal from '../EditMapModal';
import { DRAWN_MAP_TAG } from '@/constants/assetLimits';

recordDrawing();

const STORED = {
  id: 'map-1', name: 'The Shore', imageUrl: '/api/assets/maps/stored', width: 21, height: 12, gridSize: 70,
  imageCellSize: null, imageOffsetX: 0, imageOffsetY: 0, distanceUnit: 'ft', distancePerCell: null, feetPerSquare: 5, diagonalRule: 'flat',
  gridType: 'square', lightingEnabled: false, fogEnabled: true, globalIllumination: true, explorationEnabled: true, tokens: [],
} as unknown as CampaignMap;
const LINED_UP = { width: 22, height: 12, imageCellSize: 70.4, imageOffsetX: 26, imageOffsetY: 0 };
const STRETCHED = { imageCellSize: null, imageOffsetX: 0, imageOffsetY: 0 };

async function load(width = 1464, height = 845) {
  const picture = pictures[pictures.length - 1];
  picture.naturalWidth = width;
  picture.naturalHeight = height;
  await act(async () => { picture.load(); });
}
async function open(fields: Partial<CampaignMap> = {}) {
  await act(async () => {
    render(<EditMapModal isOpen map={{ ...STORED, ...fields }} campaignId="campaign-1" onClose={vi.fn()} onUpdated={vi.fn()} />);
  });
  await load();
}
async function pick(id: string | null, size?: [number, number]) {
  h.pickedId = id;
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Pick Map Image' })); });
  if (size) await load(...size);
}
const click = async (at: HTMLElement) => { await act(async () => { fireEvent.click(at); }); };
const tick = (name = 'Line the grid up') => click(screen.getByRole('checkbox', { name }));
const type = (name: string, text: string) => fireEvent.change(screen.getByRole('spinbutton', { name }), { target: { value: text } });
const SIZE = 'Square Size in Picture (px)';
const LEFT = 'Offset from Left (px)';
const save = () => click(screen.getByRole('button', { name: 'Save Changes' }));
const question = () => screen.queryByRole('dialog', { name: 'Move what is on this map?' });
const agree = () => click(screen.getByRole('button', { name: 'Move and Save' }));
const SIZE_QUESTION = "Change this map's size?";
const sizeQuestion = () => screen.queryByRole('dialog', { name: SIZE_QUESTION });
const agreeToSize = () => click(screen.getByRole('button', { name: 'Change and Save' }));
const sent = (): UpdateMapRequest => {
  expect(h.updateMap).toHaveBeenCalledTimes(1);
  return h.updateMap.mock.calls[0][2] as UpdateMapRequest;
};
/** The notices before Save, as one text. */
const said = () => screen.getAllByRole('status').map((at) => at.textContent).filter((text) => /Saving moves|keep their squares|stay where they are|The map goes from/.test(text ?? '')).join(' ');

const MOVES = "Saving moves this map's walls, doors, lights and drawings with the picture. Each token goes to the square nearest to where it stood on the picture, so two that are close together may land on the same one.";
const FOR_GOOD = 'Changing it back later does not undo this.';
const FOG_KEPT = 'Fog of war and explored areas stay on the same squares of the grid, and the picture moves a little under them.';
const fogResetTo = (size: string) => `The map goes from 21 by 12 squares to ${size}, so its fog of war goes back to fully covered and what your players have explored is forgotten.`;
const FOG_RESET = fogResetTo('22 by 12');
const FOG_RESET_MOVED = "The picture moves by a square or more, so the map's fog of war goes back to fully covered and what your players have explored is forgotten.";

beforeEach(() => {
  h.updateMap.mockReset().mockResolvedValue(STORED);
});

describe('the same picture, lying otherwise under the grid', () => {
  it('says what moves and that the fog is reset, asks, and then sends the size and the three numbers together', async () => {
    await open();
    expect(said()).toBe('');
    await tick();
    type(SIZE, '70.4');
    type(LEFT, '26');
    expect(said()).toBe(`${MOVES} ${FOR_GOOD}${FOG_RESET}`);
    await save();
    expect(h.updateMap).not.toHaveBeenCalled();
    const asked = question();
    expect(asked).toHaveTextContent(`Saving moves this map's walls, doors, lights, drawings and tokens with the picture. ${FOR_GOOD} ${FOG_RESET}`);
    await agree();
    expect(sent()).toEqual(LINED_UP);
  });

  it('says it in a place that is on the page already, which a screen reader needs to read it', async () => {
    await open(LINED_UP);
    const places = screen.getAllByRole('status');
    type(LEFT, '27');
    expect(places.filter((at) => at.textContent === `${MOVES} ${FOR_GOOD}${FOG_KEPT}`)).toHaveLength(1);
  });

  it('says the fog stays where the number of squares does', async () => {
    await open(LINED_UP);
    type(LEFT, '27');
    expect(said()).toBe(`${MOVES} ${FOR_GOOD}${FOG_KEPT}`);
    await save();
    expect(question()).not.toHaveTextContent('fog of war');
    await agree();
    expect(sent()).toEqual({ ...LINED_UP, imageOffsetX: 27 });
  });

  it('sends nothing when the answer is no, and asks again at the next save', async () => {
    await open(LINED_UP);
    type(LEFT, '27');
    await save();
    await click(within(question() as HTMLElement).getByRole('button', { name: 'Cancel' }));
    expect(h.updateMap).not.toHaveBeenCalled();
    await save();
    expect(question()).toBeInTheDocument();
  });

  it('sends one save for a double click on the answer', async () => {
    await open(LINED_UP);
    type(LEFT, '27');
    await save();
    const answer = screen.getByRole('button', { name: 'Move and Save' });
    await click(answer);
    // Still there, fading out.
    expect(answer).toBeInTheDocument();
    await click(answer);
    expect(sent()).toEqual({ ...LINED_UP, imageOffsetX: 27 });
  });

  it('sends one save for a double click on Save Changes', async () => {
    h.updateMap.mockReturnValue(new Promise(() => undefined));
    await open(LINED_UP);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Fog of war on this map' }));
    await save();
    await save();
    expect(sent()).toEqual({ fogEnabled: false });
  });

  it('has nothing to say or to ask once it is put back, and sends none of it', async () => {
    await open(LINED_UP);
    type(LEFT, '27');
    type(LEFT, '26');
    expect(said()).toBe('');
    // Off and on again as well, and an offset to a later line that is the same first one.
    await tick();
    expect(said()).not.toBe('');
    await tick();
    type(LEFT, '96.4');
    expect(said()).toBe('');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Fog of war on this map' }));
    await save();
    expect(question()).toBeNull();
    expect(sent()).toEqual({ fogEnabled: false });
  });

  it('stretches the picture again when it is unticked, and asks first', async () => {
    await open(LINED_UP);
    await tick();
    expect(said()).toBe(`${MOVES} ${FOR_GOOD}${FOG_KEPT}`);
    await save();
    await agree();
    expect(sent()).toEqual({ width: 22, height: 12, ...STRETCHED });
  });

  // A script, or a file it came from, can leave a map larger than its picture.
  it('says that the fog is reset where the picture moves by a square or more, though the map keeps its squares', async () => {
    await open({ ...LINED_UP, width: 40, height: 30 });
    await tick();
    expect(said()).toBe(`${MOVES} ${FOR_GOOD}${FOG_RESET_MOVED}`);
    await save();
    expect(question()).toHaveTextContent(`Saving moves this map's walls, doors, lights, drawings and tokens with the picture. ${FOR_GOOD} ${FOG_RESET_MOVED}`);
    await agree();
    expect(sent()).toEqual({ width: 40, height: 30, ...STRETCHED });
  });

  it('says it is where the picture has no size to tell how far it moves by', async () => {
    await act(async () => {
      render(<EditMapModal isOpen map={{ ...STORED, ...LINED_UP }} campaignId="campaign-1" onClose={vi.fn()} onUpdated={vi.fn()} />);
    });
    await act(async () => { pictures[pictures.length - 1].fail(); });
    await tick();
    expect(said()).toBe(`${MOVES} ${FOR_GOOD}${FOG_RESET_MOVED}`);
  });

  it('says how far in the words of a map with no grid there', async () => {
    await open({ ...LINED_UP, width: 40, height: 30, gridType: 'none' });
    await tick("Set the picture's scale");
    expect(said()).toContain("The picture moves by 5 ft or more, so the map's fog of war goes back to fully covered and what your players have explored is forgotten.");
    expect(said()).not.toContain('moves a little');
  });

  it('says it in the words of a map with no grid there', async () => {
    await open({ gridType: 'none' });
    await tick("Set the picture's scale");
    type('Picture Pixels per 5 ft', '70.4');
    expect(said()).toBe(`Saving moves this map's tokens, walls, doors, lights and drawings with the picture. ${FOR_GOOD}Fog of war and explored areas stay where they are on the map, and the picture moves a little under them.`);
    type('Picture Pixels per 5 ft', '66.6');
    expect(said()).toContain('The map goes from 21 by 12 squares of 5 ft to 22 by 13, so its fog of war');
  });

  it('keeps the offsets of a map with no grid as they were saved', async () => {
    await open({ ...LINED_UP, gridType: 'none' });
    type('Picture Pixels per 5 ft', '71');
    await save();
    await agree();
    expect(sent()).toEqual({ ...LINED_UP, imageCellSize: 71 });
  });
});

describe('another picture', () => {
  it('goes alone on a stretched map that stays stretched, with nothing to say', async () => {
    await open();
    await pick('sharper', [2928, 1690]);
    expect(said()).toBe('');
    await save();
    expect(question()).toBeNull();
    expect(sent()).toEqual({ imageUrl: 'sharper' });
  });

  it('goes with its new square size in one save on a lined-up map, and nothing is asked', async () => {
    await open(LINED_UP);
    await pick('sharper', [2928, 1690]);
    await tick();
    type(SIZE, '140.8');
    type(LEFT, '52');
    expect(said()).toBe('Walls, lights, drawings and tokens keep their squares when the picture changes. If this is a sharper copy of the same picture, line the grid up with it before you save, and they stay on the same spots of it.');
    await save();
    expect(question()).toBeNull();
    expect(sent()).toEqual({ imageUrl: 'sharper', ...LINED_UP, imageCellSize: 140.8, imageOffsetX: 52 });
  });

  it('of the same size keeps the grid lined up, and all of it is sent', async () => {
    await open(LINED_UP);
    await pick('repainted', [1464, 845]);
    expect(screen.getByText('This picture is the same size as the one before, so the grid stays lined up as it was.')).toBeInTheDocument();
    await save();
    expect(sent()).toEqual({ imageUrl: 'repainted', ...LINED_UP });
  });

  it('of another size left unticked stretches over the squares the map has', async () => {
    await open(LINED_UP);
    await pick('other', [3000, 3000]);
    await save();
    expect(question()).toBeNull();
    expect(sent()).toEqual({ imageUrl: 'other', width: 22, height: 12, ...STRETCHED });
  });

  it('lined up on a stretched map in the same save keeps everything on its squares, and says how to have it follow', async () => {
    await open();
    await pick('other', [1464, 845]);
    await tick();
    type(SIZE, '70.4');
    type(LEFT, '26');
    expect(said()).toBe(`Walls, lights, drawings and tokens keep their squares when the picture changes. To have them follow the picture, save it first, then line the grid up.${FOG_RESET}`);
    await save();
    expect(question()).toBeNull();
    expect(sizeQuestion()).toHaveTextContent(`${FOG_RESET} ${FOR_GOOD}`);
    await agreeToSize();
    expect(sent()).toEqual({ imageUrl: 'other', ...LINED_UP });
  });

  it('on a stretched map given another width as well says that the fog is reset, and asks', async () => {
    await open();
    await pick('other', [3000, 3000]);
    type('Width (grid squares)', '30');
    expect(said()).toBe(`${fogResetTo('30 by 12')} ${FOR_GOOD}`);
    await save();
    expect(h.updateMap).not.toHaveBeenCalled();
    await agreeToSize();
    expect(sent()).toEqual({ imageUrl: 'other', width: 30, height: 12, ...STRETCHED });
  });

  it('says it in the words of a map with no grid there', async () => {
    await open({ gridType: 'none' });
    await pick('other', [1464, 845]);
    await tick("Set the picture's scale");
    expect(said()).toContain('Walls, lights, drawings and tokens stay where they are on the map when the picture changes. To have them follow the picture, save it first, then set its scale.');
  });

  it('waits for its size before it can be saved with the grid lined up', async () => {
    await open(LINED_UP);
    await pick('slow');
    expect(screen.getByRole('button', { name: 'Save Changes' })).toBeDisabled();
    expect(said()).toBe('');
    await tick();
    expect(screen.getByRole('button', { name: 'Save Changes' })).toBeEnabled();
  });

  it('is not given the old numbers by a button pressed before the old picture was read', async () => {
    await act(async () => {
      render(<EditMapModal isOpen map={{ ...STORED, ...LINED_UP }} campaignId="campaign-1" onClose={vi.fn()} onUpdated={vi.fn()} />);
    });
    await pick('other');
    const last = (end: string) => pictures.filter((p) => p.src.endsWith(end)).slice(-1)[0];
    const other = last('/other');
    [other.naturalWidth, other.naturalHeight] = [3000, 3000];
    await act(async () => { other.load(); });
    await click(screen.getByRole('button', { name: 'Offset from Left: 1 more' }));
    const stored = last('/stored');
    [stored.naturalWidth, stored.naturalHeight] = [1464, 845];
    await act(async () => { stored.load(); });
    expect(screen.getByRole('checkbox', { name: 'Line the grid up' })).not.toBeChecked();
  });

  describe('where the one before it is gone from the server', () => {
    /** Opens the lined-up map, whose own picture never loads, and picks another of this size. */
    async function replaceLost(size: [number, number]) {
      await act(async () => {
        render(<EditMapModal isOpen map={{ ...STORED, ...LINED_UP }} campaignId="campaign-1" onClose={vi.fn()} onUpdated={vi.fn()} />);
      });
      pictures[pictures.length - 1].fail();
      await pick('again');
      const asked = () => pictures.filter((p) => p.src.endsWith('/stored'));
      // Its size is asked for once more, beside the new picture.
      expect(asked()).toHaveLength(2);
      const again = pictures.filter((p) => p.src.endsWith('/again')).slice(-1)[0];
      [again.naturalWidth, again.naturalHeight] = size;
      await act(async () => { again.load(); });
      await act(async () => { asked()[1].fail(); });
    }
    const box = () => screen.getByRole<HTMLInputElement>('checkbox', { name: 'Line the grid up' });

    it('keeps the grid lined up when the same file was uploaded again', async () => {
      await replaceLost([1464, 845]);
      expect(box()).toBeChecked();
      await save();
      expect(sent()).toEqual({ imageUrl: 'again', ...LINED_UP });
    });

    it.each([[[3000, 3000]], [[1464, 1200]], [[700, 845]]] as [[number, number]][])('unticks it for one that needs other squares than the map has: %o', async (size) => {
      await replaceLost(size);
      expect(box()).not.toBeChecked();
      expect(screen.getByText(/^This picture is not the size of the one before, so/)).toBeInTheDocument();
      await save();
      expect(sent()).toEqual({ imageUrl: 'again', width: 22, height: 12, ...STRETCHED });
    });
  });

  it('put back to the one the map has is no change', async () => {
    await open(LINED_UP);
    await pick('other', [3000, 3000]);
    await pick('stored', [1464, 845]);
    expect(said()).toBe('');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Fog of war on this map' }));
    await save();
    expect(sent()).toEqual({ fogEnabled: false });
  });
});

describe("the map's size", () => {
  it('goes with how its picture lies, which another tab may have changed', async () => {
    await open();
    type('Width (grid squares)', '30');
    await save();
    await agreeToSize();
    expect(sent()).toEqual({ width: 30, height: 12, ...STRETCHED });
  });

  it.each([
    ['Width (grid squares)', '30', '30 by 12'],
    ['Height (grid squares)', '9', '21 by 9'],
  ])('changed by its %s says that the fog is reset and asks, and nothing is sent for a no', async (name, typed, size) => {
    await open();
    expect(said()).toBe('');
    type(name, typed);
    expect(said()).toBe(`${fogResetTo(size)} ${FOR_GOOD}`);
    await save();
    expect(question()).toBeNull();
    expect(sizeQuestion()).toHaveTextContent(`${fogResetTo(size)} ${FOR_GOOD}`);
    await click(within(sizeQuestion() as HTMLElement).getByRole('button', { name: 'Cancel' }));
    expect(h.updateMap).not.toHaveBeenCalled();
    await save();
    expect(sizeQuestion()).toBeInTheDocument();
  });

  it('says and asks the same where fog is off, since what was revealed is kept while it is', async () => {
    await open({ fogEnabled: false, explorationEnabled: false });
    type('Width (grid squares)', '30');
    expect(said()).toBe(`${fogResetTo('30 by 12')} ${FOR_GOOD}`);
    await save();
    expect(sizeQuestion()).toBeInTheDocument();
  });

  it('is counted in squares of its scale on a map with no grid', async () => {
    await open({ gridType: 'none' });
    type('Width (squares of 5 ft)', '30');
    expect(said()).toContain('The map goes from 21 by 12 squares of 5 ft to 30 by 12, so its fog of war');
  });

  it('put back has nothing to say or to ask', async () => {
    await open();
    type('Width (grid squares)', '30');
    type('Width (grid squares)', '21');
    type('Grid Size (px/square)', '100');
    expect(said()).toBe('');
    await save();
    expect(sizeQuestion()).toBeNull();
    expect(sent()).toEqual({ gridSize: 100 });
  });

  it('of a drawn map that something else lined up goes with how it lies, which the form does not offer to change', async () => {
    h.tags.drawn = [DRAWN_MAP_TAG];
    await open({ ...LINED_UP, imageUrl: '/api/assets/maps/drawn' });
    expect(screen.queryByRole('checkbox', { name: 'Line the grid up' })).toBeNull();
    type('Width (grid squares)', '25');
    await save();
    expect(question()).toBeNull();
    await agreeToSize();
    expect(sent()).toEqual({ ...LINED_UP, width: 25 });
  });

  it('is left out with a new Grid Size alone', async () => {
    await open(LINED_UP);
    type('Grid Size (px/square)', '100');
    await save();
    expect(question()).toBeNull();
    expect(sent()).toEqual({ gridSize: 100 });
  });
});

describe('another kind of grid', () => {
  const HEXES = { gridType: 'hex-rows', width: 26, height: 18, imageCellSize: 64, imageOffsetX: 20, imageOffsetY: 90 } as const;
  const choose = (name: string) => click(screen.getByRole('radio', { name }));
  const ROWS = 'Hexes in rows (points up)';
  const COLUMNS = 'Hexes in columns (flat sides up)';
  const TOP = 'Offset from Top (px)';
  async function openHexes() {
    await act(async () => {
      render(<EditMapModal isOpen map={{ ...STORED, ...HEXES }} campaignId="campaign-1" onClose={vi.fn()} onUpdated={vi.fn()} />);
    });
    await load(1600, 1100);
  }

  it('that puts a lined-up picture elsewhere says so, asks, and sends the offsets such a map can have', async () => {
    await openHexes();
    expect(said()).toBe('');
    await choose('Square');
    expect(screen.getByRole('spinbutton', { name: TOP })).toHaveValue('26');
    expect(said()).toContain(`${MOVES} ${FOR_GOOD}${FOG_KEPT}`);
    await save();
    expect(question()).toBeInTheDocument();
    await agree();
    expect(sent()).toEqual({ ...HEXES, gridType: 'square', imageOffsetY: 26 });
  });

  it.each(['hex-rows', 'none'] as const)('from %s to squares, with the picture moved, says once that two tokens may end on one square', async (gridType) => {
    await open({ ...LINED_UP, gridType });
    await choose('Square');
    type(LEFT, '27');
    const closeTokens = screen.getAllByRole('status').filter((at) => at.textContent?.includes('close together may land on the same'));
    expect(closeTokens.map((at) => at.textContent)).toEqual([`${MOVES} ${FOR_GOOD}${FOG_KEPT}`]);
  });

  it('put back has nothing to say or to ask', async () => {
    await openHexes();
    await choose('Square');
    fireEvent.blur(screen.getByRole('spinbutton', { name: TOP }));
    await choose(ROWS);
    expect(screen.getByRole('spinbutton', { name: TOP })).toHaveValue('90');
    expect(said()).toBe('');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Fog of war on this map' }));
    await save();
    expect(question()).toBeNull();
    expect(sent()).toEqual({ fogEnabled: false });
  });

  it('that leaves the picture where it is asks nothing, and is sent with how it lies', async () => {
    await open(LINED_UP);
    await choose(ROWS);
    expect(said()).toBe('Tokens stay where they are when you save, and each goes onto a hex the next time it is moved.');
    await save();
    expect(question()).toBeNull();
    expect(sent()).toEqual({ gridType: 'hex-rows', ...LINED_UP });
  });

  it('moves the picture though the numbers are the same where they repeat otherwise on that side', async () => {
    await open(LINED_UP);
    await choose(COLUMNS);
    // 0.63 of a square before the first whole one is 1.36 of one before the first whole hex.
    expect(said()).toContain("Saving moves this map's tokens, walls, doors, lights and drawings with the picture.");
    expect(said()).toContain('The map goes from 22 by 12 squares of 5 ft to 23 by 12, so its fog of war');
    expect(screen.getByText('Each token goes onto a hex the next time it is moved.')).toBeInTheDocument();
    expect(screen.queryByText(/^Tokens stay where they are/)).toBeNull();
    await save();
    await agree();
    expect(sent()).toEqual({ gridType: 'hex-columns', ...LINED_UP, width: 23 });
  });

  it('goes alone on a stretched map', async () => {
    await open();
    await choose(COLUMNS);
    await save();
    expect(sent()).toEqual({ gridType: 'hex-columns' });
  });

  it('says it in the words of a map with no grid on a map of hexes', async () => {
    await open({ gridType: 'hex-rows' });
    await tick();
    type('Hex Size in Picture (px)', '70.4');
    expect(said()).toBe(`Saving moves this map's tokens, walls, doors, lights and drawings with the picture. ${FOR_GOOD}Fog of war and explored areas stay where they are on the map, and the picture moves a little under them.`);
    await pick('other', [3000, 2000]);
    expect(said()).toBe('');
    await tick();
    expect(said()).toContain('Walls, lights, drawings and tokens stay where they are on the map when the picture changes. To have them follow the picture, save it first, then line the grid up.');
  });
});
