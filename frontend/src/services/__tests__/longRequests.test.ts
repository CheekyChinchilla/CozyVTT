/**
 * The requests a server takes minutes over are given minutes.
 *
 * Every request shares a 30-second timeout. Making a backup dumps and zips
 * the whole database, and a restore also writes a safety copy of the current
 * one before loading anything, so both can run far longer; the bundled
 * nginx gives these two routes ten minutes. The browser gave up after
 * thirty seconds and reported a restore as failed while the server carried
 * on and replaced the database.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import type { AxiosInstance } from 'axios';
import { api } from '@/services/api';
import nginxLocations from '../../../../nginx/locations.conf?raw';

/** The proxy_read_timeout the bundled nginx gives a location (nginx/locations.conf, which every server includes), in milliseconds. */
function proxyTimeoutMs(location: string): number {
  const block = new RegExp(`\\n\\s*location ${location.replace(/\//g, '\\/')} \\{([^}]*)\\}`).exec(nginxLocations);
  if (!block) throw new Error(`nginx/locations.conf has no location ${location}; update this test with the file`);
  const seconds = /proxy_read_timeout\s+(\d+)s;/.exec(block[1]);
  if (!seconds) throw new Error(`location ${location} sets no proxy_read_timeout`);
  return Number(seconds[1]) * 1000;
}

const client = (api as unknown as { client: AxiosInstance }).client;

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('the backup requests', () => {
  // A restore uploads the backup first. The browser's timeout covers the
  // upload too, while nginx's counts only from when the upload is done, so a
  // slow upload used to run the page out of time as the server went on
  // restoring. The page leaves the limit to the proxy.
  it('leave a restore to the proxy, which times it from the end of the upload', async () => {
    const post = vi.spyOn(client, 'post').mockResolvedValue({ data: {} });
    await api.restoreAdminBackup(new File(['zip'], 'backup.zip'));
    expect(proxyTimeoutMs('/api/admin/backups/restore')).toBeGreaterThan(0);
    expect(post.mock.calls[0][2]?.timeout).toBe(0);
  });

  it('wait as long as the proxy does for a new backup', async () => {
    const post = vi.spyOn(client, 'post').mockResolvedValue({ data: {} });
    await api.createAdminBackup();
    expect(post.mock.calls[0][2]?.timeout).toBe(proxyTimeoutMs('/api/admin/backups'));
  });
});

describe('the campaign import requests', () => {
  // Both send the whole archive, up to 500 MB. The preview had the shared 30
  // seconds and the import five minutes, each counting the upload, so a
  // large archive on a slow connection failed while it was still being sent.
  it.each([
    ['preview', () => api.previewCampaignImport(new FormData())],
    ['import', () => api.importCampaign(new FormData())],
  ])('leave the %s to the proxy, which gives the import location time of its own', async (_name, call) => {
    const post = vi.spyOn(client, 'post').mockResolvedValue({ data: { preview: {} } });
    await call();
    expect(proxyTimeoutMs('/api/campaigns/import')).toBeGreaterThanOrEqual(300_000);
    expect(post.mock.calls[0][2]?.timeout).toBe(0);
  });
});

describe('the Universal VTT import', () => {
  // The server answers an import up to 50 seconds after its upload has
  // arrived (20 seconds' wait for its turn and 30 seconds' run), and says why
  // when it reaches either limit. The shared 30 seconds, upload included, cut
  // the request before that answer could come.
  it('is left to the proxy and the server, which answer within the proxy\'s time', async () => {
    const post = vi.spyOn(client, 'post').mockResolvedValue({ data: {} });
    await api.importUVTT('campaign-1', new File(['{}'], 'cave.uvtt'));
    expect(proxyTimeoutMs('/api/')).toBeGreaterThan(50_000);
    expect(post.mock.calls[0][2]?.timeout).toBe(0);
  });
});

