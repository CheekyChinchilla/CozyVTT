/**
 * The Grid choice in Create Map and Edit Map: a map of squares, or one with
 * no grid.
 *
 * With None chosen the map is still sized by squares nobody sees, so the
 * boxes are named after the map's scale, and what the forms say about lining
 * a grid up with the picture goes. Setting a map saved with no grid to
 * squares moves its tokens, which Edit Map says before the save.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Asset, CampaignMap } from '@/types';
import type { GridType } from '@/utils/rules/mapGrid';
import { recordDrawing, pictures } from '@/test/recordingCanvas';

const h = vi.hoisted(() => ({
  createMap: vi.fn(),
  updateMap: vi.fn(),
  detectMapGrid: vi.fn(),
}));

vi.mock('@/services/api', () => {
  const client = {
    getAssetUrl: (id: string) => `/api/assets/maps/${id}`,
    getAssetThumbnailUrl: (id: string) => `/api/assets/maps/${id}/thumbnail`,
    getServerConfig: vi.fn().mockResolvedValue({ uploadLimits: { MAP: 50 * 1024 * 1024 } }),
  };
  return { api: client, default: client };
});
vi.mock('@/services/map.service', () => ({ default: { createMap: h.createMap, updateMap: h.updateMap } }));
vi.mock('@/services/drawnPicture', () => ({
  DrawnPictureRefused: class extends Error {},
  uploadDrawnPicture: vi.fn().mockResolvedValue({ id: 'drawn-1' }),
}));
vi.mock('@/utils/detectMapGrid', () => ({ detectMapGrid: h.detectMapGrid }));
vi.mock('@/components/assets/AssetPicker', () => ({
  default: ({ label, onSelect }: { label: string; onSelect: (a: Asset | null) => void }) => (
    <button type="button" onClick={() => onSelect({ id: 'picked-asset' } as Asset)}>{`Pick ${label}`}</button>
  ),
}));

import CreateMapModal from '../CreateMapModal';
import EditMapModal from '../EditMapModal';

const drawing = recordDrawing();

const MOVES = 'Saving moves every token on this map to the nearest whole square. Two tokens that are close together may land on the same square.';
const ON_SQUARES = 'Tokens stand on whole squares.';
const ANYWHERE = 'No grid is drawn, and tokens go exactly where they are put.';
const ZOOM_IN = /Zoom in to verify the grid aligns/;

const saved = (gridType: GridType): CampaignMap => ({
  id: 'map-1', name: 'The Shore', imageUrl: '/api/assets/maps/map-asset', width: 20, height: 15, gridSize: 50,
  distanceUnit: 'ft', distancePerCell: null, feetPerSquare: 5, diagonalRule: 'flat', gridType, lightingEnabled: false, fogEnabled: true,
  globalIllumination: true, explorationEnabled: true, tokens: [],
} as unknown as CampaignMap);

function openCreate() {
  render(<CreateMapModal isOpen campaignId="campaign-1" gameSystem={null} onClose={vi.fn()} onCreated={vi.fn()} />);
}
function openEdit(gridType: GridType) {
  render(<EditMapModal isOpen map={saved(gridType)} campaignId="campaign-1" onClose={vi.fn()} onUpdated={vi.fn()} />);
}

const FORMS: [string, () => void][] = [['Create Map', openCreate], ['Edit Map', () => openEdit('square')]];

const HEX_ROWS = 'Hexes in rows (points up)';
const HEX_COLUMNS = 'Hexes in columns (flat sides up)';
const grid = (name: 'Square' | 'None' | typeof HEX_ROWS | typeof HEX_COLUMNS) => screen.getByRole<HTMLInputElement>('radio', { name });
/** Picks a picture of 1680 by 1260 pixels, which then loads. */
const pickPicture = async () => {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Pick Map Image' })); });
  const picture = pictures[pictures.length - 1];
  picture.naturalWidth = 1680;
  picture.naturalHeight = 1260;
  await act(async () => { picture.load(); });
};
const press = async (name: string) => {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
};

beforeEach(() => {
  h.createMap.mockReset().mockResolvedValue(saved('none'));
  h.updateMap.mockReset().mockResolvedValue(saved('none'));
  h.detectMapGrid.mockReset().mockResolvedValue(null);
});

/** The words of a form drawn in part of their colour, too pale to read at the size of a hint or of a box's label. */
const faint = () => Array.from(document.body.querySelectorAll('[class*="text-stone-gray/"]')).map((at) => at.textContent);
/** The words over each number box. */
const boxLabels = () => screen.getAllByRole<HTMLInputElement>('spinbutton').flatMap((box) => Array.from(box.labels ?? [])).map((label) => label.textContent);

