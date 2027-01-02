/**
 * Every key in the shortcuts window (MAP_SHORTCUTS), pressed on the map in
 * both layouts. A key that worked in the wide layout did nothing on a narrow
 * screen, where a menu is a sheet, and the window still named it there; so
 * each one is held to what the window says it does, whichever layout the
 * page draws.
 *
 * `DOES` has an entry for each shortcut, and a shortcut with none fails:
 * add what it does here with it. Those done with a pointer are listed apart.
 *
 * The stand-ins are MapCanvasPaint.test.tsx's. The view starts at 100% with
 * no pan, so screen pixel (x, y) is map pixel (x, y); the map is 20 by 20
 * squares of 50 pixels.
 */

import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor, within } from '@testing-library/react';
import { TokenLayer, TokenType, type CampaignMap, type Token } from '@/types';
import type { WallSegment } from '@/types/walls';
import { recordDrawing, pictures } from '@/test/recordingCanvas';
import { mouse } from '@/test/pointer';
import { usePaintStore } from '@/stores/paintStore';
import { memoryDraftStore } from '@/test/memoryDraftStore';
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
import { MAP_SHORTCUTS } from '../map/keyboard';
import { PAINT_TOOL_KEYS } from '../map/paint/paintToolKeys';
import { TOOLS } from '../PaintControls';
import { TOOLS as DRAW_TOOLS } from '../DrawControls';
import type { FogToolMode } from '../GmFogControls';
import type { LightToolMode } from '../GmLightControls';
import type { WallToolMode } from '../GmWallControls';
import { DRAW_TOOL_KINDS } from '../map/tools/useDrawTool';
import type { MeasureToolKind } from '../map/tools/useMeasureTools';

const { recorded } = recordDrawing();

const wall = (id: string, x: number, y: number, type: WallSegment['type'] = 'wall'): WallSegment => ({ id, x1: x, y1: y, x2: x + 50, y2: y, type });
/** Two walls, and two doors: one near the top left corner, one further off. */
const WALLS = [wall('w1', 100, 500), wall('w2', 300, 500), wall('near', 100, 100, 'door-closed'), wall('far', 500, 100, 'door-open')];

let mapCount = 0;
function drawnMap(): CampaignMap {
  mapCount += 1;
  return {
    id: 'map-a', campaignId: 'campaign-1', name: 'Map A',
    // A new address each test: the page asks for a picture's asset once a session.
    imageUrl: `/api/assets/maps/keys-${mapCount}`,
    width: 20, height: 20, gridSize: 50, tokens: [], wallSegments: WALLS, lights: [],
    fogEnabled: false, lightingEnabled: false, globalIllumination: true, explorationEnabled: false,
  } as unknown as CampaignMap;
}

/** A one-square token; grid y counts up from the bottom row, 0, to the top, 19. */
function token(id: string, x: number, y: number): Token {
  return {
    id, name: id, imageUrl: '', characterId: null, position: { x, y }, size: { width: 1, height: 1 },
    layer: TokenLayer.TOKEN, visible: true, type: TokenType.NPC, conditions: [], rotation: 0, controlledBy: null,
  } as unknown as Token;
}

const input = (): HTMLCanvasElement => {
  const el = document.querySelector<HTMLCanvasElement>('canvas[class*="cursor-"]');
  if (!el) throw new Error('no input canvas');
  return el;
};
const theMap = () => screen.getByRole('application', { name: 'Map' });
const sentOf = (event: string) => h.sent.filter(([e]) => e === event).map(([, payload]) => payload);
const selected = () => useGameStore.getState().selectedTokenId;
const select = (id: string) => act(() => { useGameStore.getState().selectToken(id); });
const onShowShortcuts = vi.fn();

