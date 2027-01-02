/**
 * The campaign's map list must follow the Map Library's create, rename,
 * import and delete, because the Move to Map… submenu reads
 * `campaign.maps`. It used to be written only at campaign load, so a map
 * made after the page loaded could not be a move target until a reload,
 * and a deleted one was still offered.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import type { CampaignMap } from '@/types';

// ── Service mocks (the provider pulls these in transitively) ─────────────────

const h = vi.hoisted(() => ({ listMaps: vi.fn(), socketOn: vi.fn() }));

vi.mock('@/services/campaign.service', () => ({
  default: {
    getCampaign: vi.fn().mockResolvedValue({
      id: 'c1',
      name: 'Test',
      memberships: [],
      maps: [{ id: 'm1', name: 'First Map' }],
    }),
  },
}));

vi.mock('@/services/api', () => ({
  default: { getMap: vi.fn(), listMaps: h.listMaps, pingSession: vi.fn() },
  api: { getMap: vi.fn(), listMaps: h.listMaps, pingSession: vi.fn() },
}));

vi.mock('@/services/socket', () => ({
  default: {
    onCharacterHpUpdated: vi.fn(),
    onGmTransferred: vi.fn(),
    onMemberRoleChanged: vi.fn(),
    on: h.socketOn,
    off: vi.fn(),
    onRebuilt: vi.fn().mockReturnValue(() => {}),
    onCreated: vi.fn().mockReturnValue(() => {}),
    connect: vi.fn(),
    disconnect: vi.fn(),
    getSocket: vi.fn().mockReturnValue(null),
  },
}));

vi.mock('@/services/auth.service', () => ({
  authService: {
    getCurrentUser: vi.fn().mockRejectedValue(new Error('not authenticated')),
  },
}));

import { AuthProvider } from '../AuthContext';
import { CampaignProvider, useCampaign } from '../CampaignContext';
import campaignService from '@/services/campaign.service';

const mapMeta = (id: string, name: string): CampaignMap => ({ id, name }) as unknown as CampaignMap;

describe('campaign.maps follows the Map Library', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.listMaps.mockReset();
  });

  async function mount() {
    let ctx: ReturnType<typeof useCampaign> | null = null;
    function Probe() {
      ctx = useCampaign();
      return null;
    }
    render(
      <MemoryRouter>
        <AuthProvider>
          <CampaignProvider>
            <Probe />
          </CampaignProvider>
        </AuthProvider>
      </MemoryRouter>,
    );
    await act(async () => {
      await ctx!.loadCampaign('c1');
    });
    await waitFor(() => expect(ctx!.campaign?.id).toBe('c1'));
    const get = () => ctx!;
    return get;
  }

  it('upsertCampaignMap adds a new map to campaign.maps', async () => {
    const get = await mount();
    act(() => {
      get().upsertCampaignMap(mapMeta('m2', 'Second Map'));
    });
    await waitFor(() =>
      expect(get().campaign?.maps?.map((m) => m.id)).toEqual(['m2', 'm1']),
    );
  });

  it('upsertCampaignMap replaces an existing map in place', async () => {
    const get = await mount();
    act(() => {
      get().upsertCampaignMap(mapMeta('m1', 'Renamed'));
    });
    await waitFor(() => {
      const maps = get().campaign?.maps ?? [];
      expect(maps).toHaveLength(1);
      expect(maps[0]).toMatchObject({ id: 'm1', name: 'Renamed' });
    });
  });

  it('removeCampaignMap drops the map', async () => {
    const get = await mount();
    act(() => {
      get().upsertCampaignMap(mapMeta('m2', 'Second Map'));
    });
    act(() => {
      get().removeCampaignMap('m1');
    });
    await waitFor(() =>
      expect(get().campaign?.maps?.map((m) => m.id)).toEqual(['m2']),
    );
  });

  it('upsertCampaignMap starts a list when the campaign came without one', async () => {
    const get = await mount();
    act(() => {
      get().removeCampaignMap('m1');
    });
    act(() => {
      get().upsertCampaignMap(mapMeta('m3', 'Third Map'));
    });
    await waitFor(() =>
      expect(get().campaign?.maps?.map((m) => m.id)).toEqual(['m3']),
    );
  });

  // A map made, edited or deleted on another of the GM's pages, or by a
  // script, is told to this one by the server.
  describe('as the server tells of a change made elsewhere', () => {
    /** The server sends this page an event. */
    const hear = (event: string, data: unknown) => {
      const heard = h.socketOn.mock.calls.filter(([name]) => name === event).map(([, listener]) => listener as (d: unknown) => void);
      expect(heard.length).toBeGreaterThan(0);
      return act(async () => { heard[heard.length - 1](data); });
    };
    const flags = { lightingEnabled: false, fogEnabled: false, globalIllumination: false, explorationEnabled: false };
    const listed = (get: () => ReturnType<typeof useCampaign>) => get().campaign?.maps?.map((m) => [m.id, m.name]);

    it('renames a listed map', async () => {
      const get = await mount();
      await hear('map:settings:updated', { mapId: 'm1', name: 'Renamed', gridType: 'none', ...flags });
      expect(listed(get)).toEqual([['m1', 'Renamed']]);
      expect(get().campaign?.maps?.[0]).toMatchObject({ gridType: 'none', fogEnabled: false });
      expect(h.listMaps).not.toHaveBeenCalled();
    });

    it('reads the list when it is told of a map it has not heard of', async () => {
      const get = await mount();
      h.listMaps.mockResolvedValue({ maps: [mapMeta('m2', 'Made elsewhere'), mapMeta('m1', 'First Map')] });
      await hear('map:settings:updated', { mapId: 'm2', name: 'Made elsewhere', ...flags });
      await waitFor(() => expect(listed(get)).toEqual([['m2', 'Made elsewhere'], ['m1', 'First Map']]));
      expect(h.listMaps).toHaveBeenCalledWith('c1');
    });

    it('reads it again where something changed while it was read, once for all that came meanwhile', async () => {
      const get = await mount();
      let answer!: (list: { maps: CampaignMap[] }) => void;
      h.listMaps
        .mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }))
        .mockResolvedValue({ maps: [mapMeta('m4', 'Four'), mapMeta('m2', 'Two')] });
      await hear('map:settings:updated', { mapId: 'm2', name: 'Two', ...flags });
      await hear('map:settings:updated', { mapId: 'm3', name: 'Three', ...flags });
      await hear('map:settings:updated', { mapId: 'm4', name: 'Four', ...flags });
      await hear('map.deleted', { mapId: 'm3' });
      await hear('map.deleted', { mapId: 'm1' });
      expect(h.listMaps).toHaveBeenCalledTimes(1);
      await act(async () => { answer({ maps: [mapMeta('m2', 'Two'), mapMeta('m1', 'First Map')] }); });
      await waitFor(() => expect(listed(get)).toEqual([['m4', 'Four'], ['m2', 'Two']]));
      expect(h.listMaps).toHaveBeenCalledTimes(2);
    });

    // Every change of a token sends the table's map again, one after another at a busy table.
    it("reads it once though the table's map is sent all the while, and keeps the newer of the two", async () => {
      const get = await mount();
      const table = (minute: number) => ({ ...mapMeta('m1', `Table ${minute}`), tokens: [], updatedAt: `2026-01-01T10:0${minute}:00.000Z` });
      const settings = (minute: number) => ({ mapId: 'm1', name: `Table ${minute}`, updatedAt: table(minute).updatedAt, ...flags });
      act(() => { get().receiveTableMap(table(0)); });
      h.listMaps.mockImplementation(async () => {
        const minute = h.listMaps.mock.calls.length;
        if (minute < 5) {
          act(() => { get().receiveTableMap(table(minute)); });
          await hear('map:settings:updated', settings(minute));
        }
        return { maps: [{ ...mapMeta('m2', 'Two'), updatedAt: table(0).updatedAt }, table(0)] };
      });
      await hear('map:settings:updated', { mapId: 'm2', name: 'Two', ...flags });
      await waitFor(() => expect(listed(get)).toEqual([['m2', 'Two'], ['m1', 'Table 1']]));
      expect(h.listMaps).toHaveBeenCalledTimes(1);
    });

    it('reads nothing for the four flags of a map it has not listed', async () => {
      const get = await mount();
      await hear('map:settings:updated', { mapId: 'm9', ...flags });
      expect(h.listMaps).not.toHaveBeenCalled();
      expect(listed(get)).toEqual([['m1', 'First Map']]);
    });

    it('drops a deleted map', async () => {
      const get = await mount();
      await hear('map.deleted', { mapId: 'm1' });
      expect(listed(get)).toEqual([]);
    });

    it("follows an edit of the table's own map, and only its time when only its tokens changed", async () => {
      const get = await mount();
      const table = { ...mapMeta('m1', 'First Map'), tokens: [], updatedAt: '2026-01-01T00:00:00.000Z' };
      act(() => { get().receiveTableMap(table); });
      const before = get().campaign?.maps ?? [];
      act(() => { get().receiveTableMap({ ...table, tokens: [{ id: 't' }] as unknown as CampaignMap['tokens'], updatedAt: '2026-01-02T00:00:00.000Z' }); });
      expect(get().campaign?.maps).toEqual(before.map((map) => (map.id === 'm1' ? { ...map, updatedAt: '2026-01-02T00:00:00.000Z' } : map)));
      act(() => { get().receiveTableMap({ ...table, name: 'Village at night' }); });
      expect(listed(get)).toEqual([['m1', 'Village at night']]);
    });

    // Two tabs save one map a moment apart, and the later save is heard of first.
    it.each<[string, (get: () => ReturnType<typeof useCampaign>, theirs: string) => Promise<unknown>]>([
      ["the table's map", async (get, updatedAt) => { act(() => { get().receiveTableMap({ ...mapMeta('m1', 'Theirs'), updatedAt }); }); }],
      ['any other', (_get, updatedAt) => hear('map:settings:updated', { mapId: 'm1', name: 'Theirs', updatedAt, ...flags })],
    ])("is not taken back by the older answer to this page's own save, of %s", async (_which, heardOf) => {
      const get = await mount();
      await heardOf(get, '2026-01-01T10:00:00.020Z');
      act(() => { get().upsertCampaignMap({ ...mapMeta('m1', 'Mine'), updatedAt: '2026-01-01T10:00:00.000Z' }); });
      expect(listed(get)).toEqual([['m1', 'Theirs']]);
    });

    // This page renamed the map, and another tab named it back a moment later.
    it("is not taken back by that answer when the table's map came as it was listed", async () => {
      const get = await mount();
      const table = { ...mapMeta('m1', 'First Map'), updatedAt: '2026-01-01T09:00:00.000Z' };
      act(() => { get().receiveTableMap(table); });
      act(() => { get().receiveTableMap({ ...table, updatedAt: '2026-01-01T10:00:00.020Z' }); });
      act(() => { get().upsertCampaignMap({ ...mapMeta('m1', 'Mine'), updatedAt: '2026-01-01T10:00:00.000Z' }); });
      expect(listed(get)).toEqual([['m1', 'First Map']]);
    });

    it('is read afresh after a reconnect, for what was sent while the page was away', async () => {
      const get = await mount();
      vi.mocked(campaignService.getCampaign).mockResolvedValueOnce({
        id: 'c1', name: 'Test', memberships: [], maps: [mapMeta('m2', 'Made meanwhile')],
      } as unknown as Awaited<ReturnType<typeof campaignService.getCampaign>>);
      await act(async () => { await get().catchUpAfterReconnect(); });
      expect(listed(get)).toEqual([['m2', 'Made meanwhile']]);
    });

    // The server tells the GM alone when a map was changed (updatedAt).
    describe("on a player's page, which is never told when", () => {
      type Read = Awaited<ReturnType<typeof campaignService.getCampaign>>;
      const campaignOf = (map: CampaignMap) => ({ id: 'c1', name: 'Test', memberships: [], maps: [map] }) as unknown as Read;
      const reads = () => vi.mocked(campaignService.getCampaign).mock.calls.length;

      it("reads the campaign once though its map is sent all the while for its tokens", async () => {
        const get = await mount();
        const table = (token: number) => ({ ...mapMeta('m1', 'First Map'), tokens: [{ id: `t${token}` }] }) as unknown as CampaignMap;
        const before = reads();
        vi.mocked(campaignService.getCampaign).mockImplementationOnce(async () => {
          for (let token = 1; token < 6; token += 1) act(() => { get().receiveTableMap(table(token)); });
          return campaignOf(mapMeta('m1', 'First Map'));
        });
        await act(async () => { await get().catchUpAfterReconnect(); });
        expect(reads()).toBe(before + 1);
        expect(listed(get)).toEqual([['m1', 'First Map']]);
      });

      it.each<[string, (get: () => ReturnType<typeof useCampaign>) => Promise<unknown>]>([
        ['the map itself', async (get) => { act(() => { get().receiveTableMap({ ...mapMeta('m1', 'Renamed'), fogEnabled: true }); }); }],
        ['its four flags', () => hear('map:settings:updated', { mapId: 'm1', ...flags, fogEnabled: true })],
      ])('reads it once more where %s was sent changed meanwhile, and keeps the later', async (_which, sent) => {
        const get = await mount();
        const before = reads();
        const later = { ...mapMeta('m1', 'Renamed'), fogEnabled: true };
        vi.mocked(campaignService.getCampaign)
          .mockImplementationOnce(async () => {
            await sent(get);
            return campaignOf({ ...mapMeta('m1', 'First Map'), fogEnabled: false });
          })
          .mockResolvedValueOnce(campaignOf(later));
        await act(async () => { await get().catchUpAfterReconnect(); });
        expect(reads()).toBe(before + 2);
        expect(get().campaign?.maps).toEqual([expect.objectContaining(later)]);
      });

      it('takes the map as it is read once the GM role was handed over', async () => {
        const get = await mount();
        act(() => { get().receiveTableMap({ ...mapMeta('m1', 'As GM'), updatedAt: '2026-01-01T10:00:00.000Z' }); });
        vi.mocked(campaignService.getCampaign).mockResolvedValueOnce(campaignOf(mapMeta('m1', 'As player')));
        await act(async () => { await get().catchUpAfterReconnect(); });
        expect(get().campaign?.maps).toEqual([mapMeta('m1', 'As player')]);
        act(() => { get().receiveTableMap(mapMeta('m1', 'Later')); });
        expect(listed(get)).toEqual([['m1', 'Later']]);
      });
    });
  });
});
