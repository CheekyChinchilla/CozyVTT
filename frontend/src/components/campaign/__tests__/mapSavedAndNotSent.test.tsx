/**
 * An edit of a map that is saved and answered with no map: it was deleted
 * meanwhile, or whoever edited it is not the GM any more, or it could not be
 * read just then. Edit Map asks for it once more. Where there is none to be
 * had it says so and stays open; it does not say that nothing was saved.
 */

import { describe, it, expect, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { CampaignMap } from '@/types';

const [updateMap, getMap] = vi.hoisted(() => [vi.fn(), vi.fn()]);
vi.mock('@/services/api', () => {
  const client = { updateMap, getMap, getAssetUrl: () => '', getAssetThumbnailUrl: () => '', getServerConfig: vi.fn().mockResolvedValue({ uploadLimits: { MAP: 50 * 1024 * 1024 } }) };
  return { api: client, default: client };
});
vi.mock('@/utils/detectMapGrid', () => ({ detectMapGrid: vi.fn().mockResolvedValue(null) }));
vi.mock('@/components/assets/AssetPicker', () => ({ default: () => null }));

import EditMapModal from '../EditMapModal';

const SHORE: CampaignMap = {
  id: 'map-1', campaignId: 'campaign-1', name: 'The Shore', imageUrl: '/api/assets/maps/map-asset', baseLayerUrl: '', spiritLayerUrl: null,
  width: 20, height: 15, gridSize: 50, imageCellSize: null, imageOffsetX: 0, imageOffsetY: 0, gridType: 'square', distanceUnit: 'ft', distancePerCell: null, feetPerSquare: 5, diagonalRule: 'flat',
  drawnBackground: null, tokens: [], annotations: [], wallSegments: [], lights: [], lightingEnabled: false, fogEnabled: true,
  globalIllumination: true, explorationEnabled: true, createdAt: '', updatedAt: '',
};

describe('an edit answered with no map', () => {
  const COVE = { ...SHORE, name: 'The Cove' };
  const refused = (status?: number) => () => Promise.reject(status === undefined ? new Error('Network Error') : { response: { status, data: { message: 'x' } } });
  const GONE = 'The change was saved. The map has been deleted since, or you are not its GM any more.';
  const UNREAD = 'The change was saved, but the map could not be read again. Reload the page to see it.';
  it.each<[string, { map: CampaignMap | null }, (() => Promise<unknown>) | null, string | null]>([
    ['the map as it is, which is not asked for again', { map: COVE }, null, null],
    ['no map, and the map once it is asked for again', { map: null }, () => Promise.resolve({ map: COVE }), null],
    ['no map, and none where it has been deleted', { map: null }, refused(404), GONE],
    ['no map, and none to somebody taken out', { map: null }, refused(403), GONE],
    ['no map, and none while the server is busy', { map: null }, refused(503), UNREAD],
    ['no map, and none with the connection lost', { map: null }, refused(), UNREAD],
  ])('%s', async (_what, answer, again, said) => {
    updateMap.mockReset().mockResolvedValue(answer);
    getMap.mockReset().mockImplementation(again ?? (() => Promise.reject(new Error('not to be asked'))));
    const [onUpdated, onClose] = [vi.fn(), vi.fn()];
    render(<EditMapModal isOpen map={SHORE} campaignId="campaign-1" onClose={onClose} onUpdated={onUpdated} />);
    fireEvent.change(screen.getByRole('textbox', { name: /^Map Name/ }), { target: { value: 'The Cove' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save Changes' })); });
    if (said) {
      expect(screen.getByText(said)).toBeInTheDocument();
      expect([onUpdated.mock.calls, onClose.mock.calls]).toEqual([[], []]);
    } else {
      expect(onUpdated).toHaveBeenCalledWith(COVE);
      expect(onClose).toHaveBeenCalled();
    }
    expect(getMap).toHaveBeenCalledTimes(again ? 1 : 0);
  });
});
