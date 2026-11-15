/**
 * Delete Campaign's last confirmation offers to delete the files only the
 * campaign uses, unticked, and lists them. Left unticked, nothing is asked
 * for and every file moves to its uploader, as before.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { AssetType } from '@/types';

const h = vi.hoisted(() => ({ getCampaignDeletionFiles: vi.fn() }));
vi.mock('@/services/api', () => ({ api: h, default: h }));

import CampaignDeletionFiles from '../CampaignDeletionFiles';

beforeEach(() => h.getCampaignDeletionFiles.mockClear());

describe('CampaignDeletionFiles', () => {
  it('lists the files offered, unticked, and hands over their ids only once ticked', async () => {
    h.getCampaignDeletionFiles.mockResolvedValue({
      files: [{ id: 'a', name: 'Harbour map', type: AssetType.MAP }, { id: 'b', name: 'Gulls', type: AssetType.AUDIO }],
      kept: 3,
    });
    const onChange = vi.fn();
    render(<CampaignDeletionFiles campaignId="c1" open onChange={onChange} />);

    const box = await screen.findByRole('checkbox', { name: 'Also delete the 2 files only this campaign uses' });
    expect(box).not.toBeChecked();
    expect(screen.getByText('Harbour map')).toBeInTheDocument();
    expect(screen.getByText('Audio')).toBeInTheDocument();
    expect(screen.getByText('The other 3 files move to the personal library of whoever uploaded each.')).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.click(box);
    expect(onChange).toHaveBeenLastCalledWith(['a', 'b']);
    expect(screen.getByText('They are removed from the server and cannot be brought back.')).toBeInTheDocument();
    fireEvent.click(box);
    expect(onChange).toHaveBeenLastCalledWith([]);
  });

  it('offers no box when no file is only this campaign\'s, and says where the files go', async () => {
    h.getCampaignDeletionFiles.mockResolvedValue({ files: [], kept: 1 });
    render(<CampaignDeletionFiles campaignId="c1" open onChange={vi.fn()} />);
    expect(await screen.findByText("The campaign's file moves to the personal library of whoever uploaded it.")).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('says the files are kept when they could not be checked', async () => {
    // A plain function: the test runner fails a test whose mock returns a
    // refused promise, though the component handles the refusal.
    const mock = h.getCampaignDeletionFiles;
    h.getCampaignDeletionFiles = (async () => { throw new Error('offline'); }) as unknown as typeof mock;
    try {
      render(<CampaignDeletionFiles campaignId="c1" open onChange={vi.fn()} />);
      expect(await screen.findByText(/could not be checked, so each one moves to the personal library/)).toBeInTheDocument();
      expect(screen.queryByRole('checkbox')).toBeNull();
    } finally {
      h.getCampaignDeletionFiles = mock;
    }
  });

  it('starts unticked again when the confirmation opens again', async () => {
    h.getCampaignDeletionFiles.mockResolvedValue({ files: [{ id: 'a', name: 'Harbour map', type: AssetType.MAP }], kept: 0 });
    const { rerender } = render(<CampaignDeletionFiles campaignId="c1" open onChange={vi.fn()} />);
    fireEvent.click(await screen.findByRole('checkbox'));
    rerender(<CampaignDeletionFiles campaignId="c1" open={false} onChange={vi.fn()} />);
    rerender(<CampaignDeletionFiles campaignId="c1" open onChange={vi.fn()} />);
    expect(await screen.findByRole('checkbox')).not.toBeChecked();
    expect(h.getCampaignDeletionFiles).toHaveBeenCalledTimes(2);
  });
});