describe.each(FORMS)('the hints and the labels over the boxes in %s', (_form, open) => {
  it.each([
    ['Square', 'How large a square is drawn on the map. It need not match the picture.', 'Square Size in Picture (px)'],
    ['None', null, 'Picture Pixels per 5 ft'],
    [HEX_ROWS, 'How large a hex is drawn on the map, from the middle of one to the middle of the next. It need not match the picture.', 'Hex Size in Picture (px)'],
  ] as const)('have the full colour of the words beside them, on %s', async (name, gridSize, pictureSize) => {
    open();
    await pickPicture();
    fireEvent.click(grid(name));
    await press('Custom');
    expect(screen.getByText(/^From .* with up to two decimal places\.$/)).toBeInTheDocument();
    expect(screen.getByText(/^Canvas will be/)).toBeInTheDocument();
    expect(boxLabels()).toHaveLength(3);
    expect(faint()).toEqual([]);

    const tick = screen.getByRole('checkbox', { name: name === 'None' ? "Set the picture's scale" : 'Line the grid up' });
    expect(tick).toHaveAccessibleDescription(/^The picture is stretched/);
    await act(async () => { fireEvent.click(tick); });
    expect(tick).toHaveAccessibleDescription(/^The picture keeps its shape/);
    if (gridSize) expect(screen.getByText(gridSize)).toBeInTheDocument();
    expect(boxLabels()).toContain(pictureSize);
    expect(faint()).toEqual([]);
  });
});

describe('the hints and the labels over the boxes of a map drawn here', () => {
  it('have the full colour of the words beside them', async () => {
    openCreate();
    await press('Draw a map');
    expect(screen.getByText(/^It is painted at/)).toBeInTheDocument();
    expect(boxLabels()).toHaveLength(3);
    expect(faint()).toEqual([]);
  });
});

