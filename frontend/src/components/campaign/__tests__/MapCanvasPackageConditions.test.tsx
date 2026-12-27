/**
 * The map draws a token's condition badges by its campaign's game system.
 * In a campaign of an installed package they show the package's
 * abbreviations once the page holds its definition; until then they are
 * drawn as for no system, and drawn again when the definition comes or an
 * update drops it.
 *
 * The stand-ins are those of MapCanvasLayerFault.test.tsx.
 */

import { it, expect, vi, beforeAll, beforeEach, afterAll, afterEach } from 'vitest';
import { render, act } from '@testing-library/react';
import type { CampaignMap, Token } from '@/types';
import { recordDrawing, nextFrame, pictures, type Call } from '@/test/recordingCanvas';

const h = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let version = 0;
  const state = { currentMap: null as unknown, gameSystem: 'brine-and-bellows' as string | null };
  const raw = { on: () => raw, off: () => raw, emit: () => raw };
  return {
    state,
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
  return {
    useCampaign: () => {
      useSyncExternalStore(h.subscribe, h.snapshot);
      return {
        currentMap: h.state.currentMap,
        viewedMap: h.state.currentMap,
        setCurrentMap: noop,
        ...mapActions,
        userRole: 'GM',
        campaign: { id: 'campaign-1', name: 'Tide Flats', spiritLayerEnabled: false, memberships: [], characters: [], gameSystem: h.state.gameSystem },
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
  const client = new Proxy({ getSocket: () => h.raw } as Record<string, unknown>, {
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

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'me', displayName: 'Me' } }) }));
vi.mock('@/services/map.service', () => ({
  default: { updateMap: vi.fn().mockResolvedValue({}), getMaps: vi.fn().mockResolvedValue([]), getMap: vi.fn() },
}));
vi.mock('@/services/api', () => {
  const client = new Proxy({}, { get: () => vi.fn().mockResolvedValue({}) });
  return { api: client, default: client };
});

import MapCanvas from '../MapCanvas';
import { useGameStore } from '@/stores/gameStore';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';

function mapWith(): CampaignMap {
  return {
    id: 'map-a', campaignId: 'campaign-1', name: 'Quay', imageUrl: '/api/assets/maps/x',
    width: 20, height: 20, gridSize: 50, tokens: [], wallSegments: [], lights: [],
    fogEnabled: false, lightingEnabled: false, globalIllumination: true, explorationEnabled: false,
  } as unknown as CampaignMap;
}

/** Wide enough at the zoom the map opens at for both its badges to have their code. */
const gull: Token = {
  id: 'tok-gull', name: 'Gull', imageUrl: '', position: { x: 5, y: 13 }, size: { width: 3, height: 3 },
  layer: 'token', visible: true, type: 'npc', conditions: ['Soaked', 'Invisible'],
} as unknown as Token;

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

beforeEach(() => {
  clearInstalledSystems();
  useGameStore.getState().setTokens([]);
  h.set({ currentMap: mapWith(), gameSystem: EXAMPLE_ID });
});

afterEach(() => clearInstalledSystems());

/** The texts drawn on the token layer since it was last read, the token's letter left out. */
function badgeTexts(calls: Call[]): unknown[] {
  return calls.filter((c) => c.method === 'fillText').map((c) => c.args[0]).filter((text) => text !== 'G');
}

/** Opens the map with the gull on it and reads what has been drawn so far. */
async function openMap(): Promise<HTMLCanvasElement> {
  render(<MapCanvas />);
  act(() => { useGameStore.getState().setTokens([gull]); });
  pictures.find((p) => p.src === '/api/assets/maps/x')!.load();
  await nextFrame();
  const tokenLayer = document.querySelectorAll('canvas')[1];
  return tokenLayer;
}

it("draws the package's abbreviations once its definition is held", async () => {
  holdListedSystems([exampleRow()]);
  holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
  const tokenLayer = await openMap();
  expect(badgeTexts(drawing.take(tokenLayer))).toEqual(['SK', 'IN']);
});

it('draws the badges as for no system until the definition comes, then again with its abbreviations', async () => {
  holdListedSystems([exampleRow()]);
  const tokenLayer = await openMap();
  expect(badgeTexts(drawing.take(tokenLayer))).toEqual(['SO', 'IV']);

  act(() => { holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage()); });
  await nextFrame();
  expect(badgeTexts(drawing.take(tokenLayer))).toEqual(['SK', 'IN']);
});

it('draws them as for no system again when an update drops the definition held', async () => {
  holdListedSystems([exampleRow()]);
  holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
  const tokenLayer = await openMap();
  drawing.take(tokenLayer);

  act(() => { holdListedSystems([exampleRow({ checksum: 'b'.repeat(64) })]); });
  await nextFrame();
  expect(badgeTexts(drawing.take(tokenLayer))).toEqual(['SO', 'IV']);
});

it("draws a built-in system's campaign's badges as before, whatever package is held", async () => {
  holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
  h.set({ gameSystem: 'FIFTH_EDITION' });
  const tokenLayer = await openMap();
  expect(badgeTexts(drawing.take(tokenLayer))).toEqual(['SO', 'IV']);
});
