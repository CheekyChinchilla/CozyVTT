/**
 * An edit of a map that is saved and answered with no map: it was deleted
 * meanwhile, or whoever edited it is not the GM any more. Edit Map says so
 * and stays open; it does not say that nothing was saved.
 */

import { describe, it, expect, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { CampaignMap } from '@/types';

const updateMap = vi.hoisted(() => vi.fn());
vi.mock('@/services/api', () => {
  const client = { updateMap, getAssetUrl: () => '', getAssetThumbnailUrl: () => '', getServerConfig: vi.fn().mockResolvedValue({ uploadLimits: { MAP: 50 * 1024 * 1024 } }) };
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
  it.each([
    ['the map as it is', { map: { ...SHORE, name: 'The Cove' } }, null],
    ['no map', { map: null }, 'The change was saved. The map has been deleted since, or you are not its GM any more.'],
  ])('%s', async (_what, answer, said) => {
    updateMap.mockReset().mockResolvedValue(answer);
    const [onUpdated, onClose] = [vi.fn(), vi.fn()];
    render(<EditMapModal isOpen map={SHORE} campaignId="campaign-1" onClose={onClose} onUpdated={onUpdated} />);
    fireEvent.change(screen.getByRole('textbox', { name: /^Map Name/ }), { target: { value: 'The Cove' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save Changes' })); });
    if (said) {
      expect(screen.getByText(said)).toBeInTheDocument();
      expect([onUpdated.mock.calls, onClose.mock.calls]).toEqual([[], []]);
    } else {
      expect(onUpdated).toHaveBeenCalledWith(answer.map);
      expect(onClose).toHaveBeenCalled();
    }
  });
});
