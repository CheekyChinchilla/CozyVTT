/**
 * An edit of a map's fog, lights, walls or doors that the server refuses, or
 * never answers.
 *
 * The tools and panels draw an edit as they send it. Many were sent with nothing
 * to be answered through, so one that was not made stayed on the GM's screen:
 * ground they had covered, or a light they had put out, that the players still
 * saw. Each is told of now, and the page asks for what is stored until it has it.
 *
 * The stand-ins are those of MapCanvasWallLightCaps.test.tsx; the canvases
 * record what is drawn on them (test/recordingCanvas.ts). The view starts at 100%
 * with no pan: screen pixel (x, y) is map pixel (x, y).
 */

import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import type { CampaignMap } from '@/types';
import type { FogState, LightSource, WallSegment } from '@/types/walls';
import { mouse } from '@/test/pointer';
import { nextFrame, pictures, recordDrawing } from '@/test/recordingCanvas';
import { ASKED_AGAIN_AFTER_MS } from '../map/editsUnderWay';
import { NO_ANSWER_MESSAGE, WALL_LIGHT_ANSWER_TIMEOUT_MS } from '../map/wallLightCaps';

const h = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let version = 0;
  const state = { userRole: 'GM' as string, currentMap: null as unknown };
  const handlers = new Map<string, Set<(data: never) => void>>();
  const sent: Array<{ event: string; payload: unknown; answer?: (reply: unknown) => void }> = [];
  const raw = {
    connected: true,
    on(event: string, fn: (data: never) => void) {
      if (!handlers.has(event)) handlers.set(event, new Set());
      handlers.get(event)!.add(fn);
      return raw;
    },
    off(event: string, fn: (data: never) => void) {
      handlers.get(event)?.delete(fn);
      return raw;
    },
    emit(event: string, payload: unknown, answer?: (reply: unknown) => void) {
      sent.push({ event, payload, answer });
      return raw;
    },
  };
  return {
    state,
    handlers,
    sent,
    raw,
    notSent: vi.fn(),
    table: { joined: true },
    drawn: { fog: null as FogState | null },
    subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
    snapshot: () => version,
    set(patch: Partial<typeof state>) {
      Object.assign(state, patch);
      version += 1;
      listeners.forEach((l) => l());
    },
  };
});

// What the GM's fog is drawn from, as each frame draws it.
vi.mock('../map/layers/drawFog', () => ({ drawFog: (_ctx: unknown, { fogState }: { fogState: FogState | null }) => { h.drawn.fog = fogState; } }));

vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: () => undefined }) }));
vi.mock('@/contexts/CampaignContext', async () => {
  const { useSyncExternalStore } = await import('react');
  const mapActions = (await import('@/test/viewedMapContext')).mapActionsFor(() => h.state.currentMap, (map) => h.set({ currentMap: map }));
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
  const client = new Proxy({ getSocket: () => h.raw, on: h.raw.on, off: h.raw.off, sayNotSent: h.notSent, isAtTable: () => h.raw.connected && h.table.joined } as Record<string, unknown>, {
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

const BUSY = 'The server is busy with other requests, so this one was not made. Try again in a moment.';
const REFUSED = { ok: false, error: BUSY };
const WALL: WallSegment = { id: 'a1', x1: 100, y1: 100, x2: 200, y2: 100, type: 'wall' };
const DOOR: WallSegment = { id: 'd1', x1: 300, y1: 300, x2: 400, y2: 300, type: 'door-closed' };
const LAMP: LightSource = { id: 'l1', x: 500, y: 500, brightRadius: 1, dimRadius: 2, color: '#ffcc66', enabled: true };
const CELLS = 400;
const fogOf = (revealed: boolean): FogState => ({ fogCols: 20, fogRows: 20, cellPx: 50, revealed: new Array<boolean>(CELLS).fill(revealed) });

const MAP: CampaignMap = {
  id: 'map-a', campaignId: 'campaign-1', name: 'Mill', imageUrl: '/api/assets/maps/x', baseLayerUrl: '/api/assets/maps/x', spiritLayerUrl: null,
  width: 20, height: 20, gridSize: 50, imageCellSize: null, imageOffsetX: 0, imageOffsetY: 0, gridType: 'square', distanceUnit: 'ft', distancePerCell: null,
  feetPerSquare: 5, diagonalRule: 'flat', drawnBackground: null, wallSegments: [WALL, DOOR], lights: [LAMP],
  fogEnabled: true, lightingEnabled: false, globalIllumination: true, explorationEnabled: false,
  tokens: [], annotations: [], createdAt: '', updatedAt: '',
};

const px = (x: number, y: number) => ({ clientX: x, clientY: y });
function surface(): HTMLCanvasElement {
  const input = document.querySelector<HTMLCanvasElement>('canvas[class*="cursor-"]');
  if (!input) throw new Error('no input canvas');
  return input;
}
function click(at: { clientX: number; clientY: number }) {
  mouse.down(surface(), at, 0);
  mouse.up(surface(), at, 0);
}
function drag(from: { clientX: number; clientY: number }, to: { clientX: number; clientY: number }) {
  mouse.down(surface(), from, 0);
  mouse.move(surface(), to, 1);
  mouse.up(surface(), to, 0);
}
const sentOf = (event: string) => h.sent.filter((s) => s.event === event);
function fire(event: string, payload: unknown) {
  act(() => { h.handlers.get(event)?.forEach((fn) => (fn as (data: unknown) => void)(payload)); });
}
/** Answer each `event` sent so far, as the server answers its acknowledgement. */
function answerAll(event: string, reply: unknown) {
  const all = sentOf(event);
  expect(all.length).toBeGreaterThan(0);
  for (const { answer } of all) {
    if (!answer) throw new Error(`${event} was not sent with an acknowledgement`);
    act(() => { answer(reply); });
  }
}
const ASKS = { fog: 'fog:request_state', lights: 'lights:request', walls: 'walls:request' } as const;

recordDrawing();

beforeAll(() => {
  class RO { observe() {} unobserve() {} disconnect() {} }
  Object.defineProperty(window, 'ResizeObserver', { value: RO, configurable: true });
});

beforeEach(() => {
  h.sent.length = 0;
  h.handlers.clear();
  h.drawn.fog = null;
  h.raw.connected = true;
  h.table.joined = true;
  h.notSent.mockClear();
  useGameStore.getState().setTokens([]);
  h.set({ userRole: 'GM', currentMap: MAP });
});

/** The map as the GM has it open, its fog lifted everywhere, and nothing asked for since. */
function opened() {
  render(<MapCanvas />);
  pictures.find(({ src }) => src === MAP.imageUrl)?.load();
  fire('fog:updated', { mapId: MAP.id, fogState: fogOf(true) });
  h.sent.length = 0;
}

/** Pressed twice: the second confirms. */
const hideAll = () => {
  fireEvent.click(screen.getByText('Fog of War'));
  for (let presses = 0; presses < 2; presses += 1) fireEvent.click(screen.getByLabelText('Hide entire map'));
};
const lightPanel = () => { fireEvent.click(screen.getByText('Lights')); };
const pickLamp = () => {
  lightPanel();
  fireEvent.click(screen.getByText('Select'));
  click(px(500, 500));
};

/** Every edit a tool or a panel draws as it sends it, what it is of, and how it is made. */
const EDITS: Array<[string, keyof typeof ASKS, string, () => void]> = [
  ['all of the fog put back', 'fog', 'fog:operation', hideAll],
  ['a box of fog', 'fog', 'fog:operation', () => {
    fireEvent.click(screen.getByText('Fog of War'));
    fireEvent.click(screen.getByLabelText('Fog hide box'));
    drag(px(110, 110), px(190, 190));
  }],
  ['a light moved', 'lights', 'light:update', () => {
    lightPanel();
    fireEvent.click(screen.getByText('Select'));
    drag(px(500, 500), px(600, 600));
  }],
  ['a light deleted', 'lights', 'light:remove', () => {
    pickLamp();
    fireEvent.click(screen.getByText('Delete Light'));
  }],
  ['a wall split in two', 'walls', 'wall:split', () => {
    fireEvent.click(screen.getByText('Walls'));
    fireEvent.click(screen.getByLabelText('Wall split mode'));
    click(px(140, 103));
  }],
  ['a door opened', 'walls', 'wall:update', () => click(px(350, 300))],
];

describe.each(EDITS)('%s', (_what, of, event, make) => {
  it('says so and asks for what is stored where it is refused', () => {
    opened();
    make();
    expect(sentOf(ASKS[of])).toEqual([]);
    for (const { event: other } of h.sent.filter(({ answer }) => answer)) if (other !== event) answerAll(other, { ok: true });
    answerAll(event, REFUSED);
    expect(screen.getByText(BUSY)).toBeInTheDocument();
    expect(sentOf(ASKS[of])).toMatchObject([{ payload: { mapId: MAP.id } }]);
  });

  it('and where no answer comes, until it is told', () => {
    opened();
    vi.useFakeTimers();
    try {
      make();
      act(() => { vi.advanceTimersByTime(WALL_LIGHT_ANSWER_TIMEOUT_MS + 1); });
      expect(screen.getByText(NO_ANSWER_MESSAGE)).toBeInTheDocument();
      expect(sentOf(ASKS[of])).toHaveLength(1);
      act(() => { vi.advanceTimersByTime(ASKED_AGAIN_AFTER_MS + 1); });
      expect(sentOf(ASKS[of])).toHaveLength(2);
      if (of === 'fog') fire('fog:updated', { mapId: MAP.id, fogState: fogOf(true) });
      if (of === 'lights') fire('lights:replaced', { mapId: MAP.id, lights: [LAMP] });
      if (of === 'walls') fire('walls:replaced', { mapId: MAP.id, segments: [WALL, DOOR] });
      act(() => { vi.advanceTimersByTime(3 * ASKED_AGAIN_AFTER_MS); });
      expect(sentOf(ASKS[of])).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ['the connection is down', () => { h.raw.connected = false; }],
    ['the page has not joined again', () => { h.table.joined = false; }],
  ])('is not sent, then or later, where %s, and is told of', async (_why, leave) => {
    opened();
    // How many, without the arrow that says whether the panel is open.
    const count = () => screen.getByText('Lights').parentElement?.textContent?.match(/\(\d+\)/)?.[0];
    await nextFrame();
    const before = { fog: h.drawn.fog?.revealed, lights: count() };
    leave();
    make();
    await nextFrame();
    expect(h.sent).toEqual([]);
    expect(h.notSent).toHaveBeenCalled();
    expect({ fog: h.drawn.fog?.revealed, lights: count() }).toEqual(before);
  });

  it('is put back and told of at once where the sign-in is found to have ended as it comes', () => {
    opened();
    make();
    expect(sentOf(event)).not.toEqual([]);
    h.raw.connected = false;
    fire('campaign.access.revoked', { campaignId: 'campaign-1', reason: 'signed-out', message: 'Your sign-in has ended.' });
    expect(h.notSent).toHaveBeenCalled();
    expect(screen.queryByText(NO_ANSWER_MESSAGE)).toBeNull();
  });

  it('asks for nothing where it is made', () => {
    opened();
    make();
    for (const name of new Set(h.sent.filter(({ answer }) => answer).map((one) => one.event))) answerAll(name, { ok: true });
    expect(sentOf(ASKS[of])).toEqual([]);
  });
});

it('ground the GM covered and the server did not is shown to them as open again', async () => {
  opened();
  hideAll();
  await nextFrame();
  expect(h.drawn.fog?.revealed).toEqual(fogOf(false).revealed);

  answerAll('fog:operation', REFUSED);
  fire('fog:updated', { mapId: MAP.id, fogState: fogOf(true) });
  await nextFrame();
  expect(h.drawn.fog?.revealed).toEqual(fogOf(true).revealed);
});

it('a light the GM deleted and the server did not is back', () => {
  opened();
  pickLamp();
  fireEvent.click(screen.getByText('Delete Light'));
  const count = () => screen.getByText('Lights').parentElement?.textContent ?? '';
  expect(count()).not.toContain('(1)');
  answerAll('light:remove', REFUSED);
  fire('lights:replaced', { mapId: MAP.id, lights: [LAMP] });
  expect(count()).toContain('(1)');
});

it('an edit that got no answer and is made after all is drawn as anybody else\'s is', () => {
  opened();
  vi.useFakeTimers();
  try {
    pickLamp();
    fireEvent.click(screen.getByText('Delete Light'));
    act(() => { vi.advanceTimersByTime(WALL_LIGHT_ANSWER_TIMEOUT_MS + 1); });
  } finally {
    vi.useRealTimers();
  }
  fire('lights:replaced', { mapId: MAP.id, lights: [LAMP] });
  const { opId } = sentOf('light:remove')[0].payload as { opId: string };
  fire('light:removed', { mapId: MAP.id, lightId: LAMP.id, opId });
  expect(screen.getByText('Lights').parentElement?.textContent ?? '').not.toContain('(1)');
});

it('a player whose door is refused is told, and asks for the walls', () => {
  h.set({ userRole: 'PLAYER', currentMap: { ...MAP, fogEnabled: false } });
  opened();
  click(px(350, 300));
  answerAll('wall:update', { ok: false, error: 'You cannot see that door' });
  expect(screen.getByText('You cannot see that door')).toBeInTheDocument();
  expect(sentOf('walls:request')).toHaveLength(1);
});