type Mods = { shiftKey?: boolean; ctrlKey?: boolean };
/** Press a key where the keyboard is, or on the map when it is nowhere. */
async function pressHere(key: string, mods: Mods = {}) {
  await act(async () => { fireEvent.keyDown(document.activeElement ?? document.body, { key, ...mods }); });
}
/** Press a key on the map. */
async function press(key: string, mods: Mods = {}) {
  if (document.activeElement !== theMap()) act(() => { theMap().focus(); });
  await pressHere(key, mods);
}
/** Press a key as the window writes it: `Ctrl + Shift + Z`, `[`, `Esc`. With Shift a letter comes as a capital. */
async function pressAsWritten(written: string) {
  const parts = written.split(' + ');
  const mods: Mods = {};
  if (parts.includes('Shift')) mods.shiftKey = true;
  if (parts.includes('Ctrl')) mods.ctrlKey = true;
  const last = parts[parts.length - 1];
  const key = last === 'Esc' ? 'Escape' : last.length === 1 && !mods.shiftKey ? last.toLowerCase() : last;
  await press(key, mods);
}

function drag(from: [number, number], to: [number, number]) {
  mouse.down(input(), { clientX: from[0], clientY: from[1] });
  mouse.move(input(), { clientX: (from[0] + to[0]) / 2, clientY: (from[1] + to[1]) / 2 }, 1);
  mouse.move(input(), { clientX: to[0], clientY: to[1] }, 1);
  mouse.up(input(), { clientX: to[0], clientY: to[1] });
}
function click(x: number, y: number) {
  mouse.down(input(), { clientX: x, clientY: y });
  mouse.up(input(), { clientX: x, clientY: y });
}

/** The page in one layout, with the GM's tools opened as that layout opens them. */
interface Table {
  compact: boolean;
  openMapmaker: () => Promise<void>;
  openWalls: () => void;
  /** The menu open over the map, by its name. */
  menuNamed: (name: string) => HTMLElement | null;
}

const LAYOUTS: Table[] = [
  {
    compact: false,
    openMapmaker: async () => { fireEvent.click(await screen.findByRole('button', { name: 'Mapmaker' })); },
    openWalls: () => { fireEvent.click(screen.getByText('Walls')); },
    menuNamed: (name) => screen.queryByRole('group', { name }),
  },
  {
    compact: true,
    openMapmaker: async () => {
      await waitFor(() => expect(h.getAsset).toHaveBeenCalled());
      fireEvent.click(screen.getByRole('button', { name: 'More map controls' }));
      const sheet = within(screen.getByRole('dialog', { name: 'Map controls' }));
      fireEvent.click(await sheet.findByRole('button', { name: 'Mapmaker' }));
    },
    openWalls: () => {
      fireEvent.click(screen.getByRole('button', { name: 'More map controls' }));
      fireEvent.click(within(screen.getByRole('dialog', { name: 'Map controls' })).getByRole('button', { name: 'Show tools' }));
      fireEvent.click(screen.getByText('Walls'));
    },
    // Read without its case: the sheet's title is the menu's heading.
    menuNamed: (name) => screen.queryByRole('dialog', { name: new RegExp(`^${name}$`, 'i') }),
  },
];

const mapmaker = () => within(screen.getByRole('region', { name: 'Mapmaker' }));
const chosen = (tool: string) => mapmaker().getByRole('button', { name: tool }).getAttribute('aria-pressed') === 'true';
const width = () => Number(/(\d+) px/.exec(screen.getByRole('region', { name: 'Mapmaker' }).textContent ?? '')?.[1]);
/** What was drawn on the picture being painted, by the canvas's own calls. */
const painted = (method: string) => {
  const picture = [...recorded.keys()].find((c) => c.width === 1000 && c.height === 1000);
  return (picture ? recorded.get(picture) ?? [] : []).filter((c) => c.method === method).map((c) => c.args);
};
/** Mapmaker open with a box chosen, 100 by 50 pixels at (100, 100). */
async function withSelection(table: Table) {
  await table.openMapmaker();
  await press('s');
  drag([100, 100], [200, 150]);
  expect(mapmaker().getByRole('button', { name: 'Copy' })).toBeEnabled();
}
/** The Walls panel in Select mode with every wall chosen. */
async function withWalls(table: Table) {
  table.openWalls();
  fireEvent.click(screen.getByLabelText('Wall select mode'));
  await press('a', { ctrlKey: true });
}
const wallsSent = () => sentOf('walls:replace') as Array<{ segments: WallSegment[] }>;

