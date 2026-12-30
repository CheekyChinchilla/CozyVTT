/**
 * Paint, through MapCanvas: the GM painting the picture of a map drawn in
 * CozyVTT, or of a map with no picture.
 *
 * Paint is offered only to the GM, on a map whose picture is a campaign map
 * picture tagged DRAWN_MAP_TAG, or which has no picture; never on an uploaded
 * one. While it is on it owns the map: every press is a stroke, and the
 * keys the other tools take are its own, so no token is picked up, turned
 * or moved, no wall drawn, deleted or undone, nothing pinged, drawn or
 * measured. One finger or the mouse paints; a second finger drops the
 * stroke and pinches, and paints nothing. A stroke is drawn on the overlay
 * as it goes and painted into the picture on the lift, and the terrain
 * draws the picture being painted. Undo puts back the tiles a stroke
 * touched.
 *
 * The stand-ins are MapCanvasDraw.test.tsx's: the canvases record what is
 * drawn on them, pictures load when the test says, and the socket records
 * what the page sends. The view starts at 100% with no pan, so screen pixel
 * (x, y) is map pixel (x, y); the map is 20 by 20 squares of 50 pixels, and
 * its picture 1,000 pixels square, so a map pixel is a picture pixel.
 */

import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor, within } from '@testing-library/react';
import { TokenLayer, TokenType, type CampaignMap, type Token } from '@/types';
import type { WallSegment } from '@/types/walls';
import { recordDrawing, nextFrame, pictures, type Call } from '@/test/recordingCanvas';
import { expectOnlyTheNotice, wordsOnScreen } from '@/test/onlyTheNotice';
import { contact, mouse } from '@/test/pointer';
import { usePaintStore } from '@/stores/paintStore';
import { memoryDraftStore, type MemoryDraftStore } from '@/test/memoryDraftStore';
import { draftKey, draftTime, DRAFT_INTERVAL_MS, DRAFT_LOOKUP_MS, DRAFTS_FULL, DRAFTS_UNAVAILABLE } from '../map/paint/paintDrafts';
import { qoiDecodeInto, qoiEncode } from '../map/paint/qoi';
import { viewedMapGuards } from '@/test/viewedMapContext';
import { onSheetEntry } from '@/components/campaign/compact/sheetHistory';
import { reportSignedIn, reportSignedOut } from '@/services/signInEnded';
import { hasUnsavedWork, leavePageWith } from '@/services/unsavedWork';
import type { ViewedMapChange } from '@/contexts/CampaignContext';
import { LayoutProvider } from '@/contexts/LayoutContext';

const h = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let version = 0;
  const state = {
    userRole: 'GM' as string,
    currentMap: null as unknown,
    isPreparing: false,
  };
  const handlers = new Map<string, Set<(data: never) => void>>();
  const sent: Array<[string, unknown]> = [];
  const raw = {
    on(event: string, fn: (data: never) => void) {
      if (!handlers.has(event)) handlers.set(event, new Set());
      handlers.get(event)!.add(fn);
      return raw;
    },
    off(event: string, fn: (data: never) => void) {
      handlers.get(event)?.delete(fn);
      return raw;
    },
    emit(event: string, payload: unknown) {
      sent.push([event, payload]);
      return raw;
    },
  };
  return {
    state,
    handlers,
    sent,
    raw,
    getAsset: vi.fn(),
    updateToken: vi.fn(),
    addToken: vi.fn(),
    uploadAsset: vi.fn(),
    replaceDrawnPicture: vi.fn(),
    deleteAsset: vi.fn(),
    /** The campaign the page is given; its maps are each test's. */
    campaign: { id: 'campaign-1', name: 'Test', spiritLayerEnabled: false, characters: [], status: 'ACTIVE', playersMayDraw: true, memberships: [], maps: [] as Array<{ id: string; name?: string; imageUrl?: string }> },
    updateMap: vi.fn(),
    getMap: vi.fn(),
    addWalls: vi.fn(),
    /** The draft store Paint is given; a fresh one each test. */
    drafts: { store: null as unknown },
    /** This tab, as drafts tell tabs apart, and the other tabs open now (null: the browser cannot tell). */
    tab: { id: () => 'this-tab', open: (): Promise<Set<string> | null> => Promise.resolve(h.openTabs) },
    openTabs: null as Set<string> | null,
    subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
    snapshot: () => version,
    set(patch: Partial<typeof state>) {
      Object.assign(state, patch);
      version += 1;
      listeners.forEach((l) => l());
    },
  };
});

vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: () => undefined }) }));
vi.mock('../map/paint/paintDrafts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../map/paint/paintDrafts')>()),
  paintDraftStore: () => h.drafts.store,
  paintTab: () => h.tab,
}));
vi.mock('@/contexts/CampaignContext', async () => {
  const { useSyncExternalStore } = await import('react');
  const mapActions = (await import('@/test/viewedMapContext')).mapActionsFor(() => h.state.currentMap, (map) => h.set({ currentMap: map }));
  const noop = () => undefined;
  return {
    useCampaign: () => {
      useSyncExternalStore(h.subscribe, h.snapshot);
      return {
        currentMap: h.state.currentMap,
        viewedMap: h.state.currentMap,
        isPreparing: h.state.isPreparing,
        setCurrentMap: noop,
        ...mapActions,
        userRole: h.state.userRole,
        campaign: h.campaign,
        updateCampaignSpiritLayer: noop,
        gmViewBothPlanes: false,
        playerSpiritVisible: false,
        setPlayerSpiritVisible: noop,
        activeVibeEffect: null,
        updateVibe: noop,
        activeAtmosphereEffect: null,
        characterHpCache: {},
      };
    },
  };
});

vi.mock('@/contexts/WebSocketContext', async () => {
  const { useSyncExternalStore } = await import('react');
  const record = (event: string) => (payload: unknown) => { h.sent.push([event, payload]); };
  const listen = (event: string) => (cb: (data: never) => void) => { h.raw.on(event, cb); };
  const client = new Proxy({
    getSocket: () => h.raw,
    onMapChanged: listen('map.changed'),
    off: (event: string, cb: (data: never) => void) => { h.raw.off(event, cb); },
    emitTokenMoveStart: record('token.move.start'),
    emitTokenMove: record('token.move'),
    emitTokenMoveEnd: record('token.move.end'),
    emitMapPing: record('map.ping'),
    requestDrawings: record('drawings:request'),
    sendDrawingPreview: record('drawing:preview'),
    addDrawing: (payload: unknown) => { h.sent.push(['drawing:add', payload]); return Promise.resolve({ ok: true, id: 'd1' }); },
  } as Record<string, unknown>, {
    get(target, prop: string) {
      if (prop in target) return target[prop];
      return () => () => undefined;
    },
  });
  return {
    useWebSocket: () => {
      useSyncExternalStore(h.subscribe, h.snapshot);
      return { socket: client, joinedEpoch: 1, status: 'connected', reconnectCount: 0 };
    },
  };
});

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'me', displayName: 'Me' } }),
}));

vi.mock('@/services/map.service', () => ({
  default: { updateMap: h.updateMap, getMaps: vi.fn().mockResolvedValue([]), getMap: h.getMap, addWalls: h.addWalls },
}));

vi.mock('@/services/api', () => {
  const named: Record<string, unknown> = {
    getAsset: h.getAsset, updateToken: h.updateToken, addToken: h.addToken, uploadAsset: h.uploadAsset, deleteAsset: h.deleteAsset,
    replaceDrawnPicture: h.replaceDrawnPicture,
    getServerConfig: () => Promise.resolve({}),
  };
  const client = new Proxy({}, {
    get: (_target, prop: string) => named[prop] ?? vi.fn().mockResolvedValue({}),
  });
  return { api: client, default: client };
});

import MapCanvas from '../MapCanvas';
import { useGameStore } from '@/stores/gameStore';
import { DRAWN_MAP_TAG } from '@/constants/assetLimits';
import { MAP_LIMITS, TOO_MANY_WALLS_MESSAGE } from '@/constants/mapLimits';

const { recorded, take } = recordDrawing();

const wall = (id: string, x: number): WallSegment => ({ id, x1: x, y1: 100, x2: x + 100, y2: 100, type: 'wall' });

let mapCount = 0;
function mapWith(extra: Partial<CampaignMap> = {}): CampaignMap {
  mapCount += 1;
  return {
    id: 'map-a',
    campaignId: 'campaign-1',
    name: 'Map A',
    // A new address each test: the page asks for a picture's asset once a session.
    imageUrl: `/api/assets/maps/drawn-${mapCount}`,
    width: 20,
    height: 20,
    gridSize: 50,
    tokens: [],
    wallSegments: [wall('w1', 100), wall('w2', 300)],
    lights: [],
    fogEnabled: false,
    lightingEnabled: false,
    globalIllumination: true,
    explorationEnabled: false,
    ...extra,
  } as unknown as CampaignMap;
}

const drawnAsset = (tags = [DRAWN_MAP_TAG]) => ({ asset: { id: 'drawn', type: 'MAP', scope: 'CAMPAIGN', campaignId: 'campaign-1', tags } });

/** A one-square token; grid y counts up from the bottom row, 0, to the top, 19. */
function token(id: string, x: number, y: number): Token {
  return {
    id, name: id, imageUrl: '', characterId: null, position: { x, y }, size: { width: 1, height: 1 },
    layer: TokenLayer.TOKEN, visible: true, type: TokenType.NPC, conditions: [], rotation: 0, controlledBy: null,
  } as unknown as Token;
}
/** The centre of square (x, y) on screen. */
const square = (x: number, y: number) => ({ clientX: x * 50 + 25, clientY: (19 - y) * 50 + 25 });

const input = (): HTMLCanvasElement => {
  const el = document.querySelector<HTMLCanvasElement>('canvas[class*="cursor-"]');
  if (!el) throw new Error('no input canvas');
  return el;
};
const terrain = (): HTMLCanvasElement => document.querySelectorAll<HTMLCanvasElement>('canvas')[0];
const theMap = () => screen.getByRole('application', { name: 'Map' });
const sentOf = (prefix: string) => h.sent.filter(([e]) => e.startsWith(prefix));

/** The canvas holding the picture being painted: the one the picture's size. */
function pictureCanvas(): HTMLCanvasElement | undefined {
  return [...recorded.keys()].find((c) => c.width === 1000 && c.height === 1000);
}
const callsOn = (canvas: HTMLCanvasElement | undefined): Call[] => (canvas ? recorded.get(canvas) ?? [] : []);
const strokesOn = (canvas: HTMLCanvasElement | undefined) => callsOn(canvas).filter((c) => c.method === 'stroke' || c.method === 'arc');

/**
 * A dialog takes Esc once its focus trap is armed, which is when it has moved focus inside. The dialog can be on
 * screen a moment before that, and a key pressed in the gap is lost.
 */
async function untilTrapped(dialog: () => HTMLElement | null) {
  await waitFor(() => expect(dialog()).toContainElement(document.activeElement as HTMLElement));
}

function press(key: string, opts: { shiftKey?: boolean; ctrlKey?: boolean } = {}) {
  const map = theMap();
  if (document.activeElement !== map) map.focus();
  return fireEvent.keyDown(map, { key, ...opts });
}

async function showMap(map = mapWith(), { load = true } = {}) {
  h.set({ currentMap: map });
  render(<MapCanvas />);
  if (load && map.imageUrl) pictures[0]?.load();
  await act(async () => { await Promise.resolve(); });
}

async function paintOn() {
  await screen.findByRole('button', { name: 'Mapmaker' });
  fireEvent.click(screen.getByRole('button', { name: 'Mapmaker' }));
  expect(screen.getByRole('button', { name: 'Mapmaker' })).toHaveAttribute('aria-pressed', 'true');
}

/** A mouse drag from `from` to `to`, through the middle. */
function drag(from: { clientX: number; clientY: number }, to: { clientX: number; clientY: number }) {
  mouse.down(input(), from);
  mouse.move(input(), { clientX: (from.clientX + to.clientX) / 2, clientY: (from.clientY + to.clientY) / 2 }, 1);
  mouse.move(input(), to, 1);
  mouse.up(input(), to);
}

beforeAll(() => {
  class RO { observe() {} unobserve() {} disconnect() {} }
  Object.defineProperty(window, 'ResizeObserver', { value: RO, configurable: true });
});

/** A map picture's address as the server stores it: an address as given, a bare id under maps. */
const storedAs = (imageUrl: string) => (imageUrl.startsWith('/') ? imageUrl : `/api/assets/maps/${imageUrl}`);

/** Saves written over a picture so far this test, the version of the address each answers. */
let saves = 0;

/**
 * Press Save in the Paint panel, and say yes to the question before a save
 * writes over the map's picture, when it is asked.
 */
async function pressSave() {
  await act(async () => { fireEvent.click(within(screen.getByRole('region', { name: 'Mapmaker' })).getByRole('button', { name: 'Save' })); });
  const asked = screen.queryByRole('dialog', { name: "Overwrite the map's picture?" });
  if (asked) await act(async () => { fireEvent.click(within(asked).getByRole('button', { name: 'Save over it' })); });
}

/** The draft store of this test. */
const drafts = () => h.drafts.store as MemoryDraftStore;

beforeEach(() => {
  h.drafts.store = memoryDraftStore();
  h.openTabs = null;
  h.sent.length = 0;
  h.handlers.clear();
  h.getAsset.mockReset().mockResolvedValue(drawnAsset());
  h.updateToken.mockReset().mockResolvedValue({});
  h.addToken.mockReset().mockResolvedValue({ token: token('placed', 1, 1) });
  h.uploadAsset.mockReset().mockResolvedValue({ message: 'ok', asset: { id: 'saved-1', type: 'MAP', scope: 'CAMPAIGN', campaignId: 'campaign-1', tags: [DRAWN_MAP_TAG] } });
  h.deleteAsset.mockReset().mockResolvedValue({ message: 'deleted' });
  saves = 0;
  h.replaceDrawnPicture.mockReset().mockImplementation((id: string) => {
    saves += 1;
    return Promise.resolve({ message: 'Picture saved', asset: { id, type: 'MAP', scope: 'CAMPAIGN', campaignId: 'campaign-1', tags: [DRAWN_MAP_TAG] }, imageUrl: `/api/assets/maps/${id}?v=${saves}` });
  });
  h.campaign.maps = [{ id: 'map-a' }, { id: 'map-b' }];
  h.getMap.mockReset().mockImplementation(() => Promise.resolve(h.state.currentMap));
  h.addWalls.mockReset().mockImplementation((_campaignId: string, _mapId: string, walls: object[]) =>
    Promise.resolve({ added: walls.map((wall, i) => ({ id: `wall-${i}`, ...wall })), skipped: [], total: walls.length }));
  h.updateMap.mockReset().mockImplementation((_campaignId: string, mapId: string, data: { imageUrl: string }) =>
    Promise.resolve({ ...(h.state.currentMap as object), id: mapId, imageUrl: storedAs(data.imageUrl) }));
  act(() => {
    useGameStore.getState().clearGameState();
    usePaintStore.setState({ mapId: null, unsaved: false, openOnMapId: null });
  });
  h.set({ userRole: 'GM', isPreparing: false });
  // The picture's PNG, for Save.
  Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', {
    configurable: true, writable: true, value(done: BlobCallback) { done(new Blob(['picture'], { type: 'image/png' })); },
  });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('where Paint is offered', () => {
  it('on a drawn map, to the GM', async () => {
    await showMap();
    expect(await screen.findByRole('button', { name: 'Mapmaker' })).toBeInTheDocument();
  });

  it.each([
    ['an uploaded picture', drawnAsset(['dungeon'])],
    ['a picture tagged in another case', drawnAsset([DRAWN_MAP_TAG.toUpperCase()])],
    ['another campaign\'s picture', { asset: { ...drawnAsset().asset, campaignId: 'campaign-2' } }],
  ])('never on %s', async (_what, answer) => {
    h.getAsset.mockResolvedValue(answer);
    await showMap();
    await act(async () => { await Promise.resolve(); });
    expect(h.getAsset).toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Mapmaker' })).toBeNull();
  });

  it('never to a player, who is not even asked about the picture', async () => {
    h.set({ userRole: 'PLAYER' });
    await showMap();
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByRole('button', { name: 'Mapmaker' })).toBeNull();
    expect(h.getAsset).not.toHaveBeenCalled();
  });

  it('on a map with no picture, which it opens blank at the map\'s size, its notice out of the way', async () => {
    await showMap(mapWith({ imageUrl: '' }), { load: false });
    expect(screen.getByText('This map has no picture.')).toBeInTheDocument();
    expect(screen.getByText(/or draw one with Mapmaker/)).toBeInTheDocument();
    await paintOn();
    const canvas = pictureCanvas();
    expect(canvas).toBeDefined();
    expect(callsOn(canvas)).toContainEqual({ method: 'fillRect', args: [0, 0, 1000, 1000] });
    expect(screen.queryByText('This map has no picture.')).toBeNull();
  });

  it('opens a drawn map whose picture is gone blank in the colour it was made in, as the eraser paints', async () => {
    await showMap(mapWith({ imageUrl: '', drawnBackground: '#2b3a4c' }), { load: false });
    await paintOn();
    expect(pictureCanvas()?.getContext('2d')?.fillStyle).toBe('#2b3a4c');
  });

  it('paints at the map\'s squares and grid size, whatever the picture\'s own size: a new drawn map\'s is a pixel a square', async () => {
    h.set({ currentMap: mapWith() });
    render(<MapCanvas />);
    pictures[0].width = 20;
    pictures[0].height = 20;
    pictures[0].load();
    await act(async () => { await Promise.resolve(); });
    await paintOn();
    const canvas = pictureCanvas();
    expect(canvas).toBeDefined();
    const copied = callsOn(canvas).find((c) => c.method === 'drawImage');
    expect(copied?.args.slice(1)).toEqual([0, 0, 1000, 1000]);
  });

  it('holds the picture in a canvas made to be read often, as undo, the fill and the eyedropper read it', async () => {
    const asked: Array<[HTMLCanvasElement, unknown]> = [];
    const making = HTMLCanvasElement.prototype.getContext;
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      writable: true,
      value(this: HTMLCanvasElement, ...args: Parameters<HTMLCanvasElement['getContext']>) {
        asked.push([this, args[1]]);
        return making.apply(this, args);
      },
    });
    await showMap();
    await paintOn();
    const canvas = pictureCanvas();
    expect(asked.find(([c]) => c === canvas)?.[1]).toEqual({ willReadFrequently: true });
  });

  it('opens by itself on a map just made with Draw a map, once it is on screen', async () => {
    const map = mapWith();
    act(() => { usePaintStore.getState().openWhenShown(map.id); });
    await showMap(map);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Mapmaker' })).toHaveAttribute('aria-pressed', 'true'));
    expect(usePaintStore.getState().openOnMapId).toBeNull();
  });
});