describe('a game system package\'s update and restore, and their previews', () => {
  // The server brings every sheet on the package to the new version in the
  // request, for up to 45 seconds, inside the proxy's 60. The shared 30
  // seconds would tell the administrator it failed while it went on and
  // was made.
  const file = new File(['{}'], 'package.json', { type: 'application/json' });
  it.each([
    ['the preview of a file', 'post', () => api.previewGameSystemPackage(file)],
    ['an update', 'put', () => api.updateGameSystemPackage('brine-and-bellows', file)],
    ['the preview of a restore', 'get', () => api.previewGameSystemRestore('brine-and-bellows')],
    ['a restore', 'post', () => api.restoreGameSystem('brine-and-bellows')],
  ] as const)('leaves %s to the proxy, which gives it the time the server may take', async (_name, method, call) => {
    const get = vi.spyOn(client, 'get').mockResolvedValue({ data: { summary: {} } });
    const post = vi.spyOn(client, 'post').mockResolvedValue({ data: {} });
    const put = vi.spyOn(client, 'put').mockResolvedValue({ data: {} });
    await call();
    expect(proxyTimeoutMs('/api/')).toBeGreaterThanOrEqual(60_000);
    const config = method === 'get' ? get.mock.calls[0][1] : (method === 'put' ? put : post).mock.calls[0][2];
    expect(config?.timeout).toBe(0);
  });
});

describe('the requests that may wait for what someone else is changing for longer than the page\'s 30 seconds', () => {
  // The server gives up on its own, and says that nothing was changed, before
  // the proxy's time is over. Cut off after 30 seconds, the page said that it
  // had failed and the server could still make it.
  it.each([
    ['the save of a document', 'put', () => api.updateDocumentContent('doc-1', 'The bridge is out.')],
    ['the deletion of a campaign', 'delete', () => api.deleteCampaign('campaign-1')],
    ['the deletion of a campaign with files', 'delete', () => api.deleteCampaign('campaign-1', ['asset-1'])],
    ['the deletion of one\'s own account', 'delete', () => api.deleteAccount('a password')],
    ['the deletion of an account', 'delete', () => api.deleteUser('user-1')],
  ] as const)('leaves %s to the proxy', async (_name, method, call) => {
    const put = vi.spyOn(client, 'put').mockResolvedValue({ data: {} });
    const remove = vi.spyOn(client, 'delete').mockResolvedValue({ data: {} });
    await call();
    const config = method === 'put' ? put.mock.calls[0][2] : remove.mock.calls[0][1];
    expect(config?.timeout).toBe(0);
  });

  it('sends the files to delete with a campaign as before', async () => {
    const remove = vi.spyOn(client, 'delete').mockResolvedValue({ data: {} });
    await api.deleteCampaign('campaign-1', ['asset-1']);
    await api.deleteCampaign('campaign-1');
    expect(remove.mock.calls.map(([, config]) => (config?.data as unknown) ?? null)).toEqual([{ deleteFiles: ['asset-1'] }, null]);
  });
});

describe('the asset upload', () => {
  // Map pictures, PDFs, token art, avatars and sheet portraits all go through
  // it, up to 50 MB. The shared 30 seconds counted the upload itself, so a
  // connection slower than about 14 Mbit/s was cut off with "Failed to upload
  // asset" before the file had arrived. Nothing queues on the server here, so
  // the proxy, which times the answer and not the upload, is the only limit.
  it('has no limit of the page\'s own, which would count the upload', async () => {
    const post = vi.spyOn(client, 'post').mockResolvedValue({ data: {} });
    await api.uploadAsset(new FormData());
    expect(post.mock.calls[0][0]).toBe('/api/assets/upload');
    expect(post.mock.calls[0][2]?.timeout).toBe(0);
  });
});

describe('the download of a left campaign\'s notes', () => {
  // A campaign holds up to 200 notes of 100,000 characters, so the one answer
  // is 20 to 40 MB before compression. The shared 30 seconds count the
  // download itself and ended it on a slow connection every time. The server
  // writes the answer out as it reads, and the proxy drops a connection that
  // goes silent for 60 seconds, so those are the limits.
  it('has no limit of the page\'s own, which would count the download', async () => {
    const get = vi.spyOn(client, 'get').mockResolvedValue({ data: { notes: [] } });
    await api.getLeftCampaignNotes('campaign-1');
    expect(get.mock.calls[0][0]).toBe('/api/campaigns/left/campaign-1/notes');
    expect(get.mock.calls[0][1]?.timeout).toBe(0);
  });
});