type Does = (keys: readonly string[], table: Table) => Promise<void>;

/** A Mapmaker tool's key: another tool first, then the key chooses it. */
const picks = (tool: keyof typeof PAINT_TOOL_KEYS): Does => async ([key], table) => {
  await table.openMapmaker();
  fireEvent.click(mapmaker().getByRole('button', { name: TOOLS[tool === 'brush' ? 'eraser' : 'brush'].label }));
  expect(chosen(TOOLS[tool].label)).toBe(false);
  await pressAsWritten(key);
  expect(chosen(TOOLS[tool].label)).toBe(true);
};

/** What each shortcut does, tried: by the words the window says it in. */
const DOES: Record<string, Does> = {
  'Select the previous or next token you can act on': async (keys) => {
    for (const key of keys) {
      select('goblin');
      await pressAsWritten(key);
      expect(selected()).toBe('wolf');
    }
  },
  'Move the selected token one square or hex, or as far on a map with no grid': async () => {
    select('goblin');
    await press('ArrowRight');
    await waitFor(() => expect(sentOf('token.move.end')).toEqual([expect.objectContaining({ tokenId: 'goblin', x: 4, y: 10 })]));
  },
  'Move the selected token five squares or hexes, or as far on a map with no grid': async () => {
    select('goblin');
    await press('ArrowRight', { shiftKey: true });
    await waitFor(() => expect(sentOf('token.move.end')).toEqual([expect.objectContaining({ tokenId: 'goblin', x: 8, y: 10 })]));
  },
  'Turn the selected token 45 degrees anticlockwise or clockwise': async (keys) => {
    select('goblin');
    for (const key of keys) await pressAsWritten(key);
    expect(h.updateToken.mock.calls.map((call) => call[3])).toEqual([{ rotation: 315 }, { rotation: 0 }]);
  },
  "Open the selected token's menu": async ([key]) => {
    select('goblin');
    await pressAsWritten(key);
    expect(screen.getByRole('button', { name: /Rotate Left/ })).toBeInTheDocument();
    await waitFor(() => expect(theMap()).not.toHaveFocus());
  },
  'Open the menu of the door nearest the selected token, then the next nearest': async ([key], table) => {
    await pressAsWritten(key);
    expect(table.menuNamed('Closed door, 1 of 2')).toBeInTheDocument();
    // From the open menu, where the keyboard is.
    const goesOnTo = async (name: string) => {
      await waitFor(() => expect(document.activeElement).toHaveTextContent(/^(Open|Close) Door$/));
      await pressHere('d');
      await waitFor(() => expect(table.menuNamed(name)).toContainElement(document.activeElement as HTMLElement));
    };
    await goesOnTo('Open door, 2 of 2');
    expect(table.menuNamed('Closed door, 1 of 2')).toBeNull();
    await goesOnTo('Closed door, 1 of 2');
    // Esc puts the menu away and gives the map its keys back.
    await pressHere('Escape');
    await waitFor(() => expect(theMap()).toHaveFocus());
    expect(table.menuNamed('Closed door, 1 of 2')).toBeNull();
    expect(sentOf('wall:update')).toEqual([]);
  },
  'Let go of one thing: the menu, the armed Ping, a held token, the tool, then the selection': async ([key]) => {
    select('goblin');
    await press('Enter');
    await waitFor(() => expect(theMap()).not.toHaveFocus());
    await pressHere('Escape');
    await waitFor(() => expect(screen.queryByRole('button', { name: /Rotate Left/ })).toBeNull());
    await waitFor(() => expect(theMap()).toHaveFocus());
    const ping = screen.getByRole('button', { name: 'Ping' });
    fireEvent.click(ping);
    expect(ping).toHaveAttribute('aria-pressed', 'true');
    await pressAsWritten(key);
    expect(ping).toHaveAttribute('aria-pressed', 'false');
    expect(selected()).toBe('goblin');
    await pressAsWritten(key);
    expect(selected()).toBeNull();
  },
  'Ping the map where the pointer is': async ([key]) => {
    mouse.move(input(), { clientX: 700, clientY: 700 });
    await pressAsWritten(key);
    expect(sentOf('map.ping')).toEqual([{ mapId: 'map-a', x: 700, y: 700 }]);
  },
  'Show these shortcuts': async ([key]) => {
    await pressAsWritten(key);
    expect(onShowShortcuts).toHaveBeenCalledTimes(1);
  },

  'Nudge the selected walls one pixel': async (_keys, table) => {
    await withWalls(table);
    await press('ArrowRight');
    expect(wallsSent()[0].segments[0]).toMatchObject({ id: 'w1', x1: 101, y1: 500 });
  },
  'Nudge the selected walls one square, or as far on any other map': async (_keys, table) => {
    await withWalls(table);
    await press('ArrowDown', { shiftKey: true });
    expect(wallsSent()[0].segments[0]).toMatchObject({ id: 'w1', x1: 100, y1: 550 });
  },
  'Select every wall, in Select mode': async ([key], table) => {
    table.openWalls();
    fireEvent.click(screen.getByLabelText('Wall select mode'));
    await press('Delete');
    expect(wallsSent()).toEqual([]);
    await pressAsWritten(key);
    await press('Delete');
    expect(wallsSent()[0].segments).toEqual([]);
  },
  'Delete the selected walls': async (keys, table) => {
    await withWalls(table);
    for (const key of keys) {
      h.sent.length = 0;
      await pressAsWritten(key);
      expect(wallsSent(), key).toHaveLength(1);
      expect(wallsSent()[0].segments).toEqual([]);
      await press('z', { ctrlKey: true });
      await press('a', { ctrlKey: true });
    }
  },
  'Undo the last wall change': async ([key], table) => {
    await withWalls(table);
    await press('Delete');
    h.sent.length = 0;
    await pressAsWritten(key);
    expect(wallsSent()[0].segments).toHaveLength(WALLS.length);
  },
  'Redo a wall change': async (keys, table) => {
    await withWalls(table);
    await press('Delete');
    for (const key of keys) {
      await press('z', { ctrlKey: true });
      h.sent.length = 0;
      await pressAsWritten(key);
      expect(wallsSent(), key).toHaveLength(1);
      expect(wallsSent()[0].segments).toEqual([]);
    }
  },

  'Select part of the picture, while Mapmaker is on': picks('select'),
  'Paint with the brush, while Mapmaker is on': picks('brush'),
  "Erase to the map's own colour, while Mapmaker is on": picks('eraser'),
  'Paint a line, while Mapmaker is on': picks('line'),
  'Paint a rectangle, while Mapmaker is on': picks('rect'),
  'Paint an ellipse, while Mapmaker is on': picks('ellipse'),
  'Paint a polygon, corner by corner, while Mapmaker is on': picks('polygon'),
  'Paint a curve, bent by a second drag, while Mapmaker is on': picks('curve'),
  'Paint a room, whose walls are added when it is saved, while Mapmaker is on': picks('room'),
  'Paint a stamp into a square, while Mapmaker is on': picks('stamp'),
  'Fill an area, while Mapmaker is on': picks('fill'),
  'Paint a line of text, while Mapmaker is on': picks('text'),
  'Take a colour from the picture, while Mapmaker is on': picks('eyedropper'),
  'Close a polygon or paint a curve as it is, while Mapmaker is on': async ([key], table) => {
    await table.openMapmaker();
    await press('g');
    click(100, 100);
    click(200, 100);
    click(150, 200);
    expect(painted('closePath')).toEqual([]);
    await pressAsWritten(key);
    expect(painted('closePath')).toHaveLength(1);
    await press('c');
    drag([300, 100], [500, 100]);
    expect(painted('quadraticCurveTo')).toEqual([]);
    await pressAsWritten(key);
    expect(painted('quadraticCurveTo')).toHaveLength(1);
  },
  "Take a polygon's last corner back, while Mapmaker is on": async ([key], table) => {
    await table.openMapmaker();
    await press('g');
    click(100, 100);
    click(200, 100);
    click(500, 500);
    await pressAsWritten(key);
    click(150, 200);
    await press('Enter');
    const corners = [...painted('moveTo'), ...painted('lineTo')];
    expect(corners).toContainEqual([150, 200]);
    expect(corners).not.toContainEqual([500, 500]);
  },
  'Copy, cut or paste the selection, while Mapmaker is on': async ([copy, cut, paste], table) => {
    await withSelection(table);
    expect(mapmaker().getByRole('button', { name: 'Paste' })).toBeDisabled();
    await pressAsWritten(copy);
    expect(mapmaker().getByRole('button', { name: 'Paste' })).toBeEnabled();
    expect(painted('fillRect')).toEqual([]);
    await pressAsWritten(cut);
    await waitFor(() => expect(painted('fillRect')).toContainEqual([100, 100, 100, 50]));
    expect(mapmaker().getByRole('button', { name: 'Copy' })).toBeDisabled();
    await pressAsWritten(paste);
    expect(mapmaker().getByRole('button', { name: 'Copy' })).toBeEnabled();
  },
  'Select the whole picture, while Mapmaker is on': async ([key], table) => {
    await table.openMapmaker();
    await pressAsWritten(key);
    expect(chosen('Select')).toBe(true);
    expect(mapmaker().getByRole('button', { name: 'Copy' })).toBeEnabled();
  },
  "Erase the selection to the map's own colour, while Mapmaker is on": async (keys, table) => {
    await table.openMapmaker();
    await press('s');
    for (const [i, key] of keys.entries()) {
      drag([100, 100 + i * 200], [200, 150 + i * 200]);
      await pressAsWritten(key);
      await waitFor(() => expect(painted('fillRect')).toContainEqual([100, 100 + i * 200, 100, 50]));
    }
  },
  'Put the selection down, while Mapmaker is on': async ([key], table) => {
    await withSelection(table);
    drag([150, 120], [250, 220]);
    await pressAsWritten(key);
    await waitFor(() => expect(painted('drawImage').map((args) => args.slice(-4))).toContainEqual([200, 200, 100, 50]));
  },
  'Make the brush narrower or wider, while Mapmaker is on': async ([narrower, wider], table) => {
    await table.openMapmaker();
    const before = width();
    await pressAsWritten(wider);
    expect(width()).toBeGreaterThan(before);
    await pressAsWritten(narrower);
    expect(width()).toBe(before);
  },
  'Undo the last change to the picture, while Mapmaker is on': async ([key], table) => {
    await table.openMapmaker();
    drag([100, 100], [300, 200]);
    await waitFor(() => expect(mapmaker().getByRole('button', { name: 'Undo' })).toBeEnabled());
    await pressAsWritten(key);
    await waitFor(() => expect(mapmaker().getByRole('button', { name: 'Undo' })).toBeDisabled());
  },
  'Redo a change to the picture, while Mapmaker is on': async (keys, table) => {
    await table.openMapmaker();
    drag([100, 100], [300, 200]);
    for (const key of keys) {
      await press('z', { ctrlKey: true });
      await waitFor(() => expect(mapmaker().getByRole('button', { name: 'Redo' })).toBeEnabled());
      await pressAsWritten(key);
      await waitFor(() => expect(mapmaker().getByRole('button', { name: 'Redo' })).toBeDisabled());
    }
  },
};

