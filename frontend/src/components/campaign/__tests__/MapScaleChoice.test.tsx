/**
 * The unit and the scale in Create Map and Edit Map: which scales each unit
 * offers, a scale typed in the Custom box, what the forms call things in
 * each unit, and what a save sends.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { Asset, CampaignMap } from '@/types';
import { feetBesideDistance, type DistanceUnit } from '@/utils/rules/mapGrid';

const h = vi.hoisted(() => ({ createMap: vi.fn(), updateMap: vi.fn() }));

vi.mock('@/services/api', () => {
  const client = {
    getAssetUrl: (id: string) => `/api/assets/maps/${id}`,
    getAssetThumbnailUrl: (id: string) => `/api/assets/maps/${id}/thumbnail`,
    getServerConfig: vi.fn().mockResolvedValue({ uploadLimits: { MAP: 50 * 1024 * 1024 } }),
  };
  return { api: client, default: client };
});
vi.mock('@/services/map.service', () => ({ default: { createMap: h.createMap, updateMap: h.updateMap } }));
vi.mock('@/utils/detectMapGrid', () => ({ detectMapGrid: vi.fn().mockResolvedValue(null) }));
vi.mock('@/components/assets/AssetPicker', () => ({
  default: ({ label, onSelect }: { label: string; onSelect: (a: Asset | null) => void }) => (
    <button type="button" onClick={() => onSelect({ id: 'picked-asset' } as Asset)}>{`Pick ${label}`}</button>
  ),
}));

import CreateMapModal from '../CreateMapModal';
import EditMapModal from '../EditMapModal';

const saved = (extra: Partial<CampaignMap> = {}): CampaignMap => ({
  id: 'map-1', campaignId: 'campaign-1', name: 'The Shore', imageUrl: '/api/assets/maps/map-asset', baseLayerUrl: '', spiritLayerUrl: null,
  width: 20, height: 15, gridSize: 50, imageCellSize: null, imageOffsetX: 0, imageOffsetY: 0, gridType: 'square', distanceUnit: 'ft', distancePerCell: null, feetPerSquare: 5, diagonalRule: 'flat',
  drawnBackground: null, tokens: [], annotations: [], wallSegments: [], lights: [], lightingEnabled: false, fogEnabled: true,
  globalIllumination: true, explorationEnabled: true, createdAt: '', updatedAt: '', ...extra,
});

const openCreate = () => { render(<CreateMapModal isOpen campaignId="campaign-1" gameSystem={null} onClose={vi.fn()} onCreated={vi.fn()} />); };
const openEdit = (extra?: Partial<CampaignMap>) => {
  render(<EditMapModal isOpen map={saved(extra)} campaignId="campaign-1" onClose={vi.fn()} onUpdated={vi.fn()} />);
};
const FORMS: [string, () => void][] = [['Create Map', openCreate], ['Edit Map', () => openEdit()]];

const unitList = () => screen.getByRole<HTMLSelectElement>('combobox', { name: 'Distance Unit' });
const choose = (unit: DistanceUnit) => fireEvent.change(unitList(), { target: { value: unit } });
/** The scales offered, the one chosen marked. */
const scales = () => within(screen.getByRole('group', { name: 'Grid Scale' })).getAllByRole('button')
  .map((b) => (b.getAttribute('aria-pressed') === 'true' ? `[${b.textContent}]` : b.textContent));
const customBox = (unit = 'feet') => screen.getByRole<HTMLInputElement>('spinbutton', { name: `Grid Scale in ${unit}` });
const type = (box: HTMLInputElement, text: string) => {
  for (let i = 1; i <= text.length; i++) fireEvent.change(box, { target: { value: text.slice(0, i) } });
};
const press = async (name: string) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })); }); };

beforeEach(() => {
  h.createMap.mockReset().mockResolvedValue(saved());
  h.updateMap.mockReset().mockResolvedValue(saved());
});