describe('the import of the 5E SRD creatures', () => {
  // It fetches page after page from another site, with 15 seconds for each,
  // and may then wait a minute for the database, so it can go on after the
  // page, or a proxy, has given up on its answer.
  const DONE = { message: 'SRD creatures imported', fetched: 3, created: 3, updated: 0, skipped: 0, alreadyExisted: 0, rejected: 0 };
  /** What a proxy answers for a server that has not. */
  const cutOff = Object.assign(new Error('Request failed with status code 504'), { response: { status: 504, data: '<html>504 Gateway Time-out</html>' } });
  const statusOf = (now: object) => ({ data: { srdCount: 0, customCount: 0, canSeed: true, seedInProgress: false, lastSeed: null, ...now } });

  it('is left to the proxy', async () => {
    const post = vi.spyOn(client, 'post').mockResolvedValue({ data: DONE });
    expect(await api.seedSrdCreatures('campaign-1')).toEqual(DONE);
    expect(post.mock.calls[0][2]?.timeout).toBe(0);
  });

  it('is waited for where the proxy gave up on it, and ends as it ended', async () => {
    vi.useFakeTimers();
    vi.spyOn(client, 'post').mockRejectedValue(cutOff);
    const get = vi.spyOn(client, 'get')
      .mockResolvedValueOnce(statusOf({ seedInProgress: true }))
      .mockRejectedValueOnce(new Error('Network Error'))
      .mockResolvedValueOnce(statusOf({ seedInProgress: true }))
      .mockResolvedValueOnce(statusOf({ lastSeed: { ok: true, endedMsAgo: 900, ...DONE } }));

    const ended = api.seedSrdCreatures('campaign-1');
    await vi.advanceTimersByTimeAsync(60_000);

    expect(await ended).toMatchObject(DONE);
    expect(get).toHaveBeenCalledTimes(4);
  });

  it('fails with the server\'s reason where it failed after that', async () => {
    vi.useFakeTimers();
    vi.spyOn(client, 'post').mockRejectedValue(cutOff);
    vi.spyOn(client, 'get').mockResolvedValue(statusOf({ lastSeed: { ok: false, endedMsAgo: 900, message: 'api.open5e.com did not answer within 15 seconds.' } }));

    const ended = expect(api.seedSrdCreatures('campaign-1')).rejects.toMatchObject({ response: { data: { message: 'api.open5e.com did not answer within 15 seconds.' } } });
    await vi.advanceTimersByTimeAsync(60_000);
    await ended;
  });

  it('is not taken to have ended as an earlier one did, or to go on where nothing runs', async () => {
    vi.useFakeTimers();
    vi.spyOn(client, 'post').mockRejectedValue(cutOff);
    vi.spyOn(client, 'get').mockResolvedValue(statusOf({ lastSeed: { ok: true, endedMsAgo: 3_600_000, ...DONE } }));

    const ended = expect(api.seedSrdCreatures('campaign-1')).rejects.toBe(cutOff);
    await vi.advanceTimersByTimeAsync(60_000);
    await ended;
  });

  it('is asked for no longer where the server cannot be reached', async () => {
    vi.useFakeTimers();
    vi.spyOn(client, 'post').mockRejectedValue(cutOff);
    vi.spyOn(client, 'get').mockRejectedValue(new Error('Network Error'));

    const ended = expect(api.seedSrdCreatures('campaign-1')).rejects.toBe(cutOff);
    await vi.advanceTimersByTimeAsync(120_000);
    await ended;
  });

  it('fails at once where the server itself refused it', async () => {
    const refused = Object.assign(new Error('409'), { response: { status: 409, data: { message: 'The SRD creatures are already being imported. Please wait.' } } });
    vi.spyOn(client, 'post').mockRejectedValue(refused);
    const get = vi.spyOn(client, 'get');
    await expect(api.seedSrdCreatures('campaign-1')).rejects.toBe(refused);
    expect(get).not.toHaveBeenCalled();
  });
});
