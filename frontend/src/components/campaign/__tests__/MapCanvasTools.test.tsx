/**
 * What each map tool sends, and which tool a click goes to, driven through
 * MapCanvas: the GM's wall, light and fog tools, doors, the ruler and the AoE
 * template, and the right button. These describe the current behaviour, so
 * moving the input handling into per-tool modules can be shown to change
 * nothing. A test marked "as it is" pins something known to be wrong; the fix
 * changes that test on purpose.
 *
 * The stand-ins are those of MapCanvasInput.test.tsx and
 * MapCanvasEditing.test.tsx: the role and current map live in a store the
 * test changes, and the socket records what the page sends and delivers
 * server events to the listeners the page registered. Canvas drawing is
 * switched off, so the view starts at 100% with no pan: screen pixel (x, y)
 * is map pixel (x, y), and a square is 50 pixels.
 */

import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { Profiler } from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { TokenType, type CampaignMap, type Token } from '@/types';
import type { LightSource, WallSegment } from '@/types/walls';
import { mouse } from '@/test/pointer';
import { recordDrawing, nextFrame, pictures } from '@/test/recordingCanvas';

const h = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let version = 0;
  const state = {
    userRole: 'GM' as string,
    currentMap: null as unknown,
    playerSpiritVisible: false as boolean,
  };
  const handlers = new Map<string, Set<(data: never) => void>>();
  const sent: Array<[string, unknown]> = [];
  const updateToken = vi.fn();
  const addToken = vi.fn();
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
    updateToken,
    addToken,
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
  const mapActions = (await import('@/test/viewedMapContext')).mapActionsFor(() => h.state.currentMap, (map) => h.set({ currentMap: map }));
  const noop = () => undefined;
  const setCurrentMap = (next: unknown) => {
    h.set({ currentMap: typeof next === 'function' ? (next as (p: unknown) => unknown)(h.state.currentMap) : next });
  };
  const campaign = { id: 'campaign-1', name: 'Test', spiritLayerEnabled: false, memberships: [], characters: [] };
  return {
    useCampaign: () => {
      useSyncExternalStore(h.subscribe, h.snapshot);
      return {
        currentMap: h.state.currentMap,
        viewedMap: h.state.currentMap,
        setCurrentMap,
        ...mapActions,
        userRole: h.state.userRole,
        campaign,
        updateCampaignSpiritLayer: noop,
        gmViewBothPlanes: false,
        playerSpiritVisible: h.state.playerSpiritVisible,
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
    onMapChanged: (cb: (data: never) => void) => { h.raw.on('map.changed', cb); },
    off: (event: string, cb: (data: never) => void) => { h.raw.off(event, cb); },
    onSpiritLayerToggled: (cb: (data: never) => void) => { h.raw.on('spirit_layer.toggled', cb); },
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
  const client = new Proxy({}, {
    get: (_target, prop: string) =>
      prop === 'updateToken' ? h.updateToken : prop === 'addToken' ? h.addToken : vi.fn().mockResolvedValue({}),
  });
  return { api: client, default: client };
});

import MapCanvas from '../MapCanvas';
import { useGameStore } from '@/stores/gameStore';
import mapService from '@/services/map.service';

const seg = (id: string, x1: number, y1: number, x2: number, y2: number, type: WallSegment['type'] = 'wall'): WallSegment =>
  ({ id, x1, y1, x2, y2, type });

/** A plain wall along y 100 from x 100 to 200, and another from 300 to 400. */
const WALL_A = seg('a1', 100, 100, 200, 100);
const WALL_B = seg('a2', 300, 100, 400, 100);

function mapWith(extra: Partial<CampaignMap> = {}): CampaignMap {
  return {
    id: 'map-a',
    campaignId: 'campaign-1',
    name: 'Map A',
    imageUrl: '/api/assets/maps/x',
    width: 20,
    height: 20,
    gridSize: 50,
    tokens: [],
    wallSegments: [WALL_A, WALL_B],
    lights: [],
    fogEnabled: false,
    lightingEnabled: false,
    globalIllumination: true,
    explorationEnabled: false,
    ...extra,
  } as unknown as CampaignMap;
}

/** A one-square token; grid y counts up from the bottom row, 0, to the top, 19. */
function token(id: string, name: string, x: number, y: number, extra: Partial<Token> = {}): Token {
  return {
    id, name, imageUrl: '', position: { x, y }, size: { width: 1, height: 1 },
    layer: 'token', visible: true, type: 'npc', conditions: [], ...extra,
  } as unknown as Token;
}

/** Map pixel (x, y), which at 100% and no pan is the same screen pixel. */
const px = (x: number, y: number) => ({ clientX: x, clientY: y });
/** The centre of square (x, y). */
const square = (x: number, y: number) => px(x * 50 + 25, (19 - y) * 50 + 25);

function surface(): HTMLCanvasElement {
  const input = document.querySelector<HTMLCanvasElement>('canvas[class*="cursor-"]');
  if (!input) throw new Error('no input canvas');
  return input;
}

const down = (p: { clientX: number; clientY: number }, extra: Record<string, unknown> = {}) =>
  mouse.down(surface(), p, 0, extra);
const move = (p: { clientX: number; clientY: number }, buttons = 1) =>
  mouse.move(surface(), p, buttons);
const up = (p: { clientX: number; clientY: number }, button = 0) =>
  mouse.up(surface(), p, button);
function click(p: { clientX: number; clientY: number }, extra: Record<string, unknown> = {}) {
  down(p, extra);
  up(p);
}
function drag(from: { clientX: number; clientY: number }, ...to: Array<{ clientX: number; clientY: number }>) {
  down(from);
  for (const p of to) move(p);
  up(to[to.length - 1] ?? from);
}

function sentOf(event: string): unknown[] {
  return h.sent.filter(([e]) => e === event).map(([, p]) => p);
}
const lastOf = (event: string): unknown => sentOf(event).slice(-1)[0];
/** The walls the last bulk replace sent, without their generated ids. */
function lastWalls(): Array<Omit<WallSegment, 'id'> & { id?: string }> {
  const sentNow = lastOf('walls:replace') as { segments: WallSegment[] } | undefined;
  if (!sentNow) throw new Error('no walls:replace was sent');
  return sentNow.segments.map((s) => (['a1', 'a2', 'd1'].includes(s.id) ? s : { ...s, id: undefined }));
}
const press = (key: string, opts: { ctrlKey?: boolean; shiftKey?: boolean } = {}) =>
  fireEvent.keyDown(document.body, { key, ...opts });

function fire(event: string, payload: unknown) {
  act(() => {
    h.handlers.get(event)?.forEach((fn) => (fn as (data: unknown) => void)(payload));
  });
}

function show(...tokens: Token[]) {
  act(() => { useGameStore.getState().setTokens(tokens); });
}

function wallTool(label: string) {
  fireEvent.click(screen.getByText('Walls'));
  fireEvent.click(screen.getByLabelText(label));
}

const readout = () => screen.queryByText(/^\(-?\d+, -?\d+\)$/)?.textContent ?? null;
const rulerOn = () => screen.queryByTitle(/^Ruler color:/) !== null;
const aoeOn = () => screen.queryByText('AoE Shape') !== null;

beforeAll(() => {
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', { value: () => null, configurable: true });
  class RO { observe() {} unobserve() {} disconnect() {} }
  Object.defineProperty(window, 'ResizeObserver', { value: RO, configurable: true });
});

beforeEach(() => {
  h.sent.length = 0;
  h.handlers.clear();
  h.updateToken.mockReset().mockResolvedValue({});
  h.addToken.mockReset().mockResolvedValue({ token: token('tok-new', 'Aria', 2, 17) });
  useGameStore.getState().setTokens([]);
  h.set({ userRole: 'GM', currentMap: mapWith(), playerSpiritVisible: false });
});

describe('the wall draw tool', () => {
  it('sends a wall for each click after the first, snapped to the grid', () => {
    render(<MapCanvas />);
    wallTool('Wall draw mode');

    click(px(102, 98));
    expect(sentOf('wall:add')).toEqual([]);
    click(px(248, 252));
    click(px(248, 402));

    expect(sentOf('wall:add').map((p) => (p as { segment: WallSegment }).segment)).toEqual([
      expect.objectContaining({ x1: 100, y1: 100, x2: 250, y2: 250, type: 'wall' }),
      expect.objectContaining({ x1: 250, y1: 250, x2: 250, y2: 400, type: 'wall' }),
    ]);
  });

  it('puts each point on the corner of a hex on a map of hexes, where Snap to grid is offered', () => {
    h.set({ currentMap: mapWith({ gridType: 'hex-rows' }) });
    render(<MapCanvas />);
    wallTool('Wall draw mode');
    expect(screen.getByRole('checkbox', { name: 'Snap wall points to grid' })).toBeChecked();

    click(px(102, 98));
    click(px(248, 252));

    expect(sentOf('wall:add').map((p) => (p as { segment: WallSegment }).segment)).toEqual([
      expect.objectContaining({ x1: 100, y1: 101, x2: 250, y2: 274 }),
    ]);
  });

  describe('on a map with no grid', () => {
    const grid = () => screen.queryByRole('checkbox', { name: 'Snap wall points to grid' });
    const endpoint = () => screen.getByRole<HTMLInputElement>('checkbox', { name: 'Snap wall points to nearest existing endpoint' });
    const added = () => sentOf('wall:add').map((p) => (p as { segment: WallSegment }).segment);
    beforeEach(() => { h.set({ currentMap: mapWith({ gridType: 'none' }) }); });

    it('puts each point exactly where it is clicked, and does not offer Snap to grid', () => {
      render(<MapCanvas />);
      wallTool('Wall draw mode');
      expect(grid()).toBeNull();
      expect(screen.getByRole('button', { name: 'Brush wall mode' }).title).not.toMatch(/snap/i);

      click(px(102, 298));
      click(px(248, 252));

      expect(added()).toEqual([expect.objectContaining({ x1: 102, y1: 298, x2: 248, y2: 252 })]);
    });

    it('offers Snap to endpoint from the start, which puts a point on the end of the wall beside it', () => {
      render(<MapCanvas />);
      wallTool('Wall draw mode');
      expect(endpoint()).toBeEnabled();
      expect(endpoint().checked).toBe(false);
      fireEvent.click(endpoint());

      click(px(205, 107));
      click(px(248, 252));

      expect(added()).toEqual([expect.objectContaining({ x1: 200, y1: 100, x2: 248, y2: 252 })]);
    });

    it('leaves Snap to grid as it was for the next map of squares, and Snap to endpoint off while it is on', () => {
      render(<MapCanvas />);
      wallTool('Wall draw mode');
      fireEvent.click(endpoint());

      act(() => { h.set({ currentMap: mapWith({ gridType: 'square', id: 'map-b' }) }); });
      if (!grid()) fireEvent.click(screen.getByText('Walls'));
      expect((grid() as HTMLInputElement).checked).toBe(true);
      expect(endpoint()).toBeDisabled();
      expect(endpoint().checked).toBe(false);
    });
  });

  it('ends the line on a double-click, so the next click starts a new one', () => {
    render(<MapCanvas />);
    wallTool('Wall draw mode');

    click(px(100, 300));
    click(px(200, 300));
    click(px(200, 300));
    click(px(400, 400));

    expect(sentOf('wall:add')).toHaveLength(1);
  });

  // The third click of a quick three counted as one more second click, and
  // ended a line already ended.
  it('starts a new line at a quick third click on the corner a double-click ended on', () => {
    render(<MapCanvas />);
    wallTool('Wall draw mode');

    click(px(100, 300));
    click(px(200, 300));
    click(px(200, 300));
    click(px(200, 300));
    click(px(400, 400));

    expect(sentOf('wall:add').map((p) => (p as { segment: WallSegment }).segment)).toEqual([
      expect.objectContaining({ x1: 100, y1: 300, x2: 200, y2: 300 }),
      expect.objectContaining({ x1: 200, y1: 300, x2: 400, y2: 400 }),
    ]);
  });

  // A pointer event's own click count is always 0; the page counts them.
  it('takes a second click more than 4 pixels from the first as a click of its own', () => {
    render(<MapCanvas />);
    wallTool('Wall draw mode');

    click(px(100, 300));
    click(px(200, 300));
    click(px(205, 300));

    expect(sentOf('wall:add')).toHaveLength(2);
  });

  it('takes a second click more than half a second after the first as a click of its own', () => {
    render(<MapCanvas />);
    wallTool('Wall draw mode');
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      click(px(100, 300));
      click(px(200, 300));
      vi.setSystemTime(Date.now() + 501);
      click(px(200, 300));
    } finally {
      vi.useRealTimers();
    }

    expect(sentOf('wall:add')).toHaveLength(2);
  });

  it('drops a half-drawn line on the first Escape and puts the tool away on the second', () => {
    render(<MapCanvas />);
    wallTool('Wall draw mode');

    click(px(100, 300));
    press('Escape');
    click(px(200, 300));
    expect(sentOf('wall:add')).toEqual([]);

    press('Escape');
    press('Escape');
    click(px(300, 300));
    click(px(400, 300));
    expect(sentOf('wall:add')).toEqual([]);
  });

  // A line begun in Draw outlived the tool, unseen, since only Draw draws
  // it: the next Escape, Ctrl+Z or Undo let go of it and did nothing to see,
  // and Draw chosen again carried on from its point.
  it('drops a half-drawn line when another wall tool is chosen, so the first Escape there clears the selection', () => {
    render(<MapCanvas />);
    wallTool('Wall draw mode');
    click(px(100, 300));
    fireEvent.click(screen.getByLabelText('Wall select mode'));

    click(px(150, 100));
    press('Escape');
    press('Delete');

    expect(sentOf('walls:replace')).toEqual([]);
  });

  it('starts a new line when Draw is chosen again, after another wall tool or a light tool', () => {
    render(<MapCanvas />);
    wallTool('Wall draw mode');
    click(px(100, 300));
    fireEvent.click(screen.getByLabelText('Wall select mode'));
    fireEvent.click(screen.getByLabelText('Wall draw mode'));
    click(px(200, 300));
    expect(sentOf('wall:add')).toEqual([]);

    fireEvent.click(screen.getByText('Lights'));
    fireEvent.click(screen.getByText('Place'));
    fireEvent.click(screen.getByLabelText('Wall draw mode'));
    click(px(300, 300));
    expect(sentOf('wall:add')).toEqual([]);
  });

  it("leaves the panel's Undo off in another tool when there is nothing to undo", () => {
    render(<MapCanvas />);
    wallTool('Wall draw mode');
    click(px(100, 300));
    fireEvent.click(screen.getByLabelText('Wall select mode'));

    expect(screen.getByLabelText('Undo wall edit')).toBeDisabled();
  });

  it('turns a door drawn along a wall into a section of that wall', () => {
    render(<MapCanvas />);
    fireEvent.click(screen.getByText('Walls'));
    fireEvent.click(screen.getByLabelText('Wall draw mode'));
    fireEvent.click(screen.getByLabelText('Wall type: Door'));

    click(px(100, 100));
    click(px(150, 100));

    expect(sentOf('wall:remove')).toEqual([expect.objectContaining({ mapId: 'map-a', segmentId: 'a1' })]);
    expect(sentOf('wall:add').map((p) => (p as { segment: WallSegment }).segment)).toEqual([
      expect.objectContaining({ x1: 100, y1: 100, x2: 150, y2: 100, type: 'door-closed' }),
      expect.objectContaining({ x1: 150, y1: 100, x2: 200, y2: 100, type: 'wall' }),
    ]);
  });
});