describe('the brush', () => {
  it('draws the stroke on the overlay as it goes, and paints it into the picture on the lift', async () => {
    await showMap();
    await paintOn();
    const canvas = pictureCanvas();
    // The picture as it was is copied in first.
    expect(callsOn(canvas).some((c) => c.method === 'drawImage')).toBe(true);
    take(input());
    mouse.down(input(), { clientX: 100, clientY: 100 });
    mouse.move(input(), { clientX: 200, clientY: 150 }, 1);
    await nextFrame();
    expect(take(input()).some((c) => c.method === 'lineTo')).toBe(true);
    expect(strokesOn(canvas)).toEqual([]);

    mouse.up(input(), { clientX: 200, clientY: 150 });
    const painted = callsOn(canvas);
    expect(painted.find((c) => c.method === 'moveTo')?.args).toEqual([100, 100]);
    expect(painted.find((c) => c.method === 'lineTo')?.args).toEqual([200, 150]);
    expect(strokesOn(canvas)).toHaveLength(1);
  });

  it('is drawn on the map in the picture\'s place', async () => {
    await showMap();
    await paintOn();
    await nextFrame();
    const canvas = pictureCanvas();
    expect(take(terrain()).some((c) => c.method === 'drawImage' && c.args[0] === canvas)).toBe(true);
  });

  it('lands where the pointer is after the map\'s grid size changes, as Edit Map may change it while Mapmaker is on', async () => {
    await showMap();
    await paintOn();
    // The picture, 1,000 pixels, is now stretched over 20 squares of 100.
    act(() => { h.set({ currentMap: { ...(h.state.currentMap as CampaignMap), gridSize: 100 } }); });
    drag({ clientX: 1000, clientY: 1000 }, { clientX: 1200, clientY: 1000 });
    const painted = callsOn(pictureCanvas());
    expect(painted.find((c) => c.method === 'moveTo')?.args).toEqual([500, 500]);
    expect(painted.filter((c) => c.method === 'lineTo').map((c) => c.args)).toContainEqual([600, 500]);
  });

  it('paints a dot for a tap of a finger', async () => {
    await showMap();
    await paintOn();
    const finger = contact('touch', 7);
    finger.down(input(), { clientX: 300, clientY: 320 });
    finger.up(input(), { clientX: 300, clientY: 320 });
    expect(callsOn(pictureCanvas()).find((c) => c.method === 'arc')?.args.slice(0, 3)).toEqual([300, 320, 3]);
  });

  it('paints nothing when a second finger lands, and nothing as two fingers pinch', async () => {
    await showMap();
    await paintOn();
    const one = contact('touch', 1);
    const two = contact('touch', 2, false);
    one.down(input(), { clientX: 100, clientY: 100 });
    one.move(input(), { clientX: 160, clientY: 130 });
    two.down(input(), { clientX: 400, clientY: 400 });
    one.move(input(), { clientX: 60, clientY: 60 });
    two.move(input(), { clientX: 480, clientY: 480 });
    one.up(input(), { clientX: 60, clientY: 60 });
    two.up(input(), { clientX: 480, clientY: 480 });
    expect(strokesOn(pictureCanvas())).toEqual([]);
  });

  it('drops a stroke under way on Esc, then puts Paint away on the next', async () => {
    await showMap();
    await paintOn();
    mouse.down(input(), { clientX: 100, clientY: 100 });
    mouse.move(input(), { clientX: 200, clientY: 150 }, 1);
    press('Escape');
    mouse.up(input(), { clientX: 200, clientY: 150 });
    expect(strokesOn(pictureCanvas())).toEqual([]);
    expect(screen.getByRole('button', { name: 'Mapmaker' })).toHaveAttribute('aria-pressed', 'true');
    press('Escape');
    expect(screen.getByRole('button', { name: 'Mapmaker' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('changes width with [ and ], in the panel too', async () => {
    await showMap();
    await paintOn();
    const panel = screen.getByRole('region', { name: 'Mapmaker' });
    expect(within(panel).getByText('6 px')).toBeInTheDocument();
    press(']');
    expect(within(panel).getByText('8 px')).toBeInTheDocument();
    press('[');
    press('[');
    expect(within(panel).getByText('4 px')).toBeInTheDocument();
  });

  it('keeps paint not saved on the map after Done, and lets go of a picture with nothing painted once the map\'s own is back', async () => {
    await showMap();
    await paintOn();
    let canvas = pictureCanvas();
    fireEvent.click(screen.getByRole('button', { name: 'Done painting' }));
    // Paint's copy stays on screen while the map's own picture loads again.
    expect(pictures).toHaveLength(2);
    expect(canvas?.width).toBe(1000);
    pictures[1].load();
    await pictures[1].decoded();
    expect([canvas?.width, canvas?.height]).toEqual([0, 0]);
    expect(usePaintStore.getState()).toMatchObject({ mapId: null, unsaved: false });

    await paintOn();
    canvas = pictureCanvas();
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
    expect(usePaintStore.getState()).toMatchObject({ mapId: 'map-a', unsaved: true });
    fireEvent.click(screen.getByRole('button', { name: 'Done painting' }));
    expect(canvas?.width).toBe(1000);
    // Nothing is loaded again: the paint is what the map shows.
    expect(pictures).toHaveLength(2);
    take(terrain());
    await nextFrame();
    expect(take(terrain()).some((c) => c.method === 'drawImage' && c.args[0] === canvas)).toBe(true);
    expect(usePaintStore.getState()).toMatchObject({ mapId: 'map-a', unsaved: true });
  });

  it('keeps its copy on screen until the map\'s own picture, loaded again, is decoded', async () => {
    await showMap();
    await paintOn();
    const canvas = pictureCanvas();
    fireEvent.click(screen.getByRole('button', { name: 'Done painting' }));
    pictures[1].load();
    // Decoded ahead, off the page's first draw of it.
    expect(canvas?.width).toBe(1000);
    await pictures[1].decoded();
    expect([canvas?.width, canvas?.height]).toEqual([0, 0]);
  });

  it('lets go of a picture with nothing painted when the map\'s own fails to load again, and says so', async () => {
    await showMap();
    await paintOn();
    const canvas = pictureCanvas();
    press('Escape');
    expect(canvas?.width).toBe(1000);
    pictures[1].fail();
    expect(canvas?.width).toBe(0);
    expect(screen.getByText('Failed to load map image')).toBeInTheDocument();
  });

  it('lets go of the map\'s decoded picture while it holds its copy, and draws only the copy', async () => {
    await showMap();
    const picture = pictures[0];
    await paintOn();
    take(terrain());
    await nextFrame();
    const drawn = take(terrain()).filter((c) => c.method === 'drawImage').map((c) => c.args[0]);
    expect(drawn).toContain(pictureCanvas());
    expect(drawn).not.toContain(picture);
    // Asked for again only when Paint is put away: the page no longer holds it.
    expect(pictures).toHaveLength(1);
    press('Escape');
    expect(pictures).toHaveLength(2);
    expect(pictures[1].src).toBe(picture.src);
  });
});

describe('the brush under the pointer', () => {
  const panel = () => within(screen.getByRole('region', { name: 'Mapmaker' }));
  /** The circles the overlay drew: their middle and radius. */
  const circles = () => take(input()).filter((c) => c.method === 'arc').map((c) => (c.args as number[]).slice(0, 3));

  it('shows a circle as wide as the brush where a mouse points, following it, and none once it leaves the map', async () => {
    await showMap();
    await paintOn();
    take(input());
    mouse.move(input(), { clientX: 130, clientY: 260 });
    await nextFrame();
    expect(circles()).toContainEqual([130, 260, 3]);

    fireEvent.change(panel().getByRole('slider', { name: 'Width' }), { target: { value: '20' } });
    mouse.move(input(), { clientX: 300, clientY: 200 });
    await nextFrame();
    expect(circles()).toContainEqual([300, 200, 10]);

    mouse.leave(input());
    await nextFrame();
    expect(circles()).toEqual([]);
  });

  it('draws the eraser\'s circle dashed, and a textured brush\'s filled with its pattern', async () => {
    await showMap();
    await paintOn();
    fireEvent.click(panel().getByRole('button', { name: 'Eraser' }));
    take(input());
    mouse.move(input(), { clientX: 130, clientY: 260 });
    await nextFrame();
    const erasing = take(input());
    expect(erasing.some((c) => c.method === 'arc')).toBe(true);
    expect(erasing.some((c) => c.method === 'setLineDash' && (c.args[0] as number[]).length > 0)).toBe(true);

    fireEvent.click(panel().getByRole('button', { name: 'Brush' }));
    fireEvent.change(panel().getByRole('combobox', { name: 'Texture' }), { target: { value: 'grass' } });
    mouse.move(input(), { clientX: 140, clientY: 260 });
    await nextFrame();
    expect(take(input()).some((c) => c.method === 'createPattern')).toBe(true);
  });

  it('follows a finger as it paints, and is gone once it lifts', async () => {
    await showMap();
    await paintOn();
    take(input());
    const finger = contact('touch', 1);
    finger.down(input(), { clientX: 100, clientY: 100 });
    finger.move(input(), { clientX: 160, clientY: 100 });
    finger.move(input(), { clientX: 220, clientY: 100 });
    await nextFrame();
    expect(circles()).toContainEqual([220, 100, 3]);

    finger.up(input(), { clientX: 220, clientY: 100 });
    finger.leave(input());
    await nextFrame();
    expect(circles()).toEqual([]);
  });

  it('takes the circle away when Mapmaker is put away with paint not saved still on the map', async () => {
    await showMap();
    await paintOn();
    drag({ clientX: 100, clientY: 100 }, { clientX: 200, clientY: 120 });
    mouse.move(input(), { clientX: 130, clientY: 260 });
    await nextFrame();
    expect(circles()).toContainEqual([130, 260, 3]);
    fireEvent.click(panel().getByRole('button', { name: 'Done painting' }));
    await nextFrame();
    expect(circles()).toEqual([]);
  });

  it('draws the circle at a new width as soon as it changes, before the mouse moves', async () => {
    await showMap();
    await paintOn();
    mouse.move(input(), { clientX: 130, clientY: 260 });
    await nextFrame();
    expect(circles()).toContainEqual([130, 260, 3]);
    fireEvent.change(panel().getByRole('slider', { name: 'Width' }), { target: { value: '20' } });
    await nextFrame();
    expect(circles()).toContainEqual([130, 260, 10]);
  });

  it('shows no circle for a tool that is no brush', async () => {
    await showMap();
    await paintOn();
    fireEvent.click(panel().getByRole('button', { name: 'Fill' }));
    take(input());
    mouse.move(input(), { clientX: 130, clientY: 260 });
    await nextFrame();
    expect(circles()).toEqual([]);
  });
});

describe('the eraser', () => {
  /** The style the picture's last stroke was drawn in. */
  const lastStrokeStyle = () => pictureCanvas()?.getContext('2d')?.strokeStyle;

  it('paints the map\'s own colour in the brush\'s place', async () => {
    await showMap();
    await paintOn();
    drag({ clientX: 100, clientY: 100 }, { clientX: 200, clientY: 120 });
    expect(lastStrokeStyle()).toBe('#1a1a1a');
    fireEvent.click(screen.getByRole('button', { name: 'Eraser' }));
    expect(screen.getByRole('button', { name: 'Eraser' })).toHaveAttribute('aria-pressed', 'true');
    drag({ clientX: 100, clientY: 100 }, { clientX: 200, clientY: 120 });
    // A picture whose top-left pixel holds nothing erases to parchment.
    expect(lastStrokeStyle()).toBe('#e8dcc4');
  });

  it('erases to the map\'s own colour whatever the second colour, offering no colour to choose, and the brush keeps its own', async () => {
    await showMap();
    await paintOn();
    const panel = screen.getByRole('region', { name: 'Mapmaker' });
    fireEvent.click(within(panel).getByRole('button', { name: /^Second colour/ }));
    fireEvent.click(within(panel).getByRole('button', { name: 'Stone' }));
    expect(within(panel).getByRole('button', { name: /^Second colour/ })).toHaveAccessibleName('Second colour: Stone');
    press('e');
    expect(within(panel).queryByRole('button', { name: /^Second colour/ })).toBeNull();
    expect(within(panel).queryByRole('button', { name: 'Stone' })).toBeNull();
    drag({ clientX: 100, clientY: 100 }, { clientX: 200, clientY: 120 });
    expect(lastStrokeStyle()).toBe('#e8dcc4');
    press('b');
    drag({ clientX: 100, clientY: 100 }, { clientX: 200, clientY: 120 });
    expect(lastStrokeStyle()).toBe('#1a1a1a');
  });

  it('erases to the colour the map was made in, as the map keeps it, and starts the second colour there', async () => {
    await showMap(mapWith({ drawnBackground: '#2b3a4c' }));
    await paintOn();
    press('e');
    drag({ clientX: 100, clientY: 100 }, { clientX: 200, clientY: 120 });
    expect(lastStrokeStyle()).toBe('#2b3a4c');
    press('b');
    expect(within(screen.getByRole('region', { name: 'Mapmaker' })).getByRole('button', { name: /^Second colour/ })).toHaveAccessibleName('Second colour: #2b3a4c');
  });

  it('keeps the second colour chosen when Mapmaker is opened again', async () => {
    await showMap();
    await paintOn();
    const panel = () => within(screen.getByRole('region', { name: 'Mapmaker' }));
    fireEvent.click(panel().getByRole('button', { name: /^Second colour/ }));
    fireEvent.click(panel().getByRole('button', { name: 'Stone' }));
    fireEvent.click(panel().getByRole('button', { name: 'Done painting' }));
    // The canvas is let go once the map's own picture is back, so the next open makes a new one.
    pictures[1].load();
    await pictures[1].decoded();
    await paintOn();
    expect(panel().getByRole('button', { name: /^Second colour/ })).toHaveAccessibleName('Second colour: Stone');
  });
});

describe('lines, rectangles and ellipses', () => {
  const callsOfPicture = (method: string) => callsOn(pictureCanvas()).filter((c) => c.method === method);
  const choose = (tool: string) => fireEvent.click(within(screen.getByRole('region', { name: 'Mapmaker' })).getByRole('button', { name: tool }));
  const last = (calls: Call[]) => calls[calls.length - 1];

  it('paint a line from the press to the lift, drawn on the overlay as it goes', async () => {
    await showMap();
    await paintOn();
    choose('Line');
    take(input());
    mouse.down(input(), { clientX: 100, clientY: 100 });
    mouse.move(input(), { clientX: 300, clientY: 180 }, 1);
    await nextFrame();
    expect(take(input()).some((c) => c.method === 'lineTo')).toBe(true);
    expect(callsOfPicture('stroke')).toEqual([]);
    mouse.up(input(), { clientX: 300, clientY: 180 });
    expect(last(callsOfPicture('moveTo'))?.args).toEqual([100, 100]);
    expect(last(callsOfPicture('lineTo'))?.args).toEqual([300, 180]);
  });

  it('hold a line to 15 degree steps with the toggle, or with Shift', async () => {
    await showMap();
    await paintOn();
    choose('Line');
    fireEvent.click(screen.getByRole('checkbox', { name: '15 degree steps' }));
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 110 });
    const [x, y] = last(callsOfPicture('lineTo'))!.args as [number, number];
    expect(x).toBeCloseTo(300.25, 1);
    expect(y).toBeCloseTo(100, 5);
    fireEvent.click(screen.getByRole('checkbox', { name: '15 degree steps' }));
    mouse.down(input(), { clientX: 100, clientY: 100 }, 0, { shiftKey: true });
    mouse.move(input(), { clientX: 200, clientY: 195 }, 1, { shiftKey: true });
    mouse.up(input(), { clientX: 200, clientY: 195 });
    const [x2, y2] = last(callsOfPicture('lineTo'))!.args as [number, number];
    expect(x2 - 100).toBeCloseTo(y2 - 100, 5);
  });

  it('put a rectangle\'s corners on the grid with Snap to grid, outlined in the colour', async () => {
    await showMap();
    await paintOn();
    choose('Rectangle');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Snap to grid' }));
    drag({ clientX: 52, clientY: 47 }, { clientX: 148, clientY: 104 });
    expect(last(callsOfPicture('rect'))?.args).toEqual([50, 50, 100, 50]);
    expect(callsOfPicture('stroke')).toHaveLength(1);
    expect(callsOfPicture('fill')).toHaveLength(0);
  });

  it('put them on the same squares with Snap to grid on a map of hexes', async () => {
    await showMap(mapWith({ gridType: 'hex-rows' }));
    await paintOn();
    choose('Rectangle');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Snap to grid' }));
    drag({ clientX: 52, clientY: 47 }, { clientX: 148, clientY: 104 });
    expect(last(callsOfPicture('rect'))?.args).toEqual([50, 50, 100, 50]);
  });

  it('fill an ellipse with the second colour inside an outline of the colour', async () => {
    await showMap();
    await paintOn();
    choose('Ellipse');
    fireEvent.click(screen.getByRole('radio', { name: 'Outline and fill' }));
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
    expect(last(callsOfPicture('ellipse'))?.args).toEqual([200, 150, 100, 50, 0, 0, Math.PI * 2]);
    expect(callsOfPicture('fill')).toHaveLength(1);
    expect(callsOfPicture('stroke')).toHaveLength(1);
  });

  it('paint nothing for a press that never moved, and choose themselves by L, R and O', async () => {
    await showMap();
    await paintOn();
    for (const [key, tool] of [['l', 'Line'], ['r', 'Rectangle'], ['o', 'Ellipse']]) {
      press(key);
      expect(screen.getByRole('button', { name: tool })).toHaveAttribute('aria-pressed', 'true');
      mouse.down(input(), { clientX: 120, clientY: 120 });
      mouse.up(input(), { clientX: 120, clientY: 120 });
    }
    expect(callsOfPicture('stroke')).toEqual([]);
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();
  });
});

describe('a room', () => {
  const callsOfPicture = (method: string) => callsOn(pictureCanvas()).filter((c) => c.method === method);
  const choose = (tool: string) => fireEvent.click(within(screen.getByRole('region', { name: 'Mapmaker' })).getByRole('button', { name: tool }));
  /** The walls Save sent, every call's in order. */
  const wallsAdded = () => h.addWalls.mock.calls.flatMap(([, , walls]) => walls as object[]);
  /** The four walls of the room 50,50 to 150,100, as Save adds them. */
  const fourWalls = [
    { x1: 50, y1: 50, x2: 150, y2: 50, type: 'wall' },
    { x1: 150, y1: 50, x2: 150, y2: 100, type: 'wall' },
    { x1: 150, y1: 100, x2: 50, y2: 100, type: 'wall' },
    { x1: 50, y1: 100, x2: 50, y2: 50, type: 'wall' },
  ];

  it('paints a floor on the grid\'s corners, outlined in the colour and filled with the second, and adds its four walls only once the painting is saved', async () => {
    await showMap();
    await paintOn();
    choose('Room');
    drag({ clientX: 62, clientY: 37 }, { clientX: 148, clientY: 104 });
    expect(callsOfPicture('rect')[callsOfPicture('rect').length - 1]?.args).toEqual([50, 50, 100, 50]);
    expect(callsOfPicture('fill')).toHaveLength(1);
    expect(callsOfPicture('stroke')).toHaveLength(1);
    expect(h.addWalls).not.toHaveBeenCalled();
    await pressSave();
    await waitFor(() => expect(wallsAdded()).toEqual(fourWalls));
    expect(h.addWalls).toHaveBeenCalledTimes(1);
    expect(h.addWalls).toHaveBeenCalledWith('campaign-1', 'map-a', fourWalls);
  });

  it('is chosen by M, and paints nothing with no width or no height', async () => {
    await showMap();
    await paintOn();
    press('m');
    expect(screen.getByRole('button', { name: 'Room' })).toHaveAttribute('aria-pressed', 'true');
    drag({ clientX: 52, clientY: 52 }, { clientX: 60, clientY: 300 });
    expect(callsOfPicture('rect')).toEqual([]);
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();
  });

  it('takes its walls back with its floor on Undo, and Redo puts them back', async () => {
    await showMap();
    await paintOn();
    choose('Room');
    drag({ clientX: 52, clientY: 52 }, { clientX: 148, clientY: 98 });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Undo' })); });
    await pressSave();
    await waitFor(() => expect(h.updateMap).toHaveBeenCalled());
    expect(h.addWalls).not.toHaveBeenCalled();

    drag({ clientX: 52, clientY: 52 }, { clientX: 148, clientY: 98 });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Undo' })); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Redo' })); });
    await pressSave();
    await waitFor(() => expect(wallsAdded()).toEqual(fourWalls));
  });

  it('adds a side two rooms share once, and no wall the map has already', async () => {
    const map = { ...(h.state.currentMap as CampaignMap), wallSegments: [{ id: 'w1', x1: 150, y1: 50, x2: 50, y2: 50, type: 'wall' as const }] };
    await showMap(map);
    await paintOn();
    choose('Room');
    drag({ clientX: 50, clientY: 50 }, { clientX: 150, clientY: 100 });
    drag({ clientX: 150, clientY: 50 }, { clientX: 250, clientY: 100 });
    await pressSave();
    await waitFor(() => expect(h.addWalls).toHaveBeenCalledTimes(1));
    expect(wallsAdded()).toHaveLength(6);
    const keys = wallsAdded().map((w) => JSON.stringify(w));
    expect(new Set(keys).size).toBe(6);
    expect(keys).not.toContain(JSON.stringify(fourWalls[0]));
  });

  it('says how many walls the map skipped and why, the picture saved', async () => {
    await showMap();
    await paintOn();
    choose('Room');
    drag({ clientX: 50, clientY: 50 }, { clientX: 150, clientY: 100 });
    h.addWalls.mockResolvedValueOnce({
      added: [{ id: 'wall-0', ...fourWalls[0] }],
      skipped: [1, 2, 3].map((index) => ({ index, reason: TOO_MANY_WALLS_MESSAGE })),
      total: MAP_LIMITS.maxWallSegments,
    });
    await pressSave();
    expect(await screen.findByText(`The picture was saved, but 3 of the 4 walls of your rooms were not added to the map: ${TOO_MANY_WALLS_MESSAGE}. Remove walls the map no longer needs, then draw them with the wall tool.`)).toBeInTheDocument();
    expect(h.addWalls).toHaveBeenCalledTimes(1);
    expect(h.updateMap).toHaveBeenCalled();
  });

  it('gives each different reason once when walls are skipped for more than one', async () => {
    await showMap();
    await paintOn();
    choose('Room');
    drag({ clientX: 50, clientY: 50 }, { clientX: 150, clientY: 100 });
    const outside = 'A wall reaches too far outside the map. Walls can extend up to 500 squares past its edges.';
    h.addWalls.mockResolvedValueOnce({
      added: [],
      skipped: [{ index: 0, reason: outside }, { index: 1, reason: outside }, { index: 2, reason: TOO_MANY_WALLS_MESSAGE }, { index: 3, reason: TOO_MANY_WALLS_MESSAGE }],
      total: MAP_LIMITS.maxWallSegments,
    });
    await pressSave();
    expect(await screen.findByText(`The picture was saved, but the 4 walls of your rooms were not added to the map: ${outside} ${TOO_MANY_WALLS_MESSAGE}. Remove walls the map no longer needs, then draw them with the wall tool.`)).toBeInTheDocument();
  });

  // The wall tool refuses a full map's walls too, so only a map with room
  // left is told to draw them.
  it('tells a map with room left to draw the skipped walls with the wall tool', async () => {
    await showMap();
    await paintOn();
    choose('Room');
    drag({ clientX: 50, clientY: 50 }, { clientX: 150, clientY: 100 });
    const outside = 'A wall reaches too far outside the map. Walls can extend up to 500 squares past its edges.';
    h.addWalls.mockResolvedValueOnce({
      added: [{ id: 'wall-0', ...fourWalls[0] }, { id: 'wall-1', ...fourWalls[1] }],
      skipped: [{ index: 2, reason: outside }, { index: 3, reason: outside }],
      total: 2,
    });
    await pressSave();
    expect(await screen.findByText(`The picture was saved, but 2 of the 4 walls of your rooms were not added to the map: ${outside} Draw them with the wall tool.`)).toBeInTheDocument();
  });

  it('says none of the walls were added when the request for them fails, the picture saved', async () => {
    await showMap();
    await paintOn();
    choose('Room');
    drag({ clientX: 50, clientY: 50 }, { clientX: 150, clientY: 100 });
    h.addWalls.mockRejectedValueOnce(Object.assign(new Error('404'), { response: { status: 404, data: { message: 'Map not found' } } }));
    await pressSave();
    expect(await screen.findByText('The picture was saved, but the 4 walls of your rooms were not added to the map: Map not found. Draw them with the wall tool.')).toBeInTheDocument();
    expect(h.updateMap).toHaveBeenCalled();
  });

  it('adds its walls where its floor is when the map is made larger before Save', async () => {
    await showMap();
    await paintOn();
    choose('Room');
    drag({ clientX: 50, clientY: 50 }, { clientX: 150, clientY: 100 });
    // Edit Map makes it 30 squares each way: the picture, and the floor on it, stretch with it.
    act(() => { h.set({ currentMap: { ...(h.state.currentMap as CampaignMap), width: 30, height: 30 } }); });
    await pressSave();
    const larger = fourWalls.map((w) => ({ ...w, x1: w.x1 * 1.5, y1: w.y1 * 1.5, x2: w.x2 * 1.5, y2: w.y2 * 1.5 }));
    await waitFor(() => expect(wallsAdded()).toEqual(larger));
  });

  it("adds its walls at the map's size as the save found it, when Edit Map on another device changes it while the picture uploads", async () => {
    // The room's top side is a wall the map has already.
    const map = mapWith({ wallSegments: [{ id: 'w1', x1: 150, y1: 50, x2: 50, y2: 50, type: 'wall' }] });
    await showMap(map);
    await paintOn();
    choose('Room');
    drag({ clientX: 50, clientY: 50 }, { clientX: 150, clientY: 100 });
    let finishUpload: () => void = () => undefined;
    h.replaceDrawnPicture.mockImplementationOnce((id: string) => new Promise((resolve) => {
      finishUpload = () => resolve({ message: 'Picture saved', asset: { id, type: 'MAP', scope: 'CAMPAIGN', campaignId: 'campaign-1', tags: [DRAWN_MAP_TAG] }, imageUrl: `/api/assets/maps/${id}?v=1` });
    }));
    await pressSave();
    await waitFor(() => expect(h.replaceDrawnPicture).toHaveBeenCalledTimes(1));
    // Meanwhile Edit Map on another device makes the map 30 squares each way,
    // and the server scales its walls with it; this page has not heard yet.
    const resized = { ...map, width: 30, height: 30, wallSegments: [{ id: 'w1', x1: 225, y1: 75, x2: 75, y2: 75, type: 'wall' }] };
    h.updateMap.mockImplementation((_campaignId: string, mapId: string, data: { imageUrl: string }) =>
      Promise.resolve({ ...resized, id: mapId, imageUrl: storedAs(data.imageUrl) }));
    await act(async () => { finishUpload(); });
    await waitFor(() => expect(h.addWalls).toHaveBeenCalledTimes(1));
    const larger = fourWalls.slice(1).map((w) => ({ ...w, x1: w.x1 * 1.5, y1: w.y1 * 1.5, x2: w.x2 * 1.5, y2: w.y2 * 1.5 }));
    expect(wallsAdded()).toEqual(larger);
  });

  it('holds a reload while its walls are added, and says it saved once they are', async () => {
    await showMap();
    await paintOn();
    choose('Room');
    drag({ clientX: 50, clientY: 50 }, { clientX: 150, clientY: 100 });
    let addFirst: () => void = () => undefined;
    h.addWalls.mockImplementationOnce((_c: string, _m: string, walls: object[]) => new Promise((resolve) => { addFirst = () => resolve({ added: walls, skipped: [], total: walls.length }); }));
    await pressSave();
    await waitFor(() => expect(h.addWalls).toHaveBeenCalledTimes(1));
    const reload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(reload);
    expect(reload.defaultPrevented).toBe(true);
    expect(screen.queryByText('Saved. Players on this map see the new picture.')).toBeNull();
    await act(async () => { addFirst(); });
    expect(await screen.findByText('Saved. Players on this map see the new picture.')).toBeInTheDocument();
    expect(wallsAdded()).toEqual(fourWalls);
  });
});