describe.each(FORMS)('the Grid choice in %s', (_form, open) => {
  it('is the first of the Grid Settings, on Square, and says what each choice means', () => {
    open();
    const choice = screen.getByRole('radiogroup', { name: 'Grid' });
    const settings = screen.getByRole('heading', { name: 'Grid Settings' });
    expect(settings.nextElementSibling).toContainElement(choice);
    expect(grid('Square').checked).toBe(true);
    expect(screen.getByText(ON_SQUARES)).toBeInTheDocument();
    expect(screen.queryByText(ANYWHERE)).toBeNull();

    fireEvent.click(grid('None'));
    expect(grid('None').checked).toBe(true);
    expect(screen.getByText(ANYWHERE)).toBeInTheDocument();
    expect(screen.queryByText(ON_SQUARES)).toBeNull();
  });

  it.each([
    [HEX_ROWS, 'Each hex has a point at the top. Tokens stand on hexes.'],
    [HEX_COLUMNS, 'Each hex has a flat side at the top. Tokens stand on hexes.'],
  ] as const)('offers %s, and says what it means', (name, meaning) => {
    open();
    expect(screen.getAllByRole('radio', { name: /^(Square|None|Hexes)/ }).map((radio) => (radio as HTMLInputElement).value)).toEqual(['square', 'none', 'hex-rows', 'hex-columns']);
    fireEvent.click(grid(name));
    expect(grid(name).checked).toBe(true);
    expect(screen.getByRole('radiogroup', { name: 'Grid' })).toHaveAccessibleDescription(meaning);
    expect(screen.queryByText('Diagonal Movement')).toBeNull();
  });

  it('names the size boxes after the scale with None chosen, whatever the scale is', () => {
    open();
    fireEvent.click(grid('None'));
    for (const name of ['Width (squares of 5 ft)', 'Height (squares of 5 ft)', 'Pixels per 5 ft']) {
      expect(screen.getByRole('spinbutton', { name })).toBeInTheDocument();
    }
    expect(screen.getByText("How many feet one square of the map's scale is.")).toBeInTheDocument();
    expect(screen.queryByText('How many feet each grid square represents.')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '10 ft' }));
    for (const name of ['Width (squares of 10 ft)', 'Height (squares of 10 ft)', 'Pixels per 10 ft']) {
      expect(screen.getByRole('spinbutton', { name })).toBeInTheDocument();
    }

    fireEvent.click(grid('Square'));
    for (const name of ['Width (grid squares)', 'Height (grid squares)', 'Grid Size (px/square)']) {
      expect(screen.getByRole('spinbutton', { name })).toBeInTheDocument();
    }
    expect(screen.getByText('How many feet each grid square represents.')).toBeInTheDocument();
  });

  it.each([
    [HEX_ROWS, 'rows'],
    [HEX_COLUMNS, 'columns'],
  ] as const)('sizes the map in squares of the scale with %s chosen, and says how many hexes that is', (name, lines) => {
    open();
    fireEvent.click(grid(name));
    for (const box of ['Width (squares of 5 ft)', 'Height (squares of 5 ft)', 'Grid Size (px/hex)']) {
      expect(screen.getByRole('spinbutton', { name: box })).toBeInTheDocument();
    }
    expect(screen.getByText('How many feet one hex is, from the middle of one to the middle of the next.')).toBeInTheDocument();
    expect(screen.getByText('Grid Preview')).toBeInTheDocument();
    const size = (width: number, height: number) => {
      fireEvent.change(screen.getByRole('spinbutton', { name: 'Width (squares of 5 ft)' }), { target: { value: String(width) } });
      fireEvent.change(screen.getByRole('spinbutton', { name: 'Height (squares of 5 ft)' }), { target: { value: String(height) } });
    };
    const across = (along: number, over: number) => (lines === 'rows' ? size(along, over) : size(over, along));
    across(20, 20);
    expect(screen.getByText(`That is 22 ${lines} of hexes, 20 in one and 19 in the next.`)).toBeInTheDocument();
    across(20, 2);
    expect(screen.getByText(`That is 2 ${lines} of hexes, 20 in one and 19 in the next.`)).toBeInTheDocument();
    across(1, 4);
    expect(screen.getByText(`That is 4 ${lines} of hexes, 1 in one and none in the next.`)).toBeInTheDocument();
    across(20, 1);
    expect(screen.getByText('A map this small has no room for a whole hex. Tokens on it go exactly where they are put.')).toBeInTheDocument();
    fireEvent.click(grid('Square'));
    expect(screen.queryByText(/of hexes|whole hex/)).toBeNull();
  });

  it('offers no grid found in the picture with hexes chosen, and says they are measured', async () => {
    h.detectMapGrid.mockResolvedValue({ cellSize: 70, confidence: 0.9, firstLine: null });
    open();
    await pickPicture();
    fireEvent.click(grid(HEX_ROWS));
    expect(screen.queryByText('Grid detected')).toBeNull();
    expect(screen.getByText((_t, at) => at?.tagName === 'P' && at.textContent === 'CozyVTT does not look for printed hexes. Tick Line the grid up and measure them.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Line the grid up' }));
    // The size the picture is stretched to already, and not the one found.
    expect(screen.getByRole('spinbutton', { name: 'Hex Size in Picture (px)' })).toHaveValue('84');
    expect(screen.getByText('CozyVTT does not look for printed hexes. Enter their size, and check it here.')).toBeInTheDocument();
    fireEvent.click(grid('Square'));
    expect(screen.getByText('Grid detected')).toBeInTheDocument();
  });

  it('offers no diagonal rule with None chosen, and the one chosen before with Square again', () => {
    open();
    fireEvent.click(screen.getByRole('radio', { name: /^Alternating/ }));
    fireEvent.click(grid('None'));
    expect(screen.queryByText('Diagonal Movement')).toBeNull();
    expect(screen.queryByRole('radio', { name: /^(Flat|Alternating)/ })).toBeNull();
    fireEvent.click(grid('Square'));
    expect(screen.getByRole('radio', { name: /^Alternating/ })).toBeChecked();
  });

  it('shows the picture with no lines over it with None chosen, and says nothing of lining a grid up', () => {
    open();
    expect(screen.getByText('Grid Preview')).toBeInTheDocument();
    expect(screen.getByText(ZOOM_IN)).toBeInTheDocument();

    fireEvent.click(grid('None'));
    expect(screen.getByText('Map Preview')).toBeInTheDocument();
    expect(screen.getByLabelText('Map preview')).toBeInTheDocument();
    expect(screen.queryByText('Grid Preview')).toBeNull();
    expect(screen.queryByLabelText('Grid alignment preview')).toBeNull();
    expect(screen.queryByText(ZOOM_IN)).toBeNull();
  });

  it('offers a grid found in the picture on Square alone, and again when Square is chosen back', async () => {
    h.detectMapGrid.mockResolvedValue({ cellSize: 70, confidence: 0.9, firstLine: null });
    open();
    await pickPicture();
    expect(await screen.findByText('Grid detected')).toBeInTheDocument();
    expect(screen.getByText(/Squares of 70 px in the picture, about 24 across and 18 down/)).toBeInTheDocument();
    fireEvent.click(grid('None'));
    expect(screen.queryByText('Grid detected')).toBeNull();
    fireEvent.click(grid('Square'));
    expect(screen.getByText('Grid detected')).toBeInTheDocument();
  });

  it('draws the preview\'s lines on Square alone', async () => {
    open();
    await pickPicture();
    const drawn = (label: string) => drawing.take(screen.getByLabelText<HTMLCanvasElement>(label));
    expect(drawn('Grid alignment preview').filter((c) => c.method === 'lineTo').length).toBeGreaterThan(0);
    fireEvent.click(grid('None'));
    const calls = drawn('Map preview');
    expect(calls.some((c) => c.method === 'drawImage')).toBe(true);
    expect(calls.filter((c) => c.method === 'lineTo')).toEqual([]);
  });
});