/** A shortcut done with a pointer, which the map's own tests of the mouse and touch hold. */
const byPointer = (keys: readonly string[]) => keys.every((key) => /click|drag|tap/i.test(key));

beforeAll(() => {
  class RO { observe() {} unobserve() {} disconnect() {} }
  Object.defineProperty(window, 'ResizeObserver', { value: RO, configurable: true });
});

beforeEach(() => {
  h.drafts.store = memoryDraftStore();
  h.openTabs = null;
  h.sent.length = 0;
  h.handlers.clear();
  onShowShortcuts.mockReset();
  h.getAsset.mockReset().mockResolvedValue({ asset: { id: 'drawn', type: 'MAP', scope: 'CAMPAIGN', campaignId: 'campaign-1', tags: [DRAWN_MAP_TAG] } });
  h.updateToken.mockReset().mockResolvedValue({});
  h.campaign.maps = [{ id: 'map-a' }];
  act(() => {
    useGameStore.getState().clearGameState();
    usePaintStore.setState({ mapId: null, unsaved: false, openOnMapId: null });
  });
  h.set({ userRole: 'GM', isPreparing: false, currentMap: drawnMap() });
});

it('says what every shortcut does, once each', () => {
  const keyed = MAP_SHORTCUTS.filter(({ keys }) => !byPointer(keys)).map(({ does }) => does);
  expect(Object.keys(DOES).sort()).toEqual([...keyed].sort());
});