describe('a selection', () => {
  const callsOfPicture = (method: string) => callsOn(pictureCanvas()).filter((c) => c.method === method);
  const panel = () => within(screen.getByRole('region', { name: 'Mapmaker' }));
  const choose = (tool: string) => fireEvent.click(panel().getByRole('button', { name: tool }));
  /** Where a drawImage onto the picture put its pixels: x, y, width, height. */
  const drawnAt = () => callsOfPicture('drawImage').map((c) => c.args.slice(-4));
  const holes = () => callsOfPicture('fillRect').map((c) => c.args);

  /** Choose a second colour that is not the map's own, so a hole in the second colour would show. */
  const chooseStone = () => {
    fireEvent.click(panel().getByRole('button', { name: /^Second colour/ }));
    fireEvent.click(panel().getByRole('button', { name: 'Stone' }));
  };
  const lastFillStyle = () => pictureCanvas()?.getContext('2d')?.fillStyle;

  it('moves the pixels dragged inside it, putting them down where it is let go and leaving where they were in the map\'s own colour, as one change', async () => {
    await showMap(mapWith({ drawnBackground: '#2b3a4c' }));
    await paintOn();
    chooseStone();
    choose('Select');
    drag({ clientX: 100, clientY: 100 }, { clientX: 200, clientY: 150 });
    drag({ clientX: 150, clientY: 120 }, { clientX: 250, clientY: 220 });
    // Lifted, not yet put down: the picture is as it was.
    expect(drawnAt()).not.toContainEqual([200, 200, 100, 50]);
    press('Enter');
    await waitFor(() => expect(drawnAt()).toContainEqual([200, 200, 100, 50]));
    expect(holes()).toContainEqual([100, 100, 100, 50]);
    expect(lastFillStyle()).toBe('#2b3a4c');
    expect(screen.getByRole('button', { name: 'Undo' })).toBeEnabled();
  });

  it('counts pixels moved and not yet put down as paint not saved: Save and Undo are offered, and a reload asks', async () => {
    await showMap();
    await paintOn();
    choose('Select');
    drag({ clientX: 100, clientY: 100 }, { clientX: 200, clientY: 150 });
    expect(panel().getByRole('button', { name: 'Save' })).toBeDisabled();
    drag({ clientX: 150, clientY: 120 }, { clientX: 250, clientY: 220 });
    expect(panel().getByRole('button', { name: 'Save' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Undo' })).toBeEnabled();
    const reload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(reload);
    expect(reload.defaultPrevented).toBe(true);
    // Undo puts them back where they were: nothing to save.
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Undo' })); });
    expect(panel().getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('counts a paste not yet put down as paint not saved', async () => {
    await showMap();
    await paintOn();
    choose('Select');
    drag({ clientX: 100, clientY: 100 }, { clientX: 200, clientY: 150 });
    press('c', { ctrlKey: true });
    press('Escape');
    expect(panel().getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.click(panel().getByRole('button', { name: 'Paste' }));
    expect(panel().getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  it('puts moved pixels down at the picture\'s own scale when the map leaves the screen', async () => {
    await showMap();
    await paintOn();
    choose('Select');
    drag({ clientX: 100, clientY: 100 }, { clientX: 200, clientY: 150 });
    // 30 squares each way: the picture, 1,000 pixels, now covers 1,500 map pixels.
    act(() => { h.set({ currentMap: { ...(h.state.currentMap as CampaignMap), width: 30, height: 30 } }); });
    drag({ clientX: 150, clientY: 120 }, { clientX: 250, clientY: 220 });
    act(() => { h.set({ currentMap: mapWith({ id: 'map-b', name: 'Map B' }) }); });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Your painting was not saved' })).toBeInTheDocument());
    expect(drawnAt()).toContainEqual([133, 133, 67, 34]);
  });

  it('puts moved pixels down when the map leaves the screen, so they are kept with the painting', async () => {
    await showMap();
    await paintOn();
    choose('Select');
    drag({ clientX: 100, clientY: 100 }, { clientX: 200, clientY: 150 });
    drag({ clientX: 150, clientY: 120 }, { clientX: 250, clientY: 220 });
    act(() => { h.set({ currentMap: mapWith({ id: 'map-b', name: 'Map B' }) }); });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Your painting was not saved' })).toBeInTheDocument());
    expect(drawnAt()).toContainEqual([200, 200, 100, 50]);
  });

  it('puts a box a finger was moving back where it was when a second finger lands, and moves it no further', async () => {
    await showMap();
    await paintOn();
    choose('Select');
    drag({ clientX: 100, clientY: 100 }, { clientX: 200, clientY: 150 });
    const first = contact('touch', 1);
    const second = contact('touch', 2, false);
    first.down(input(), { clientX: 150, clientY: 120 });
    first.move(input(), { clientX: 200, clientY: 170 });
    first.move(input(), { clientX: 250, clientY: 220 });
    second.down(input(), { clientX: 400, clientY: 400 });
    second.up(input(), { clientX: 400, clientY: 400 });
    first.up(input(), { clientX: 250, clientY: 220 });
    // A mouse passing over with no button down moves nothing.
    mouse.move(input(), { clientX: 500, clientY: 500 });
    press('Enter');
    await nextFrame();
    expect(holes()).not.toContainEqual([100, 100, 100, 50]);
    expect(panel().getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  /** Every canvas a context is asked of while `run` runs, to see which were let go of (width 0). */
  async function canvasesMadeDuring(run: () => Promise<void>): Promise<HTMLCanvasElement[]> {
    const made: HTMLCanvasElement[] = [];
    const making = HTMLCanvasElement.prototype.getContext;
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      writable: true,
      value(this: HTMLCanvasElement, ...args: Parameters<HTMLCanvasElement['getContext']>) {
        if (!made.includes(this)) made.push(this);
        return making.apply(this, args);
      },
    });
    try {
      await run();
    } finally {
      Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', { configurable: true, writable: true, value: making });
    }
    return made;
  }

  it('lets go of the pixels it lifted once they are put down', async () => {
    let lifted: HTMLCanvasElement | undefined;
    await canvasesMadeDuring(async () => {
      await showMap();
      await paintOn();
      choose('Select');
      drag({ clientX: 100, clientY: 100 }, { clientX: 200, clientY: 150 });
      const before = await canvasesMadeDuring(async () => { drag({ clientX: 150, clientY: 120 }, { clientX: 250, clientY: 220 }); });
      lifted = before.find((c) => c.width === 100 && c.height === 50);
    });
    expect(lifted).toBeDefined();
    press('Enter');
    await waitFor(() => expect(drawnAt()).toContainEqual([200, 200, 100, 50]));
    expect(lifted?.width).toBe(0);
  });

  it('lets go of the pixels it lifted when they are deleted, or the painting is discarded', async () => {
    await showMap();
    await paintOn();
    choose('Select');
    drag({ clientX: 100, clientY: 100 }, { clientX: 200, clientY: 150 });
    let made = await canvasesMadeDuring(async () => { drag({ clientX: 150, clientY: 120 }, { clientX: 250, clientY: 220 }); });
    const deleted = made.find((c) => c.width === 100 && c.height === 50);
    press('Delete');
    await waitFor(() => expect(holes()).toContainEqual([100, 100, 100, 50]));
    expect(deleted?.width).toBe(0);

    drag({ clientX: 400, clientY: 400 }, { clientX: 500, clientY: 450 });
    made = await canvasesMadeDuring(async () => { drag({ clientX: 450, clientY: 420 }, { clientX: 550, clientY: 520 }); });
    const discarded = made.find((c) => c.width === 100 && c.height === 50);
    act(() => { leavePageWith(vi.fn()); });
    const asked = await screen.findByRole('dialog', { name: 'Save your painting?' });
    await act(async () => { fireEvent.click(within(asked).getByRole('button', { name: 'Discard my painting' })); });
    expect(discarded?.width).toBe(0);
  });

  it('keeps pixels it lifted that were copied, for Paste, and lets go of a copy another replaces', async () => {
    await showMap();
    await paintOn();
    choose('Select');
    drag({ clientX: 100, clientY: 100 }, { clientX: 200, clientY: 150 });
    const made = await canvasesMadeDuring(async () => { drag({ clientX: 150, clientY: 120 }, { clientX: 250, clientY: 220 }); });
    const lifted = made.find((c) => c.width === 100 && c.height === 50);
    press('c', { ctrlKey: true });
    press('Enter');
    await waitFor(() => expect(drawnAt()).toContainEqual([200, 200, 100, 50]));
    expect(lifted?.width).toBe(100);
    // Another copy takes its place: the first is let go of.
    drag({ clientX: 400, clientY: 400 }, { clientX: 450, clientY: 450 });
    press('c', { ctrlKey: true });
    expect(lifted?.width).toBe(0);
  });

  it('resizes by a corner, the corner across from it staying', async () => {
    await showMap();
    await paintOn();
    choose('Select');
    drag({ clientX: 100, clientY: 100 }, { clientX: 200, clientY: 150 });
    drag({ clientX: 200, clientY: 150 }, { clientX: 300, clientY: 250 });
    press('Enter');
    await waitFor(() => expect(drawnAt()).toContainEqual([100, 100, 200, 150]));
  });

  it('paints the box over in the map\'s own colour on Delete, and offers Copy, Cut and Delete only with a box', async () => {
    await showMap(mapWith({ drawnBackground: '#2b3a4c' }));
    await paintOn();
    chooseStone();
    choose('Select');
    expect(panel().getByRole('button', { name: 'Delete' })).toBeDisabled();
    expect(panel().getByRole('button', { name: 'Paste' })).toBeDisabled();
    drag({ clientX: 100, clientY: 100 }, { clientX: 200, clientY: 150 });
    expect(panel().getByRole('button', { name: 'Copy' })).toBeEnabled();
    press('Delete');
    await waitFor(() => expect(holes()).toContainEqual([100, 100, 100, 50]));
    expect(lastFillStyle()).toBe('#2b3a4c');
    expect(panel().getByRole('button', { name: 'Delete' })).toBeDisabled();
  });

  it('pastes a copy a square right and down, lifted, put down by a click outside it', async () => {
    await showMap();
    await paintOn();
    choose('Select');
    drag({ clientX: 100, clientY: 100 }, { clientX: 200, clientY: 150 });
    press('c', { ctrlKey: true });
    expect(panel().getByRole('button', { name: 'Paste' })).toBeEnabled();
    fireEvent.click(panel().getByRole('button', { name: 'Paste' }));
    mouse.down(input(), { clientX: 700, clientY: 700 });
    mouse.up(input(), { clientX: 700, clientY: 700 });
    await waitFor(() => expect(drawnAt()).toContainEqual([150, 150, 100, 50]));
    // A paste leaves no hole where it was copied from.
    expect(holes()).not.toContainEqual([100, 100, 100, 50]);
  });

  it('puts the pixels back where they were on Undo while they are moving, and undoes nothing else', async () => {
    await showMap();
    await paintOn();
    choose('Brush');
    drag({ clientX: 400, clientY: 400 }, { clientX: 450, clientY: 450 });
    choose('Select');
    drag({ clientX: 100, clientY: 100 }, { clientX: 200, clientY: 150 });
    drag({ clientX: 150, clientY: 120 }, { clientX: 250, clientY: 220 });
    const undoneBefore = callsOfPicture('putImageData').length;
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Undo' })); });
    press('Enter');
    expect(drawnAt()).not.toContainEqual([200, 200, 100, 50]);
    expect(callsOfPicture('putImageData')).toHaveLength(undoneBefore);
  });

  it('is chosen by S, Ctrl+A selects the whole picture, and another tool puts a moved selection down', async () => {
    await showMap();
    await paintOn();
    press('s');
    expect(screen.getByRole('button', { name: 'Select' })).toHaveAttribute('aria-pressed', 'true');
    choose('Brush');
    press('a', { ctrlKey: true });
    expect(screen.getByRole('button', { name: 'Select' })).toHaveAttribute('aria-pressed', 'true');
    expect(panel().getByRole('button', { name: 'Copy' })).toBeEnabled();
    drag({ clientX: 500, clientY: 500 }, { clientX: 520, clientY: 510 });
    choose('Brush');
    await waitFor(() => expect(drawnAt()).toContainEqual([20, 10, 1000, 1000]));
  });
});

describe('a stamp', () => {
  const callsOfPicture = (method: string) => callsOn(pictureCanvas()).filter((c) => c.method === method);
  const panel = () => within(screen.getByRole('region', { name: 'Mapmaker' }));

  it('paints the stamp chosen into the square clicked, turned as chosen, as one change', async () => {
    await showMap();
    await paintOn();
    fireEvent.click(panel().getByRole('button', { name: 'Stamp' }));
    fireEvent.click(panel().getByRole('button', { name: 'Chest' }));
    expect(panel().getByRole('button', { name: 'Chest' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(panel().getByRole('button', { name: 'Turn: 0°' }));
    expect(panel().getByRole('button', { name: 'Turn: 90°' })).toBeInTheDocument();
    mouse.down(input(), { clientX: 130, clientY: 260 });
    mouse.up(input(), { clientX: 130, clientY: 260 });
    expect(callsOfPicture('translate')!.slice(-1)[0]?.args).toEqual([125, 275]);
    expect(callsOfPicture('rotate')!.slice(-1)[0]?.args).toEqual([Math.PI / 2]);
    expect(callsOfPicture('rect')!.slice(-1)[0]?.args).toEqual([-15, -10, 30, 20]);
    expect(screen.getByRole('button', { name: 'Undo' })).toBeEnabled();
  });

  it('puts a door on the grid line nearest the click, and anywhere with Snap to grid off, the door shown as chosen', async () => {
    await showMap();
    await paintOn();
    fireEvent.click(panel().getByRole('button', { name: 'Stamp' }));
    expect(panel().getByRole('button', { name: 'Door' })).toHaveAttribute('aria-pressed', 'true');
    expect(panel().getByRole('button', { name: 'Door' }).className).toContain('aria-pressed:bg-amber-400/30');
    mouse.down(input(), { clientX: 130, clientY: 260 });
    mouse.up(input(), { clientX: 130, clientY: 260 });
    expect(callsOfPicture('translate')!.slice(-1)[0]?.args).toEqual([125, 250]);
    fireEvent.click(panel().getByRole('checkbox', { name: 'Snap to grid' }));
    mouse.down(input(), { clientX: 130, clientY: 260 });
    mouse.up(input(), { clientX: 130, clientY: 260 });
    expect(callsOfPicture('translate')!.slice(-1)[0]?.args).toEqual([130, 260]);
  });

  it('has a Size in place of the Width, a stamp two squares across sitting on a corner, and no Width for the fill', async () => {
    await showMap();
    await paintOn();
    fireEvent.click(panel().getByRole('button', { name: 'Stamp' }));
    expect(panel().queryByRole('slider', { name: 'Width' })).toBeNull();
    expect(panel().getByText('1 square')).toBeInTheDocument();
    fireEvent.click(panel().getByRole('button', { name: 'Chest' }));
    fireEvent.change(panel().getByRole('slider', { name: 'Size' }), { target: { value: '2' } });
    expect(panel().getByText('2 squares')).toBeInTheDocument();
    mouse.down(input(), { clientX: 130, clientY: 260 });
    mouse.up(input(), { clientX: 130, clientY: 260 });
    expect(callsOfPicture('translate')!.slice(-1)[0]?.args).toEqual([150, 250]);
    expect(callsOfPicture('rect')!.slice(-1)[0]?.args).toEqual([-30, -20, 60, 40]);
    fireEvent.click(panel().getByRole('button', { name: 'Fill' }));
    expect(panel().queryByRole('slider', { name: 'Width' })).toBeNull();
    expect(panel().queryByRole('slider', { name: 'Size' })).toBeNull();
  });

  /** Where the overlay last placed a stamp, the middle it was turned about. */
  const previewAt = () => take(input()).filter((c) => c.method === 'translate').map((c) => c.args);

  it('shows a see-through stamp where a click would put it, following the pointer, and none once it leaves the map', async () => {
    await showMap();
    await paintOn();
    fireEvent.click(panel().getByRole('button', { name: 'Stamp' }));
    fireEvent.click(panel().getByRole('button', { name: 'Chest' }));
    take(input());

    mouse.move(input(), { clientX: 130, clientY: 260 });
    await nextFrame();
    expect(previewAt()).toContainEqual([125, 275]);
    mouse.move(input(), { clientX: 330, clientY: 260 });
    await nextFrame();
    expect(previewAt()).toContainEqual([325, 275]);
    expect(callsOfPicture('translate')).toEqual([]);

    mouse.leave(input());
    await nextFrame();
    expect(previewAt()).toEqual([]);
  });

  it('on a touch screen, shows the stamp under a sliding finger and paints it only where the finger lifts', async () => {
    await showMap();
    await paintOn();
    fireEvent.click(panel().getByRole('button', { name: 'Stamp' }));
    fireEvent.click(panel().getByRole('button', { name: 'Chest' }));
    take(input());
    const finger = contact('touch', 1);

    finger.down(input(), { clientX: 130, clientY: 260 });
    finger.move(input(), { clientX: 200, clientY: 260 });
    finger.move(input(), { clientX: 330, clientY: 260 });
    await nextFrame();
    expect(previewAt()).toContainEqual([325, 275]);
    expect(callsOfPicture('translate')).toEqual([]);

    finger.up(input(), { clientX: 330, clientY: 260 });
    finger.leave(input());
    expect(callsOfPicture('translate').map((c) => c.args)).toEqual([[325, 275]]);
  });

  it('on a touch screen, shows the stamp where a finger is held before it lifts, and paints it there once as it lifts', async () => {
    await showMap();
    await paintOn();
    fireEvent.click(panel().getByRole('button', { name: 'Stamp' }));
    fireEvent.click(panel().getByRole('button', { name: 'Chest' }));
    take(input());
    const finger = contact('touch', 1);

    finger.down(input(), { clientX: 130, clientY: 260 });
    await nextFrame();
    expect(previewAt()).toContainEqual([125, 275]);
    expect(callsOfPicture('translate')).toEqual([]);

    finger.up(input(), { clientX: 130, clientY: 260 });
    expect(callsOfPicture('translate').map((c) => c.args)).toEqual([[125, 275]]);
    take(input());
    await nextFrame();
    expect(previewAt()).toEqual([]);
  });

  it('on a touch screen, takes away the stamp a finger is holding when a second finger lands, and paints nothing', async () => {
    await showMap();
    await paintOn();
    fireEvent.click(panel().getByRole('button', { name: 'Stamp' }));
    fireEvent.click(panel().getByRole('button', { name: 'Chest' }));
    take(input());
    const first = contact('touch', 1);
    const second = contact('touch', 2, false);

    first.down(input(), { clientX: 130, clientY: 260 });
    await nextFrame();
    expect(previewAt()).toContainEqual([125, 275]);
    second.down(input(), { clientX: 400, clientY: 400 });
    take(input());
    await nextFrame();
    expect(previewAt()).toEqual([]);
    second.up(input(), { clientX: 400, clientY: 400 });
    first.up(input(), { clientX: 130, clientY: 260 });
    expect(callsOfPicture('translate')).toEqual([]);
  });

  it('leaves a curve a finger was bending straight and waiting when a second finger lands', async () => {
    await showMap();
    await paintOn();
    fireEvent.click(panel().getByRole('button', { name: 'Curve' }));
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 100 });
    const first = contact('touch', 1);
    const second = contact('touch', 2, false);
    first.down(input(), { clientX: 200, clientY: 100 });
    first.move(input(), { clientX: 200, clientY: 150 });
    first.move(input(), { clientX: 200, clientY: 200 });
    second.down(input(), { clientX: 400, clientY: 400 });
    second.up(input(), { clientX: 400, clientY: 400 });
    first.up(input(), { clientX: 200, clientY: 200 });
    // A mouse passing over with no button down bends nothing.
    mouse.move(input(), { clientX: 200, clientY: 300 });
    press('Enter');
    await nextFrame();
    expect(callsOfPicture('quadraticCurveTo').map((c) => c.args.slice(0, 2))).toEqual([[100, 100]]);
  });

  it('on a touch screen, paints nothing when a second finger lands before the first lifts', async () => {
    await showMap();
    await paintOn();
    fireEvent.click(panel().getByRole('button', { name: 'Stamp' }));
    const first = contact('touch', 1);
    const second = contact('touch', 2, false);

    first.down(input(), { clientX: 130, clientY: 260 });
    first.move(input(), { clientX: 200, clientY: 260 });
    second.down(input(), { clientX: 400, clientY: 400 });
    first.up(input(), { clientX: 200, clientY: 260 });
    second.up(input(), { clientX: 400, clientY: 400 });

    expect(callsOfPicture('translate')).toEqual([]);
  });

  it('on a touch screen, paints a stamp where a tap lands', async () => {
    await showMap();
    await paintOn();
    fireEvent.click(panel().getByRole('button', { name: 'Stamp' }));
    fireEvent.click(panel().getByRole('button', { name: 'Chest' }));
    const finger = contact('touch', 1);
    finger.down(input(), { clientX: 130, clientY: 260 });
    finger.up(input(), { clientX: 130, clientY: 260 });
    finger.leave(input());
    expect(callsOfPicture('translate').map((c) => c.args)).toEqual([[125, 275]]);
  });

  it('is chosen by P', async () => {
    await showMap();
    await paintOn();
    press('p');
    expect(screen.getByRole('button', { name: 'Stamp' })).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('polygons and curves', () => {
  const callsOfPicture = (method: string) => callsOn(pictureCanvas()).filter((c) => c.method === method);
  const choose = (tool: string) => fireEvent.click(within(screen.getByRole('region', { name: 'Mapmaker' })).getByRole('button', { name: tool }));
  const click = (x: number, y: number) => {
    mouse.down(input(), { clientX: x, clientY: y });
    mouse.up(input(), { clientX: x, clientY: y });
  };
  const corners = () => callsOfPicture('moveTo').concat(callsOfPicture('lineTo')).map((c) => c.args);

  it('closes a polygon on a click on its first corner, filled inside its outline, as one change', async () => {
    await showMap();
    await paintOn();
    choose('Polygon');
    fireEvent.click(screen.getByRole('radio', { name: 'Outline and fill' }));
    click(100, 100);
    click(200, 100);
    click(150, 200);
    expect(callsOfPicture('fill')).toHaveLength(0);
    click(103, 102);
    expect(corners()).toEqual(expect.arrayContaining([[100, 100], [200, 100], [150, 200]]));
    expect(callsOfPicture('closePath')).toHaveLength(1);
    expect(callsOfPicture('fill')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Undo' })).toBeEnabled();
  });

  it('closes a polygon on Enter, Backspace taking its last corner back, and lets go of one under three corners', async () => {
    await showMap();
    await paintOn();
    press('g');
    click(100, 100);
    click(200, 100);
    click(500, 500);
    press('Backspace');
    click(150, 200);
    press('Enter');
    expect(corners()).not.toContainEqual([500, 500]);
    expect(corners()).toEqual(expect.arrayContaining([[100, 100], [200, 100], [150, 200]]));
    const before = callsOfPicture('closePath').length;
    click(300, 300);
    click(400, 300);
    press('Enter');
    expect(callsOfPicture('closePath')).toHaveLength(before);
  });

  it('bends a curve by a second drag, painting it when that drag ends', async () => {
    await showMap();
    await paintOn();
    press('c');
    expect(screen.getByRole('button', { name: 'Curve' })).toHaveAttribute('aria-pressed', 'true');
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 100 });
    expect(callsOfPicture('quadraticCurveTo')).toHaveLength(0);
    drag({ clientX: 200, clientY: 110 }, { clientX: 200, clientY: 200 });
    expect(callsOfPicture('quadraticCurveTo')[0]?.args).toEqual([200, 200, 300, 100]);
  });

  it('paints a curve not bent, straight, on Enter', async () => {
    await showMap();
    await paintOn();
    choose('Curve');
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 100 });
    press('Enter');
    expect(callsOfPicture('quadraticCurveTo')[0]?.args).toEqual([200, 100, 300, 100]);
  });

  const done = () => fireEvent.click(screen.getByRole('button', { name: 'Done painting' }));

  it('closes a polygon of three corners or more, and paints a curve not bent, when Done puts Mapmaker away, as Enter does', async () => {
    await showMap();
    await paintOn();
    choose('Polygon');
    click(100, 100);
    click(200, 100);
    click(150, 200);
    done();
    expect(corners()).toEqual(expect.arrayContaining([[100, 100], [200, 100], [150, 200]]));
    expect(callsOfPicture('closePath')).toHaveLength(1);

    await paintOn();
    choose('Curve');
    drag({ clientX: 100, clientY: 300 }, { clientX: 300, clientY: 300 });
    done();
    expect(callsOfPicture('quadraticCurveTo')[0]?.args).toEqual([200, 300, 300, 300]);
  });

  it('keeps a polygon of fewer than three corners when Done puts Mapmaker away, unseen and leaving Esc alone, to go on with when it is opened again', async () => {
    await showMap();
    await paintOn();
    choose('Polygon');
    click(130, 370);
    click(270, 370);
    take(input());
    done();
    await nextFrame();
    expect(take(input()).filter((c) => c.method === 'lineTo').map((c) => c.args)).not.toContainEqual([270, 370]);
    expect(callsOfPicture('closePath')).toHaveLength(0);
    // Nothing painted: Mapmaker lets go of its picture once the map's own is back.
    pictures[1].load();
    await pictures[1].decoded();
    expect(pictureCanvas()).toBeUndefined();
    press('Escape');

    await paintOn();
    click(200, 450);
    press('Enter');
    expect(corners()).toEqual(expect.arrayContaining([[130, 370], [270, 370], [200, 450]]));
    expect(callsOfPicture('closePath')).toHaveLength(1);
  });

  it('lets go of a polygon Done kept once another map is shown', async () => {
    const first = mapWith();
    await showMap(first);
    await paintOn();
    choose('Polygon');
    click(130, 370);
    click(270, 370);
    done();
    act(() => { h.set({ currentMap: mapWith({ id: 'map-b', name: 'Map B' }) }); });
    act(() => { h.set({ currentMap: first }); });
    pictures[pictures.length - 1].load();
    await pictures[pictures.length - 1].decoded();

    await paintOn();
    click(200, 450);
    press('Enter');
    expect(callsOfPicture('closePath')).toHaveLength(0);
  });
});

describe('textures', () => {
  const callsOfPicture = (method: string) => callsOn(pictureCanvas()).filter((c) => c.method === method);
  const panel = () => within(screen.getByRole('region', { name: 'Mapmaker' }));
  const choose = (tool: string) => fireEvent.click(panel().getByRole('button', { name: tool }));
  const texture = (name: string) => fireEvent.change(panel().getByRole('combobox', { name: 'Texture' }), { target: { value: name } });
  /** The texture's tile: a canvas a square of the grid across. */
  const tile = () => [...recorded.keys()].find((c) => c.width === 50 && c.height === 50);

  it("fills a rectangle with a texture's pattern, repeating from the picture's corner, its outline the colour", async () => {
    await showMap();
    await paintOn();
    choose('Rectangle');
    fireEvent.click(screen.getByRole('radio', { name: 'Outline and fill' }));
    texture('bricks');
    drag({ clientX: 100, clientY: 100 }, { clientX: 200, clientY: 200 });
    expect(callsOfPicture('createPattern')).toHaveLength(1);
    expect(callsOfPicture('createPattern')[0].args[1]).toBe('repeat');
    expect(callsOn(tile()).some((c) => c.method === 'fillRect')).toBe(true);
    expect(callsOfPicture('fill')).toHaveLength(1);
    expect(callsOfPicture('stroke')).toHaveLength(1);
  });

  it('paints a brush stroke in a texture, and never the eraser, nor a line', async () => {
    await showMap();
    await paintOn();
    choose('Brush');
    texture('grass');
    drag({ clientX: 100, clientY: 100 }, { clientX: 200, clientY: 120 });
    expect(callsOfPicture('createPattern')).toHaveLength(1);
    press('e');
    expect(panel().queryByRole('combobox', { name: 'Texture' })).toBeNull();
    drag({ clientX: 100, clientY: 300 }, { clientX: 200, clientY: 320 });
    press('l');
    drag({ clientX: 100, clientY: 500 }, { clientX: 200, clientY: 520 });
    expect(callsOfPicture('createPattern')).toHaveLength(1);
  });

  it("fills an area with a texture's pixels, read from its tile", async () => {
    await showMap();
    await paintOn();
    choose('Fill');
    texture('tiles');
    mouse.down(input(), { clientX: 300, clientY: 300 });
    mouse.up(input(), { clientX: 300, clientY: 300 });
    expect(callsOn(tile()).some((c) => c.method === 'getImageData')).toBe(true);
  });
});

describe('the fill bucket', () => {
  const choose = (tool: string) => fireEvent.click(within(screen.getByRole('region', { name: 'Mapmaker' })).getByRole('button', { name: tool }));

  it('fills the area clicked with the colour, a tile at a time, never reading the whole picture, and undo keeps it', async () => {
    await showMap();
    await paintOn();
    choose('Fill');
    expect(screen.getByRole('slider', { name: 'Tolerance' })).toHaveValue('10');
    const canvas = pictureCanvas();
    take(canvas!);
    mouse.down(input(), { clientX: 300, clientY: 300 });
    mouse.up(input(), { clientX: 300, clientY: 300 });
    const calls = take(canvas!);
    // The stand-in picture is one empty colour throughout, so every tile of the 1,000 px picture is filled:
    // each read off the picture once, and written back.
    const tiles = [0, 256, 512, 768].flatMap((y) => [0, 256, 512, 768].map((x) => [x, y])).sort();
    const reads = calls.filter((c) => c.method === 'getImageData').map((c) => c.args as number[]);
    expect(reads.map(([x, y]) => [x, y]).sort()).toEqual(tiles);
    expect(reads.every(([, , w, h]) => w <= 256 && h <= 256)).toBe(true);
    const puts = calls.filter((c) => c.method === 'putImageData');
    expect(puts.map((c) => c.args.slice(1)).sort()).toEqual(tiles);
    const filled = puts[0].args[0] as ImageData;
    expect([...filled.data.subarray(0, 4)]).toEqual([26, 26, 26, 255]);
    expect(screen.getByRole('button', { name: 'Undo' })).toBeEnabled();
  });

  it('says so when the device cannot read the picture to fill it, and changes nothing', async () => {
    await showMap();
    await paintOn();
    choose('Fill');
    const canvas = pictureCanvas();
    // The picture refuses to be read.
    Object.assign(canvas!.getContext('2d')!, { getImageData: () => { throw new RangeError('out of memory'); } });
    take(canvas!);
    mouse.down(input(), { clientX: 300, clientY: 300 });
    mouse.up(input(), { clientX: 300, clientY: 300 });
    expect(await screen.findByText('This device could not fill an area that large.')).toBeInTheDocument();
    expect(take(canvas!).filter((c) => c.method === 'putImageData')).toEqual([]);
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();
  });

  it('pans for a finger\'s drag, and fills on a tap', async () => {
    await showMap();
    await paintOn();
    press('f');
    expect(screen.getByRole('button', { name: 'Fill' })).toHaveAttribute('aria-pressed', 'true');
    const canvas = pictureCanvas();
    take(canvas!);
    const finger = contact('touch', 4);
    finger.down(input(), { clientX: 300, clientY: 300 });
    finger.move(input(), { clientX: 360, clientY: 340 });
    finger.up(input(), { clientX: 360, clientY: 340 });
    expect(take(canvas!).some((c) => c.method === 'getImageData')).toBe(false);
    finger.down(input(), { clientX: 300, clientY: 300 });
    finger.up(input(), { clientX: 300, clientY: 300 });
    expect(take(canvas!).some((c) => c.method === 'putImageData')).toBe(true);
  });
});

describe('text and the eyedropper', () => {
  const panel = () => screen.getByRole('region', { name: 'Mapmaker' });

  it('paint a line of text where it is tapped, in the colour, once Enter is pressed', async () => {
    await showMap();
    await paintOn();
    press('t');
    expect(within(panel()).getByRole('button', { name: 'Text' })).toHaveAttribute('aria-pressed', 'true');
    const finger = contact('touch', 5);
    finger.down(input(), { clientX: 200, clientY: 300 });
    finger.up(input(), { clientX: 200, clientY: 300 });
    const box = screen.getByRole('textbox', { name: 'Text to paint' });
    fireEvent.change(box, { target: { value: 'Crypt' } });
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }); });
    await waitFor(() => expect(callsOn(pictureCanvas()).find((c) => c.method === 'fillText')?.args).toEqual(['Crypt', 200, 300]));
    const ctx = pictureCanvas()?.getContext('2d');
    expect(ctx?.font).toContain('24px');
    expect(ctx?.fillStyle).toBe('#1a1a1a');
    expect(screen.queryByRole('textbox', { name: 'Text to paint' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Undo' })).toBeEnabled();
  });

  it('paint no text when Esc closes its box, or it is left empty', async () => {
    await showMap();
    await paintOn();
    press('t');
    mouse.down(input(), { clientX: 200, clientY: 300 });
    mouse.up(input(), { clientX: 200, clientY: 300 });
    const box = screen.getByRole('textbox', { name: 'Text to paint' });
    fireEvent.change(box, { target: { value: 'Never' } });
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(screen.queryByRole('textbox', { name: 'Text to paint' })).toBeNull();
    mouse.down(input(), { clientX: 200, clientY: 300 });
    mouse.up(input(), { clientX: 200, clientY: 300 });
    await act(async () => { fireEvent.keyDown(screen.getByRole('textbox', { name: 'Text to paint' }), { key: 'Enter' }); });
    expect(callsOn(pictureCanvas()).some((c) => c.method === 'fillText')).toBe(false);
  });

  it('take the colour of the pixel tapped, reading that pixel alone, and go back to the tool before', async () => {
    await showMap();
    await paintOn();
    press('r');
    press('i');
    expect(within(panel()).getByRole('button', { name: 'Eyedropper' })).toHaveAttribute('aria-pressed', 'true');
    const canvas = pictureCanvas()!;
    const read: unknown[][] = [];
    Object.assign(canvas.getContext('2d')!, { getImageData: (...args: unknown[]) => {
      read.push(args);
      return { data: new Uint8ClampedArray([74, 52, 35, 255]) };
    } });
    mouse.down(input(), { clientX: 410, clientY: 220 });
    mouse.up(input(), { clientX: 410, clientY: 220 });
    expect(read).toEqual([[410, 220, 1, 1]]);
    expect(within(panel()).getByRole('button', { name: /^Colour:/ })).toHaveAccessibleName('Colour: Dark wood');
    expect(within(panel()).getByRole('button', { name: 'Rectangle' })).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('a picture changed elsewhere', () => {
  const changePictureTo = (imageUrl: string) => {
    act(() => { h.set({ currentMap: { ...(h.state.currentMap as CampaignMap), imageUrl } }); });
  };
  const question = () => screen.queryByRole('dialog', { name: 'This map\'s picture changed' });

  it('with paint not saved, shows the new picture and asks; Discard lets the paint go', async () => {
    await showMap();
    await paintOn();
    const canvas = pictureCanvas();
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
    // Edit Map gives the map an uploaded picture.
    h.getAsset.mockImplementation((id: string) => Promise.resolve(id === 'uploaded-1' ? drawnAsset(['dungeon']) : drawnAsset()));
    changePictureTo('/api/assets/maps/uploaded-1');
    await act(async () => { await Promise.resolve(); });
    expect(question()).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mapmaker' })).toHaveAttribute('aria-pressed', 'false');
    // The page loads the new picture, and draws it, not the paint.
    const fresh = pictures[pictures.length - 1];
    expect(fresh.src).toBe('/api/assets/maps/uploaded-1');
    fresh.load();
    take(terrain());
    await nextFrame();
    const drawn = take(terrain()).filter((c) => c.method === 'drawImage').map((c) => c.args[0]);
    expect(drawn).toContain(fresh);
    expect(drawn).not.toContain(canvas);
    fireEvent.click(within(question()!).getByRole('button', { name: 'Discard my painting' }));
    await waitFor(() => expect(question()).toBeNull());
    expect(usePaintStore.getState()).toMatchObject({ mapId: null, unsaved: false });
    expect(canvas?.width).toBe(0);
  });

  it('Save my painting over it saves, and deletes no uploaded picture', async () => {
    await showMap();
    await paintOn();
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
    h.getAsset.mockImplementation((id: string) => Promise.resolve(id === 'uploaded-2' ? drawnAsset(['dungeon']) : drawnAsset()));
    changePictureTo('/api/assets/maps/uploaded-2');
    await act(async () => { await Promise.resolve(); });
    await act(async () => { fireEvent.click(within(question()!).getByRole('button', { name: 'Save my painting over it' })); });
    await waitFor(() => expect(h.updateMap).toHaveBeenCalledWith('campaign-1', 'map-a', { imageUrl: 'saved-1', imageCellSize: null }));
    expect(h.deleteAsset).not.toHaveBeenCalled();
    expect(usePaintStore.getState().unsaved).toBe(false);
  });

  it('Not now keeps the paint, and Paint, still offered, asks again', async () => {
    await showMap();
    await paintOn();
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
    h.getAsset.mockImplementation((id: string) => Promise.resolve(id === 'uploaded-3' ? drawnAsset(['dungeon']) : drawnAsset()));
    changePictureTo('/api/assets/maps/uploaded-3');
    await act(async () => { await Promise.resolve(); });
    fireEvent.click(within(question()!).getByRole('button', { name: 'Not now' }));
    await waitFor(() => expect(question()).toBeNull());
    expect(usePaintStore.getState().unsaved).toBe(true);
    fireEvent.click(await screen.findByRole('button', { name: 'Mapmaker' }));
    expect(question()).toBeInTheDocument();
  });

  it('with nothing to save, simply gives way to the new picture', async () => {
    await showMap();
    await paintOn();
    const canvas = pictureCanvas();
    changePictureTo('/api/assets/maps/other-drawn');
    await act(async () => { await Promise.resolve(); });
    expect(question()).toBeNull();
    expect(screen.queryByRole('button', { name: 'Mapmaker', pressed: true })).toBeNull();
    expect(canvas?.width).toBe(0);
  });

  it('keeps the paint through the map sent again with its picture unchanged', async () => {
    // The map's frames run when the test says, so none is drawn, and its
    // draws taken, before the look below.
    const frames: FrameRequestCallback[] = [];
    const frame = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((draw) => frames.push(draw));
    try {
      await showMap();
      await paintOn();
      const canvas = pictureCanvas();
      drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
      act(() => { h.set({ currentMap: { ...(h.state.currentMap as CampaignMap), name: 'Renamed' } }); });
      await act(async () => { await Promise.resolve(); });
      expect(question()).toBeNull();
      expect(usePaintStore.getState()).toMatchObject({ mapId: 'map-a', unsaved: true });
      take(terrain());
      act(() => { for (const draw of frames.splice(0)) draw(performance.now()); });
      expect(take(terrain()).some((c) => c.method === 'drawImage' && c.args[0] === canvas)).toBe(true);
    } finally {
      frame.mockRestore();
    }
  });

  it('is found at Save, though this page was not told of it, and asked about before anything is uploaded', async () => {
    await showMap();
    await paintOn();
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
    // Another tab saved this map, which is being prepared: no map.changed came.
    h.getMap.mockResolvedValue({ ...(h.state.currentMap as CampaignMap), imageUrl: '/api/assets/maps/from-another-tab' });
    await pressSave();
    expect(await screen.findByRole('dialog', { name: 'This map\'s picture changed' })).toBeInTheDocument();
    expect(h.uploadAsset).not.toHaveBeenCalled();
  });
});

describe('the lift', () => {
  it('reads each tile as the stroke first reaches it, and on the lift only paints: no tile read then', async () => {
    await showMap();
    await paintOn();
    const canvas = pictureCanvas();
    /** Tiles read off the picture (not the one pixel read as Paint opens). */
    const copies = () => callsOn(canvas).filter((k) => k.method === 'getImageData' && k.args[2] !== 1).length;
    mouse.down(input(), { clientX: 100, clientY: 100 });
    expect(copies()).toBe(1);
    mouse.move(input(), { clientX: 400, clientY: 100 }, 1);
    expect(copies()).toBe(2);
    mouse.move(input(), { clientX: 600, clientY: 100 }, 1);
    expect(copies()).toBe(3);
    mouse.move(input(), { clientX: 610, clientY: 110 }, 1);
    expect(copies()).toBe(3);

    mouse.up(input(), { clientX: 610, clientY: 110 });
    expect(copies()).toBe(3);
    expect(strokesOn(canvas)).toHaveLength(1);
  });

  it('copies nothing for a stroke dropped by a second finger, and keeps nothing of it', async () => {
    await showMap();
    await paintOn();
    const one = contact('touch', 1);
    const two = contact('touch', 2, false);
    one.down(input(), { clientX: 100, clientY: 100 });
    one.move(input(), { clientX: 400, clientY: 100 });
    two.down(input(), { clientX: 600, clientY: 600 });
    one.up(input(), { clientX: 400, clientY: 100 });
    two.up(input(), { clientX: 600, clientY: 600 });
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();
  });
});

describe('undo and redo', () => {
  it('put back the tiles a stroke touched, by Ctrl+Z and Ctrl+Y and the panel\'s buttons', async () => {
    await showMap();
    await paintOn();
    const canvas = pictureCanvas();
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
    expect(screen.getByRole('button', { name: 'Undo' })).toBeEnabled();
    // The two tiles across the stroke, 0 to 512 by 0 to 256, kept before it.
    const kept = callsOn(canvas).filter((c) => c.method === 'getImageData' && c.args[2] !== 1).map((c) => c.args);
    expect(kept).toEqual([[0, 0, 256, 256], [256, 0, 256, 256]]);

    /** Where tiles were put back. */
    const putBack = () => callsOn(canvas).filter((c) => c.method === 'putImageData').map((c) => c.args.slice(1, 3));
    take(canvas!);
    await act(async () => { press('z', { ctrlKey: true }); });
    await waitFor(() => expect(putBack()).toEqual([[0, 0], [256, 0]]));
    expect(screen.getByRole('button', { name: 'Redo' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();

    take(canvas!);
    await act(async () => { press('y', { ctrlKey: true }); });
    await waitFor(() => expect(putBack()).toHaveLength(2));
    expect(screen.getByRole('button', { name: 'Undo' })).toBeEnabled();

    take(canvas!);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Undo' })); });
    await waitFor(() => expect(putBack()).toHaveLength(2));
  });
});

/**
 * With Paint on, what each other tool and key would have done does not
 * happen. Each row arranges what the tool needs, turns Paint on, and acts.
 */
describe('Paint owns the map', () => {
  const rows: Array<{ what: string; arrange?: () => void; act: () => void | Promise<void>; nothing: () => void }> = [
    {
      what: '] and [ turn no token',
      act: () => {
        act(() => { useGameStore.getState().selectToken('goblin'); });
        press(']');
        press('[');
      },
      nothing: () => expect(h.updateToken).not.toHaveBeenCalled(),
    },
    {
      what: 'the arrow keys move no token',
      act: () => {
        act(() => { useGameStore.getState().selectToken('goblin'); });
        press('ArrowUp');
        press('ArrowLeft', { shiftKey: true });
      },
      nothing: () => expect(sentOf('token.move')).toEqual([]),
    },
    {
      what: 'Delete and Backspace delete no wall',
      arrange: () => {
        fireEvent.click(screen.getByText('Walls'));
        fireEvent.click(screen.getByLabelText('Wall select mode'));
        press('a', { ctrlKey: true });
      },
      act: () => {
        press('Delete');
        press('Backspace');
      },
      nothing: () => expect(sentOf('walls:')).toEqual([]),
    },
    {
      what: 'Ctrl+Z undoes no wall change',
      arrange: () => {
        fireEvent.click(screen.getByText('Walls'));
        fireEvent.click(screen.getByLabelText('Wall select mode'));
        press('a', { ctrlKey: true });
        press('Delete');
        expect(sentOf('walls:replace')).toHaveLength(1);
        h.sent.length = 0;
      },
      act: () => {
        press('z', { ctrlKey: true });
        press('y', { ctrlKey: true });
      },
      nothing: () => expect(sentOf('walls:')).toEqual([]),
    },
    {
      what: 'a double tap pings nothing',
      act: () => {
        const finger = contact('touch', 3);
        finger.down(input(), { clientX: 600, clientY: 600 });
        finger.up(input(), { clientX: 600, clientY: 600 });
        finger.down(input(), { clientX: 602, clientY: 601 });
        finger.up(input(), { clientX: 602, clientY: 601 });
      },
      nothing: () => expect(sentOf('map.ping')).toEqual([]),
    },
    {
      what: 'Draw is put away and draws nothing',
      arrange: () => {
        fireEvent.click(screen.getByRole('button', { name: 'Draw' }));
      },
      act: () => {
        expect(screen.queryByRole('button', { name: 'Draw' })).toBeNull();
        drag({ clientX: 100, clientY: 600 }, { clientX: 300, clientY: 700 });
      },
      nothing: () => expect(sentOf('drawing')).toEqual([]),
    },
    {
      what: 'a wall tool is put away and draws no wall',
      arrange: () => {
        fireEvent.click(screen.getByText('Walls'));
        fireEvent.click(screen.getByLabelText('Wall draw mode'));
      },
      act: () => {
        mouse.down(input(), { clientX: 100, clientY: 600 });
        mouse.up(input(), { clientX: 100, clientY: 600 });
        mouse.down(input(), { clientX: 300, clientY: 600 });
        mouse.up(input(), { clientX: 300, clientY: 600 });
        press('Enter');
      },
      nothing: () => expect(sentOf('wall')).toEqual([]),
    },
    {
      what: 'the ruler is put away, and not offered while Mapmaker is on',
      arrange: () => {
        fireEvent.click(screen.getByRole('button', { name: /^Ruler/ }));
      },
      act: () => {
        expect(screen.queryByRole('button', { name: /^Ruler/ })).toBeNull();
        drag({ clientX: 100, clientY: 600 }, { clientX: 300, clientY: 700 });
      },
      nothing: () => {
        fireEvent.click(screen.getByRole('button', { name: 'Mapmaker' }));
        expect(screen.getByRole('button', { name: /^Ruler/ }).className).not.toMatch(/bg-moss-green\/20/);
      },
    },
    {
      what: 'a press on a token picks it up and carries it nowhere',
      act: () => {
        mouse.down(input(), square(2, 15));
        mouse.move(input(), square(6, 15), 1);
        mouse.up(input(), square(6, 15));
        mouse.down(input(), square(8, 15));
        mouse.up(input(), square(8, 15));
      },
      nothing: () => {
        expect(sentOf('token.')).toEqual([]);
        expect(useGameStore.getState().tokens.goblin.position).toEqual({ x: 2, y: 15 });
      },
    },
  ];

  it.each(rows)('$what', async ({ arrange, act: doIt, nothing }) => {
    await showMap(mapWith({ tokens: [token('goblin', 2, 15)] }));
    act(() => { useGameStore.getState().setTokens([token('goblin', 2, 15)], 'map-a'); });
    arrange?.();
    // What the map asked for as it opened is not a tool's.
    h.sent.length = 0;
    await paintOn();
    await doIt();
    nothing();
  });

  it('opens no menu on a right-click, where one opens without it', async () => {
    await showMap(mapWith({ tokens: [token('goblin', 2, 15)] }));
    act(() => { useGameStore.getState().setTokens([token('goblin', 2, 15)], 'map-a'); });
    const menus = () => document.querySelectorAll('div.fixed.z-50.glass-panel');
    fireEvent.contextMenu(input(), square(2, 15));
    expect(menus()).toHaveLength(1);
    press('Escape');
    expect(menus()).toHaveLength(0);
    await paintOn();
    fireEvent.contextMenu(input(), square(2, 15));
    expect(menus()).toHaveLength(0);
  });

  it('puts itself away when a GM tool is armed from the stack', async () => {
    await showMap();
    await paintOn();
    fireEvent.click(screen.getByText('Walls'));
    fireEvent.click(screen.getByLabelText('Wall draw mode'));
    expect(screen.getByRole('button', { name: 'Mapmaker' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('places nothing dropped on the map from the roster', async () => {
    await showMap();
    const data = { getData: () => JSON.stringify({ type: 'character-token', characterId: 'c1', name: 'Aldra', imageUrl: '', userId: 'p1' }), types: ['text/plain'] };
    const drop = async () => {
      await act(async () => { fireEvent.drop(input(), { dataTransfer: data, clientX: 100, clientY: 100 }); });
    };
    await drop();
    expect(h.addToken).toHaveBeenCalledTimes(1);
    await paintOn();
    await drop();
    expect(h.addToken).toHaveBeenCalledTimes(1);
  });
});

/**
 * Painting the map the table is on, while the players play. They are sent
 * nothing until Save, and the map sent again meanwhile (a token moved, the
 * GM's own save coming back) leaves the paint and the stroke under way as
 * they are.
 */
describe('on the table\'s map', () => {
  const question = () => screen.queryByRole('dialog', { name: 'This map\'s picture changed' });
  /** The server sending the table's map again, as it does after a token's REST change or a save. */
  const sendMap = (map: CampaignMap) => {
    act(() => {
      for (const handler of h.handlers.get('map.changed') ?? []) handler({ mapId: map.id, mapData: map } as never);
    });
  };

  it('sends the table nothing while the GM paints, fills and undoes', async () => {
    await showMap();
    await paintOn();
    h.sent.length = 0;
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
    press('f');
    fireEvent.pointerDown(input(), { pointerId: 9, pointerType: 'mouse', button: 0, buttons: 1, isPrimary: true, clientX: 700, clientY: 700 });
    fireEvent.pointerUp(input(), { pointerId: 9, pointerType: 'mouse', button: 0, buttons: 0, isPrimary: true, clientX: 700, clientY: 700 });
    await act(async () => { press('z', { ctrlKey: true }); });
    expect(h.sent).toEqual([]);
    expect(h.updateMap).not.toHaveBeenCalled();
    expect(h.uploadAsset).not.toHaveBeenCalled();
  });

  it('keeps the stroke under way and the paint not saved when the map is sent again with a token moved', async () => {
    const goblin = token('goblin', 2, 15);
    await showMap(mapWith({ tokens: [goblin] }));
    act(() => { useGameStore.getState().setTokens([goblin], 'map-a'); });
    await paintOn();
    const canvas = pictureCanvas();
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
    mouse.down(input(), { clientX: 500, clientY: 500 });
    mouse.move(input(), { clientX: 600, clientY: 520 }, 1);
    // A player moved the goblin: the server sends the table's map again.
    sendMap({ ...(h.state.currentMap as CampaignMap), tokens: [{ ...goblin, position: { x: 4, y: 15 } }] });
    mouse.move(input(), { clientX: 700, clientY: 540 }, 1);
    mouse.up(input(), { clientX: 700, clientY: 540 });
    expect(strokesOn(canvas)).toHaveLength(2);
    expect(pictureCanvas()).toBe(canvas);
    expect(usePaintStore.getState()).toMatchObject({ mapId: 'map-a', unsaved: true });
    expect(screen.getByRole('button', { name: 'Mapmaker' })).toHaveAttribute('aria-pressed', 'true');
    expect(useGameStore.getState().tokens.goblin?.position).toEqual({ x: 4, y: 15 });
    expect(question()).toBeNull();
  });

  it('takes its own save sent back before the save has answered as the picture saved: Paint stays on, nothing asked', async () => {
    await showMap();
    await paintOn();
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
    // The server tells every page of the new picture before it answers the save.
    h.updateMap.mockImplementation((_campaignId: string, mapId: string, data: { imageUrl: string }) => {
      const saved = { ...(h.state.currentMap as CampaignMap), id: mapId, imageUrl: storedAs(data.imageUrl) };
      sendMap(saved);
      return Promise.resolve(saved);
    });
    await pressSave();
    await waitFor(() => expect(usePaintStore.getState().unsaved).toBe(false));
    expect(question()).toBeNull();
    expect(screen.getByRole('button', { name: 'Mapmaker' })).toHaveAttribute('aria-pressed', 'true');
    // And painting goes on, on the picture saved.
    drag({ clientX: 400, clientY: 400 }, { clientX: 500, clientY: 450 });
    expect(usePaintStore.getState()).toMatchObject({ mapId: 'map-a', unsaved: true });
  });
});

/**
 * A new picture for the map on screen keeps the one before it drawn while
 * it loads, and over its notice if it fails. Paint works only on the
 * picture at the map's own address: never on the one before it, which a
 * save would write over the new one, losing it.
 */
describe('a new picture for the map on screen', () => {
  const sendMap = (map: CampaignMap) => {
    act(() => {
      for (const handler of h.handlers.get('map.changed') ?? []) handler({ mapId: map.id, mapData: map } as never);
    });
  };
  /** The table's map at the picture another device has just saved, as map.changed brings it; the asset question answers at once. */
  async function savedOnTheTablet(): Promise<string> {
    const next = `/api/assets/maps/from-the-tablet-${mapCount}`;
    sendMap({ ...(h.state.currentMap as CampaignMap), imageUrl: next });
    await act(async () => { await Promise.resolve(); });
    return next;
  }
  const paintButton = () => screen.queryByRole('button', { name: 'Mapmaker' });

  it('is waited for, from another device\'s save: Paint opens on it once it has loaded, never on the picture before it', async () => {
    await showMap();
    await screen.findByRole('button', { name: 'Mapmaker' });
    const before = pictures[0];
    const next = await savedOnTheTablet();
    const fresh = pictures[pictures.length - 1];
    expect(fresh.src).toBe(next);
    // The picture before is still drawn, and Paint is not offered on it.
    expect(paintButton()).toBeNull();
    // Paint asked for meanwhile, as Draw a map asks, waits for the new picture.
    act(() => { usePaintStore.getState().openWhenShown('map-a'); });
    expect(pictureCanvas()).toBeUndefined();
    fresh.load();
    await fresh.decoded();
    await waitFor(() => expect(paintButton()).toHaveAttribute('aria-pressed', 'true'));
    const copied = callsOn(pictureCanvas()).filter((c) => c.method === 'drawImage').map((c) => c.args[0]);
    expect(copied).toEqual([fresh]);
    expect(copied).not.toContain(before);
    // Save asks nothing: the picture Paint holds is the map's.
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
    await pressSave();
    await waitFor(() => expect(h.updateMap).toHaveBeenCalledWith('campaign-1', 'map-a', { imageUrl: `/api/assets/maps/from-the-tablet-${mapCount}?v=1`, imageCellSize: null }));
    expect(screen.queryByRole('dialog', { name: 'This map\'s picture changed' })).toBeNull();
  });

  it('gone from the server, the picture before it still drawn, starts Paint blank, as a map with no picture does', async () => {
    await showMap();
    await screen.findByRole('button', { name: 'Mapmaker' });
    const before = pictures[0];
    // The map now names a picture deleted from the Asset Library: its asset answers 404, and it does not load.
    h.getAsset.mockImplementation((id: string) => (id.startsWith('gone-')
      ? Promise.reject({ response: { status: 404, data: { message: 'Asset not found' } } })
      : Promise.resolve(drawnAsset())));
    sendMap({ ...(h.state.currentMap as CampaignMap), imageUrl: `/api/assets/maps/gone-${mapCount}` });
    await act(async () => { await Promise.resolve(); });
    pictures[pictures.length - 1].fail();
    expect(screen.getByText('Failed to load map image')).toBeInTheDocument();
    await paintOn();
    const calls = callsOn(pictureCanvas());
    expect(calls).toContainEqual({ method: 'fillRect', args: [0, 0, 1000, 1000] });
    expect(calls.filter((c) => c.method === 'drawImage').map((c) => c.args[0])).not.toContain(before);
  });

  it('that fails to load keeps its notice and Paint not offered: Paint never opens over it on the picture before it', async () => {
    await showMap();
    await screen.findByRole('button', { name: 'Mapmaker' });
    await savedOnTheTablet();
    pictures[pictures.length - 1].fail();
    expect(screen.getByText('Failed to load map image')).toBeInTheDocument();
    expect(paintButton()).toBeNull();
    act(() => { usePaintStore.getState().openWhenShown('map-a'); });
    await act(async () => { await Promise.resolve(); });
    expect(pictureCanvas()).toBeUndefined();
    expect(screen.getByText('Failed to load map image')).toBeInTheDocument();
    expect(h.uploadAsset).not.toHaveBeenCalled();
  });
});

/**
 * Drafts: what is painted and not saved is kept in the browser, the tiles
 * changed only, so a reload or a closed tab does not take it, and is
 * offered back when Paint opens on the map again.
 */
describe('drafts', () => {
  /** This tab's draft of map-a. */
  const key = draftKey('me', 'campaign-1', 'map-a', 'this-tab');
  /** The draft a tab closed since left of map-a. */
  const closedKey = draftKey('me', 'campaign-1', 'map-a', 'closed-tab');
  /** Let the draft's write, queued behind any before it, land. */
  const settle = () => act(async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); });
  const restoreQuestion = () => screen.queryByRole('dialog', { name: 'Restore your painting?' });
  /** A draft kept for map-a by a tab (closed, unless said), of the two tiles at the top left, as a reload would find it. */
  function keepDraft(baseUrl: string, savedAt = Date.now(), tabId = 'closed-tab') {
    const blank = qoiEncode(new Uint8ClampedArray(256 * 256 * 4));
    const at = draftKey('me', 'campaign-1', 'map-a', tabId);
    drafts().headers.set(at, { key: at, userId: 'me', campaignId: 'campaign-1', mapId: 'map-a', tabId, baseUrl, width: 1000, height: 1000, savedAt });
    drafts().kept.set(at, new Map([['0,0', { tx: 0, ty: 0, packed: blank }], ['1,0', { tx: 1, ty: 0, packed: blank }]]));
  }
  const putBack = () => callsOn(pictureCanvas()).filter((c) => c.method === 'putImageData').map((c) => c.args.slice(1, 3));

  it("keeps a saved room's walls in the draft while they are being added, should the GM paint meanwhile", async () => {
    await showMap();
    await paintOn();
    const panel = () => within(screen.getByRole('region', { name: 'Mapmaker' }));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      fireEvent.click(panel().getByRole('button', { name: 'Room' }));
      drag({ clientX: 50, clientY: 50 }, { clientX: 150, clientY: 100 });
      act(() => { vi.advanceTimersByTime(DRAFT_INTERVAL_MS); });
      await settle();
      let addFirst: () => void = () => undefined;
      h.addWalls.mockImplementationOnce((_c: string, _m: string, walls: object[]) => new Promise((resolve) => { addFirst = () => resolve({ added: walls, skipped: [], total: walls.length }); }));
      await pressSave();
      for (let i = 0; i < 20 && h.addWalls.mock.calls.length === 0; i += 1) await settle();
      expect(h.addWalls).toHaveBeenCalledTimes(1);
      // The GM paints while the walls go in, and that painting is drafted.
      const writes = drafts().writes.length;
      fireEvent.click(panel().getByRole('button', { name: 'Brush' }));
      drag({ clientX: 300, clientY: 300 }, { clientX: 400, clientY: 320 });
      act(() => { vi.advanceTimersByTime(DRAFT_INTERVAL_MS); });
      await settle();
      expect(drafts().writes.length).toBeGreaterThan(writes);
      expect(drafts().headers.get(key)?.walls).toHaveLength(4);
      await act(async () => { addFirst(); });
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a room's walls with the draft, takes them out when the room is undone, and adds them when the restored painting is saved", async () => {
    await showMap();
    await paintOn();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fireEvent.click(within(screen.getByRole('region', { name: 'Mapmaker' })).getByRole('button', { name: 'Room' }));
    drag({ clientX: 50, clientY: 50 }, { clientX: 150, clientY: 100 });
    act(() => { vi.advanceTimersByTime(DRAFT_INTERVAL_MS); });
    await settle();
    expect(drafts().headers.get(key)?.walls).toHaveLength(4);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Undo' })); });
    act(() => { vi.advanceTimersByTime(DRAFT_INTERVAL_MS); });
    await settle();
    expect(drafts().headers.get(key)?.walls).toBeUndefined();
    vi.useRealTimers();
  });

  it("puts a draft's room walls back with it, for Save to add", async () => {
    const map = mapWith();
    keepDraft(map.imageUrl ?? '');
    const at = draftKey('me', 'campaign-1', 'map-a', 'closed-tab');
    drafts().headers.set(at, { ...drafts().headers.get(at)!, walls: [{ x1: 0, y1: 0, x2: 100, y2: 0 }, { x1: 100, y1: 0, x2: 100, y2: 50 }] });
    await showMap(map);
    fireEvent.click(await screen.findByRole('button', { name: 'Mapmaker' }));
    await act(async () => { fireEvent.click(within(restoreQuestion()!).getByRole('button', { name: 'Restore my painting' })); });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Mapmaker' })).toHaveAttribute('aria-pressed', 'true'));
    await pressSave();
    await waitFor(() => expect(h.addWalls).toHaveBeenCalledTimes(1));
    expect(h.addWalls.mock.calls[0]?.[2]).toEqual([
      { x1: 0, y1: 0, x2: 100, y2: 0, type: 'wall' },
      { x1: 100, y1: 0, x2: 100, y2: 50, type: 'wall' },
    ]);
  });

  it('writes the tiles painted within 10 seconds, then only those changed since', async () => {
    await showMap();
    await paintOn();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
    expect(drafts().writes).toEqual([]);
    act(() => { vi.advanceTimersByTime(DRAFT_INTERVAL_MS); });
    await settle();
    expect(drafts().writes).toEqual([{ key, tiles: ['0,0', '1,0'], fresh: true, baseUrl: (h.state.currentMap as CampaignMap).imageUrl }]);
    drag({ clientX: 600, clientY: 600 }, { clientX: 620, clientY: 610 });
    act(() => { vi.advanceTimersByTime(DRAFT_INTERVAL_MS); });
    await settle();
    expect(drafts().writes[1]).toMatchObject({ tiles: ['2,2'], fresh: false });
    expect([...drafts().kept.get(key)!.keys()].sort()).toEqual(['0,0', '1,0', '2,2']);
  });

  it('writes at once when the page is hidden', async () => {
    await showMap();
    await paintOn();
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    try {
      act(() => { document.dispatchEvent(new Event('visibilitychange')); });
      await settle();
    } finally {
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    }
    expect(drafts().writes.map((w) => w.tiles)).toEqual([['0,0', '1,0']]);
  });

  /** Choose a tool in the Mapmaker panel. */
  const choose = (tool: string) => fireEvent.click(within(screen.getByRole('region', { name: 'Mapmaker' })).getByRole('button', { name: tool }));
  /** Where a drawImage onto the picture put its pixels: x, y, width, height. */
  const drawnAt = () => callsOn(pictureCanvas()).filter((c) => c.method === 'drawImage').map((c) => c.args.slice(-4));

  it('puts a moved selection down as the page is hidden, so the draft written then holds it, though it was the only change', async () => {
    await showMap();
    await paintOn();
    choose('Select');
    drag({ clientX: 100, clientY: 100 }, { clientX: 200, clientY: 150 });
    drag({ clientX: 150, clientY: 120 }, { clientX: 450, clientY: 420 });
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    await settle();
    // Where the box was, and where it went.
    expect(drafts().writes.map((w) => w.tiles)).toEqual([['0,0', '1,1']]);
    expect([...drafts().kept.get(key)!.keys()]).toEqual(['0,0', '1,1']);
    expect(drawnAt()).toContainEqual([400, 400, 100, 50]);
  });

  it('puts a paste down as the page is hidden, so the draft written then holds it', async () => {
    await showMap();
    await paintOn();
    choose('Select');
    drag({ clientX: 300, clientY: 100 }, { clientX: 400, clientY: 150 });
    press('c', { ctrlKey: true });
    press('Escape');
    fireEvent.click(within(screen.getByRole('region', { name: 'Mapmaker' })).getByRole('button', { name: 'Paste' }));
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    try {
      act(() => { document.dispatchEvent(new Event('visibilitychange')); });
      await settle();
    } finally {
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    }
    expect(drafts().writes.map((w) => w.tiles)).toEqual([['1,0']]);
    // A square right and down from where it was copied.
    expect(drawnAt()).toContainEqual([350, 150, 100, 50]);
  });

  it('leaves a box chosen and not moved where it is as the page is hidden', async () => {
    await showMap();
    await paintOn();
    choose('Select');
    drag({ clientX: 100, clientY: 100 }, { clientX: 200, clientY: 150 });
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    await settle();
    expect(drafts().writes).toEqual([]);
    expect(within(screen.getByRole('region', { name: 'Mapmaker' })).getByRole('button', { name: 'Copy' })).toBeEnabled();
  });

  it('writes what is not saved as another map is shown', async () => {
    await showMap();
    await paintOn();
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
    act(() => { h.set({ currentMap: mapWith({ id: 'map-b', name: 'Map B' }) }); });
    await settle();
    expect(drafts().writes.map((w) => [w.key, w.tiles])).toEqual([[key, ['0,0', '1,0']]]);
  });

  it('offers the draft back when Paint opens on the map again; Restore puts its tiles back, not saved', async () => {
    const map = mapWith();
    keepDraft(map.imageUrl ?? '', new Date(2026, 10, 2, 14, 5).getTime());
    await showMap(map);
    fireEvent.click(await screen.findByRole('button', { name: 'Mapmaker' }));
    expect(restoreQuestion()).toBeInTheDocument();
    expect(within(restoreQuestion()!).getByText(`Restore your unsaved painting from ${draftTime(new Date(2026, 10, 2, 14, 5).getTime())}?`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mapmaker' })).toHaveAttribute('aria-pressed', 'false');
    await act(async () => { fireEvent.click(within(restoreQuestion()!).getByRole('button', { name: 'Restore my painting' })); });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Mapmaker' })).toHaveAttribute('aria-pressed', 'true'));
    expect(putBack()).toEqual([[0, 0], [256, 0]]);
    expect(usePaintStore.getState()).toMatchObject({ mapId: 'map-a', unsaved: true });
    await waitFor(() => expect(restoreQuestion()).toBeNull());
  });

  it('takes a closed tab\'s draft over: written whole as this tab\'s own, the closed tab\'s then dropped', async () => {
    const map = mapWith();
    keepDraft(map.imageUrl ?? '');
    await showMap(map);
    fireEvent.click(await screen.findByRole('button', { name: 'Mapmaker' }));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await act(async () => { fireEvent.click(within(restoreQuestion()!).getByRole('button', { name: 'Restore my painting' })); });
    await act(async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); });
    act(() => { vi.advanceTimersByTime(DRAFT_INTERVAL_MS); });
    await settle();
    expect(drafts().writes).toEqual([{ key, tiles: ['0,0', '1,0'], fresh: true, baseUrl: map.imageUrl }]);
    expect(drafts().headers.has(closedKey)).toBe(false);
  });

  /** Restore the closed tab's draft of map-a, kept on the picture shown. */
  async function restoreClosedTabs() {
    const map = mapWith();
    keepDraft(map.imageUrl ?? '');
    await showMap(map);
    fireEvent.click(await screen.findByRole('button', { name: 'Mapmaker' }));
    await act(async () => { fireEvent.click(within(restoreQuestion()!).getByRole('button', { name: 'Restore my painting' })); });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Mapmaker' })).toHaveAttribute('aria-pressed', 'true'));
    // The answered question fades for a moment before it leaves the page, so a
    // question found after this is one asked again.
    await waitFor(() => expect(restoreQuestion()).toBeNull());
  }
  /** Save, put Paint away, and let the picture saved load, so nothing of Paint's is held. */
  async function saveAndPutAway() {
    await pressSave();
    await waitFor(() => expect(usePaintStore.getState().unsaved).toBe(false));
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Done painting' }));
    pictures[pictures.length - 1].load();
    await pictures[pictures.length - 1].decoded();
    await waitFor(() => expect(usePaintStore.getState().mapId).toBeNull());
  }

  it('offers nothing once a closed tab\'s draft taken over is saved: its draft written and the closed tab\'s dropped first', async () => {
    await restoreClosedTabs();
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    await settle();
    expect(drafts().headers.has(closedKey)).toBe(false);
    expect(drafts().headers.has(key)).toBe(true);
    await saveAndPutAway();
    fireEvent.click(screen.getByRole('button', { name: 'Mapmaker' }));
    expect(restoreQuestion()).toBeNull();
    expect(screen.getByRole('button', { name: 'Mapmaker' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('offers nothing once a closed tab\'s draft taken over is saved at once, before its own draft is written', async () => {
    await restoreClosedTabs();
    await saveAndPutAway();
    expect(drafts().headers.size).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Mapmaker' }));
    expect(restoreQuestion()).toBeNull();
    expect(screen.getByRole('button', { name: 'Mapmaker' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('does not bring back a closed tab\'s draft taken over and discarded at once', async () => {
    await restoreClosedTabs();
    const guard = [...viewedMapGuards][0];
    act(() => { void guard.mayLeave({ kind: 'open-other', toMapId: 'map-b' }); });
    const leaving = await screen.findByRole('dialog', { name: 'Save your painting?' });
    await act(async () => { fireEvent.click(within(leaving).getByRole('button', { name: 'Discard my painting' })); });
    await settle();
    expect(drafts().headers.size).toBe(0);
    pictures[pictures.length - 1].load();
    fireEvent.click(await screen.findByRole('button', { name: 'Mapmaker' }));
    expect(restoreQuestion()).toBeNull();
    expect(screen.getByRole('button', { name: 'Mapmaker' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('keeps two tabs\' drafts of one map apart: another tab still open is neither offered nor cut', async () => {
    h.openTabs = new Set(['this-tab', 'open-tab']);
    keepDraft('', Date.now(), 'open-tab');
    const openKey = draftKey('me', 'campaign-1', 'map-a', 'open-tab');
    await showMap();
    await paintOn();
    expect(restoreQuestion()).toBeNull();
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    await settle();
    expect(drafts().writes.map((w) => w.key)).toEqual([key]);
    expect([...drafts().kept.get(openKey)!.keys()]).toEqual(['0,0', '1,0']);
    await pressSave();
    await waitFor(() => expect(usePaintStore.getState().unsaved).toBe(false));
    await settle();
    expect(drafts().headers.has(key)).toBe(false);
    expect(drafts().headers.has(openKey)).toBe(true);
  });

  it('writes the whole painting again when a write finds its draft gone, cleared from elsewhere', async () => {
    await showMap();
    await paintOn();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
    act(() => { vi.advanceTimersByTime(DRAFT_INTERVAL_MS); });
    await settle();
    // Another tab's Discard, or the browser's site data cleared.
    drafts().headers.delete(key);
    drafts().kept.delete(key);
    drag({ clientX: 600, clientY: 600 }, { clientX: 620, clientY: 610 });
    act(() => { vi.advanceTimersByTime(DRAFT_INTERVAL_MS); });
    await settle();
    act(() => { vi.advanceTimersByTime(DRAFT_INTERVAL_MS); });
    await settle();
    expect(drafts().writes.map((w) => [w.tiles, w.fresh])).toEqual([[['0,0', '1,0'], true], [['2,2'], false], [['0,0', '1,0', '2,2'], true]]);
    expect([...drafts().kept.get(key)!.keys()].sort()).toEqual(['0,0', '1,0', '2,2']);
  });

  it('opens Paint without a draft when the store does not answer, and keeps none', async () => {
    drafts().hanging = true;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    h.set({ currentMap: mapWith() });
    render(<MapCanvas />);
    pictures[0]?.load();
    await act(async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); });
    fireEvent.click(screen.getByRole('button', { name: 'Mapmaker' }));
    expect(screen.getByRole('button', { name: 'Mapmaker' })).toHaveAttribute('aria-pressed', 'false');
    await act(async () => {
      vi.advanceTimersByTime(DRAFT_LOOKUP_MS);
      for (let i = 0; i < 5; i += 1) await Promise.resolve();
    });
    expect(screen.getByRole('button', { name: 'Mapmaker' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('waits for the draft of a map shown behind a write still under way, at most 3 seconds, and keeps drafts on', async () => {
    await showMap();
    await paintOn();
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
    // The painting of map-a is being written, slowly, as a large draft is, when map-b is shown.
    const put = drafts().put;
    let finish = () => undefined as void;
    const writing = new Promise<void>((resolve) => { finish = resolve; });
    drafts().put = async (...args) => {
      await writing;
      return put(...args);
    };
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    act(() => { h.set({ currentMap: mapWith({ id: 'map-b', name: 'Map B' }) }); });
    pictures[pictures.length - 1].load();
    await act(async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); });
    fireEvent.click(screen.getByRole('button', { name: 'Mapmaker' }));
    expect(screen.getByRole('button', { name: 'Mapmaker' })).toHaveAttribute('aria-pressed', 'false');
    await act(async () => {
      vi.advanceTimersByTime(DRAFT_LOOKUP_MS);
      for (let i = 0; i < 5; i += 1) await Promise.resolve();
    });
    expect(screen.getByRole('button', { name: 'Mapmaker' })).toHaveAttribute('aria-pressed', 'true');
    await act(async () => { finish(); });
    await settle();
    vi.useRealTimers();
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    await settle();
    expect(screen.queryByText(DRAFTS_UNAVAILABLE)).toBeNull();
    expect(drafts().writes.map((w) => w.key)).toEqual([key, draftKey('me', 'campaign-1', 'map-b', 'this-tab')]);
  });

  /**
   * This tab's draft of map-b, from before a reload, holds tile 3,3; map-a is
   * painted and its draft is being written, slowly, when map-b is shown, and
   * Paint stops waiting for map-b's lookup after 3 seconds. Answers the
   * write's end, and map-b's key.
   */
  async function lookupBehindASlowWrite() {
    const mapB = draftKey('me', 'campaign-1', 'map-b', 'this-tab');
    const blank = qoiEncode(new Uint8ClampedArray(256 * 256 * 4));
    drafts().headers.set(mapB, { key: mapB, userId: 'me', campaignId: 'campaign-1', mapId: 'map-b', tabId: 'this-tab', baseUrl: '/api/assets/maps/b-before', width: 1000, height: 1000, savedAt: 1 });
    drafts().kept.set(mapB, new Map([['3,3', { tx: 3, ty: 3, packed: blank }]]));
    await showMap();
    await paintOn();
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
    const put = drafts().put;
    let finish = () => undefined as void;
    const writing = new Promise<void>((resolve) => { finish = resolve; });
    drafts().put = async (...args) => {
      await writing;
      return put(...args);
    };
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    act(() => { h.set({ currentMap: mapWith({ id: 'map-b', name: 'Map B' }) }); });
    pictures[pictures.length - 1].load();
    await act(async () => {
      vi.advanceTimersByTime(DRAFT_LOOKUP_MS);
      for (let i = 0; i < 5; i += 1) await Promise.resolve();
    });
    vi.useRealTimers();
    return { finish: () => act(async () => { finish(); }), mapB };
  }

  it('offers a draft its lookup found after Paint stopped waiting, at the next press', async () => {
    const { finish } = await lookupBehindASlowWrite();
    await finish();
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Mapmaker' }));
    expect(restoreQuestion()).toBeInTheDocument();
  });

  it('keeps aside, and offers later, a draft found only after a canvas was opened on its map: its writes never take it', async () => {
    const { finish, mapB } = await lookupBehindASlowWrite();
    fireEvent.click(screen.getByRole('button', { name: 'Mapmaker' }));
    expect(screen.getByRole('button', { name: 'Mapmaker' })).toHaveAttribute('aria-pressed', 'true');
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
    await finish();
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    await settle();
    expect([...drafts().kept.get(mapB)!.keys()].sort()).toEqual(['0,0', '1,0']);
    const aside = [...drafts().headers.values()].filter((d) => d.mapId === 'map-b' && d.key !== mapB);
    expect(aside.map((d) => [...drafts().kept.get(d.key)!.keys()])).toEqual([['3,3']]);
    // Once this painting is saved and put away, the one kept aside is offered.
    await pressSave();
    await waitFor(() => expect(usePaintStore.getState().unsaved).toBe(false));
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Done painting' }));
    pictures[pictures.length - 1].load();
    await pictures[pictures.length - 1].decoded();
    await waitFor(() => expect(usePaintStore.getState().mapId).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Mapmaker' }));
    expect(restoreQuestion()).toBeInTheDocument();
  });

  it('says when the browser is out of room for drafts', async () => {
    drafts().failing = 'full';
    await showMap();
    await paintOn();
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
    expect(screen.getByText(DRAFTS_FULL)).toBeInTheDocument();
  });

  it('Discard drops the draft and opens Paint on the picture as saved', async () => {
    const map = mapWith();
    keepDraft(map.imageUrl ?? '');
    await showMap(map);
    fireEvent.click(await screen.findByRole('button', { name: 'Mapmaker' }));
    await act(async () => { fireEvent.click(within(restoreQuestion()!).getByRole('button', { name: 'Discard it' })); });
    await settle();
    expect(drafts().headers.has(closedKey)).toBe(false);
    expect(screen.getByRole('button', { name: 'Mapmaker' })).toHaveAttribute('aria-pressed', 'true');
    expect(putBack()).toEqual([]);
    expect(usePaintStore.getState().unsaved).toBe(false);
  });

  it('Not now keeps the draft, and leaves Paint off until it is pressed again', async () => {
    const map = mapWith();
    keepDraft(map.imageUrl ?? '');
    await showMap(map);
    fireEvent.click(await screen.findByRole('button', { name: 'Mapmaker' }));
    fireEvent.click(within(restoreQuestion()!).getByRole('button', { name: 'Not now' }));
    await waitFor(() => expect(restoreQuestion()).toBeNull());
    expect(drafts().headers.has(closedKey)).toBe(true);
    expect(screen.getByRole('button', { name: 'Mapmaker' })).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Mapmaker' }));
    expect(restoreQuestion()).toBeInTheDocument();
  });

  it('closes its offer when another map is shown under it: the answer would have nothing to act on', async () => {
    const map = mapWith();
    keepDraft(map.imageUrl ?? '');
    await showMap(map);
    fireEvent.click(await screen.findByRole('button', { name: 'Mapmaker' }));
    expect(restoreQuestion()).toBeInTheDocument();
    // The table moved from elsewhere.
    act(() => { h.set({ currentMap: mapWith({ id: 'map-b', name: 'Map B' }) }); });
    await waitFor(() => expect(restoreQuestion()).toBeNull());
    expect(drafts().headers.has(closedKey)).toBe(true);
  });

  it('opens nothing when the map on screen changes while a draft being restored is read', async () => {
    const map = mapWith();
    keepDraft(map.imageUrl ?? '');
    await showMap(map);
    fireEvent.click(await screen.findByRole('button', { name: 'Mapmaker' }));
    // The draft's tiles are read slowly: behind a large write, say.
    const tiles = drafts().tiles;
    let finish = () => undefined as void;
    const reading = new Promise<void>((resolve) => { finish = resolve; });
    drafts().tiles = async (key) => {
      await reading;
      return tiles(key);
    };
    await act(async () => { fireEvent.click(within(restoreQuestion()!).getByRole('button', { name: 'Restore my painting' })); });
    // The table moved from elsewhere meanwhile.
    act(() => { h.set({ currentMap: mapWith({ id: 'map-b', name: 'Map B' }) }); });
    await act(async () => { finish(); });
    await settle();
    expect(screen.queryByText(/is no longer on your screen/)).toBeNull();
    expect(pictureCanvas()).toBeUndefined();
    expect(drafts().headers.has(closedKey)).toBe(true);
  });

  it('says so when the draft was painted on a picture changed since', async () => {
    keepDraft('/api/assets/maps/an-older-picture');
    await showMap();
    fireEvent.click(await screen.findByRole('button', { name: 'Mapmaker' }));
    expect(within(restoreQuestion()!).getByText(/was painted on an older picture of this map/)).toBeInTheDocument();
    expect(within(restoreQuestion()!).getByRole('button', { name: 'Restore it over this picture' })).toBeInTheDocument();
  });

  /** The canvas holding the picture being painted, of a map 30 squares wide: 1,500 by 1,000 pixels. */
  const widerCanvas = () => [...recorded.keys()].find((c) => c.width === 1500 && c.height === 1000);

  it('puts back a draft painted before Edit Map widened the map where the picture, stretched, has it', async () => {
    // Painted while the map was 20 squares wide: its picture 1,000 pixels.
    const map = mapWith({ width: 30 });
    keepDraft(map.imageUrl ?? '');
    await showMap(map);
    fireEvent.click(await screen.findByRole('button', { name: 'Mapmaker' }));
    await act(async () => { fireEvent.click(within(restoreQuestion()!).getByRole('button', { name: 'Restore it over this picture' })); });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Mapmaker' })).toHaveAttribute('aria-pressed', 'true'));
    const tilesDrawn = callsOn(widerCanvas()).filter((c) => c.method === 'drawImage' && c.args[0] instanceof HTMLCanvasElement).map((c) => c.args.slice(1));
    expect(tilesDrawn).toEqual([[0, 0, 384, 256], [384, 0, 384, 256]]);
    expect(callsOn(widerCanvas()).filter((c) => c.method === 'putImageData')).toEqual([]);
  });

  it('takes a restore back with Undo, to the picture as it was', async () => {
    const map = mapWith();
    keepDraft(map.imageUrl ?? '');
    await showMap(map);
    fireEvent.click(await screen.findByRole('button', { name: 'Mapmaker' }));
    await act(async () => { fireEvent.click(within(restoreQuestion()!).getByRole('button', { name: 'Restore my painting' })); });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Mapmaker' })).toHaveAttribute('aria-pressed', 'true'));
    expect(screen.getByRole('button', { name: 'Undo' })).toBeEnabled();
    take(pictureCanvas()!);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Undo' })); });
    await waitFor(() => expect(putBack()).toEqual([[0, 0], [256, 0]]));
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Redo' })).toBeEnabled();
  });

  it('keeps in the draft only what was painted: the rest of each tile, as the picture had it, is kept as nothing', async () => {
    const FLOOR = [200, 180, 150, 255];
    const WOOD = [74, 52, 35, 255];
    await showMap();
    await paintOn();
    // The picture's pixels: floor, and once the stroke is painted, its top row of wood.
    let painted = false;
    Object.assign(pictureCanvas()!.getContext('2d')!, {
      getImageData: (_x: number, _y: number, w: number, h: number) => {
        const data = new Uint8ClampedArray(w * h * 4);
        for (let i = 0; i < data.length; i += 4) data.set(painted && i < w * 4 ? WOOD : FLOOR, i);
        return { width: w, height: h, data };
      },
    });
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
    painted = true;
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    await settle();
    const unpacked = new Uint8ClampedArray(256 * 256 * 4);
    expect(qoiDecodeInto(drafts().kept.get(key)!.get('0,0')!.packed, unpacked)).toBe(true);
    expect([...unpacked.subarray(0, 4)]).toEqual(WOOD);
    expect([...unpacked.subarray(100 * 256 * 4, 100 * 256 * 4 + 4)]).toEqual([0, 0, 0, 0]);
  });

  it('keeps in the draft of what is painted during a save only that: the paint the save took is the picture now', async () => {
    const FLOOR = [200, 180, 150, 255];
    const WOOD = [74, 52, 35, 255];
    const GRASS = [121, 160, 80, 255];
    await showMap();
    await paintOn();
    // The picture's pixels: floor; the first stroke paints the top row wood, the second the next row grass.
    let painted = 0;
    Object.assign(pictureCanvas()!.getContext('2d')!, {
      getImageData: (_x: number, _y: number, w: number, h: number) => {
        const data = new Uint8ClampedArray(w * h * 4);
        for (let i = 0; i < data.length; i += 4) {
          const row = Math.floor(i / (w * 4));
          data.set(row === 0 && painted >= 1 ? WOOD : row === 1 && painted >= 2 ? GRASS : FLOOR, i);
        }
        return { width: w, height: h, data };
      },
    });
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
    painted = 1;
    // The picture takes its time to send; the GM paints on meanwhile.
    let uploaded = () => undefined as void;
    h.replaceDrawnPicture.mockImplementationOnce((id: string) => new Promise((resolve) => {
      uploaded = () => resolve({ message: 'Picture saved', asset: { id, type: 'MAP', scope: 'CAMPAIGN', campaignId: 'campaign-1', tags: [DRAWN_MAP_TAG] }, imageUrl: `/api/assets/maps/${id}?v=1` });
    }));
    await pressSave();
    await waitFor(() => expect(h.replaceDrawnPicture).toHaveBeenCalled());
    drag({ clientX: 100, clientY: 100 }, { clientX: 120, clientY: 110 });
    painted = 2;
    await act(async () => { uploaded(); });
    await waitFor(() => expect(h.updateMap).toHaveBeenCalled());
    await settle();
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    await settle();
    const unpacked = new Uint8ClampedArray(256 * 256 * 4);
    expect(qoiDecodeInto(drafts().kept.get(key)!.get('0,0')!.packed, unpacked)).toBe(true);
    expect([...unpacked.subarray(0, 4)]).toEqual([0, 0, 0, 0]);
    expect([...unpacked.subarray(256 * 4, 256 * 4 + 4)]).toEqual(GRASS);
  });

  it('is cleared by Save, and by Discard', async () => {
    await showMap();
    await paintOn();
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    await settle();
    expect(drafts().headers.has(key)).toBe(true);
    await pressSave();
    await waitFor(() => expect(usePaintStore.getState().unsaved).toBe(false));
    await settle();
    expect(drafts().headers.has(key)).toBe(false);

    // Paint on a picture changed elsewhere, discarded when asked.
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    await settle();
    expect(drafts().headers.has(key)).toBe(true);
    h.getAsset.mockImplementation((id: string) => Promise.resolve(id === 'uploaded-9' ? drawnAsset(['dungeon']) : drawnAsset()));
    act(() => { h.set({ currentMap: { ...(h.state.currentMap as CampaignMap), imageUrl: '/api/assets/maps/uploaded-9' } }); });
    await act(async () => { await Promise.resolve(); });
    fireEvent.click(within(screen.getByRole('dialog', { name: 'This map\'s picture changed' })).getByRole('button', { name: 'Discard my painting' }));
    await settle();
    expect(drafts().headers.has(key)).toBe(false);
  });

  it('in a browser that keeps none, says so once there is paint to keep, and painting goes on', async () => {
    drafts().failing = 'unavailable';
    await showMap();
    await paintOn();
    await settle();
    expect(screen.queryByText(DRAFTS_UNAVAILABLE)).toBeNull();
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    await settle();
    expect(screen.getByText(DRAFTS_UNAVAILABLE)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Close notification: / }));
    await waitFor(() => expect(screen.queryByText(DRAFTS_UNAVAILABLE)).toBeNull());
    drag({ clientX: 400, clientY: 400 }, { clientX: 500, clientY: 500 });
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    await settle();
    expect(screen.queryByText(DRAFTS_UNAVAILABLE)).toBeNull();
    expect(strokesOn(pictureCanvas())).toHaveLength(2);
    expect(usePaintStore.getState().unsaved).toBe(true);
  });

  it('of a map no longer in the campaign, deleted from another device, is dropped as the GM opens the campaign', async () => {
    const header = (mapId: string, userId = 'me') => ({ key: draftKey(userId, 'campaign-1', mapId, 'closed-tab'), userId, campaignId: 'campaign-1', mapId, tabId: 'closed-tab', baseUrl: '', width: 10, height: 10, savedAt: 0 });
    await drafts().put(header('map-gone'), [], true);
    await drafts().put(header('map-b'), [], true);
    await drafts().put(header('map-gone', 'someone-else'), [], true);
    await showMap();
    await settle();
    expect([...drafts().headers.values()].map((d) => `${d.userId} ${d.mapId}`).sort()).toEqual(['me map-b', 'someone-else map-gone']);
  });

  it('is offered to no one but the GM', async () => {
    h.set({ userRole: 'PLAYER' });
    keepDraft('');
    await showMap();
    expect(screen.queryByRole('button', { name: 'Mapmaker' })).toBeNull();
    expect(restoreQuestion()).toBeNull();
  });
});

/**
 * Paint not saved is asked about before anything takes it off the screen:
 * the campaign's map changes (Open to prepare, Back to the table, Set
 * Active, Bring everyone here, deleting the map), and leaving the page.
 * Each asks the same question: Save my painting, Discard my painting, or
 * Not now, which Esc is too.
 */
describe('paint not saved, asked about before it is left', () => {
  const question = () => screen.queryByRole('dialog', { name: 'Save your painting?' });
  const guard = () => {
    expect(viewedMapGuards.size).toBe(1);
    return [...viewedMapGuards][0];
  };
  async function painted() {
    await showMap();
    await paintOn();
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
  }
  /** Ask the map's guard about a change, keeping its answer. */
  function askAbout(kind: ViewedMapChange['kind']) {
    const answer: { value?: boolean } = {};
    act(() => { void Promise.resolve(guard().mayLeave({ kind, toMapId: 'map-b' })).then((leave) => { answer.value = leave; }); });
    return answer;
  }
  const choose = async (name: string) => {
    await act(async () => { fireEvent.click(within(question()!).getByRole('button', { name })); });
    await act(async () => { await Promise.resolve(); });
  };

  it.each([
    ['open-other', 'Save it before you open another map?'],
    ['back-to-table', 'Save it before you go back to the table?'],
    ['set-active', 'Save it before the table moves to another map?'],
  ] as const)('%s asks the three-way question; Not now keeps the paint and stops the change', async (kind, words) => {
    await painted();
    const answer = askAbout(kind);
    await waitFor(() => expect(question()).toBeInTheDocument());
    expect(within(question()!).getByText(new RegExp(words.replace(/[.?]/g, '\\$&')))).toBeInTheDocument();
    expect(within(question()!).getAllByRole('button').map((b) => b.textContent)).toEqual(expect.arrayContaining(['Save my painting', 'Discard my painting', 'Not now']));
    await choose('Not now');
    expect(answer.value).toBe(false);
    await waitFor(() => expect(question()).toBeNull());
    expect(usePaintStore.getState()).toMatchObject({ mapId: 'map-a', unsaved: true });
  });

  it('asks before the map is deleted only whether to discard it: a picture saved now would go with the map', async () => {
    const discardQuestion = () => screen.queryByRole('dialog', { name: 'Discard your painting?' });
    await painted();
    const answer = askAbout('delete');
    await waitFor(() => expect(discardQuestion()).toBeInTheDocument());
    expect(within(discardQuestion()!).getByText('Your painting of Map A is not saved, and goes with the map.')).toBeInTheDocument();
    expect(within(discardQuestion()!).queryByRole('button', { name: 'Save my painting' })).toBeNull();
    await act(async () => { fireEvent.click(within(discardQuestion()!).getByRole('button', { name: 'Not now' })); });
    await waitFor(() => expect(answer.value).toBe(false));
    const second = askAbout('delete');
    await waitFor(() => expect(discardQuestion()).toBeInTheDocument());
    await act(async () => { fireEvent.click(within(discardQuestion()!).getByRole('button', { name: 'Discard my painting' })); });
    await waitFor(() => expect(second.value).toBe(true));
    expect(usePaintStore.getState().unsaved).toBe(false);
  });

  it('asks nothing for Bring everyone here: the map on screen stays, and its paint with it', async () => {
    await painted();
    const answer = askAbout('bring-everyone');
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(answer.value).toBe(true);
    expect(question()).toBeNull();
    expect(usePaintStore.getState()).toMatchObject({ mapId: 'map-a', unsaved: true });
  });

  it('waits for a save under way before Bring everyone here, which then reads the picture saved', async () => {
    await painted();
    let land: (() => void) | null = null;
    h.updateMap.mockImplementation((_campaignId: string, mapId: string, data: { imageUrl: string }) => new Promise((resolve) => {
      land = () => resolve({ ...(h.state.currentMap as CampaignMap), id: mapId, imageUrl: storedAs(data.imageUrl) });
    }));
    await pressSave();
    await waitFor(() => expect(land).not.toBeNull());
    const answer = askAbout('bring-everyone');
    await act(async () => { await Promise.resolve(); });
    expect(answer.value).toBeUndefined();
    await act(async () => { land!(); });
    await waitFor(() => expect(answer.value).toBe(true));
    expect(question()).toBeNull();
  });

  it('closes the question about a picture changed elsewhere when the paint is discarded from this one', async () => {
    await painted();
    act(() => { h.set({ currentMap: { ...(h.state.currentMap as CampaignMap), imageUrl: '/api/assets/maps/elsewhere-1' } }); });
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'This map\'s picture changed' })).toBeInTheDocument());
    askAbout('open-other');
    await waitFor(() => expect(question()).toBeInTheDocument());
    await choose('Discard my painting');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'This map\'s picture changed' })).toBeNull());
  });

  it('asks nothing, and lets the change go, with nothing to save', async () => {
    await showMap();
    await paintOn();
    const answer = askAbout('open-other');
    await act(async () => { await Promise.resolve(); });
    expect(answer.value).toBe(true);
    expect(question()).toBeNull();
  });

  it('says that saving overwrites the picture; Save my painting saves over it without asking again, then lets the change go', async () => {
    await painted();
    const answer = askAbout('back-to-table');
    await waitFor(() => expect(question()).toBeInTheDocument());
    expect(within(question()!).getByText(/Saving overwrites the map's picture\./)).toBeInTheDocument();
    await choose('Save my painting');
    await waitFor(() => expect(answer.value).toBe(true));
    expect(screen.queryByRole('dialog', { name: "Overwrite the map's picture?" })).toBeNull();
    expect(h.replaceDrawnPicture).toHaveBeenCalledWith(`drawn-${mapCount}`, expect.any(FormData));
    expect(h.updateMap).toHaveBeenCalledWith('campaign-1', 'map-a', { imageUrl: `/api/assets/maps/drawn-${mapCount}?v=1`, imageCellSize: null });
    expect(usePaintStore.getState().unsaved).toBe(false);
    await waitFor(() => expect(question()).toBeNull());
  });

  it('a save refused keeps the paint, and the change does not happen', async () => {
    await painted();
    h.replaceDrawnPicture.mockRejectedValue(new Error('refused'));
    const answer = askAbout('set-active');
    await waitFor(() => expect(question()).toBeInTheDocument());
    await choose('Save my painting');
    await waitFor(() => expect(answer.value).toBe(false));
    expect(usePaintStore.getState().unsaved).toBe(true);
  });

  it('Discard my painting lets it go, with its draft, and lets the change go', async () => {
    await painted();
    const canvas = pictureCanvas();
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    await act(async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); });
    expect(drafts().headers.size).toBe(1);
    const answer = askAbout('open-other');
    await waitFor(() => expect(question()).toBeInTheDocument());
    await choose('Discard my painting');
    expect(answer.value).toBe(true);
    expect(canvas?.width).toBe(0);
    await act(async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); });
    expect(drafts().headers.size).toBe(0);
  });

  it('takes Esc as Not now', async () => {
    await painted();
    const answer = askAbout('open-other');
    await waitFor(() => expect(question()).toBeInTheDocument());
    await untilTrapped(question);
    await act(async () => { fireEvent.keyDown(question()!, { key: 'Escape' }); });
    await waitFor(() => expect(answer.value).toBe(false));
    expect(usePaintStore.getState().unsaved).toBe(true);
  });

  it('holds the map on screen while paint is not saved, so the table moving on from elsewhere leaves it', async () => {
    await showMap();
    await paintOn();
    expect(guard().holds?.()).toBe(false);
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
    expect(guard().holds?.()).toBe(true);
  });

  it('asks one question at a time: one asked meanwhile waits, and after a discard asks nothing', async () => {
    await painted();
    const first = askAbout('open-other');
    const second = askAbout('back-to-table');
    await waitFor(() => expect(question()).toBeInTheDocument());
    expect(screen.getAllByRole('dialog', { name: 'Save your painting?' })).toHaveLength(1);
    await choose('Discard my painting');
    await waitFor(() => expect(second.value).toBe(true));
    expect(first.value).toBe(true);
    await waitFor(() => expect(question()).toBeNull());
  });

  it('waits for a save under way, and asks nothing when it saved everything', async () => {
    await painted();
    let land: (() => void) | null = null;
    h.updateMap.mockImplementation((_campaignId: string, mapId: string, data: { imageUrl: string }) => new Promise((resolve) => {
      land = () => resolve({ ...(h.state.currentMap as CampaignMap), id: mapId, imageUrl: storedAs(data.imageUrl) });
    }));
    await pressSave();
    await waitFor(() => expect(land).not.toBeNull());
    const answer = askAbout('open-other');
    await act(async () => { await Promise.resolve(); });
    expect(question()).toBeNull();
    expect(answer.value).toBeUndefined();
    await act(async () => { land!(); });
    await waitFor(() => expect(answer.value).toBe(true));
    expect(question()).toBeNull();
  });

  it('asks before the page is left by its own way out, keeps the session and the page through a lost sign-in, and holds the browser\'s Back and a reload', async () => {
    await showMap();
    await paintOn();
    expect(hasUnsavedWork()).toBe(false);
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
    expect(hasUnsavedWork()).toBe(true);
    expect((window.history.state as Record<string, unknown> | null)?.cozyvttSheet).toBe(true);
    const reload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(reload);
    expect(reload.defaultPrevented).toBe(true);

    const left = vi.fn();
    act(() => { leavePageWith(left); });
    await waitFor(() => expect(question()).toBeInTheDocument());
    expect(within(question()!).getByText(/Save it before you leave this page\?/)).toBeInTheDocument();
    await choose('Not now');
    expect(left).not.toHaveBeenCalled();
    act(() => { leavePageWith(left); });
    await waitFor(() => expect(question()).toBeInTheDocument());
    await choose('Discard my painting');
    await waitFor(() => expect(left).toHaveBeenCalled());
    expect(hasUnsavedWork()).toBe(false);
  });
});

describe('Save', () => {
  const save = async () => {
    await pressSave();
    await waitFor(() => expect(usePaintStore.getState().unsaved).toBe(false));
  };

  it('says the players on the table\'s map see the new picture', async () => {
    await showMap();
    await paintOn();
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
    await save();
    expect(screen.getByText('Saved. Players on this map see the new picture.')).toBeInTheDocument();
  });

  it('says the players see it when brought there, on a map being prepared, where no player is', async () => {
    h.set({ isPreparing: true });
    await showMap();
    await paintOn();
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
    await save();
    expect(screen.getByText('Saved. Players see it when you bring them here.')).toBeInTheDocument();
  });
});

/**
 * Save writes over the map's drawn picture, the same asset under the same
 * id, so every link to it shows the new painting, and no earlier version is
 * kept. So it asks first, every time: "Saving will overwrite the current
 * map image, are you sure you want to continue?", naming the other maps of
 * the campaign using that picture, which change too. Esc and Not now send
 * nothing. A map with no picture is given one without asking.
 */
describe('the question before Save', () => {
  const asked = () => screen.queryByRole('dialog', { name: "Overwrite the map's picture?" });
  const panelSave = () => within(screen.getByRole('region', { name: 'Mapmaker' })).getByRole('button', { name: 'Save' });
  async function paintedOn(map = mapWith({ name: 'Crypt' })) {
    await showMap(map);
    await paintOn();
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
    return map;
  }

  it('is asked before anything is sent; Save over it writes over the picture under its id, and the map takes its new address', async () => {
    await paintedOn();
    await act(async () => { fireEvent.click(panelSave()); });
    expect(asked()).toBeInTheDocument();
    expect(within(asked()!).getByText('Saving will overwrite the current picture of Crypt, and no earlier version is kept. Are you sure you want to continue?')).toBeInTheDocument();
    expect(h.replaceDrawnPicture).not.toHaveBeenCalled();
    expect(h.getMap).not.toHaveBeenCalled();

    await act(async () => { fireEvent.click(within(asked()!).getByRole('button', { name: 'Save over it' })); });
    await waitFor(() => expect(usePaintStore.getState().unsaved).toBe(false));
    expect(h.replaceDrawnPicture).toHaveBeenCalledWith(`drawn-${mapCount}`, expect.any(FormData));
    expect(h.updateMap).toHaveBeenCalledWith('campaign-1', 'map-a', { imageUrl: `/api/assets/maps/drawn-${mapCount}?v=1`, imageCellSize: null });
    expect(h.uploadAsset).not.toHaveBeenCalled();
    expect(h.deleteAsset).not.toHaveBeenCalled();
    await waitFor(() => expect(asked()).toBeNull());
  });

  it.each([
    ['Not now', () => fireEvent.click(within(asked()!).getByRole('button', { name: 'Not now' }))],
    ['Esc', () => fireEvent.keyDown(asked()!, { key: 'Escape' })],
  ])('sends nothing on %s, and the paint stays to be saved', async (_how, cancel) => {
    await paintedOn();
    await act(async () => { fireEvent.click(panelSave()); });
    await untilTrapped(asked);
    await act(async () => { cancel(); });
    await waitFor(() => expect(asked()).toBeNull());
    expect(h.replaceDrawnPicture).not.toHaveBeenCalled();
    expect(h.updateMap).not.toHaveBeenCalled();
    expect(usePaintStore.getState()).toMatchObject({ mapId: 'map-a', unsaved: true });
  });

  it('is asked on every press of Save', async () => {
    await paintedOn();
    await pressSave();
    await waitFor(() => expect(usePaintStore.getState().unsaved).toBe(false));
    drag({ clientX: 400, clientY: 400 }, { clientX: 500, clientY: 450 });
    await act(async () => { fireEvent.click(panelSave()); });
    expect(asked()).toBeInTheDocument();
  });

  it('names the other maps using the picture, which change too, and points them at its new address', async () => {
    const map = mapWith({ name: 'Crypt' });
    h.campaign.maps = [
      { id: 'map-a', name: 'Crypt', imageUrl: map.imageUrl },
      { id: 'map-b', name: 'Crypt by night', imageUrl: `${map.imageUrl}?v=7` },
      { id: 'map-c', name: 'Village', imageUrl: '/api/assets/maps/village' },
    ];
    await paintedOn(map);
    await act(async () => { fireEvent.click(panelSave()); });
    expect(within(asked()!).getByText('Crypt by night uses the same picture and will change too.')).toBeInTheDocument();
    await act(async () => { fireEvent.click(within(asked()!).getByRole('button', { name: 'Save over it' })); });
    await waitFor(() => expect(usePaintStore.getState().unsaved).toBe(false));
    const address = `/api/assets/maps/drawn-${mapCount}?v=1`;
    expect(h.updateMap.mock.calls.map(([, mapId, data]) => [mapId, data])).toEqual([['map-a', { imageUrl: address, imageCellSize: null }], ['map-b', { imageUrl: address }]]);
  });

  it('is not asked on a map with no picture, which is given a new one', async () => {
    await paintedOn(mapWith({ imageUrl: '' }));
    await pressSave();
    await waitFor(() => expect(usePaintStore.getState().unsaved).toBe(false));
    expect(h.uploadAsset).toHaveBeenCalled();
    expect(h.replaceDrawnPicture).not.toHaveBeenCalled();
    expect(h.updateMap).toHaveBeenCalledWith('campaign-1', 'map-a', { imageUrl: 'saved-1', imageCellSize: null });
  });
});

describe('Download picture', () => {
  it('saves the picture as it is now, painted or not, as a PNG named after the map, and keeps the paint', async () => {
    const saved: Blob[] = [];
    const names: string[] = [];
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: (blob: Blob) => { saved.push(blob); return 'blob:picture'; } });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: () => undefined });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
    try {
      await showMap(mapWith({ name: 'Crypt: level 1' }));
      await paintOn();
      drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
      await act(async () => { fireEvent.click(within(screen.getByRole('region', { name: 'Mapmaker' })).getByRole('button', { name: 'Download picture' })); });
      await waitFor(() => expect(saved).toHaveLength(1));
      expect(saved[0].type).toBe('image/png');
      expect(names).toEqual(['Crypt level 1.png']);
      expect(usePaintStore.getState()).toMatchObject({ mapId: 'map-a', unsaved: true });
    } finally {
      click.mockRestore();
    }
  });
});

describe('paint not saved through a lost sign-in', () => {
  it('stays, and the panel says to sign in again before saving', async () => {
    await showMap();
    await paintOn();
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
    act(() => { reportSignedOut(); });
    try {
      const panel = screen.getByRole('region', { name: 'Mapmaker' });
      expect(within(panel).getByText('You\'ve been signed out.')).toBeInTheDocument();
      expect(usePaintStore.getState()).toMatchObject({ mapId: 'map-a', unsaved: true });
    } finally {
      act(() => { reportSignedIn(); });
    }
  });

  it('keeps the page for words still in their box, on a map nothing is painted on yet', async () => {
    await showMap();
    await paintOn();
    press('t');
    mouse.down(input(), { clientX: 200, clientY: 300 });
    mouse.up(input(), { clientX: 200, clientY: 300 });
    expect(hasUnsavedWork()).toBe(false);
    const box = screen.getByRole('textbox', { name: 'Text to paint' });
    fireEvent.change(box, { target: { value: 'Crypt' } });
    const before = wordsOnScreen();
    act(() => { reportSignedOut(); });
    try {
      const panel = screen.getByRole('region', { name: 'Mapmaker' });
      await expectOnlyTheNotice(before);
      expect(within(panel).getByText('You\'ve been signed out.')).toBeInTheDocument();
      expect(box).toHaveValue('Crypt');
    } finally {
      act(() => { reportSignedIn(); });
    }
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(hasUnsavedWork()).toBe(false);
  });
});

/**
 * Leaving the page, with the history as the browser and the router keep
 * it: Discard drops the paint in its own click, and Save once it lands, and
 * the page must still be left, by Back past the page or by the header's way.
 */
describe('paint not saved, the page left after answering', () => {
  const question = () => screen.queryByRole('dialog', { name: 'Save your painting?' });
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 60)));
  /** The header's way out, moving as BrowserRouter does. */
  const header = () => leavePageWith(() => {
    if (onSheetEntry()) window.history.replaceState({}, '', '/characters');
    else window.history.pushState({}, '', '/characters');
  });

  it.each([
    ['Back', 'Discard my painting'],
    ['Back', 'Save my painting'],
    ['the header', 'Discard my painting'],
    ['the header', 'Save my painting'],
  ])('leaves by %s on %s', async (way, answer) => {
    // The history left by the tests before, settled first: a page they
    // left with paint not saved took its entry back off.
    await settle();
    window.history.pushState({}, '', '/dashboard');
    window.history.pushState({}, '', '/campaigns/c1');
    await showMap();
    await paintOn();
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
    if (way === 'Back') {
      act(() => { window.history.back(); });
      await settle();
    } else {
      act(() => { header(); });
    }
    await waitFor(() => expect(question()).toBeInTheDocument());
    await act(async () => { fireEvent.click(within(question()!).getByRole('button', { name: answer })); });
    await waitFor(() => expect(usePaintStore.getState().unsaved).toBe(false));
    await settle();
    expect(window.location.pathname).toBe(way === 'Back' ? '/dashboard' : '/characters');
  });
});

/**
 * Paint not saved on a map that leaves the screen without asking: the map
 * deleted from elsewhere, or the viewer no longer the GM. The painting is
 * kept as a draft and offered as a picture to download, never let go of
 * unsaid.
 */
describe('paint not saved, its map gone without asking', () => {
  const offer = () => screen.queryByRole('dialog', { name: 'Your painting was not saved' });

  it('is offered as a picture to download, and kept as a draft', async () => {
    const saved: Blob[] = [];
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: (blob: Blob) => { saved.push(blob); return 'blob:painting'; } });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: () => undefined });
    await showMap();
    await paintOn();
    const canvas = pictureCanvas();
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
    // Deleted from another tab while it was being prepared: the page shows the table's map.
    act(() => { h.set({ currentMap: mapWith({ id: 'map-b', name: 'Map B' }) }); });
    await waitFor(() => expect(offer()).toBeInTheDocument());
    expect(within(offer()!).getByText(/Map A is no longer on your screen, so your painting of it was not saved/)).toBeInTheDocument();
    expect(drafts().writes).toHaveLength(1);
    expect(canvas?.width).toBe(1000);
    await act(async () => { fireEvent.click(within(offer()!).getByRole('button', { name: 'Download my painting' })); });
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0].type).toBe('image/png');
    await waitFor(() => expect(offer()).toBeNull());
    expect(canvas?.width).toBe(0);
  });

  it('opens with the keyboard on Download my painting', async () => {
    await showMap();
    await paintOn();
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
    act(() => { h.set({ currentMap: mapWith({ id: 'map-b', name: 'Map B' }) }); });
    await waitFor(() => expect(offer()).toBeInTheDocument());
    await waitFor(() => expect(document.activeElement).toBe(within(offer()!).getByRole('button', { name: 'Download my painting' })));
  });

  it('is held as paint not saved is, until it is downloaded or discarded: a reload asks, the session is kept, Back stays', async () => {
    await act(() => new Promise((resolve) => setTimeout(resolve, 60)));
    window.history.pushState({}, '', '/dashboard');
    window.history.pushState({}, '', '/campaigns/c1');
    await showMap();
    await paintOn();
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
    act(() => { h.set({ currentMap: mapWith({ id: 'map-b', name: 'Map B' }) }); });
    await waitFor(() => expect(offer()).toBeInTheDocument());
    const reload = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(reload()).toBe(true);
    expect(hasUnsavedWork()).toBe(true);
    act(() => { window.history.back(); });
    await act(() => new Promise((resolve) => setTimeout(resolve, 60)));
    expect(window.location.pathname).toBe('/campaigns/c1');
    expect(offer()).toBeInTheDocument();
    await act(async () => { fireEvent.click(within(offer()!).getByRole('button', { name: 'Discard my painting' })); });
    await waitFor(() => expect(hasUnsavedWork()).toBe(false));
    expect(reload()).toBe(false);
  });

  it('says why when the viewer is no longer the GM, and Discard drops it and its draft', async () => {
    await showMap();
    await paintOn();
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
    act(() => { h.set({ userRole: 'PLAYER' }); });
    await waitFor(() => expect(offer()).toBeInTheDocument());
    expect(within(offer()!).getByText(/You are no longer the GM, so your painting of Map A cannot be saved/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mapmaker' })).toBeNull();
    await act(async () => { fireEvent.click(within(offer()!).getByRole('button', { name: 'Discard my painting' })); });
    await waitFor(() => expect(offer()).toBeNull());
    expect(drafts().headers.size).toBe(0);
  });

  it('is not offered when everything was saved', async () => {
    await showMap();
    await paintOn();
    act(() => { h.set({ currentMap: mapWith({ id: 'map-b', name: 'Map B' }) }); });
    await act(async () => { await Promise.resolve(); });
    expect(offer()).toBeNull();
  });
});

/**
 * On the compact layout Paint is in the map's More, so the band stays one
 * row, and its tools are a strip at the map's foot (PaintStrip), the map
 * live above it: the stack has no Paint panel there. A tablet turned across
 * the layouts keeps the paint, since the map stays mounted.
 */
describe('on the compact layout', () => {
  function Table({ compact }: { compact: boolean }) {
    return <LayoutProvider compact={compact}><MapCanvas /></LayoutProvider>;
  }
  async function showCompact(map = mapWith()) {
    h.set({ currentMap: map });
    const view = render(<Table compact />);
    pictures[0]?.load();
    await act(async () => { await Promise.resolve(); });
    return view;
  }
  const band = () => screen.getByRole('group', { name: 'Map tools' });
  const moreSheet = () => screen.getByRole('dialog', { name: 'Map controls' });
  const pressRow = (label: string) => {
    if (!screen.queryByRole('dialog', { name: 'Map controls' })) fireEvent.click(screen.getByRole('button', { name: 'More map controls' }));
    fireEvent.click(within(moreSheet()).getByRole('button', { name: label }));
  };
  const strip = () => screen.queryByRole('region', { name: 'Mapmaker' });

  it('offers Paint in More, not in the band, and opens its strip at the map\'s foot', async () => {
    await showCompact();
    await waitFor(() => {
      fireEvent.click(screen.getByRole('button', { name: 'More map controls' }));
      expect(within(moreSheet()).getByRole('button', { name: 'Mapmaker' })).toBeInTheDocument();
    });
    expect(within(band()).queryByRole('button', { name: 'Mapmaker' })).toBeNull();
    pressRow('Mapmaker');
    await waitFor(() => expect(strip()).toBeInTheDocument());
    expect(strip()!.closest('[data-map-dock]')).not.toBeNull();
    expect(strip()!.querySelector('[role="group"][aria-label="Tools"]')).not.toBeNull();
    // While it is on, More puts it away.
    pressRow('Put Mapmaker away');
    await waitFor(() => expect(strip()).toBeNull());
  });

  it('paints with one finger under the strip, and Done in the strip puts it away, the paint kept', async () => {
    await showCompact();
    await waitFor(() => {
      fireEvent.click(screen.getByRole('button', { name: 'More map controls' }));
      expect(within(moreSheet()).getByRole('button', { name: 'Mapmaker' })).toBeInTheDocument();
    });
    pressRow('Mapmaker');
    await waitFor(() => expect(strip()).toBeInTheDocument());
    const finger = contact('touch', 3);
    finger.down(input(), { clientX: 100, clientY: 100 });
    finger.move(input(), { clientX: 200, clientY: 140 });
    finger.move(input(), { clientX: 260, clientY: 160 });
    finger.up(input(), { clientX: 260, clientY: 160 });
    expect(strokesOn(pictureCanvas())).toHaveLength(1);
    fireEvent.click(within(strip()!).getByRole('button', { name: 'Done painting' }));
    await waitFor(() => expect(strip()).toBeNull());
    expect(usePaintStore.getState()).toMatchObject({ mapId: 'map-a', unsaved: true });
  });

  it("asks before the strip's Save writes over the picture, as the panel's does", async () => {
    await showCompact();
    await waitFor(() => {
      fireEvent.click(screen.getByRole('button', { name: 'More map controls' }));
      expect(within(moreSheet()).getByRole('button', { name: 'Mapmaker' })).toBeInTheDocument();
    });
    pressRow('Mapmaker');
    await waitFor(() => expect(strip()).toBeInTheDocument());
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
    await act(async () => { fireEvent.click(within(strip()!).getByRole('button', { name: 'Save' })); });
    const asked = screen.getByRole('dialog', { name: "Overwrite the map's picture?" });
    expect(h.replaceDrawnPicture).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(within(asked).getByRole('button', { name: 'Save over it' })); });
    await waitFor(() => expect(usePaintStore.getState().unsaved).toBe(false));
    expect(h.replaceDrawnPicture).toHaveBeenCalled();
  });

  it('keeps the paint, the picture and Paint on as the layout changes, a tablet turned', async () => {
    const view = await showCompact();
    await waitFor(() => {
      fireEvent.click(screen.getByRole('button', { name: 'More map controls' }));
      expect(within(moreSheet()).getByRole('button', { name: 'Mapmaker' })).toBeInTheDocument();
    });
    pressRow('Mapmaker');
    await waitFor(() => expect(strip()).toBeInTheDocument());
    const canvas = pictureCanvas();
    drag({ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
    view.rerender(<Table compact={false} />);
    expect(pictureCanvas()).toBe(canvas);
    expect(screen.getByRole('button', { name: 'Mapmaker' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('region', { name: 'Mapmaker' }).closest('[data-map-dock]')).toBeNull();
    view.rerender(<Table compact />);
    expect(pictureCanvas()).toBe(canvas);
    expect(strip()!.closest('[data-map-dock]')).not.toBeNull();
    expect(usePaintStore.getState()).toMatchObject({ mapId: 'map-a', unsaved: true });
  });
});
