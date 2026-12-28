/**
 * An open Map Library shows what is done to the campaign's maps elsewhere:
 * on another of the GM's pages, or by a script. The campaign's own list
 * (campaign.maps, campaignMapsList.test.tsx) follows those, and the Library
 * follows it.
 */

import { it, expect, vi, beforeEach, describe } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { CampaignMap } from '@/types';

const h = vi.hoisted(() => ({
  maps: [] as unknown[],
  getMaps: vi.fn(),
  created: null as unknown,
  saved: null as unknown,
}));

vi.mock('framer-motion', () => {
  const MotionDiv = (props: Record<string, unknown>) => {
    const { children, ...rest } = props as { children?: unknown } & Record<string, unknown>;
    const plain = Object.fromEntries(Object.entries(rest).filter(([k]) => !/^(initial|animate|exit|transition|layout|whileHover|whileTap)$/.test(k)));
    return <div {...(plain as Record<string, unknown>)}>{children as never}</div>;
  };
  return {
    useReducedMotionConfig: () => false,
    useIsPresent: () => true,
    motion: new Proxy({}, { get: () => MotionDiv }),
    AnimatePresence: ({ children }: { children?: unknown }) => <>{children as never}</>,
  };
});
vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({
    campaign: { id: 'campaign-1', name: 'The Hollow Crown', currentMapId: 'village', maps: h.maps },
    currentMap: null,
    viewedMap: null,
    isPreparing: false,
    setCurrentMap: () => {},
    updateMap: () => {},
    showTableMap: () => {},
    openToPrepare: () => Promise.resolve(true),
    mayChangeViewedMap: () => Promise.resolve(true),
    upsertCampaignMap: () => {},
    removeCampaignMap: () => {},
  }),
}));
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket: null }) }));
vi.mock('@/services/map.service', () => ({ default: { getMaps: h.getMaps } }));
vi.mock('../CreateMapModal', () => ({
  default: ({ isOpen, onCreated }: { isOpen: boolean; onCreated: (map: CampaignMap) => void }) => (isOpen
    ? <button type="button" onClick={() => onCreated(h.created as CampaignMap)}>Made</button>
    : null),
}));
vi.mock('../EditMapModal', () => ({
  default: ({ map, onUpdated }: { map: CampaignMap; onUpdated: (map: CampaignMap) => void }) => (
    <><p>{`Editing ${map.name}`}</p><button type="button" onClick={() => onUpdated(h.saved as CampaignMap)}>Saved</button></>
  ),
}));

import MapManager from '../MapManager';

const map = (id: string, name: string, day: number) => ({
  id, campaignId: 'campaign-1', name, imageUrl: `/api/assets/maps/${id}`, width: 20, height: 20, gridSize: 70, tokens: [],
  createdAt: `2026-01-0${day}T00:00:00.000Z`,
});
const village = map('village', 'Village', 1);
const crypt = map('crypt', 'Crypt', 2);
const names = () => screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent);

beforeEach(() => {
  h.maps = [village];
  h.getMaps.mockReset().mockResolvedValue([village]);
});

describe('an open Map Library', () => {
  async function open() {
    const view = render(<MapManager isOpen onClose={() => {}} />);
    await screen.findByRole('heading', { name: 'Village' });
    /** The campaign's list changes, as it does when the page hears of a change. */
    const follow = (maps: unknown[]) => act(async () => { h.maps = maps; view.rerender(<MapManager isOpen onClose={() => {}} />); });
    return { follow };
  }

  it('lists a map made elsewhere, the newest first, and one renamed or deleted there', async () => {
    const { follow } = await open();
    await follow([village, crypt]);
    expect(names()).toEqual(['Crypt', 'Village']);
    await follow([{ ...village, name: 'Village at night' }, crypt]);
    expect(names()).toEqual(['Crypt', 'Village at night']);
    await follow([crypt]);
    expect(names()).toEqual(['Crypt']);
  });

  it('lists a map made here once, though the page has heard of it already', async () => {
    const { follow } = await open();
    h.created = crypt;
    fireEvent.click((await screen.findAllByRole('button', { name: /Create Map/ }))[0]);
    await follow([crypt, village]);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Made' })); });
    expect(names()).toEqual(['Crypt', 'Village']);
  });

  it('hands Edit Map the map as it now is, and as it last was once it is deleted elsewhere', async () => {
    const { follow } = await open();
    fireEvent.click(screen.getByRole('button', { name: /^Edit map / }));
    expect(screen.getByText('Editing Village')).toBeInTheDocument();
    await follow([{ ...village, name: 'Village at night' }, crypt]);
    expect(screen.getByText('Editing Village at night')).toBeInTheDocument();
    await follow([crypt]);
    expect(screen.getByText('Editing Village at night')).toBeInTheDocument();
  });

  it("keeps a map saved elsewhere since over the older answer to this page's own save", async () => {
    const { follow } = await open();
    fireEvent.click(screen.getByRole('button', { name: /^Edit map / }));
    await follow([{ ...village, name: 'Theirs', updatedAt: '2026-01-01T10:00:00.020Z' }]);
    h.saved = { ...village, name: 'Mine', updatedAt: '2026-01-01T10:00:00.000Z' };
    fireEvent.click(screen.getByRole('button', { name: 'Saved' }));
    expect(names()).toEqual(['Theirs']);
    h.saved = { ...village, name: 'Mine again', updatedAt: '2026-01-01T10:00:01.000Z' };
    fireEvent.click(screen.getByRole('button', { name: 'Saved' }));
    expect(names()).toEqual(['Mine again']);
  });

  it('reads its maps again when the list changed while they were read', async () => {
    let answer!: (maps: unknown[]) => void;
    h.getMaps.mockReset()
      .mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }))
      .mockResolvedValue([crypt, village]);
    const view = render(<MapManager isOpen onClose={() => {}} />);
    await act(async () => { h.maps = [crypt, village]; view.rerender(<MapManager isOpen onClose={() => {}} />); });
    await act(async () => { answer([village]); });
    expect(await screen.findByRole('heading', { name: 'Crypt' })).toBeInTheDocument();
    expect(names()).toEqual(['Crypt', 'Village']);
  });
});