describe('the polygon tool', () => {
  it('sends the closed shape as one replace on a double-click', () => {
    render(<MapCanvas />);
    wallTool('Polygon wall mode');

    click(px(500, 500));
    click(px(700, 500));
    click(px(700, 700));
    click(px(700, 700));

    expect(lastWalls()).toEqual([
      WALL_A, WALL_B,
      { x1: 500, y1: 500, x2: 700, y2: 500, type: 'wall' },
      { x1: 700, y1: 500, x2: 700, y2: 700, type: 'wall' },
      { x1: 700, y1: 700, x2: 500, y2: 500, type: 'wall' },
    ]);
  });

  // A double-click on a shape of one or two corners closed it, and so threw
  // it away, as Done, which waits for three, never does.
  it('keeps a shape of under three corners through a double-click, adding no corner', () => {
    render(<MapCanvas />);
    wallTool('Polygon wall mode');

    click(px(500, 500));
    click(px(700, 500));
    click(px(700, 500));
    click(px(700, 700));
    click(px(700, 700));

    expect(lastWalls().slice(2)).toEqual([
      { x1: 500, y1: 500, x2: 700, y2: 500, type: 'wall' },
      { x1: 700, y1: 500, x2: 700, y2: 700, type: 'wall' },
      { x1: 700, y1: 700, x2: 500, y2: 500, type: 'wall' },
    ]);
  });

  it('closes the shape on a click beside its first corner', () => {
    render(<MapCanvas />);
    wallTool('Polygon wall mode');

    click(px(500, 500));
    click(px(700, 500));
    click(px(700, 700));
    click(px(505, 505));

    expect(lastWalls()).toHaveLength(5);
  });

  it('takes back the last corner on Ctrl+Z, and the whole shape on Escape', () => {
    render(<MapCanvas />);
    wallTool('Polygon wall mode');

    click(px(500, 500));
    click(px(700, 500));
    click(px(900, 500));
    press('z', { ctrlKey: true });
    click(px(700, 700));
    click(px(700, 700));
    expect(lastWalls().slice(2)).toEqual([
      { x1: 500, y1: 500, x2: 700, y2: 500, type: 'wall' },
      { x1: 700, y1: 500, x2: 700, y2: 700, type: 'wall' },
      { x1: 700, y1: 700, x2: 500, y2: 500, type: 'wall' },
    ]);

    h.sent.length = 0;
    click(px(100, 500));
    click(px(300, 500));
    click(px(300, 700));
    press('Escape');
    click(px(300, 700));
    expect(sentOf('walls:replace')).toEqual([]);
  });
});