describe.each(FORMS)('the unit and the scale in %s', (_form, open) => {
  it('start at 5 ft, the unit first', () => {
    open();
    expect([...unitList().options].map((o) => o.textContent)).toEqual(['Feet', 'Metres', 'Miles', 'Kilometres']);
    expect(unitList().value).toBe('ft');
    expect(scales()).toEqual(['[5 ft]', '10 ft', 'Custom']);
    expect(Boolean(unitList().compareDocumentPosition(screen.getByRole('group', { name: 'Grid Scale' })) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
  });

  it.each([
    ['m', ['[1.5 m]', '2 m', 'Custom'], 'metres'],
    ['mi', ['[1 mi]', '6 mi', 'Custom'], 'miles'],
    ['km', ['[1 km]', '10 km', 'Custom'], 'kilometres'],
  ] as const)("goes to the unit's first usual scale when it is chosen: %s", (unit, offered, many) => {
    open();
    choose(unit);
    expect(scales()).toEqual(offered);
    expect(screen.getByText(`How many ${many} each grid square represents.`)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Custom' }));
    expect(customBox(many)).toHaveAttribute('placeholder', unit);
  });

  it('takes a scale with a decimal in the Custom box, says its limits, and keeps to them once it is left', () => {
    open();
    expect(screen.queryByText('From 0.1 to 1000, with up to two decimal places.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Custom' }));
    expect(scales()).toEqual(['5 ft', '10 ft', '[Custom]']);
    expect(customBox()).toHaveAccessibleDescription('From 0.1 to 1000, with up to two decimal places.');
    type(customBox(), '0.25');
    expect(customBox().value).toBe('0.25');
    type(customBox(), '5000');
    expect(customBox().value).toBe('5000');
    fireEvent.blur(customBox());
    expect(customBox().value).toBe('1000');
  });

  // A check box and a radio button are pressed through their label.
  it("has a finger's room on a touch screen for each button, each choice and the unit", () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Custom' }));
    const form = within(screen.getByRole('dialog'));
    const choices = [...form.getAllByRole('radio'), ...form.queryAllByRole('checkbox')].map((choice) => choice.closest('label'));
    const buttons = form.getAllByRole('button').filter((button) => !button.textContent?.startsWith('Pick '));
    expect(buttons.map((button) => button.textContent)).toEqual(expect.arrayContaining(['5 ft', '10 ft', 'Custom']));
    const small = [...buttons, ...choices, unitList(), customBox()].filter((control) => !control?.classList.contains('touch-target'));
    expect(small.map((control) => control?.textContent)).toEqual([]);
  });

  it('names the boxes of a map with no grid after its scale and unit', () => {
    open();
    fireEvent.click(screen.getByRole('radio', { name: 'None' }));
    choose('m');
    for (const name of ['Width (squares of 1.5 m)', 'Height (squares of 1.5 m)', 'Pixels per 1.5 m']) {
      expect(screen.getByRole('spinbutton', { name })).toBeInTheDocument();
    }
    expect(screen.getByText("How many metres one square of the map's scale is.")).toBeInTheDocument();
  });
});

describe('Create Map', () => {
  it('makes a map at the scale and in the unit chosen, one still being typed included', async () => {
    openCreate();
    await press('Pick Map Image');
    fireEvent.change(screen.getByRole('textbox', { name: /^Map Name/ }), { target: { value: 'The Shore' } });
    choose('km');
    fireEvent.click(screen.getByRole('button', { name: 'Custom' }));
    type(customBox('kilometres'), '0.25');
    await press('Create Map');
    expect(h.createMap).toHaveBeenCalledWith('campaign-1', expect.objectContaining({ distanceUnit: 'km', distancePerCell: 0.25 }));
    expect(h.createMap.mock.calls[0][1]).not.toHaveProperty('feetPerSquare');
  });

  it('goes back to 5 ft when it is opened again', () => {
    const props = { campaignId: 'campaign-1', gameSystem: null, onClose: vi.fn(), onCreated: vi.fn() };
    const { rerender } = render(<CreateMapModal isOpen {...props} />);
    choose('m');
    rerender(<CreateMapModal isOpen={false} {...props} />);
    rerender(<CreateMapModal isOpen {...props} />);
    expect(unitList().value).toBe('ft');
    expect(scales()).toEqual(['[5 ft]', '10 ft', 'Custom']);
  });
});

describe('Edit Map', () => {
  // A kind of grid or a unit a later version stored, on a server taken back to
  // this one. The form threw as it opened, and took the page with it.
  it('opens a map of a kind and a unit it does not know as the map draws it, and leaves both as stored', async () => {
    openEdit(JSON.parse('{"gridType":"hex","distanceUnit":"yd"}'));
    expect(screen.getByRole('radio', { name: 'Square' })).toBeChecked();
    expect(screen.getByText('Tokens stand on whole squares.')).toBeInTheDocument();
    expect(unitList().value).toBe('ft');
    expect(scales()).toEqual(['[5 ft]', '10 ft', 'Custom']);
    fireEvent.change(screen.getByRole('textbox', { name: /^Map Name/ }), { target: { value: 'The Cove' } });
    await press('Save Changes');
    expect(h.updateMap.mock.calls[0][2]).toEqual({ name: 'The Cove' });
  });

  it.each<[string, Partial<CampaignMap>, string, (string | null)[]]>([
    ['a whole scale of an older map', { feetPerSquare: 10 }, 'ft', ['5 ft', '[10 ft]', 'Custom']],
    ['a whole scale saved by an older version over a decimal one', { distancePerCell: 5, feetPerSquare: 10 }, 'ft', ['5 ft', '[10 ft]', 'Custom']],
    ["one of its unit's own", { distanceUnit: 'km', distancePerCell: 10, feetPerSquare: 10 }, 'km', ['1 km', '[10 km]', 'Custom']],
    ["one that is not", { distanceUnit: 'm', distancePerCell: 5, feetPerSquare: 5 }, 'm', ['1.5 m', '2 m', '[Custom]']],
  ])('opens on the scale the map is saved with: %s', (_which, map, unit, offered) => {
    openEdit(map);
    expect(unitList().value).toBe(unit);
    expect(scales()).toEqual(offered);
  });

  it('puts the saved scale back when the unit it was saved in is chosen again', async () => {
    openEdit({ feetPerSquare: 20 });
    expect(customBox().value).toBe('20');
    choose('m');
    expect(scales()).toEqual(['[1.5 m]', '2 m', 'Custom']);
    choose('ft');
    expect(scales()).toEqual(['5 ft', '10 ft', '[Custom]']);
    expect(customBox().value).toBe('20');
    await press('Save Changes');
    expect(h.updateMap).toHaveBeenCalledWith('campaign-1', 'map-1', {});
  });

  it('sends the unit and the scale together when the unit is changed, whether or not the number is', async () => {
    openEdit({ feetPerSquare: 1 });
    choose('mi');
    await press('Save Changes');
    expect(h.updateMap).toHaveBeenCalledWith('campaign-1', 'map-1', { distanceUnit: 'mi', distancePerCell: 1 });
  });

  it('sends the unit with the scale when only the scale is changed', async () => {
    openEdit({ distanceUnit: 'm', distancePerCell: 1.5, feetPerSquare: 2 });
    fireEvent.click(screen.getByRole('button', { name: 'Custom' }));
    type(customBox('metres'), '2.5');
    await press('Save Changes');
    expect(h.updateMap).toHaveBeenCalledWith('campaign-1', 'map-1', { distanceUnit: 'm', distancePerCell: 2.5 });
  });

  it('sends neither when neither is changed', async () => {
    openEdit({ distanceUnit: 'm', distancePerCell: 1.5, feetPerSquare: 2 });
    fireEvent.change(screen.getByRole('textbox', { name: /^Map Name/ }), { target: { value: 'The Bay' } });
    await press('Save Changes');
    expect(h.updateMap).toHaveBeenCalledWith('campaign-1', 'map-1', { name: 'The Bay' });
  });

  // The form holds the map as it was when it was opened. Another tab may have
  // saved it in another unit since, and the scale picked here is not in that.
  it.each<[string, () => void, Partial<CampaignMap>]>([
    ['a scale picked', () => fireEvent.click(screen.getByRole('button', { name: '10 ft' })), { distanceUnit: 'ft', distancePerCell: 10, feetPerSquare: 10 }],
    ['a unit picked', () => choose('km'), { distanceUnit: 'km', distancePerCell: 1, feetPerSquare: 1 }],
  ])('leaves the map as the form shows it after another tab has saved it as 1.5 m: %s', async (_which, pick, after) => {
    let stored = saved();
    h.updateMap.mockImplementation((_campaign: string, _map: string, sent: Partial<CampaignMap>) => {
      stored = { ...stored, ...sent, feetPerSquare: feetBesideDistance(sent.distancePerCell ?? 5) };
      return Promise.resolve(stored);
    });
    openEdit();
    stored = saved({ distanceUnit: 'm', distancePerCell: 1.5, feetPerSquare: 2 });
    pick();
    await press('Save Changes');
    expect(stored).toMatchObject(after);
  });
});
