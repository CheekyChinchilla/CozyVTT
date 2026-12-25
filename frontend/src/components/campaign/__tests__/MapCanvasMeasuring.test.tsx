/**
 * The ruler and the spell area on the table, drawn as the page draws them:
 * what the label at the pointer reads, and where the line or the shape is.
 * On a map with no grid both work from the exact point, and on a map of
 * squares from its squares, beside it here.
 *
 * The stand-ins are those of MapCanvasLayerFault.test.tsx, with the layers
 * drawn into contexts that record their calls.
 */

import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { TokenLayer, TokenType, type CampaignMap, type Token } from '@/types';
import { recordDrawing, nextFrame, pictures, type Call } from '@/test/recordingCanvas';
import { contact, mouse } from '@/test/pointer';

const h = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let version = 0;
  const state = {
    userRole: 'GM' as string,
    currentMap: null as unknown,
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
  const campaign = { id: 'campaign-1', name: 'Test', spiritLayerEnabled: false, memberships: [], characters: [] };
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

/** 20 squares each way, of 50 pixels. */
function mapWith(extra: Partial<CampaignMap> = {}): CampaignMap {
  return {
    id: 'map-a', campaignId: 'campaign-1', name: 'Mill', imageUrl: '/api/assets/maps/x', baseLayerUrl: '', spiritLayerUrl: null,
    width: 20, height: 20, gridSize: 50, gridType: 'none', distanceUnit: 'ft', distancePerCell: null, feetPerSquare: 5, diagonalRule: 'flat',
    drawnBackground: null, tokens: [], annotations: [], wallSegments: [], lights: [],
    fogEnabled: false, lightingEnabled: false, globalIllumination: true, explorationEnabled: false, createdAt: '', updatedAt: '', ...extra,
  };
}

const mine = (x: number, y: number, side = 1): Token => ({
  id: 'tok-mine', name: 'Aldra', imageUrl: '', characterId: null, position: { x, y }, size: { width: side, height: side },
  layer: TokenLayer.TOKEN, visible: true, type: TokenType.PLAYER, conditions: [], rotation: 0, controlledBy: 'me',
  metadata: {}, disposition: null, hp: null, showHpBar: false, initiative: null, displayMode: 'full-art',
});

/** The container's size, as the layout gives it. */
const container = { width: 800, height: 600 };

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
  ({ left: 100, top: 50, right: 100 + container.width, bottom: 50 + container.height, width: container.width, height: container.height, x: 100, y: 50, toJSON: () => ({}) }) as DOMRect;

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
const layers = () => [...document.querySelectorAll('canvas')];

beforeEach(() => {
  h.sent.length = 0;
  h.handlers.clear();
  act(() => { useGameStore.getState().clearGameState(); });
  h.set({ userRole: 'GM', currentMap: mapWith() });
});

/** Where the map is on the screen: read off the overlay's own transform as it is drawn. */
let view = { zoom: 1, x: 0, y: 0 };
/** The overlay's calls in the latest frame. */
async function overlay(): Promise<Call[]> {
  await nextFrame();
  const calls = drawing.take(layers()[2]);
  const placed = calls.filter((c) => c.method === 'setTransform' && c.args[0] !== 1).pop() ?? calls.filter((c) => c.method === 'setTransform').pop();
  if (placed) view = { zoom: Number(placed.args[0]), x: Number(placed.args[4]), y: Number(placed.args[5]) };
  return calls.slice(calls.map((c) => c.method).lastIndexOf('clearRect') + 1);
}
const labels = (calls: Call[]) => calls.filter((c) => c.method === 'fillText').map((c) => c.args[0]);

async function open(map: CampaignMap, ...tokens: Token[]) {
  h.set({ currentMap: map });
  render(<MapCanvas />);
  act(() => { useGameStore.getState().setTokens(tokens, map.id); });
  for (const picture of [...pictures]) picture.load();
  await overlay();
}

/** The screen point at a position, in squares from the map's bottom left. */
const at = (x: number, y: number) => ({ clientX: 100 + view.x + x * 50 * view.zoom, clientY: 50 + view.y + (20 - y) * 50 * view.zoom });
function surface(): HTMLCanvasElement {
  const input = document.querySelector<HTMLCanvasElement>('canvas[class*="cursor-"]');
  if (!input) throw new Error('no input canvas');
  return input;
}
const click = (point: { clientX: number; clientY: number }) => { mouse.down(surface(), point); mouse.up(surface(), point); };
/** A point of a call, in squares from the map's bottom left. */
const placeOfCall = (calls: Call[], method: string) => {
  const call = calls.find((c) => c.method === method);
  return call && { x: Number((Number(call.args[0]) / 50).toFixed(3)), y: Number((20 - Number(call.args[1]) / 50).toFixed(3)) };
};
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const RULER = 'Ruler - measure distance';

describe('the ruler on a map with no grid', () => {
  it('runs from the exact point clicked to the pointer, and reads the straight line alone', async () => {
    await open(mapWith());
    press(RULER);
    click(at(2.3, 3.1));
    mouse.move(surface(), at(5.5, 4.3));
    const calls = await overlay();
    expect(placeOfCall(calls, 'moveTo')).toEqual({ x: 2.3, y: 3.1 });
    expect(placeOfCall(calls, 'lineTo')).toEqual({ x: 5.5, y: 4.3 });
    // 3.418 squares' worth of 5 ft.
    expect(labels(calls)).toEqual(['17 ft']);
  });

  it('follows the pointer from one point to the next within one square', async () => {
    await open(mapWith());
    press(RULER);
    click(at(2, 3));
    mouse.move(surface(), at(5.1, 3));
    expect(labels(await overlay())).toEqual(['16 ft']);
    mouse.move(surface(), at(5.8, 3));
    expect(labels(await overlay())).toEqual(['19 ft']);
  });

  it("is in the map's unit, to one decimal place", async () => {
    await open(mapWith({ distanceUnit: 'm', distancePerCell: 1.5, feetPerSquare: 2 }));
    press(RULER);
    click(at(2.3, 3.1));
    mouse.move(surface(), at(5.5, 4.3));
    expect(labels(await overlay())).toEqual(['5.1 m']);
  });

  it("starts at the middle of a player's token", async () => {
    h.set({ userRole: 'PLAYER' });
    await open(mapWith(), mine(3.5, 4.24, 2));
    press(RULER);
    mouse.move(surface(), at(8.5, 5.24));
    const calls = await overlay();
    expect(placeOfCall(calls, 'moveTo')).toEqual({ x: 4.5, y: 5.24 });
    expect(labels(calls)).toEqual(['20 ft']);
  });

  it('ends exactly where a finger lifts', async () => {
    await open(mapWith());
    press(RULER);
    const finger = contact('touch', 5);
    finger.down(surface(), at(2.3, 3.1));
    finger.move(surface(), at(4, 4));
    finger.move(surface(), at(5.5, 4.3));
    finger.up(surface(), at(5.5, 4.3));
    finger.leave(surface());
    const calls = await overlay();
    expect(placeOfCall(calls, 'lineTo')).toEqual({ x: 5.5, y: 4.3 });
    expect(labels(calls)).toEqual(['17 ft']);
  });
});

describe('the ruler on a map of squares', () => {
  it('runs from the middle of one square to the middle of another, and counts them', async () => {
    await open(mapWith({ gridType: 'square' }));
    press(RULER);
    click(at(2.3, 3.1));
    mouse.move(surface(), at(5.6, 4.3));
    const calls = await overlay();
    expect(placeOfCall(calls, 'moveTo')).toEqual({ x: 2.5, y: 3.5 });
    expect(placeOfCall(calls, 'lineTo')).toEqual({ x: 5.5, y: 4.5 });
    expect(labels(calls)).toEqual(['15 ft  (3 sq)']);
  });

  it("starts at the square a player's token is on", async () => {
    h.set({ userRole: 'PLAYER' });
    await open(mapWith({ gridType: 'square' }), mine(3, 4, 2));
    press(RULER);
    mouse.move(surface(), at(8.5, 4.5));
    const calls = await overlay();
    expect(placeOfCall(calls, 'moveTo')).toEqual({ x: 3.5, y: 4.5 });
    expect(labels(calls)).toEqual(['25 ft  (5 sq)']);
  });
});
