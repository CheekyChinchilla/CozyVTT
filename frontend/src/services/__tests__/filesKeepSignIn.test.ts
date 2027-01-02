/**
 * A sign-in lasts an hour without a request, and a file on its way is none
 * until it has arrived. The server asks the sign-in again then, so an upload
 * that takes long keeps it going, and one that has ended does not.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AxiosInstance } from 'axios';
import { api } from '@/services/api';
import { SESSION_KEEPALIVE_MS } from '@/services/sessionKeepAlive';

const client = (api as unknown as { client: AxiosInstance }).client;
const file = new File(['x'], 'file');
const form = () => new FormData();

const SENDING: [string, () => Promise<unknown>][] = [
  ['a backup to restore', () => api.restoreAdminBackup(file)],
  ['a campaign archive to preview', () => api.previewCampaignImport(form())],
  ['a campaign archive to import', () => api.importCampaign(form())],
  ['a campaign archive to take the package from', () => api.packageFromCampaignArchive(file)],
  ['an asset', () => api.uploadAsset(form())],
  ['a drawn picture', () => api.replaceDrawnPicture('asset-1', form())],
  ['a Universal VTT map', () => api.importUVTT('campaign-1', file)],
  ['a package to preview', () => api.previewGameSystemPackage(file)],
  ['a package to update', () => api.updateGameSystemPackage('brine-and-bellows', file)],
];

/** Later for each test: two pings close together are one, and the clock of the test before ran on. */
let clock = Date.now();
beforeEach(() => { vi.useFakeTimers({ now: clock += 24 * 60 * 60 * 1000 }); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('a file on its way', () => {
  it.each(SENDING)('keeps the sign-in going: %s', async (_what, send) => {
    let arrived: (answer: { data: { preview: object } }) => void = () => {};
    const upload = new Promise<{ data: { preview: object } }>((resolve) => { arrived = resolve; });
    vi.spyOn(client, 'post').mockReturnValue(upload);
    vi.spyOn(client, 'put').mockReturnValue(upload);
    const ping = vi.spyOn(api, 'pingSession').mockResolvedValue();

    const sent = send();
    await vi.advanceTimersByTimeAsync(3 * SESSION_KEEPALIVE_MS);
    expect(ping).toHaveBeenCalledTimes(3);

    arrived({ data: { preview: {} } });
    await sent;
    await vi.advanceTimersByTimeAsync(3 * SESSION_KEEPALIVE_MS);
    expect(ping).toHaveBeenCalledTimes(3);
  });

  it('is no reason to ask once it failed', async () => {
    vi.spyOn(client, 'post').mockRejectedValue(new Error('refused'));
    const ping = vi.spyOn(api, 'pingSession').mockResolvedValue();
    await expect(api.uploadAsset(form())).rejects.toThrow('refused');
    await vi.advanceTimersByTimeAsync(3 * SESSION_KEEPALIVE_MS);
    expect(ping).not.toHaveBeenCalled();
  });
});
