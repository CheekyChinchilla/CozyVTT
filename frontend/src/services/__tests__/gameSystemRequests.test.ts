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