describe('the polygon tool on a page where the map does not start at the corner', () => {
  // In the app the canvas sits beside the sidebar and under the header. The
  // close compared the pointer's page position with the corner's canvas
  // position, so it never closed anywhere but the page's top-left.
  const original = HTMLCanvasElement.prototype.getBoundingClientRect;
  beforeEach(() => {
    HTMLCanvasElement.prototype.getBoundingClientRect = () =>
      ({ left: 100, top: 50, right: 1100, bottom: 1050, width: 1000, height: 1000, x: 100, y: 50, toJSON: () => ({}) }) as DOMRect;
  });
  afterEach(() => {
    HTMLCanvasElement.prototype.getBoundingClientRect = original;
  });
  const onPage = (x: number, y: number) => px(x + 100, y + 50);

  it('closes the shape on a click beside its first corner', () => {
    render(<MapCanvas />);
    wallTool('Polygon wall mode');

    click(onPage(500, 500));
    click(onPage(700, 500));
    click(onPage(700, 700));
    click(onPage(505, 505));

    expect(lastWalls().slice(2)).toEqual([
      { x1: 500, y1: 500, x2: 700, y2: 500, type: 'wall' },
      { x1: 700, y1: 500, x2: 700, y2: 700, type: 'wall' },
      { x1: 700, y1: 700, x2: 500, y2: 500, type: 'wall' },
    ]);
  });
});

describe('the split tool', () => {
  it('cuts a wall in two where it is clicked', () => {
    render(<MapCanvas />);
    wallTool('Wall split mode');

    click(px(140, 103));

    expect(sentOf('wall:remove')).toEqual([expect.objectContaining({ segmentId: 'a1' })]);
    expect(sentOf('wall:add').map((p) => (p as { segment: WallSegment }).segment)).toEqual([
      expect.objectContaining({ x1: 100, y1: 100, x2: 140, y2: 100, type: 'wall' }),
      expect.objectContaining({ x1: 140, y1: 100, x2: 200, y2: 100, type: 'wall' }),
    ]);
  });

  it('does not cut within 10 pixels of an end', () => {
    render(<MapCanvas />);
    wallTool('Wall split mode');

    click(px(195, 100));

    expect(sentOf('wall:remove')).toEqual([]);
  });
});

describe('the erase tool', () => {
  it('removes every wall the stroke passes over, in one replace', () => {
    render(<MapCanvas />);
    wallTool('Wall erase mode');

    drag(px(150, 110), px(250, 110), px(350, 110));

    expect(lastWalls()).toEqual([]);
    expect(sentOf('walls:replace')).toHaveLength(1);
  });

  it('sends nothing for a stroke that touches no wall', () => {
    render(<MapCanvas />);
    wallTool('Wall erase mode');

    drag(px(150, 500), px(350, 500));

    expect(sentOf('walls:replace')).toEqual([]);
  });
});

describe('the brush tool', () => {
  it('turns a stroke into walls, simplified, in one replace', () => {
    render(<MapCanvas />);
    wallTool('Brush wall mode');

    drag(px(100, 300), px(150, 300), px(200, 300), px(250, 300), px(300, 300));

    expect(lastWalls().slice(2)).toEqual([{ x1: 100, y1: 300, x2: 300, y2: 300, type: 'wall' }]);
  });

  // A line of hexes zigzags by 0.289 of a cell, which straightened as a stroke on squares is would be cut through.
  it('keeps to the sides of the hexes on a map of hexes', () => {
    h.set({ currentMap: mapWith({ gridType: 'hex-rows' }) });
    render(<MapCanvas />);
    wallTool('Brush wall mode');

    drag(px(25, 90), px(50, 98), px(75, 90), px(100, 98), px(125, 90), px(150, 98));

    expect(lastWalls().slice(2)).toEqual([
      { x1: 25, y1: 87, x2: 50, y2: 101, type: 'wall' },
      { x1: 50, y1: 101, x2: 75, y2: 87, type: 'wall' },
      { x1: 75, y1: 87, x2: 100, y2: 101, type: 'wall' },
      { x1: 100, y1: 101, x2: 125, y2: 87, type: 'wall' },
      { x1: 125, y1: 87, x2: 150, y2: 101, type: 'wall' },
    ]);
  });

  // In whole pixels this line of the smallest hexes zigzags by 2 pixels, where the hexes' own corners do by 2.9.
  it('keeps to the sides of the smallest hexes too', () => {
    h.set({ currentMap: mapWith({ gridType: 'hex-rows', gridSize: 10 }) });
    render(<MapCanvas />);
    wallTool('Brush wall mode');

    drag(px(5, 87), px(10, 89), px(15, 87), px(20, 89));

    expect(lastWalls().slice(2)).toEqual([
      { x1: 5, y1: 87, x2: 10, y2: 89, type: 'wall' },
      { x1: 10, y1: 89, x2: 15, y2: 87, type: 'wall' },
      { x1: 15, y1: 87, x2: 20, y2: 89, type: 'wall' },
    ]);
  });

  it('keeps to them where the hexes are in columns', () => {
    h.set({ currentMap: mapWith({ gridType: 'hex-columns', gridSize: 10 }) });
    render(<MapCanvas />);
    wallTool('Brush wall mode');

    drag(px(87, 5), px(89, 10), px(87, 15), px(89, 20));

    expect(lastWalls().slice(2)).toEqual([
      { x1: 87, y1: 5, x2: 89, y2: 10, type: 'wall' },
      { x1: 89, y1: 10, x2: 87, y2: 15, type: 'wall' },
      { x1: 87, y1: 15, x2: 89, y2: 20, type: 'wall' },
    ]);
  });
});

describe('the wall select tool', () => {
  it('moves a wall dragged from its middle, in one replace', () => {
    render(<MapCanvas />);
    wallTool('Wall select mode');

    drag(px(150, 100), px(150, 120), px(150, 150));

    expect(lastWalls()).toEqual([{ ...WALL_A, y1: 150, y2: 150 }, WALL_B]);
    expect(sentOf('walls:replace')).toHaveLength(1);
  });

  it('moves the end of every wall that shares a dragged corner', () => {
    h.set({ currentMap: mapWith({ wallSegments: [WALL_A, seg('a3', 200, 100, 200, 300)] }) });
    render(<MapCanvas />);
    wallTool('Wall select mode');

    drag(px(200, 100), px(220, 100), px(250, 100));

    expect(lastWalls()).toEqual([
      { ...WALL_A, x2: 250 },
      { id: 'a3', x1: 250, y1: 100, x2: 200, y2: 300, type: 'wall' },
    ].map((s) => (s.id === 'a3' ? { ...s, id: undefined } : s)));
  });

  it('selects what a box touches, and Delete removes it', () => {
    render(<MapCanvas />);
    wallTool('Wall select mode');

    drag(px(250, 50), px(350, 120), px(450, 150));
    press('Delete');

    expect(lastWalls()).toEqual([WALL_A]);
  });

  it('adds to the selection with Shift, and nudges it with the arrow keys', () => {
    render(<MapCanvas />);
    wallTool('Wall select mode');

    click(px(150, 100));
    click(px(350, 100), { shiftKey: true });
    press('ArrowDown');

    expect(lastWalls()).toEqual([{ ...WALL_A, y1: 101, y2: 101 }, { ...WALL_B, y1: 101, y2: 101 }]);
  });

  /** Zoomed out, every point of a short wall is within reach of its ends. */
  it.each([
    ['Shift', () => undefined, { shiftKey: true }],
    ['Add to selection', () => { fireEvent.click(screen.getByLabelText('Add to selection')); }, {}],
  ])('adds the nearest of two short walls with %s, and keeps what was selected', (_way, turnOn, extra) => {
    h.set({ currentMap: mapWith({ wallSegments: [WALL_A, seg('s2', 300, 108, 312, 108), seg('s1', 300, 100, 312, 100)] }) });
    render(<MapCanvas />);
    wallTool('Wall select mode');

    click(px(150, 100));
    turnOn();
    click(px(306, 101), extra);
    press('ArrowDown');

    expect(lastWalls()).toMatchObject([{ y1: 101, y2: 101 }, { y1: 108, y2: 108 }, { x1: 300, y1: 101, y2: 101 }]);
  });

  it('drops the selection on the first Escape and keeps the tool', () => {
    render(<MapCanvas />);
    wallTool('Wall select mode');

    click(px(150, 100));
    press('Escape');
    press('Delete');
    expect(sentOf('walls:replace')).toEqual([]);

    press('a', { ctrlKey: true });
    press('Delete');
    expect(lastWalls()).toEqual([]);
  });
});