describe.each(LAYOUTS)('with the narrow layout: $compact', (table) => {
  it.each(MAP_SHORTCUTS.filter(({ keys }) => !byPointer(keys)))('$keys: $does', async ({ keys, does }) => {
    render(<LayoutProvider compact={table.compact}><MapCanvas onShowShortcuts={onShowShortcuts} /></LayoutProvider>);
    pictures[0]?.load();
    await act(async () => { await Promise.resolve(); });
    act(() => { useGameStore.getState().setTokens([token('goblin', 3, 10), token('wolf', 6, 10)], 'map-a'); });

    await DOES[does](keys, table);
  });
});

/** Who a tool is offered to. Draw is a player's while the GM lets players draw, as here. */
const OFFERED = { everyone: ['GM', 'PLAYER', 'SPECTATOR'], members: ['GM', 'PLAYER'], gm: ['GM'] } as const;
interface MapTool {
  to: keyof typeof OFFERED;
  up: (table: Table) => void | Promise<void>;
  isUp: (table: Table) => boolean;
}
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const isPressed = (name: string | RegExp) => screen.queryByRole('button', { name })?.getAttribute('aria-pressed') === 'true';
/** The rows of the narrow layout's Map controls, open for as long as `look` takes. */
function inMapControls<T>(look: (sheet: ReturnType<typeof within>) => T): T {
  fireEvent.click(button('More map controls'));
  const sheet = screen.getByRole('dialog', { name: 'Map controls' });
  const seen = look(within(sheet));
  if (sheet.isConnected) fireEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));
  return seen;
}
const measuring = (wide: string, row: string, away: string): MapTool => ({
  to: 'everyone',
  up: ({ compact }) => {
    if (compact) inMapControls((sheet) => fireEvent.click(sheet.getByRole('button', { name: row })));
    else fireEvent.click(button(wide));
  },
  isUp: ({ compact }) => (compact ? inMapControls((sheet) => sheet.queryByRole('button', { name: away }) !== null) : isPressed(wide)),
});
/** A tool of one of the GM's panels, whose heading unfolds it. */
const inPanel = (panel: string, name: string): MapTool => ({
  to: 'gm',
  up: ({ compact }) => {
    if (compact) inMapControls((sheet) => fireEvent.click(sheet.getByRole('button', { name: 'Show tools' })));
    if (!screen.queryByRole('button', { name })) fireEvent.click(screen.getByText(panel));
    fireEvent.click(button(name));
  },
  isUp: () => isPressed(name),
});
const drawing = (name: string): MapTool => ({
  to: 'members',
  up: () => {
    fireEvent.click(button('Draw'));
    fireEvent.click(within(screen.getByRole('region', { name: 'Drawing tools' })).getByRole('button', { name }));
  },
  isUp: () => isPressed('Draw'),
});
type Kind = NonNullable<WallToolMode | FogToolMode | LightToolMode> | MeasureToolKind | 'ping' | 'mapmaker';
/** Every tool of the map. A new mode of any of them has to be added here. */
const MAP_TOOLS: Record<Kind, MapTool> = {
  ruler: measuring('Ruler - measure distance', 'Ruler', 'Put the ruler away'),
  aoe: measuring('AoE Shape - area of effect overlay', 'AoE Shape', 'Put the AoE shape away'),
  ping: { to: 'everyone', up: () => { fireEvent.click(button('Ping')); }, isUp: () => isPressed('Ping') },
  mapmaker: { to: 'gm', up: (table) => table.openMapmaker(), isUp: () => screen.queryByRole('region', { name: 'Mapmaker' }) !== null },
  'fog-reveal': inPanel('Fog of War', 'Fog reveal box'),
  'fog-hide': inPanel('Fog of War', 'Fog hide box'),
  'wall-draw': inPanel('Walls', 'Wall draw mode'),
  'wall-select': inPanel('Walls', 'Wall select mode'),
  'wall-split': inPanel('Walls', 'Wall split mode'),
  'wall-erase': inPanel('Walls', 'Wall erase mode'),
  'wall-polygon': inPanel('Walls', 'Polygon wall mode'),
  'wall-brush': inPanel('Walls', 'Brush wall mode'),
  'light-place': inPanel('Lights', 'Place'),
  'light-select': inPanel('Lights', 'Select'),
};
const ALL_TOOLS = [
  ...Object.entries(MAP_TOOLS),
  ...DRAW_TOOL_KINDS.map((kind) => [`draw: ${kind}`, drawing(DRAW_TOOLS[kind].label)] as const),
];
const EACH_TOOL = LAYOUTS.flatMap((table) => ALL_TOOLS.flatMap(([name, tool]) => OFFERED[tool.to].map((role) => ({ name, role, layout: table.compact ? 'the narrow layout' : 'the wide layout', tool, table }))));