describe('Create Map', () => {
  it('does not say that no grid was found where none is wanted', async () => {
    openCreate();
    await pickPicture();
    expect(await screen.findByText(/No grid detected automatically/)).toBeInTheDocument();
    fireEvent.click(grid('None'));
    expect(screen.queryByText(/No grid detected automatically/)).toBeNull();
  });

  it.each([['Square', 'square'], ['None', 'none']] as const)('makes a map from a picture with the grid chosen: %s', async (name, gridType) => {
    openCreate();
    await pickPicture();
    fireEvent.change(screen.getByRole('textbox', { name: /^Map Name/ }), { target: { value: 'The Shore' } });
    fireEvent.click(grid(name));
    await press('Create Map');
    expect(h.createMap).toHaveBeenCalledWith('campaign-1', expect.objectContaining({ gridType }));
  });

  it('makes a drawn map with the grid chosen', async () => {
    Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', {
      configurable: true, writable: true, value(done: BlobCallback) { done(new Blob(['png'], { type: 'image/png' })); },
    });
    openCreate();
    await press('Draw a map');
    fireEvent.change(screen.getByRole('textbox', { name: /^Map Name/ }), { target: { value: 'The Shore' } });
    fireEvent.click(grid('None'));
    expect(screen.getByRole('spinbutton', { name: 'Detail (pixels per square)' })).toBeInTheDocument();
    await press('Create Map');
    await waitFor(() => expect(h.createMap).toHaveBeenCalledWith('campaign-1', expect.objectContaining({ gridType: 'none' })));
  });

  it('goes back to Square when it is opened again', () => {
    const props = { campaignId: 'campaign-1', gameSystem: null, onClose: vi.fn(), onCreated: vi.fn() };
    const { rerender } = render(<CreateMapModal isOpen {...props} />);
    fireEvent.click(grid('None'));
    rerender(<CreateMapModal isOpen={false} {...props} />);
    rerender(<CreateMapModal isOpen {...props} />);
    expect(grid('Square').checked).toBe(true);
  });
});

describe('Edit Map', () => {
  it('opens on the grid the map is saved with, and says tokens will move only once Square is chosen', () => {
    openEdit('none');
    expect(grid('None').checked).toBe(true);
    expect(screen.queryByText(MOVES)).toBeNull();
    // On the page before it says anything, which a screen reader needs to read it.
    const places = screen.getAllByRole('status');
    fireEvent.click(grid('Square'));
    expect(places.filter((at) => at.textContent === MOVES)).toHaveLength(1);
    fireEvent.click(grid('None'));
    expect(screen.queryByText(MOVES)).toBeNull();
  });

  it('has nothing to say of tokens on a map saved as squares, whichever is chosen', () => {
    openEdit('square');
    expect(screen.queryByText(MOVES)).toBeNull();
    fireEvent.click(grid('None'));
    expect(screen.queryByText(MOVES)).toBeNull();
    fireEvent.click(grid('Square'));
    expect(screen.queryByText(MOVES)).toBeNull();
  });

  it('says that tokens stay with hexes chosen, on a map saved as anything else', () => {
    const STAY = 'Tokens stay where they are when you save, and each goes onto a hex the next time it is moved.';
    openEdit('hex-rows');
    const places = screen.getAllByRole('status');
    const says = (text: string) => places.filter((at) => at.textContent === text).length;
    expect([says(STAY), says(MOVES)]).toEqual([0, 0]);
    fireEvent.click(grid(HEX_COLUMNS));
    expect([says(STAY), says(MOVES)]).toEqual([1, 0]);
    fireEvent.click(grid('Square'));
    expect([says(STAY), says(MOVES)]).toEqual([0, 1]);
    fireEvent.click(grid('None'));
    expect([says(STAY), says(MOVES)]).toEqual([0, 0]);
  });

  it('sends the grid when it was changed, and only then', async () => {
    openEdit('none');
    fireEvent.click(grid('Square'));
    await press('Save Changes');
    expect(h.updateMap).toHaveBeenCalledWith('campaign-1', 'map-1', { gridType: 'square' });
  });

  it('leaves the grid out of a save that changes something else', async () => {
    openEdit('none');
    fireEvent.click(screen.getByRole('button', { name: '10 ft' }));
    await press('Save Changes');
    expect(h.updateMap).toHaveBeenCalledWith('campaign-1', 'map-1', { distanceUnit: 'ft', distancePerCell: 10 });
  });
});
