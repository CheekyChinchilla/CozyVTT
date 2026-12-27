/**
 * The map's picture as MapCanvas draws it: where its placement puts it, and
 * never past the map's edge.
 *
 * Fog and darkness cover the map and nothing past it. A picture lined up on a
 * map too small for it, which a script can store, would be drawn past them,
 * and a player would see art the GM has not revealed.
 *
 * The stand-ins are those of MapCanvasLayerFault.test.tsx.
 */

import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import type { CampaignMap, Token } from '@/types';
import { mouse } from '@/test/pointer';
import { FakeImage, recordDrawing, nextFrame, pictures, type Call } from '@/test/recordingCanvas';

const h = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let version = 0;
  const state = {
    userRole: 'GM' as string,
    currentMap: null as unknown,
    spiritLayerEnabled: false as boolean,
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
vi.mock('@/contexts/CampaignContext', async () => {
  const { useSyncExternalStore } = await import('react');
  const mapActions = (await import('@/test/viewedMapContext')).mapActionsFor(() => h.state.currentMap, () => undefined);
  const noop = () => undefined;
  const campaign = {
    id: 'campaign-1', name: 'Test', memberships: [], characters: [],
    get spiritLayerEnabled() { return h.state.spiritLayerEnabled; },
  };
  return {
    useCampaign: () => {
      useSyncExternalStore(h.subscribe, h.snapshot);
      return {
        currentMap: h.state.currentMap,
        viewedMap: h.state.currentMap,
        setCurrentMap: noop,
        ...mapActions,
        userRole: h.state.userRole,
        campaign,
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
  const client = new Proxy({
    getSocket: () => h.raw,
    onMapPinged: (fn: (data: never) => void) => { h.raw.on('map.pinged', fn); },
    emitTokenMoveStart: record('token.move.start'),
    emitTokenMove: record('token.move'),
    emitTokenMoveEnd: record('token.move.end'),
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
  default: { updateMap: vi.fn().mockResolvedValue({}), getMaps: vi.fn().mockResolvedValue([]), getMap: vi.fn() },
}));

vi.mock('@/services/api', () => {
  const client = new Proxy({}, { get: () => vi.fn().mockResolvedValue({}) });
  return { api: client, default: client };
});

import MapCanvas from '../MapCanvas';
import { useGameStore } from '@/stores/gameStore';

class StillResizeObserver {
  observe() { return undefined; }
  unobserve() { return undefined; }
  disconnect() { return undefined; }
}

function stillMatchMedia(query: string): MediaQueryList {
  return {
    matches: false, media: query, onchange: null,
    addEventListener: () => undefined, removeEventListener: () => undefined,
    addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false,
  } as unknown as MediaQueryList;
}

const originalDivRect = HTMLDivElement.prototype.getBoundingClientRect;
const originalCanvasRect = HTMLCanvasElement.prototype.getBoundingClientRect;
const rect = () =>
  ({ left: 100, top: 50, right: 900, bottom: 650, width: 800, height: 600, x: 100, y: 50, toJSON: () => ({}) }) as DOMRect;

beforeAll(() => {
  Object.defineProperty(window, 'ResizeObserver', { value: StillResizeObserver, configurable: true });
  Object.defineProperty(window, 'matchMedia', { value: stillMatchMedia, configurable: true, writable: true });
  Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true, writable: true });
  HTMLDivElement.prototype.getBoundingClientRect = rect;
  HTMLCanvasElement.prototype.getBoundingClientRect = rect;
});

afterAll(() => {
  HTMLDivElement.prototype.getBoundingClientRect = originalDivRect;
  HTMLCanvasElement.prototype.getBoundingClientRect = originalCanvasRect;
});

const drawing = recordDrawing();

const PICTURE = '/api/assets/maps/x';
const SPIRIT = '/api/assets/maps/spirit';

/** A 20 by 20 map of 50 pixel squares: 1,000 by 1,000 map pixels. */
function mapWith(extra: Record<string, unknown> = {}): CampaignMap {
  return {
    id: 'map-a', campaignId: 'campaign-1', name: 'Map A', imageUrl: PICTURE,
    width: 20, height: 20, gridSize: 50, gridType: 'square',
    imageCellSize: null, imageOffsetX: 0, imageOffsetY: 0,
    tokens: [], wallSegments: [], lights: [],
    fogEnabled: false, lightingEnabled: false, globalIllumination: true, explorationEnabled: false,
    ...extra,
  } as unknown as CampaignMap;
}
const lined = (imageCellSize: unknown, imageOffsetX: unknown = 0, imageOffsetY: unknown = 0) => ({ imageCellSize, imageOffsetX, imageOffsetY });

const mine = { id: 'tok-me', name: 'Me', imageUrl: '', position: { x: 5, y: 13 }, size: { width: 1, height: 1 }, layer: 'token', visible: true, type: 'player', conditions: [], controlledBy: 'me' } as unknown as Token;

const layers = () => [...document.querySelectorAll('canvas')];

interface Drawn { src: string; from: number[] | null; to: number[] }
/** Each time a picture, or a canvas copied from the map's own, was drawn in these calls. */
const picturesIn = (calls: Call[]): Drawn[] => calls
  .filter((c) => c.method === 'drawImage' && c.args[0] instanceof FakeImage)
  .map(({ args }) => {
    const numbers = args.slice(1).map((n) => Math.round(Number(n) * 1000) / 1000);
    return { src: (args[0] as FakeImage).src, from: numbers.length > 4 ? numbers.slice(0, 4) : null, to: numbers.slice(-4) };
  });

/** The last picture asked for at an address, loaded at a size. */
function load(src: string, naturalWidth: number, naturalHeight: number) {
  const picture = pictures.filter((p) => p.src === src).pop();
  if (!picture) throw new Error(`no picture was asked for at ${src}`);
  Object.assign(picture, { naturalWidth, naturalHeight });
  picture.load();
  return picture;
}

async function show(map: CampaignMap, size: [number, number], userRole = 'PLAYER') {
  h.set({ userRole, currentMap: map });
  const shown = render(<MapCanvas />);
  act(() => { useGameStore.getState().setTokens([mine]); });
  load(PICTURE, ...size);
  await nextFrame();
  return shown;
}

/** Every picture drawn on any canvas since the last look, the ones off the screen included. */
const drawnAnywhere = () => [...drawing.recorded.values()].flatMap(picturesIn);

beforeEach(() => {
  h.sent.length = 0;
  h.handlers.clear();
  useGameStore.getState().setTokens([]);
  h.set({ userRole: 'GM', currentMap: mapWith(), spiritLayerEnabled: false });
});

describe("the map's picture", () => {
  it('is stretched over the whole map on a map that was never lined up, as before', async () => {
    await show(mapWith(), [1408, 704]);
    expect(picturesIn(drawing.take(layers()[0])).pop()).toEqual({ src: PICTURE, from: null, to: [0, 0, 1000, 1000] });
  });

  it('is drawn at its own shape where its placement puts it', async () => {
    await show(mapWith(lined(100, 40, 0)), [1700, 900]);
    expect(picturesIn(drawing.take(layers()[0])).pop()).toEqual({ src: PICTURE, from: null, to: [30, 0, 850, 450] });
  });

  it.each([
    ['text', lined('100', 0, 0)], ['zero', lined(0)], ['less than nothing', lined(-50)], ['past its limits', lined(1e9)],
    ['an offset past the square', lined(100, 100, 0)], ['an offset that is no number', lined(100, NaN, 0)],
    ['nothing at all', lined(undefined, undefined, undefined)],
  ])('is stretched where the stored placement is %s', async (_what, stored) => {
    await show(mapWith(stored), [1700, 900]);
    expect(picturesIn(drawing.take(layers()[0])).pop()?.to).toEqual([0, 0, 1000, 1000]);
  });

  it('moves as soon as its placement is changed', async () => {
    await show(mapWith(lined(100)), [1700, 900]);
    drawing.take(layers()[0]);
    h.set({ currentMap: mapWith(lined(50)) });
    act(() => undefined);
    await nextFrame();
    expect(picturesIn(drawing.take(layers()[0])).pop()).toEqual({ src: PICTURE, from: [0, 0, 1000, 900], to: [0, 0, 1000, 900] });
  });
});

describe('the hexes over it', () => {
  const linesDrawn = () => drawing.take(layers()[0]).filter(({ method }) => method === 'lineTo').length;

  it.each(['hex-rows', 'hex-columns'])('are drawn on a map of them, and Toggle Grid hides and shows them (%s)', async (gridType) => {
    await show(mapWith({ gridType }), [1000, 1000]);
    // 20 cells by 20 hold 22 or 23 lines of 20 or 21 hexes, three sides each.
    expect(linesDrawn()).toBeGreaterThan(3 * 22 * 20);
    fireEvent.click(screen.getByRole('button', { name: 'Toggle Grid' }));
    await nextFrame();
    expect(linesDrawn()).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Toggle Grid' }));
    await nextFrame();
    expect(linesDrawn()).toBeGreaterThan(3 * 22 * 20);
  });

  it('are not drawn again while a map of many is moved, but copied', async () => {
    // Fitted at 54%: more than 11,000 hexes in view, 5.4 pixels across.
    await show(mapWith({ gridType: 'hex-rows', width: 100, height: 100, gridSize: 10 }), [1000, 1000]);
    const since = () => {
      const calls = [...drawing.recorded.values()].flatMap((own) => own.splice(0));
      return {
        lines: calls.filter(({ method }) => method === 'lineTo').length,
        copies: calls.filter(({ method, args }) => method === 'drawImage' && args[0] instanceof HTMLCanvasElement).map(({ args }) => args.slice(1)),
      };
    };
    expect(since().lines).toBeGreaterThan(3 * 11_000);
    const surface = document.querySelector('canvas[class*="cursor-"]');
    if (!surface) throw new Error('no input canvas');
    mouse.down(surface, { clientX: 500, clientY: 350 });
    mouse.move(surface, { clientX: 510, clientY: 355 }, 1);
    await nextFrame();
    // To be kept, now that the map is at this zoom for a second frame.
    expect(since().copies).toHaveLength(1);
    mouse.move(surface, { clientX: 520, clientY: 361 }, 1);
    await nextFrame();
    const first = since();
    mouse.move(surface, { clientX: 547, clientY: 380 }, 1);
    await nextFrame();
    const second = since();
    mouse.up(surface, { clientX: 547, clientY: 380 });
    expect([first.lines, second.lines]).toEqual([0, 0]);
    expect([first.copies.length, second.copies.length]).toEqual([1, 1]);
    expect(second.copies).not.toEqual(first.copies);
  });

  it.each<[string, (shown: Awaited<ReturnType<typeof show>>) => void]>([
    ['Toggle Grid hides them', () => { fireEvent.click(screen.getByRole('button', { name: 'Toggle Grid' })); }],
    ['the map is left', ({ unmount }) => { unmount(); }],
  ])('are kept no longer once %s', async (_when, end) => {
    const shown = await show(mapWith({ gridType: 'hex-rows', width: 100, height: 100, gridSize: 10 }), [1000, 1000]);
    const surface = document.querySelector('canvas[class*="cursor-"]');
    if (!surface) throw new Error('no input canvas');
    mouse.down(surface, { clientX: 500, clientY: 350 });
    mouse.move(surface, { clientX: 520, clientY: 361 }, 1);
    await nextFrame();
    mouse.up(surface, { clientX: 520, clientY: 361 });
    // The one canvas drawn on that is on no page.
    const kept = [...drawing.recorded].filter(([canvas, calls]) => !canvas.isConnected && canvas.width > 0 && calls.some(({ method }) => method === 'stroke')).map(([canvas]) => canvas);
    expect(kept).toHaveLength(1);
    end(shown);
    await nextFrame();
    expect([kept[0].width, kept[0].height]).toEqual([0, 0]);
  });
});

describe('a picture larger than its map, to a player', () => {
  // At 25 of its pixels to a square it covers 80 by 60 squares of a map of 20 by 20.
  const PAST_THE_EDGE = lined(25, 10, 5);
  const inside = ([x, y, w, h]: number[]) => x >= 0 && y >= 0 && x + w <= 1000 && y + h <= 1000;

  it.each<[string, Record<string, unknown>]>([
    ['under fog', { fogEnabled: true }],
    ['on a lit map', { lightingEnabled: true, globalIllumination: false }],
    ['on a lit map with explored areas kept', { lightingEnabled: true, globalIllumination: false, explorationEnabled: true }],
    ['on a lit map under fog', { fogEnabled: true, lightingEnabled: true }],
  ])('is cut at the map\'s edge %s', async (_how, more) => {
    await show(mapWith({ ...PAST_THE_EDGE, spiritLayerUrl: SPIRIT, ...more }), [2000, 1500]);
    const tellExplored = [...h.handlers.get('exploration:state') ?? []];
    expect(tellExplored).not.toHaveLength(0);
    tellExplored.forEach((fn) => fn({ mapId: 'map-a', userId: 'me', cells: [0, 1, 21] } as never));
    h.set({ spiritLayerEnabled: true });
    load(SPIRIT, 400, 300);
    await nextFrame();
    const drawn = drawnAnywhere();
    expect(new Set(drawn.map(({ src }) => src))).toEqual(new Set([PICTURE, SPIRIT]));
    expect(drawn.filter(({ to }) => !inside(to))).toEqual([]);
    // And what is inside is the right part of it: 1,000 map pixels less the 30 before its corner are 485 of its own.
    expect(drawn.find(({ src }) => src === PICTURE)).toEqual({ src: PICTURE, from: [0, 0, 485, 480], to: [30, 40, 970, 960] });
  });
});

describe('the spirit layer picture', () => {
  it("covers exactly what the map's own picture covers, whatever its size", async () => {
    h.set({ spiritLayerEnabled: true });
    await show(mapWith({ ...lined(100, 40, 0), spiritLayerUrl: SPIRIT }), [1700, 900]);
    load(SPIRIT, 640, 480);
    await nextFrame();
    expect(picturesIn(drawing.take(layers()[0])).filter(({ src }) => src === SPIRIT).pop()).toEqual({ src: SPIRIT, from: null, to: [30, 0, 850, 450] });
  });

  it("is cut with the map's own picture, at the same part of it", async () => {
    h.set({ spiritLayerEnabled: true });
    await show(mapWith({ ...lined(25), spiritLayerUrl: SPIRIT }), [2000, 1000]);
    load(SPIRIT, 400, 400);
    await nextFrame();
    expect(picturesIn(drawing.take(layers()[0])).filter(({ src }) => src === SPIRIT).pop()).toEqual({ src: SPIRIT, from: [0, 0, 100, 200], to: [0, 0, 1000, 1000] });
  });
});

describe('a new picture for a lined-up map', () => {
  const NEW = '/api/assets/maps/y';

  it('leaves the one before it where it was until it has loaded', async () => {
    await show(mapWith(lined(100, 40, 0)), [1700, 900]);
    drawing.take(layers()[0]);

    // One save: a picture twice as sharp, and the placement that fits it.
    h.set({ currentMap: mapWith({ imageUrl: NEW, ...lined(200, 80, 0) }) });
    act(() => undefined);
    await nextFrame();
    const waiting = picturesIn(drawing.take(layers()[0]));
    expect(waiting).not.toHaveLength(0);
    expect(waiting.filter(({ src, to }) => src !== PICTURE || to.join() !== '30,0,850,450')).toEqual([]);

    await load(NEW, 3400, 1800).decoded();
    await nextFrame();
    expect(picturesIn(drawing.take(layers()[0])).pop()).toEqual({ src: NEW, from: null, to: [30, 0, 850, 450] });
  });
});

// A wall brushed with nothing to snap to is moved onto the picture's lines.
describe('the wall brush on a lined-up map', () => {
  it('looks for them in the picture as it is drawn on the map', async () => {
    await show(mapWith({ ...lined(100, 40, 0), gridType: 'none' }), [1700, 900], 'GM');
    fireEvent.click(screen.getByText('Walls'));
    fireEvent.click(screen.getByLabelText('Brush wall mode'));
    const surface = document.querySelector('canvas[class*="cursor-"]');
    if (!surface) throw new Error('no input canvas');
    // The fitted view: 54%, centred in 800 by 600 at (100, 50) of the page.
    const onPage = (x: number, y: number) => ({ clientX: 230 + x * 0.54, clientY: 80 + y * 0.54 });
    mouse.down(surface, onPage(300, 200));
    mouse.move(surface, onPage(400, 200), 1);
    mouse.up(surface, onPage(400, 200));

    // Two canvases' worth, one for each end: 30 pixels about it, and two more to compare with.
    const looked = [...drawing.recorded].filter(([canvas]) => canvas.width === 63 && canvas.height === 63).flatMap(([, calls]) => picturesIn(calls));
    expect(looked.map(({ to }) => to.map(Math.round))).toEqual([[269, 169, 63, 63], [369, 169, 63, 63]]);
    // The picture starts 30 in from the map's edge, at half its size.
    for (const { from, to } of looked) {
      expect(from?.map(Math.round)).toEqual([(to[0] - 30) * 2, to[1] * 2, 126, 126].map(Math.round));
    }
  });
});