describe('Esc puts a tool away', () => {
  const draw = async ({ compact }: Table, role: string) => {
    h.set({ userRole: role, currentMap: { ...drawnMap(), fogEnabled: true } as CampaignMap });
    render(<LayoutProvider compact={compact}><MapCanvas onShowShortcuts={onShowShortcuts} /></LayoutProvider>);
    pictures[0]?.load();
    await act(async () => { await Promise.resolve(); });
    act(() => { useGameStore.getState().setTokens([token('goblin', 3, 10)], 'map-a'); });
    select('goblin');
  };

  it.each(EACH_TOOL)('$name, for a $role in $layout', async ({ tool, role, table }) => {
    await draw(table, role);
    await tool.up(table);
    expect(tool.isUp(table)).toBe(true);
    const held = selected();
    await press('Escape');
    expect(tool.isUp(table)).toBe(false);
    // It let go of the tool alone.
    expect(selected()).toBe(held);
  });

  it.each([['ruler', MAP_TOOLS.ruler], ['AoE shape', MAP_TOOLS.aoe]])('after what is placed with it: the %s', async (_name, tool) => {
    await draw(LAYOUTS[0], 'GM');
    await tool.up(LAYOUTS[0]);
    click(300, 300);
    await press('Escape');
    expect(tool.isUp(LAYOUTS[0])).toBe(true);
    await press('Escape');
    expect(tool.isUp(LAYOUTS[0])).toBe(false);
  });

  it('after a fog box being dragged, which it drops', async () => {
    await draw(LAYOUTS[0], 'GM');
    act(() => { h.handlers.get('fog:updated')?.forEach((hear) => hear({ mapId: 'map-a', fogState: { fogCols: 20, fogRows: 20, cellPx: 50, revealed: new Array<boolean>(400).fill(false) } } as never)); });
    await MAP_TOOLS['fog-reveal'].up(LAYOUTS[0]);
    mouse.down(input(), { clientX: 100, clientY: 100 });
    mouse.move(input(), { clientX: 300, clientY: 300 }, 1);
    await press('Escape');
    mouse.up(input(), { clientX: 300, clientY: 300 });
    expect(sentOf('fog:operation')).toEqual([]);
    expect(MAP_TOOLS['fog-reveal'].isUp(LAYOUTS[0])).toBe(true);
    await press('Escape');
    expect(MAP_TOOLS['fog-reveal'].isUp(LAYOUTS[0])).toBe(false);
  });

  it('asks every tool there is', async () => {
    const files = import.meta.glob<string>(['../map/tools/use*.ts', '../map/paint/usePaintSurface.ts'], { query: '?raw', import: 'default', eager: true });
    // A door is worked with no tool in hand.
    expect(Object.entries(files).filter(([, source]) => /const tool: MapTool = /.test(source) && !/\n {4}escape\(\)/.test(source)).map(([path]) => path)).toEqual(['../map/tools/useDoorTool.ts']);
  });
});
