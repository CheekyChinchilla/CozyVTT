/**
 * The two requests for installed game systems: the list, and a package's
 * definition by id. Neither sends If-None-Match itself: the browser
 * revalidates a definition by its ETag, and a 304 handed to the page would
 * be thrown as an error.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import type { AxiosInstance } from 'axios';
import { api } from '@/services/api';
import { BUILT_IN_ROWS, EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';

const client = (api as unknown as { client: AxiosInstance }).client;

afterEach(() => vi.restoreAllMocks());

describe('the game system requests', () => {
  it('ask for the list and answer its systems', async () => {
    const get = vi.spyOn(client, 'get').mockResolvedValue({ data: { systems: [...BUILT_IN_ROWS, exampleRow()] } });
    expect(await api.listGameSystems()).toHaveLength(4);
    expect(get).toHaveBeenCalledWith('/api/game-systems');
  });

  it('ask for a definition by its id, written into the path as a part of it, and send no If-None-Match', async () => {
    const reply = { id: EXAMPLE_ID, checksum: EXAMPLE_CHECKSUM, definition: examplePackage() };
    const get = vi.spyOn(client, 'get').mockResolvedValue({ data: reply });
    expect(await api.getGameSystemDefinition(EXAMPLE_ID)).toEqual(reply);
    expect(get).toHaveBeenCalledWith(`/api/game-systems/${EXAMPLE_ID}/definition`);
    await api.getGameSystemDefinition('a/b?c');
    expect(get).toHaveBeenLastCalledWith('/api/game-systems/a%2Fb%3Fc/definition');
    expect(JSON.stringify(get.mock.calls)).not.toMatch(/If-None-Match/i);
  });

  // A preset's name comes from a package: it is one part of the path, whatever it holds.
  it('ask for a starting sheet by its system and name, each written into the path as a part of it', async () => {
    const get = vi.spyOn(client, 'get').mockResolvedValue({ data: { name: 'Blank sheet', description: '', gameSystem: EXAMPLE_ID, data: {} } });
    await api.getStarterSheet(EXAMPLE_ID, 'pilot');
    expect(get).toHaveBeenLastCalledWith(`/api/characters/templates/${EXAMPLE_ID}/pilot`);
    await api.getStarterSheet('a/b', 'x/../y?z');
    expect(get).toHaveBeenLastCalledWith('/api/characters/templates/a%2Fb/x%2F..%2Fy%3Fz');
  });
});

describe('the administrator game system requests', () => {
  const file = () => new File(['{}'], 'package.json', { type: 'application/json' });
  const sentFile = (call: unknown[]) => {
    const body = call[1];
    if (!(body instanceof FormData)) throw new Error('The request sent no form');
    return [...body.keys()];
  };

  it('ask for the list and answer its systems', async () => {
    const get = vi.spyOn(client, 'get').mockResolvedValue({ data: { systems: [] } });
    expect(await api.listAdminGameSystems()).toEqual([]);
    expect(get).toHaveBeenCalledWith('/api/admin/game-systems');
  });

  // The server takes the package in a part named file, and refuses any other name.
  it('send a preview, an import and an update as a form with the one part file', async () => {
    const post = vi.spyOn(client, 'post').mockResolvedValue({ data: { ok: false, issues: [] } });
    const put = vi.spyOn(client, 'put').mockResolvedValue({ data: {} });
    await api.previewGameSystemPackage(file());
    expect(post.mock.calls[0][0]).toBe('/api/admin/game-systems/preview');
    expect(sentFile(post.mock.calls[0])).toEqual(['file']);
    await api.importGameSystemPackage(file());
    expect(post.mock.calls[1][0]).toBe('/api/admin/game-systems');
    expect(sentFile(post.mock.calls[1])).toEqual(['file']);
    await api.updateGameSystemPackage('a/b', file());
    expect(put.mock.calls[0][0]).toBe('/api/admin/game-systems/a%2Fb');
    expect(sentFile(put.mock.calls[0])).toEqual(['file']);
  });

  it('enable, disable and remove a package by its id, written into the path as a part of it', async () => {
    const patch = vi.spyOn(client, 'patch').mockResolvedValue({ data: { message: 'Game system disabled', system: {} } });
    const remove = vi.spyOn(client, 'delete').mockResolvedValue({ data: '' });
    await api.setGameSystemEnabled(EXAMPLE_ID, false);
    expect(patch).toHaveBeenCalledWith(`/api/admin/game-systems/${EXAMPLE_ID}`, { enabled: false });
    // As long as the bundled nginx waits for a request under /api/, since a removal converts what is on the package first.
    expect(await api.removeGameSystem('a?b')).toBeNull();
    expect(remove).toHaveBeenCalledWith('/api/admin/game-systems/a%3Fb', { timeout: 60_000 });
    remove.mockResolvedValueOnce({ status: 200, data: { message: 'Game system removed', counts: {} } });
    expect(await api.removeGameSystem(EXAMPLE_ID, EXAMPLE_ID)).toEqual({ message: 'Game system removed', counts: {} });
    expect(remove).toHaveBeenLastCalledWith(`/api/admin/game-systems/${EXAMPLE_ID}`, { data: { confirmId: EXAMPLE_ID }, timeout: 60_000 });
  });

  it('asks what is on a package by its id, written into the path as a part of it', async () => {
    const get = vi.spyOn(client, 'get').mockResolvedValue({ data: { counts: {}, unreadable: false } });
    await api.gameSystemRemoval('a/b');
    expect(get).toHaveBeenCalledWith('/api/admin/game-systems/a%2Fb/removal', { timeout: 60_000 });
  });
});