describe("the Walls panel's buttons, which do what a key or a double-click does", () => {
  // Each is named by what it shows, so a voice command that says the word
  // finds it; the longer wording is its tooltip.
  const button = (name: string) => screen.queryByRole('button', { name });

  it('Done finishes a line as a double-click does, and shows only while one is being drawn', () => {
    render(<MapCanvas />);
    wallTool('Wall draw mode');
    expect(button('Done')).toBeNull();

    click(px(100, 300));
    click(px(200, 300));
    fireEvent.click(button('Done')!);
    expect(button('Done')).toBeNull();
    click(px(400, 400));

    expect(sentOf('wall:add')).toHaveLength(1);
  });

  // On a short tablet the tool stack is capped and scrolls, and Done came
  // in under the mode buttons, out of sight until the stack was scrolled.
  it('brings Done, and Cancel with it, into view in the stack as they appear, and only then', () => {
    const intoView = vi.fn();
    Object.defineProperty(Element.prototype, 'scrollIntoView', { value: intoView, configurable: true, writable: true });
    try {
      render(<MapCanvas />);
      wallTool('Wall draw mode');
      click(px(100, 300));
      expect(intoView.mock.contexts).toEqual([button('Done')!.parentElement]);
      expect(intoView).toHaveBeenLastCalledWith({ block: 'nearest' });
      click(px(200, 300));
      expect(intoView).toHaveBeenCalledTimes(1);

      fireEvent.click(screen.getByLabelText('Polygon wall mode'));
      click(px(500, 500));
      expect(intoView).toHaveBeenCalledTimes(2);
      expect(intoView.mock.contexts[1]).toBe(button('Cancel')!.parentElement);
      click(px(700, 500));
      expect(intoView).toHaveBeenCalledTimes(2);
    } finally {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });

  it('Done closes a polygon as a double-click does, once it has three corners', () => {
    render(<MapCanvas />);
    wallTool('Polygon wall mode');

    click(px(500, 500));
    click(px(700, 500));
    expect(button('Done')).toBeDisabled();
    click(px(700, 700));
    fireEvent.click(button('Done')!);

    expect(lastWalls()).toEqual([
      WALL_A, WALL_B,
      { x1: 500, y1: 500, x2: 700, y2: 500, type: 'wall' },
      { x1: 700, y1: 500, x2: 700, y2: 700, type: 'wall' },
      { x1: 700, y1: 700, x2: 500, y2: 500, type: 'wall' },
    ]);
  });

  it('Cancel drops a polygon as Escape does, and keeps the tool', () => {
    render(<MapCanvas />);
    wallTool('Polygon wall mode');

    click(px(100, 500));
    click(px(300, 500));
    click(px(300, 700));
    fireEvent.click(button('Cancel')!);
    expect(button('Cancel')).toBeNull();
    expect(sentOf('walls:replace')).toEqual([]);

    click(px(500, 500));
    click(px(700, 500));
    click(px(700, 700));
    fireEvent.click(button('Done')!);
    expect(lastWalls().slice(2)).toEqual([
      { x1: 500, y1: 500, x2: 700, y2: 500, type: 'wall' },
      { x1: 700, y1: 500, x2: 700, y2: 700, type: 'wall' },
      { x1: 700, y1: 700, x2: 500, y2: 500, type: 'wall' },
    ]);
  });

  it('Undo takes back the last corner first, as Ctrl+Z does', () => {
    render(<MapCanvas />);
    wallTool('Polygon wall mode');

    click(px(500, 500));
    click(px(700, 500));
    click(px(900, 500));
    fireEvent.click(screen.getByLabelText('Undo wall edit'));
    click(px(700, 700));
    click(px(700, 700));

    expect(lastWalls().slice(2)).toEqual([
      { x1: 500, y1: 500, x2: 700, y2: 500, type: 'wall' },
      { x1: 700, y1: 500, x2: 700, y2: 700, type: 'wall' },
      { x1: 700, y1: 700, x2: 500, y2: 500, type: 'wall' },
    ]);
  });

  it('Undo drops a half-drawn line, then undoes the last edit, as Ctrl+Z does', () => {
    render(<MapCanvas />);
    wallTool('Wall draw mode');
    expect(screen.getByLabelText('Undo wall edit')).toBeDisabled();

    click(px(100, 300));
    fireEvent.click(screen.getByLabelText('Undo wall edit'));
    click(px(200, 300));
    expect(sentOf('wall:add')).toEqual([]);

    click(px(300, 300));
    fireEvent.click(button('Done')!);
    expect(sentOf('wall:add')).toHaveLength(1);
    fireEvent.click(screen.getByLabelText('Undo wall edit'));
    expect(lastWalls()).toEqual([WALL_A, WALL_B]);
  });

  it('Delete removes a selection of mixed types, as the Delete key does, and says how many', () => {
    h.set({ currentMap: mapWith({ wallSegments: [WALL_A, seg('d1', 300, 100, 400, 100, 'door-closed')] }) });
    render(<MapCanvas />);
    wallTool('Wall select mode');

    press('a', { ctrlKey: true });
    const del = screen.getByRole('button', { name: 'Delete 2 segments' });
    expect(del).toHaveTextContent('Delete 2 segments');
    fireEvent.click(del);

    expect(lastWalls()).toEqual([]);
  });

  it('Add to selection adds a clicked wall as Shift does, and keeps the selection through a box', () => {
    render(<MapCanvas />);
    wallTool('Wall select mode');

    click(px(150, 100));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Add to selection' }));
    click(px(350, 100));
    press('ArrowDown');
    expect(lastWalls()).toEqual([{ ...WALL_A, y1: 101, y2: 101 }, { ...WALL_B, y1: 101, y2: 101 }]);

    press('Escape');
    click(px(150, 101));
    drag(px(250, 50), px(350, 120), px(450, 150));
    press('Delete');
    expect(lastWalls()).toEqual([]);
  });

  it('Add to selection takes a clicked wall back out, as Shift does', () => {
    render(<MapCanvas />);
    wallTool('Wall select mode');

    click(px(150, 100));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Add to selection' }));
    click(px(350, 100));
    click(px(150, 100));
    press('Delete');

    expect(lastWalls()).toEqual([WALL_A]);
  });
});

describe('the light tools', () => {
  const lamp: LightSource = { id: 'l1', x: 250, y: 250, brightRadius: 4, dimRadius: 8, color: '#ffcc66', enabled: true };

  it('places a light with the panel settings where the map is clicked', () => {
    render(<MapCanvas />);
    fireEvent.click(screen.getByText('Lights'));
    fireEvent.click(screen.getByText('Place'));

    click(px(260, 240));

    expect(sentOf('light:add')).toEqual([expect.objectContaining({
      mapId: 'map-a',
      light: expect.objectContaining({ x: 260, y: 240, brightRadius: 4, dimRadius: 8, color: '#ffcc66', enabled: true }),
    })]);
  });

  it('moves a light dragged with the select tool, sending it once on release', () => {
    h.set({ currentMap: mapWith({ lights: [lamp] }) });
    render(<MapCanvas />);
    fireEvent.click(screen.getByText('Lights'));
    fireEvent.click(screen.getByText('Select'));

    drag(px(255, 250), px(280, 280), px(300, 310));

    expect(sentOf('light:update')).toEqual([expect.objectContaining({
      light: expect.objectContaining({ id: 'l1', x: 300, y: 310 }),
    })]);
  });

  // The keyboard listener was not registered again when the light tool was
  // chosen, so Escape read the tool as it had been before: none.
  it('puts the tool away on Escape', () => {
    render(<MapCanvas />);
    fireEvent.click(screen.getByText('Lights'));
    fireEvent.click(screen.getByText('Place'));

    press('Escape');
    click(px(260, 240));

    expect(sentOf('light:add')).toEqual([]);
  });

  // The keyboard listener is added once and reads the tools at each key
  // press, so no tool change can leave it reading an older one.
  it('adds its keyboard listener once, however the tools change', () => {
    const added = vi.spyOn(window, 'addEventListener');
    const keyListeners = () => added.mock.calls.filter(([type]) => type === 'keydown').length;
    render(<MapCanvas />);
    const atMount = keyListeners();

    wallTool('Wall draw mode');
    click(px(100, 300));
    fireEvent.click(screen.getByText('Lights'));
    fireEvent.click(screen.getByText('Place'));
    press('Escape');

    expect(keyListeners()).toBe(atMount);
    added.mockRestore();
  });
});

describe('the fog box tools', () => {
  const fogState = { fogCols: 20, fogRows: 20, cellPx: 50, revealed: new Array(400).fill(false) };

  function fogTool(label: string) {
    h.set({ currentMap: mapWith({ fogEnabled: true }) });
    render(<MapCanvas />);
    fire('fog:updated', { mapId: 'map-a', fogState });
    fireEvent.click(screen.getByText('Fog of War'));
    fireEvent.click(screen.getByLabelText(label));
  }

  it('reveals every square the box covers, in one operation', () => {
    fogTool('Fog reveal box');

    drag(px(60, 60), px(120, 90), px(160, 110));

    expect(sentOf('fog:operation')).toEqual([{
      mapId: 'map-a',
      operation: { op: 'reveal', cells: expect.arrayContaining([21, 22, 23, 41, 42, 43]) },
      width: 20, height: 20, imageCellSize: null, imageOffsetX: 0, imageOffsetY: 0,
    }]);
    expect((sentOf('fog:operation')[0] as { operation: { cells: number[] } }).operation.cells).toHaveLength(6);
  });

  it('hides with the hide box', () => {
    fogTool('Fog hide box');

    drag(px(60, 60), px(70, 70));

    expect(sentOf('fog:operation')).toEqual([{ mapId: 'map-a', operation: { op: 'hide', cells: [21] }, width: 20, height: 20, imageCellSize: null, imageOffsetX: 0, imageOffsetY: 0 }]);
  });

  // The server drops an operation of a map that has changed since, so each says which it is of.
  it('says how the map lies on its picture, from its buttons too', () => {
    h.set({ currentMap: mapWith({ fogEnabled: true, imageCellSize: 70.4, imageOffsetX: 26, imageOffsetY: 0 }) });
    render(<MapCanvas />);
    fire('fog:updated', { mapId: 'map-a', fogState });
    fireEvent.click(screen.getByText('Fog of War'));
    const lying = { width: 20, height: 20, imageCellSize: 70.4, imageOffsetX: 26, imageOffsetY: 0 };
    for (const name of ['Reveal entire map', 'Hide entire map']) {
      fireEvent.click(screen.getByRole('button', { name }));
      fireEvent.click(screen.getByRole('button', { name }));
    }
    expect(sentOf('fog:operation')).toEqual([
      { mapId: 'map-a', operation: { op: 'reveal_all' }, ...lying },
      { mapId: 'map-a', operation: { op: 'hide_all' }, ...lying },
    ]);
  });

  // An operation the server dropped shows here as if it had been taken.
  it('asks for the fog again when the map lies another way on its picture', () => {
    h.set({ currentMap: mapWith({ fogEnabled: true }) });
    const { rerender } = render(<MapCanvas />);
    const before = sentOf('fog:request_state').length;
    expect(before).toBeGreaterThan(0);
    h.set({ currentMap: mapWith({ fogEnabled: true, imageCellSize: 70.4, imageOffsetX: 26, imageOffsetY: 0 }) });
    rerender(<MapCanvas />);
    expect(sentOf('fog:request_state')).toHaveLength(before + 1);
  });

  // A player's page is sent the fog by the server whenever it starts again,
  // and changes none of it, so it has nothing to ask about.
  it("does not ask for the fog again on a player's page when the map lies another way", () => {
    h.set({ userRole: 'PLAYER', currentMap: mapWith({ fogEnabled: true }) });
    render(<MapCanvas />);
    expect(sentOf('fog:request_state')).toHaveLength(1);
    fire('map.changed', { mapId: 'map-a', mapData: mapWith({ fogEnabled: true, imageCellSize: 70.4, imageOffsetX: 26, imageOffsetY: 0 }), spiritVisible: false });
    fire('map.changed', { mapId: 'map-a', mapData: mapWith({ fogEnabled: true, width: 24 }), spiritVisible: false });
    expect(h.state.currentMap).toMatchObject({ width: 24 });
    expect(sentOf('fog:request_state')).toHaveLength(1);
  });

  describe('a box of a map the page had not heard was changed', () => {
    const drawing = recordDrawing();
    /** How many squares the GM's fog covered in the last frame it was drawn. */
    const covered = async () => {
      for (const canvas of drawing.recorded.keys()) drawing.take(canvas);
      h.set({});
      await nextFrame();
      return [...drawing.recorded.keys()].flatMap((canvas) => drawing.take(canvas)).filter((call) => call.method === 'rect').length;
    };

    // The server answers it with the fog and the map as they are, and does not apply it.
    it("leaves the GM's screen, and the next one is of the map as it is", async () => {
      fogTool('Fog reveal box');
      pictures.find((picture) => picture.src === '/api/assets/maps/x')?.load();
      expect(await covered()).toBe(400);
      drag(px(60, 60), px(120, 90), px(160, 110));
      // Shown at once, before any answer.
      expect(await covered()).toBe(400 - 6);

      const now = { fogEnabled: true, imageCellSize: 70.4, imageOffsetX: 26, imageOffsetY: 0 };
      fire('fog:updated', { mapId: 'map-a', fogState });
      fire('map.changed', { mapId: 'map-a', mapData: mapWith(now), spiritVisible: true });
      expect(await covered()).toBe(400);
      drag(px(60, 60), px(120, 90), px(160, 110));
      expect(lastOf('fog:operation')).toMatchObject({ operation: { op: 'reveal' }, imageCellSize: 70.4, imageOffsetX: 26 });
    });
  });

  // The right button pans under the wall and light tools; under a fog box tool
  // the move went to the box, so the map stayed where it was.
  it('pans with the right button, sending nothing', () => {
    fogTool('Fog reveal box');

    mouse.down(surface(), { clientX: 500, clientY: 500 }, 2);
    mouse.move(surface(), { clientX: 550, clientY: 500 }, 2);
    mouse.up(surface(), { clientX: 550, clientY: 500 }, 2);

    mouse.move(surface(), { clientX: 60, clientY: 10 }, 0);
    expect(readout()).toBe('(0, 19)');
    expect(sentOf('fog:operation')).toEqual([]);
  });

  // Two buttons held at once send one pointerdown and one pointerup; the
  // second button's press and release arrive as moves.
  it('drops a box when the right button is pressed during it, and pans instead', () => {
    fogTool('Fog reveal box');

    down(px(60, 60));
    move(px(160, 110));
    mouse.chord(surface(), px(160, 110), 2, 3);
    move(px(210, 110), 3);
    mouse.chord(surface(), px(210, 110), 2, 1);
    up(px(210, 110));

    mouse.move(surface(), { clientX: 60, clientY: 10 }, 0);
    expect(readout()).toBe('(0, 19)');
    expect(sentOf('fog:operation')).toEqual([]);
  });

  it('abandons a box when the browser cancels the pointer', () => {
    fogTool('Fog reveal box');

    down(px(60, 60));
    move(px(160, 110));
    mouse.cancel(surface());
    up(px(160, 110));

    expect(sentOf('fog:operation')).toEqual([]);
  });

  it('abandons a box on Escape', () => {
    fogTool('Fog reveal box');

    down(px(60, 60));
    move(px(160, 110));
    press('Escape');
    up(px(160, 110));

    expect(sentOf('fog:operation')).toEqual([]);
  });
});

describe('doors with no tool up', () => {
  const door = seg('d1', 100, 100, 200, 100, 'door-closed');

  it('open on a click for the GM', () => {
    h.set({ currentMap: mapWith({ wallSegments: [door] }) });
    render(<MapCanvas />);

    click(px(150, 104));

    expect(sentOf('wall:update')).toEqual([expect.objectContaining({ segment: { ...door, type: 'door-open' } })]);
  });

  it('say so when locked, and stay shut', async () => {
    h.set({ currentMap: mapWith({ wallSegments: [{ ...door, type: 'door-locked' }] }) });
    render(<MapCanvas />);

    click(px(150, 104));

    expect(await screen.findByText('This door is locked.')).toBeInTheDocument();
    expect(sentOf('wall:update')).toEqual([]);
  });

  it('take the click before the ruler does', () => {
    h.set({ currentMap: mapWith({ wallSegments: [door] }) });
    render(<MapCanvas />);
    fireEvent.click(screen.getByTitle('Ruler - measure distance'));

    click(px(150, 104));

    expect(sentOf('wall:update')).toHaveLength(1);
  });

  it('are not toggled while a wall tool is up', () => {
    h.set({ currentMap: mapWith({ wallSegments: [door] }) });
    render(<MapCanvas />);
    wallTool('Wall select mode');

    click(px(150, 104));

    expect(sentOf('wall:update')).toEqual([]);
  });

  it('open the door menu on a right-click', () => {
    h.set({ currentMap: mapWith({ wallSegments: [door] }) });
    render(<MapCanvas />);

    fireEvent.contextMenu(surface(), px(150, 104));

    expect(screen.getByText(/^Lock/)).toBeInTheDocument();
  });
});

describe('the ruler and the AoE template', () => {
  it('are never on together', () => {
    render(<MapCanvas />);

    fireEvent.click(screen.getByTitle('Ruler - measure distance'));
    expect(rulerOn()).toBe(true);
    fireEvent.click(screen.getByTitle('AoE Shape - area of effect overlay'));
    expect(aoeOn()).toBe(true);
    expect(rulerOn()).toBe(false);
    fireEvent.click(screen.getByTitle('Ruler - measure distance'));
    expect(aoeOn()).toBe(false);
  });

  it('turn the ruler off when a player picks up their token', () => {
    h.set({ userRole: 'PLAYER' });
    render(<MapCanvas />);
    show(token('tok-mine', 'Aldra', 0, 19, { type: TokenType.PLAYER, controlledBy: 'me' }));
    fireEvent.click(screen.getByTitle('Ruler - measure distance'));

    click(square(0, 19));

    expect(sentOf('token.move.start')).toHaveLength(1);
    expect(rulerOn()).toBe(false);
  });

  it("take the GM's click with the ruler up, so no token is picked up", () => {
    render(<MapCanvas />);
    show(token('tok-goblin', 'Goblin', 0, 19));
    fireEvent.click(screen.getByTitle('Ruler - measure distance'));

    click(square(0, 19));

    expect(sentOf('token.move.start')).toEqual([]);
  });

  it('take the click with the AoE template up, before a held token is put down', () => {
    render(<MapCanvas />);
    show(token('tok-goblin', 'Goblin', 0, 19));
    click(square(0, 19));
    fireEvent.click(screen.getByTitle('AoE Shape - area of effect overlay'));

    click(square(3, 19));

    expect(sentOf('token.move.end')).toEqual([]);
  });

  it('stay armed while a wall is half-drawn: Escape drops the wall first', () => {
    render(<MapCanvas />);
    fireEvent.click(screen.getByTitle('AoE Shape - area of effect overlay'));
    wallTool('Wall draw mode');
    click(px(100, 300));

    press('Escape');
    expect(aoeOn()).toBe(true);
    click(px(200, 300));
    expect(sentOf('wall:add')).toEqual([]);
  });
});

describe('the right button', () => {
  it('pans while a GM tool is up', () => {
    render(<MapCanvas />);
    wallTool('Wall draw mode');

    mouse.down(surface(), { clientX: 500, clientY: 500 }, 2);
    mouse.move(surface(), { clientX: 550, clientY: 500 }, 2);
    mouse.up(surface(), { clientX: 550, clientY: 500 }, 2);

    mouse.move(surface(), { clientX: 60, clientY: 10 }, 0);
    expect(readout()).toBe('(0, 19)');
  });

  it('stops panning when it is let go, even with the left button let go last', () => {
    render(<MapCanvas />);
    wallTool('Wall select mode');

    mouse.down(surface(), { clientX: 500, clientY: 500 }, 2);
    mouse.chord(surface(), { clientX: 500, clientY: 500 }, 0, 3);
    mouse.chord(surface(), { clientX: 500, clientY: 500 }, 2, 1);
    mouse.up(surface(), { clientX: 500, clientY: 500 }, 0);
    mouse.move(surface(), px(150, 102), 0);

    expect(surface().className).toContain('cursor-pointer');
  });

  it('opens no token menu while a wall tool is up', () => {
    render(<MapCanvas />);
    show(token('tok-goblin', 'Goblin', 0, 19));
    wallTool('Wall draw mode');

    fireEvent.contextMenu(surface(), square(0, 19));

    expect(screen.queryByText('Remove from Map')).not.toBeInTheDocument();
  });

  // A pan with the right button ended in the token menu.
  it('opens no token menu while the fog tool is up', () => {
    h.set({ currentMap: mapWith({ fogEnabled: true }) });
    render(<MapCanvas />);
    show(token('tok-goblin', 'Goblin', 0, 19));
    fire('fog:updated', { mapId: 'map-a', fogState: { fogCols: 20, fogRows: 20, cellPx: 50, revealed: new Array(400).fill(false) } });
    fireEvent.click(screen.getByText('Fog of War'));
    fireEvent.click(screen.getByLabelText('Fog reveal box'));

    fireEvent.contextMenu(surface(), square(0, 19));

    expect(screen.queryByText('Remove from Map')).not.toBeInTheDocument();
  });

  it('opens no token or door menu while the light tool is up', () => {
    h.set({ currentMap: mapWith({ wallSegments: [seg('d1', 100, 100, 200, 100, 'door-closed')] }) });
    render(<MapCanvas />);
    show(token('tok-goblin', 'Goblin', 0, 19));
    fireEvent.click(screen.getByText('Lights'));
    fireEvent.click(screen.getByText('Place'));

    fireEvent.contextMenu(surface(), square(0, 19));
    fireEvent.contextMenu(surface(), px(150, 104));

    expect(screen.queryByText('Remove from Map')).not.toBeInTheDocument();
    expect(screen.queryByText(/^Lock/)).not.toBeInTheDocument();
  });
});

describe('switching tools', () => {
  it('puts the wall tool away when the light tool is chosen', () => {
    render(<MapCanvas />);
    wallTool('Wall draw mode');
    fireEvent.click(screen.getByText('Lights'));
    fireEvent.click(screen.getByText('Place'));

    click(px(100, 300));
    click(px(200, 300));

    expect(sentOf('wall:add')).toEqual([]);
    expect(sentOf('light:add')).toHaveLength(2);
  });

  // It kept the half-drawn wall, unseen, and Draw chosen again joined it.
  it('drops a half-drawn wall when the fog tool is chosen, so Draw again starts a new line', () => {
    h.set({ currentMap: mapWith({ fogEnabled: true }) });
    render(<MapCanvas />);
    fire('fog:updated', { mapId: 'map-a', fogState: { fogCols: 20, fogRows: 20, cellPx: 50, revealed: new Array(400).fill(false) } });
    wallTool('Wall draw mode');
    click(px(100, 300));

    fireEvent.click(screen.getByText('Fog of War'));
    fireEvent.click(screen.getByLabelText('Fog reveal box'));
    fireEvent.click(screen.getByLabelText('Wall draw mode'));
    click(px(200, 300));

    expect(sentOf('wall:add')).toEqual([]);
  });
});

describe("the GM's spirit token button", () => {
  it('says what a click will do', () => {
    render(<MapCanvas />);

    fireEvent.click(screen.getByTitle('Spirit tokens shown, click to hide'));

    expect(screen.getByTitle('Spirit tokens hidden - click to show')).toBeInTheDocument();
  });
});

describe('Preview Player View', () => {
  /** The preview's button, by the words it shows with the preview off or on. */
  const previewButton = () => screen.queryByRole('button', { name: /^(Preview Player View|GM View)$/ });

  // So a voice command for the words on the button finds it.
  it('is named by the words it shows, with the preview off and on', () => {
    h.set({ currentMap: mapWith({ fogEnabled: true }) });
    render(<MapCanvas />);
    show(token('tok-goblin', 'Goblin', 0, 19));

    fireEvent.click(screen.getByRole('button', { name: 'Preview Player View' }));
    fireEvent.click(screen.getByRole('button', { name: 'GM View' }));

    expect(screen.getByRole('button', { name: 'Preview Player View' })).toBeInTheDocument();
  });

  // The ink with paper words on it was a pale slab over the map in a dark theme.
  it('is in the colours of the panels around the map, solid over any map', () => {
    h.set({ currentMap: mapWith({ fogEnabled: true }) });
    render(<MapCanvas />);
    show(token('tok-goblin', 'Goblin', 0, 19));

    expect(previewButton()).toHaveClass('bg-surface', 'text-ink', 'border-ink-secondary');
    fireEvent.click(previewButton()!);
    expect(previewButton()).toHaveClass('bg-surface', 'text-info-ink', 'border-info-ink');
    expect(screen.getByLabelText('Player or token to preview as')).toHaveClass('bg-surface', 'text-ink', 'field-edge');
  });

  it('can still be ended after fog and lighting are both turned off', () => {
    h.set({ currentMap: mapWith({ fogEnabled: true }) });
    render(<MapCanvas />);
    show(token('tok-goblin', 'Goblin', 0, 19));
    fireEvent.click(previewButton()!);
    expect(previewButton()).toHaveTextContent('GM View');

    fireEvent.click(screen.getByText('Fog of War'));
    fireEvent.click(screen.getByLabelText('Fog of war on this map'));

    expect(previewButton()).toHaveTextContent('GM View');
    fireEvent.click(previewButton()!);
    expect(previewButton()).toBeNull();
  });

  it('still places a light, so the GM sees its effect as the player does', () => {
    h.set({ currentMap: mapWith({ lightingEnabled: true }) });
    render(<MapCanvas />);
    show(token('tok-goblin', 'Goblin', 0, 19));
    fireEvent.click(screen.getByText('Lights'));
    fireEvent.click(screen.getByText('Place'));
    fireEvent.click(previewButton()!);
    expect(previewButton()).toHaveTextContent('GM View');

    click(px(400, 400));

    expect(sentOf('light:add')).toHaveLength(1);
  });

  it('does not select or drag a light, since the light markers are hidden', () => {
    const lamp: LightSource = { id: 'l1', x: 250, y: 250, brightRadius: 4, dimRadius: 8, color: '#ffcc66', enabled: true };
    h.set({ currentMap: mapWith({ lightingEnabled: true, lights: [lamp] }) });
    render(<MapCanvas />);
    show(token('tok-goblin', 'Goblin', 0, 19));
    fireEvent.click(screen.getByText('Lights'));
    fireEvent.click(screen.getByText('Select'));
    fireEvent.click(previewButton()!);
    expect(previewButton()).toHaveTextContent('GM View');

    drag(px(255, 250), px(280, 280), px(300, 310));

    expect(sentOf('light:update')).toEqual([]);
  });
});

// Its ring, bar and badges reached out from under the picture. The GM who looks
// at the map as a player does must not see more than that player.
describe('a creature under a Full Art picture', () => {
  const drawing = recordDrawing();
  /** Of 3 squares by 3, its middle under the dragon and its last column beside it. */
  const lurker = () => token('tok-lurker', 'Lurker', 10, 9, { size: { width: 3, height: 3 }, conditions: ['POISONED'] });
  const dragon = () => token('tok-dragon', 'Dragon', 9, 9, { size: { width: 3, height: 3 }, displayMode: 'full-art', imageUrl: '/dragon.png' });
  const hero = () => token('tok-hero', 'Hero', 5, 10, { type: TokenType.PLAYER, controlledBy: 'me' });
  const letters = async () => {
    for (const canvas of drawing.recorded.keys()) drawing.take(canvas);
    show(hero(), lurker(), dragon());
    await nextFrame();
    return [...drawing.recorded.keys()].flatMap((canvas) => drawing.take(canvas)).filter((call) => call.method === 'fillText').map((call) => call.args[0]);
  };
  /** Whether the details of the creature come up with the pointer on the column beside the picture. */
  const named = () => {
    move(square(12, 10), 0);
    return screen.queryByText('Lurker', { selector: 'span' }) !== null;
  };
  const open = (userRole: string) => {
    h.set({ userRole, currentMap: mapWith({ wallSegments: [], lightingEnabled: true }) });
    render(<MapCanvas />);
    pictures.find((picture) => picture.src === '/api/assets/maps/x')?.load();
    show(hero(), lurker(), dragon());
    pictures.find((picture) => picture.src === '/dragon.png')?.load();
  };

  it.each([['PLAYER'], ['SPECTATOR']])('is not drawn or named for a %s', async (role) => {
    open(role);
    const drawn = await letters();
    expect(drawn).toContain('H');
    expect(drawn).not.toContain('L');
    expect(drawn).not.toContain('PO');
    expect(named()).toBe(false);
  });

  it('is drawn and named for the GM, and not while the GM previews a player\'s view', async () => {
    open('GM');
    expect(await letters()).toEqual(expect.arrayContaining(['H', 'L', 'PO']));
    expect(named()).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Preview Player View' }));
    const previewed = await letters();
    expect(previewed).toContain('H');
    expect(previewed).not.toContain('L');
    expect(previewed).not.toContain('PO');
    expect(named()).toBe(false);

    // Seen as the creature itself, which knows where it is.
    fireEvent.change(screen.getByLabelText('Player or token to preview as'), { target: { value: 'token:tok-lurker' } });
    expect(await letters()).toEqual(expect.arrayContaining(['L', 'PO']));
  });
});

describe("the token menu's Hide, Obscure and Spirit Realm actions", () => {
  const refused = (message?: string) => Object.assign(new Error('refused'), { response: { status: 409, data: message ? { message } : {} } });

  it.each([
    ['Hide from Players', {}],
    ['Obscure Identity', {}],
    ['Send to Spirit Realm', {}],
    ['Return to Material Plane', { layer: 'spirit' }],
  ] as const)('say why when %s is refused', async (item, extra) => {
    render(<MapCanvas />);
    show(token('tok-goblin', 'Goblin', 0, 19, extra as Partial<Token>));
    h.updateToken.mockRejectedValue(refused('The map is being changed by someone else'));

    fireEvent.contextMenu(surface(), square(0, 19));
    fireEvent.click(screen.getByText(item));

    expect(await screen.findByText('The map is being changed by someone else')).toBeInTheDocument();
  });

  it('say so in plain words when the server gives no reason', async () => {
    render(<MapCanvas />);
    show(token('tok-goblin', 'Goblin', 0, 19));
    h.updateToken.mockRejectedValue(refused());

    fireEvent.contextMenu(surface(), square(0, 19));
    fireEvent.click(screen.getByText('Hide from Players'));

    expect(await screen.findByText('Could not hide the token from players. Try again.')).toBeInTheDocument();
  });
});

describe('a character dropped from the roster', () => {
  const drag = JSON.stringify({ type: 'character-token', characterId: 'char-1', name: 'Aria', imageUrl: '', userId: 'player-1' });
  const drop = () => {
    const container = surface().parentElement!.parentElement!;
    fireEvent.drop(container, { clientX: 125, clientY: 125, dataTransfer: { getData: () => drag } });
  };

  it('says why when the map refuses it', async () => {
    render(<MapCanvas />);
    h.addToken.mockRejectedValue(Object.assign(new Error('refused'), { response: { status: 400, data: { message: 'This map already has the most tokens it can hold' } } }));

    drop();

    expect(await screen.findByText('This map already has the most tokens it can hold')).toBeInTheDocument();
  });

  it('says so in plain words when the server gives no reason', async () => {
    render(<MapCanvas />);
    h.addToken.mockRejectedValue(new Error('network down'));

    drop();

    expect(await screen.findByText('Could not place Aria on the map. Try again.')).toBeInTheDocument();
  });
});

describe("a player's right-click on a token", () => {
  // The token menu's box, drawn whether or not anything in it applies.
  const tokenMenu = () => document.querySelector('.glass-panel.fixed');

  it('opens nothing for a creature, where the menu would offer them nothing', () => {
    h.set({ userRole: 'PLAYER' });
    render(<MapCanvas />);
    show(token('tok-goblin', 'Goblin', 0, 19), token('tok-crate', 'Crate', 2, 19, { type: TokenType.OBJECT }));

    fireEvent.contextMenu(surface(), square(0, 19));
    expect(tokenMenu()).toBeNull();
    fireEvent.contextMenu(surface(), square(2, 19));
    expect(tokenMenu()).toBeNull();
  });

  it('still opens the menu for the GM', () => {
    render(<MapCanvas />);
    show(token('tok-goblin', 'Goblin', 0, 19));

    fireEvent.contextMenu(surface(), square(0, 19));

    expect(tokenMenu()).not.toBeNull();
  });
});

// A spectator made a player again takes their token up at once. A spectator's
// press on it, which takes nothing, drags the map, so the token is found
// where the map now draws it.
describe('a spectator made a player again', () => {
  it('picks up their own token where the map draws it', () => {
    h.set({ userRole: 'PLAYER' });
    render(<MapCanvas />);
    show(token('tok-mine', 'Aldra', 5, 10, { type: TokenType.PLAYER, controlledBy: 'me' }));

    act(() => h.set({ userRole: 'SPECTATOR' }));
    drag(square(5, 10), px(275, 525), px(275, 625));
    expect(sentOf('token.move.start')).toEqual([]);

    act(() => h.set({ userRole: 'PLAYER' }));
    // Where it stood on screen before the drag is now three squares above it.
    click(square(5, 10));
    expect(sentOf('token.move.start')).toEqual([]);
    click(square(5, 7));
    expect(sentOf('token.move.start')).toEqual([{ tokenId: 'tok-mine', mapId: 'map-a' }]);
  });
});

describe('letting go of the mouse outside the map', () => {
  const releaseOutside = (button = 0) => mouse.up(document.body, px(1200, 300), button);

  it('finishes an erase stroke', () => {
    render(<MapCanvas />);
    wallTool('Wall erase mode');

    down(px(150, 110));
    move(px(350, 110));
    mouse.leave(surface(), 1);
    releaseOutside();

    expect(lastWalls()).toEqual([]);
    h.sent.length = 0;
    mouse.move(surface(), px(150, 110), 0);
    expect(sentOf('walls:replace')).toEqual([]);
  });

  it('finishes a brush stroke', () => {
    render(<MapCanvas />);
    wallTool('Brush wall mode');

    down(px(100, 300));
    move(px(200, 300));
    move(px(300, 300));
    mouse.leave(surface(), 1);
    releaseOutside();

    expect(lastWalls().slice(2)).toEqual([{ x1: 100, y1: 300, x2: 300, y2: 300, type: 'wall' }]);
  });

  // The mouse is never captured: a pan stops at the map's edge, as it
  // always has, and does not start again when the pointer comes back.
  it('stops a pan at the edge of the map', () => {
    const capture = vi.spyOn(Element.prototype, 'setPointerCapture');
    try {
      render(<MapCanvas />);

      down({ clientX: 500, clientY: 500 });
      move({ clientX: 550, clientY: 500 });
      mouse.leave(surface(), 1);
      move({ clientX: 600, clientY: 500 });
      releaseOutside();

      mouse.move(surface(), { clientX: 60, clientY: 10 }, 0);
      expect(readout()).toBe('(0, 19)');
      expect(capture).not.toHaveBeenCalled();
    } finally {
      capture.mockRestore();
    }
  });

  // A right-button pan left on blocked the select tool's hover, so a wall
  // under the pointer no longer showed it could be picked.
  it('ends a right-button pan', () => {
    render(<MapCanvas />);
    wallTool('Wall select mode');

    mouse.down(surface(), { clientX: 500, clientY: 500 }, 2);
    mouse.leave(surface(), 2);
    releaseOutside(2);
    mouse.move(surface(), px(150, 102), 0);

    expect(surface().className).toContain('cursor-pointer');
  });

  it('ends a right-button pan when the right button is let go out there before the left', () => {
    render(<MapCanvas />);
    wallTool('Wall select mode');

    mouse.down(surface(), { clientX: 500, clientY: 500 }, 2);
    mouse.chord(surface(), { clientX: 500, clientY: 500 }, 0, 3);
    mouse.leave(surface(), 3);
    mouse.chord(document.body, px(1200, 300), 2, 1);
    releaseOutside(0);
    mouse.move(surface(), px(150, 102), 0);

    expect(surface().className).toContain('cursor-pointer');
  });
});

describe('switching maps', () => {
  const mapB = () => ({ ...mapWith({ wallSegments: [seg('b1', 100, 500, 200, 500)] }), id: 'map-b', name: 'Map B' }) as unknown as CampaignMap;
  const switchMap = () => act(() => { h.set({ currentMap: mapB() }); });

  it('puts a held token back on the map it came from', () => {
    render(<MapCanvas />);
    show(token('tok-goblin', 'Goblin', 0, 19));
    click(square(0, 19));
    move(square(3, 19), 0);

    switchMap();

    expect(lastOf('token.move')).toEqual({ tokenId: 'tok-goblin', mapId: 'map-a', x: 0, y: 19 });
    click(square(5, 10));
    expect(sentOf('token.move.end')).toEqual([]);
  });

  it('drops a half-drawn wall', () => {
    render(<MapCanvas />);
    wallTool('Wall draw mode');
    click(px(100, 300));

    switchMap();
    click(px(200, 300));

    expect(sentOf('wall:add')).toEqual([]);
  });

  it('drops the corners of a half-drawn polygon', () => {
    render(<MapCanvas />);
    wallTool('Polygon wall mode');
    click(px(500, 500));
    click(px(700, 500));

    switchMap();
    click(px(700, 700));
    click(px(700, 700));

    expect(sentOf('walls:replace')).toEqual([]);
  });

  it('drops the wall selection', () => {
    render(<MapCanvas />);
    wallTool('Wall select mode');
    press('a', { ctrlKey: true });

    switchMap();
    press('Delete');

    expect(sentOf('walls:replace')).toEqual([]);
  });
});

describe('Escape with a token held', () => {
  it('puts the token back where it was picked up', () => {
    render(<MapCanvas />);
    show(token('tok-goblin', 'Goblin', 0, 19));
    click(square(0, 19));
    move(square(3, 19), 0);

    press('Escape');

    expect(lastOf('token.move')).toEqual({ tokenId: 'tok-goblin', mapId: 'map-a', x: 0, y: 19 });
    click(square(5, 19));
    expect(sentOf('token.move.end')).toEqual([]);
  });
});

describe("a player's door under manual fog", () => {
  // The door's middle is (150, 100): the squares beside it are cells 23 and 43.
  const door = seg('d1', 100, 100, 200, 100, 'door-closed');
  function asPlayer(revealed: number[]) {
    h.set({ userRole: 'PLAYER', currentMap: mapWith({ fogEnabled: true, wallSegments: [door] }) });
    render(<MapCanvas />);
    fire('fog:cells', { mapId: 'map-a', revealedCells: revealed, fogCols: 20, fogRows: 20, cellPx: 50 });
  }

  it('opens one beside a revealed square', () => {
    asPlayer([23]);
    click(px(150, 104));
    expect(sentOf('wall:update')).toHaveLength(1);
  });

  it('leaves one wholly under fog alone, as the server would refuse it', () => {
    asPlayer([0]);
    click(px(150, 104));
    expect(sentOf('wall:update')).toEqual([]);
  });
});

describe('a click on a token beside a door', () => {
  // Square (2, 17) runs from x 100 to 150 and y 100 to 150; the door is its
  // left edge. The door's reach is 12 screen pixels, which at the zoom that
  // fits a map to the screen covers most of a square.
  const door = seg('d1', 100, 100, 100, 150, 'door-closed');

  it('picks the token up, leaving the door', () => {
    h.set({ currentMap: mapWith({ wallSegments: [door] }) });
    render(<MapCanvas />);
    show(token('tok-goblin', 'Goblin', 2, 17));

    click(px(105, 125));

    expect(sentOf('token.move.start')).toHaveLength(1);
    expect(sentOf('wall:update')).toEqual([]);
  });

  it('puts a held token down there, leaving the door', () => {
    h.set({ currentMap: mapWith({ wallSegments: [door] }) });
    render(<MapCanvas />);
    show(token('tok-goblin', 'Goblin', 5, 17));
    click(square(5, 17));

    click(px(105, 125));

    expect(sentOf('token.move.end')).toEqual([expect.objectContaining({ tokenId: 'tok-goblin', x: 2, y: 17 })]);
    expect(sentOf('wall:update')).toEqual([]);
  });

  it('still opens the door from an empty square', () => {
    h.set({ currentMap: mapWith({ wallSegments: [door] }) });
    render(<MapCanvas />);

    click(px(105, 125));

    expect(sentOf('wall:update')).toHaveLength(1);
  });
});

describe("a player's door toggle during the GM's wall drag", () => {
  const door = seg('d1', 500, 500, 600, 500, 'door-closed');
  const opened = { ...door, type: 'door-open' as const };

  it('survives the drop of a moved selection', () => {
    h.set({ currentMap: mapWith({ wallSegments: [WALL_A, door] }) });
    render(<MapCanvas />);
    wallTool('Wall select mode');

    down(px(150, 100));
    move(px(150, 120));
    fire('wall:updated', { mapId: 'map-a', segment: opened });
    move(px(150, 150));
    up(px(150, 150));

    expect(lastWalls()).toEqual([{ ...WALL_A, y1: 150, y2: 150 }, opened]);
  });

  // The toggle arrived after the GM's last pointer move, and the GM let go
  // without moving again: the drop took the walls as drawn, where the toggle
  // had put the door back where it started.
  it('moves with the selection when it lands after the last move', () => {
    h.set({ currentMap: mapWith({ wallSegments: [WALL_A, door] }) });
    render(<MapCanvas />);
    wallTool('Wall select mode');
    drag(px(50, 50), px(650, 550));

    down(px(150, 100));
    move(px(150, 150));
    fire('wall:updated', { mapId: 'map-a', segment: opened });
    up(px(150, 150));

    expect(lastWalls()).toEqual([{ ...WALL_A, y1: 150, y2: 150 }, { ...opened, y1: 550, y2: 550 }]);
  });

  it('keeps a dragged door endpoint where it was dropped when it lands after the last move', () => {
    h.set({ currentMap: mapWith({ wallSegments: [WALL_A, door] }) });
    render(<MapCanvas />);
    wallTool('Wall select mode');

    down(px(600, 500));
    move(px(650, 500));
    fire('wall:updated', { mapId: 'map-a', segment: opened });
    up(px(650, 500));

    expect(lastWalls()).toEqual([WALL_A, { ...opened, x2: 650 }]);
  });

  it("survives the undo of an endpoint drag", () => {
    h.set({ currentMap: mapWith({ wallSegments: [WALL_A, door] }) });
    render(<MapCanvas />);
    wallTool('Wall select mode');

    down(px(200, 100));
    move(px(220, 100));
    fire('wall:updated', { mapId: 'map-a', segment: opened });
    move(px(250, 100));
    up(px(250, 100));
    press('z', { ctrlKey: true });

    expect(lastWalls()).toEqual([WALL_A, opened]);
  });
});

describe('the spirit crossing sound', () => {
  it('closes its audio context when the map goes away', () => {
    const close = vi.fn().mockResolvedValue(undefined);
    class FakeAudioContext {
      state = 'running';
      close = close;
      resume() {}
      createOscillator(): never { throw new Error('no audio here'); }
    }
    vi.stubGlobal('AudioContext', FakeAudioContext);
    try {
      const { unmount } = render(<MapCanvas />);
      fire('spirit_layer.toggled', { campaignId: 'campaign-1', visible: true });

      unmount();

      expect(close).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('moving the pointer', () => {
  // Each move stored the square under the pointer as a new object, so the
  // whole canvas re-rendered for every pixel of movement, and each render
  // put the wheel listener on again.
  it('renders again only when the pointer reaches another square', () => {
    let commits = 0;
    render(<Profiler id="map" onRender={() => { commits += 1; }}><MapCanvas /></Profiler>);
    mouse.move(surface(), px(110, 110), 0);
    // React may render once more right after a state change before it can
    // skip an update that leaves the state as it is; a second move settles it.
    mouse.move(surface(), px(111, 110), 0);
    const before = commits;

    for (const x of [112, 115, 120, 130, 140]) mouse.move(surface(), px(x, 110), 0);

    expect(commits).toBe(before);
  });

  it('puts the wheel listener on once', () => {
    const attach = vi.spyOn(HTMLCanvasElement.prototype, 'addEventListener');
    try {
      render(<MapCanvas />);
      for (const x of [60, 160, 260, 360]) mouse.move(surface(), px(x, 110), 0);
      expect(attach.mock.calls.filter(([type]) => type === 'wheel')).toHaveLength(1);
    } finally {
      attach.mockRestore();
    }
  });
});

// A refused Global Illumination change put the switch back and said nothing,
// so the GM could not tell it had been refused, or why.
describe('the Global Illumination switch', () => {
  it('says why a change was refused, and shows the switch as the map has it', async () => {
    h.set({ currentMap: mapWith({ lightingEnabled: true, globalIllumination: true }) });
    vi.mocked(mapService.updateMap).mockRejectedValueOnce({ response: { status: 429, data: { message: 'Too many requests, please slow down' } } });
    render(<MapCanvas />);
    fireEvent.click(screen.getByText(/^Lights/));
    const toggle = screen.getByLabelText('Global Illumination') as HTMLInputElement;
    await act(async () => { fireEvent.click(toggle); });

    expect(await screen.findByText('Too many requests, please slow down')).toBeTruthy();
    expect((screen.getByLabelText('Global Illumination') as HTMLInputElement).checked).toBe(true);
  });
});

// The badge was a 20% tint over the map, so its words were lost over a
// light or busy picture.
describe('the Spirit Realm badge', () => {
  it('sits on an opaque backing, in its own colours', () => {
    h.set({ userRole: 'PLAYER', playerSpiritVisible: true });
    render(<MapCanvas />);

    const words = screen.getByText('Spirit Realm');
    const tint = words.parentElement as HTMLElement;
    const backing = tint.parentElement as HTMLElement;
    expect(backing.className.split(/\s+/)).toContain('bg-parchment');
    // Over the map, in the band it shares with the toolbar.
    expect((backing.parentElement as HTMLElement).className.split(/\s+/)).toContain('absolute');
    expect(tint.className.split(/\s+/)).toEqual(expect.arrayContaining(['bg-spirit-purple/20', 'border-spirit-purple/40']));
    expect(words.className.split(/\s+/)).toContain('text-spirit-ink');
  });
});
