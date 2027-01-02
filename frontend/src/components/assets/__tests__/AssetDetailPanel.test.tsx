/**
 * AssetDetailPanel: the Download button.
 *
 * It opened `/api/assets/<id>/download` written out by hand, apart from the
 * API client that builds every other address, and gave the new tab a way
 * back to this page.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';

const patchAssetScope = vi.hoisted(() => vi.fn());
const me = vi.hoisted(() => ({ user: { id: 'u1', platformRole: 'USER', globalAssetManager: false } }));
const myCampaigns = vi.hoisted(() => ({ refused: false, list: [] as Array<{ id: string; name: string; userRole: string }> }));
import AssetDetailPanel from '../AssetDetailPanel';
import type { Asset } from '@/types';
import { AssetType, AssetScope } from '@/types';

vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => me,
}));

beforeEach(() => {
  me.user = { id: 'u1', platformRole: 'USER', globalAssetManager: false };
  myCampaigns.list = [];
  myCampaigns.refused = false;
});

vi.mock('../../../services/campaign.service', () => ({
  default: { getCampaigns: () => myCampaigns.refused ? Promise.reject(new Error('no answer')) : Promise.resolve(myCampaigns.list) },
}));

vi.mock('../../../services/api', () => ({
  api: {
    getAssetUrl: (id: string, dir: string) => `/api/assets/${dir}/${id}`,
    getAssetDownloadUrl: (id: string) => `https://api.example.com/api/assets/${id}/download`,
    patchAssetScope: (...args: unknown[]) => patchAssetScope(...args),
  },
}));

const asset = {
  id: 'a1',
  name: 'Rules',
  originalName: 'rules.pdf',
  type: AssetType.DOCUMENT,
  scope: AssetScope.USER,
  uploadedById: 'u1',
  fileSize: 1234,
  mimeType: 'application/pdf',
  tags: [],
  createdAt: '2026-01-01T00:00:00.000Z',
} as unknown as Asset;

describe('AssetDetailPanel', () => {
  it('downloads from the address the API client gives, in a new tab that cannot reach back to this page', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    try {
      render(<AssetDetailPanel asset={asset} onClose={vi.fn()} onDelete={vi.fn()} />);
      fireEvent.click(screen.getByRole('button', { name: /download/i }));
      expect(open).toHaveBeenCalledWith('https://api.example.com/api/assets/a1/download', '_blank', 'noopener,noreferrer');
    } finally {
      open.mockRestore();
    }
  });
});

// It showed the reply's short label, "Forbidden", which says nothing of why.
describe('a move the server refuses', () => {
  it('says why', async () => {
    patchAssetScope.mockRejectedValue(Object.assign(new Error('Request failed with status code 403'), {
      response: { status: 403, data: { error: 'Forbidden', message: 'Only the asset owner or campaign GM can move this asset' } },
    }));
    const art = { ...asset, type: AssetType.TOKEN, scope: AssetScope.CAMPAIGN, campaignId: 'c1', canChange: true } as unknown as Asset;
    render(<AssetDetailPanel asset={art} onClose={vi.fn()} onDelete={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Personal' }));
    fireEvent.click(screen.getByRole('button', { name: 'Move to Personal' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Only the asset owner or campaign GM can move this asset');
    expect(screen.queryByText('Forbidden')).not.toBeInTheDocument();
  });
});

// Offered by a rule of its own (the uploader or an admin), as the card was.
describe('Delete and Move in the panel', () => {
  const campaignArt = (over: Partial<Asset>) =>
    ({ ...asset, type: AssetType.TOKEN, scope: AssetScope.CAMPAIGN, campaignId: 'c1', ...over }) as unknown as Asset;

  it('are offered where the server will allow them, to the campaign\'s GM say', () => {
    me.user.globalAssetManager = true;
    render(<AssetDetailPanel asset={campaignArt({ uploadedById: 'a-player', canChange: true })} onClose={vi.fn()} onDelete={vi.fn()} />);
    expect(screen.getByRole('button', { name: /delete/i })).toBeInTheDocument();
    expect(screen.getByText('Move to…')).toBeInTheDocument();
  });

  // It would put the player's upload in the player's own library, out of the
  // campaign; the server refuses it.
  it('offers Personal to the uploader alone', () => {
    me.user.globalAssetManager = true;
    const { unmount } = render(<AssetDetailPanel asset={campaignArt({ uploadedById: 'a-player', canChange: true })} onClose={vi.fn()} onDelete={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Global' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Personal' })).not.toBeInTheDocument();
    unmount();

    render(<AssetDetailPanel asset={campaignArt({ uploadedById: 'u1', canChange: true })} onClose={vi.fn()} onDelete={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Personal' })).toBeInTheDocument();
  });

  it('are not offered where the server would refuse them, even to the uploader', () => {
    render(<AssetDetailPanel asset={campaignArt({ uploadedById: 'u1', canChange: false })} onClose={vi.fn()} onDelete={vi.fn()} />);
    expect(screen.queryByRole('button', { name: /delete/i })).not.toBeInTheDocument();
    expect(screen.queryByText('Move to…')).not.toBeInTheDocument();
  });
});

// A map goes into a campaign its GM runs. A player was offered Campaign for
// their own map anyway, with nothing in the list to choose.
describe('the Campaign choice', () => {
  const myMap = { ...asset, type: AssetType.MAP, scope: AssetScope.USER, uploadedById: 'u1', canChange: true } as unknown as Asset;

  it('is not offered when no campaign of the user\'s would take the asset', async () => {
    myCampaigns.list = [{ id: 'c1', name: 'Friday game', userRole: 'PLAYER' }];
    render(<AssetDetailPanel asset={myMap} onClose={vi.fn()} onDelete={vi.fn()} />);
    // Let the campaign list arrive first.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByRole('button', { name: 'Campaign' })).not.toBeInTheDocument();
  });

  it('is offered with the campaigns the user runs', async () => {
    myCampaigns.list = [{ id: 'c1', name: 'Friday game', userRole: 'PLAYER' }, { id: 'c2', name: 'My table', userRole: 'GM' }];
    render(<AssetDetailPanel asset={myMap} onClose={vi.fn()} onDelete={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Campaign' }));
    expect(screen.getByRole('option', { name: 'My table' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Friday game' })).not.toBeInTheDocument();
  });
});

// An asset whose uploader's account is gone has no personal library to go to.
describe('an asset with no uploader', () => {
  it('offers no Personal, even to an admin', () => {
    me.user = { id: 'u1', platformRole: 'ADMIN', globalAssetManager: false };
    const orphan = { ...asset, type: AssetType.MAP, scope: AssetScope.GLOBAL, uploadedById: null, canChange: true } as unknown as Asset;
    render(<AssetDetailPanel asset={orphan} onClose={vi.fn()} onDelete={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Personal' })).not.toBeInTheDocument();
  });
});

// The preview's fallback replaced React's children with innerHTML, so the next
// render that touched the preview (a move, say) found its nodes gone.
describe('a preview that fails to load', () => {
  it('says so, and the panel goes on working', () => {
    const map = { ...asset, type: AssetType.MAP, name: 'Lost map', canChange: true } as unknown as Asset;
    const { rerender } = render(<AssetDetailPanel asset={map} onClose={vi.fn()} onDelete={vi.fn()} />);
    fireEvent.error(screen.getByAltText('Lost map'));
    expect(screen.getByText('Preview not available')).toBeInTheDocument();

    // A render that replaces the preview: React removes the picture it put
    // there, which the old fallback had already taken out.
    const track = { ...map, id: 'a2', type: AssetType.AUDIO, name: 'Rain' } as unknown as Asset;
    expect(() => rerender(<AssetDetailPanel asset={track} onClose={vi.fn()} onDelete={vi.fn()} />)).not.toThrow();
    expect(screen.queryByText('Preview not available')).not.toBeInTheDocument();
  });
});

describe('the asset details panel as a dialog', () => {
  it('is announced by name, and Escape and its Close button close it', async () => {
    const onClose = vi.fn();
    render(<AssetDetailPanel asset={asset} onClose={onClose} onDelete={vi.fn()} />);
    const dialog = screen.getByRole('dialog', { name: 'Rules' });

    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe('the campaign list under Move to', () => {
  it('is named by the label over it', async () => {
    const art = { ...asset, type: AssetType.TOKEN, canChange: true } as unknown as Asset;
    myCampaigns.list = [{ id: 'c1', name: 'Friday', userRole: 'GM' }];
    render(<AssetDetailPanel asset={art} onClose={vi.fn()} onDelete={vi.fn()} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Campaign' }));
    expect(screen.getByRole('combobox', { name: 'Select campaign' })).toHaveValue('');
  });

  // The picked place showed by its colour alone.
  it('is under a group of places that says which one is picked', async () => {
    const art = { ...asset, type: AssetType.TOKEN, scope: AssetScope.GLOBAL, canChange: true } as unknown as Asset;
    myCampaigns.list = [{ id: 'c1', name: 'Friday', userRole: 'GM' }];
    render(<AssetDetailPanel asset={art} onClose={vi.fn()} onDelete={vi.fn()} />);
    const campaignChoice = await screen.findByRole('button', { name: 'Campaign' });
    const places = within(screen.getByRole('group', { name: 'Move to\u2026' }));
    const personal = places.getByRole('button', { name: 'Personal' });
    expect(personal).toHaveAttribute('aria-pressed', 'false');
    expect(campaignChoice).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(campaignChoice);

    expect(campaignChoice).toHaveAttribute('aria-pressed', 'true');
    expect(personal).toHaveAttribute('aria-pressed', 'false');
  });
});

describe('a move that goes through', () => {
  // With nowhere left to move it, the Move to part goes, and the note stays.
  it.each([
    ['somewhere else to move it', [{ id: 'c2', name: 'The Table', userRole: 'GM' }]],
    ['nowhere left to move it', []],
  ])('is said in a region already in the page, with %s', async (_case, campaigns) => {
    myCampaigns.list = campaigns;
    const art = { ...asset, type: AssetType.TOKEN, scope: AssetScope.CAMPAIGN, campaignId: 'c1', canChange: true } as unknown as Asset;
    patchAssetScope.mockResolvedValue({ asset: { ...art, scope: AssetScope.USER, campaignId: null } });
    render(<AssetDetailPanel asset={art} onClose={vi.fn()} onDelete={vi.fn()} />);
    const regions = screen.getAllByRole('status');

    fireEvent.click(screen.getByRole('button', { name: 'Personal' }));
    fireEvent.click(screen.getByRole('button', { name: 'Move to Personal' }));

    const note = await screen.findByText('Asset moved successfully.');
    expect(regions.some((region) => region.contains(note))).toBe(true);
  });
});

describe('when the campaigns cannot be loaded', () => {
  const mine = { ...asset, type: AssetType.TOKEN, canChange: true };

  it('says why none is offered to move the file to, and offers them once asked again', async () => {
    myCampaigns.refused = true;
    myCampaigns.list = [{ id: 'c1', name: 'Lantern Road', userRole: 'GM' }];
    render(<AssetDetailPanel asset={mine} onClose={vi.fn()} onDelete={vi.fn()} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Your campaigns could not be loaded');
    myCampaigns.refused = false;
    fireEvent.click(screen.getByRole('button', { name: /^Try again/ }));
    expect(await screen.findByRole('button', { name: 'Campaign' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
