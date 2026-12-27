/**
 * Moving tokens on a map with no grid: by the mouse, by a finger and by the
 * arrow keys, a token goes exactly where it is put, and the table is sent
 * that place while it is carried and when it is put down. The same moves on a
 * map of squares are beside them, each on its whole square, and at the end
 * those on a map of hexes, each on a hex.
 *
 * The stand-ins are those of MapCanvasKeyboard.test.tsx: the role and the
 * map live in a store the test changes, and the socket records what the page
 * sends. Canvas drawing is switched off, so the view starts at 100% with no
 * pan, and screen pixel (x, y) is map pixel (x, y).
 */

import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { TokenLayer, TokenType, type CampaignMap, type Token } from '@/types';
import { mouse, contact } from '@/test/pointer';

const h = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let version = 0;
  const state = {
    userRole: 'GM' as string,
    currentMap: null as unknown,
    status: 'ACTIVE' as string,
    memberships: [] as Array<{ userId: string; role: string; user: { displayName: string } }>,
    characters: [] as Array<{ id: string; userId: string; name: string }>,
  };
  const handlers = new Map<string, Set<(data: never) => void>>();
  const sent: Array<[string, unknown]> = [];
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
  const setCurrentMap = (next: unknown) => {
    h.set({ currentMap: typeof next === 'function' ? (next as (p: unknown) => unknown)(h.state.currentMap) : next });
  };
  const noop = () => undefined;
  const campaign = {
    id: 'campaign-1', name: 'Test', spiritLayerEnabled: false,
    get characters() { return h.state.characters; },
    get status() { return h.state.status; },
    get memberships() { return h.state.memberships; },
  };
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
    emitTokenMoveStart: record('token.move.start'),
    emitTokenMove: record('token.move'),
    emitTokenMoveEnd: record('token.move.end'),
    emitMapPing: record('map.ping'),
    onMapChanged: (cb: (data: never) => void) => { h.raw.on('map.changed', cb); },
    onTokenMoved: (cb: (data: never) => void) => { h.raw.on('token.moved', cb); },
    onServerRefusal: (cb: (data: never) => void) => { h.raw.on('error', cb); },
    off: (event: string, cb: (data: never) => void) => { h.raw.off(event, cb); },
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
  default: { updateMap: vi.fn(), getMaps: vi.fn().mockResolvedValue([]), getMap: vi.fn() },
}));

vi.mock('@/services/api', () => {
  const client = new Proxy({}, {
    get: (_target, prop: string) => (prop === 'addToken' ? h.addToken : vi.fn().mockResolvedValue({})),
  });
  return { api: client, default: client };
});

/** The glides under way, by token, as the map last drew: each from one place to another. */
const glides = vi.hoisted(() => ({ now: new Map<string, { fromX: number; fromY: number; toX: number; toY: number }>() }));
vi.mock('../map/useMapAnimations', async (original) => {
  const real = await original<typeof import('../map/useMapAnimations')>();
  return {
    ...real,
    useTokenAnimation: (onTick: () => void) => {
      const animation = real.useTokenAnimation(onTick);
      glides.now = animation.animatingTokens;
      return animation;
    },
  };
});

/** The pictures the page has loaded, by token; none unless a test puts one here. */
const pictures = vi.hoisted(() => ({ now: new Map<string, HTMLImageElement>() }));
vi.mock('../map/useTokenImages', () => ({ useTokenImages: () => pictures.now }));

import MapCanvas from '../MapCanvas';
import { droppedPosition, mapCells } from '../map/coords';
import { autoPlacement } from '../map/viewCentre';
import { useGameStore } from '@/stores/gameStore';

type GridType = CampaignMap['gridType'];

/** 20 squares each way, of `gridSize` pixels. */
function mapWith(gridType: GridType, gridSize = 50): CampaignMap {
  return {
    id: 'map-a', campaignId: 'campaign-1', name: 'Mill', imageUrl: '/api/assets/maps/x', baseLayerUrl: '', spiritLayerUrl: null,
    width: 20, height: 20, gridSize, imageCellSize: null, imageOffsetX: 0, imageOffsetY: 0, gridType, distanceUnit: 'ft', distancePerCell: null, feetPerSquare: 5, diagonalRule: 'flat',
    drawnBackground: null, tokens: [], annotations: [], wallSegments: [], lights: [],
    fogEnabled: false, lightingEnabled: false, globalIllumination: true, explorationEnabled: false, createdAt: '', updatedAt: '',
  };
}

function token(id: string, name: string, x: number, y: number, extra: Partial<Token> = {}): Token {
  return {
    id, name, imageUrl: '', characterId: null, position: { x, y }, size: { width: 1, height: 1 },
    layer: TokenLayer.TOKEN, visible: true, type: TokenType.NPC, conditions: [], rotation: 0, controlledBy: null,
    metadata: {}, disposition: null, hp: null, showHpBar: false, initiative: null, displayMode: 'full-art', ...extra,
  };
}
const goblin = (x: number, y: number, extra: Partial<Token> = {}) => token('tok-goblin', 'Goblin', x, y, extra);
const mine = (x: number, y: number) => token('tok-mine', 'Aldra', x, y, { type: TokenType.PLAYER, controlledBy: 'me' });

/** The screen point at a position, in squares from the bottom left, on squares of 50 pixels. */
const at = (x: number, y: number, cell = 50) => ({ clientX: x * cell, clientY: (20 - y) * cell });

function surface(): HTMLCanvasElement {
  const input = document.querySelector<HTMLCanvasElement>('canvas[class*="cursor-"]');
  if (!input) throw new Error('no input canvas');
  return input;
}

const sentOf = (event: string): unknown[] => h.sent.filter(([e]) => e === event).map(([, p]) => p);
const show = (...tokens: Token[]) => act(() => { useGameStore.getState().setTokens(tokens, 'map-a'); });
const positionOf = (id: string) => useGameStore.getState().tokens[id]?.position;
const goblinAt = (x: number, y: number) => ({ tokenId: 'tok-goblin', mapId: 'map-a', x, y });

function fire(event: string, payload: unknown) {
  act(() => { h.handlers.get(event)?.forEach((fn) => (fn as (data: unknown) => void)(payload)); });
}

function click(point: { clientX: number; clientY: number }) {
  mouse.down(surface(), point);
  mouse.up(surface(), point);
}

/** How a token is carried from one point to another: what is sent on the way, and at the end. */
const CARRIES = {
  'the mouse': (from: ReturnType<typeof at>, to: ReturnType<typeof at>) => {
    click(from);
    mouse.move(surface(), to);
    click(to);
  },
  'a finger': (from: ReturnType<typeof at>, to: ReturnType<typeof at>) => {
    const finger = contact('touch', 5);
    finger.down(surface(), from);
    finger.move(surface(), to);
    finger.up(surface(), to);
    finger.leave(surface());
  },
};
const BY = Object.entries(CARRIES);

beforeAll(() => {
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', { value: () => null, configurable: true });
  class RO { observe() {} unobserve() {} disconnect() {} }
  Object.defineProperty(window, 'ResizeObserver', { value: RO, configurable: true });
});

beforeEach(() => {
  h.sent.length = 0;
  pictures.now = new Map();
  h.handlers.clear();
  h.addToken.mockReset().mockResolvedValue({ token: token('tok-new', 'Aria', 0, 0) });
  act(() => { useGameStore.getState().clearGameState(); });
  h.set({ userRole: 'GM', status: 'ACTIVE', memberships: [], characters: [], currentMap: mapWith('none') });
});

describe.each(BY)('a token carried by %s', (_how, carry) => {
  it('is put down exactly where it is let go, less the part it was taken by', () => {
    render(<MapCanvas />);
    show(goblin(3.5, 4.24));

    // Taken a fifth of a square in from its left and three fifths up.
    carry(at(3.7, 4.84), at(9.36, 12.5));

    expect(sentOf('token.move.start')).toEqual([{ tokenId: 'tok-goblin', mapId: 'map-a' }]);
    expect(sentOf('token.move.end')).toEqual([goblinAt(9.16, 11.9)]);
    expect(positionOf('tok-goblin')).toEqual({ x: 9.16, y: 11.9 });
  });

  it('goes to a whole square on a map of squares', () => {
    h.set({ currentMap: mapWith('square') });
    render(<MapCanvas />);
    show(goblin(3, 4));

    carry(at(3.7, 4.84), at(9.36, 12.5));

    expect(sentOf('token.move.end')).toEqual([goblinAt(9, 12)]);
  });

  // What the rest of the table is shown on the way is what it would be put
  // down as: to a thousandth, or on a whole square, and whole on the map.
  it.each([
    ['none', { x: 6.123, y: 7.544 }],
    ['square', { x: 6, y: 7 }],
  ] as const)('is sent on the way as it would be put down, on a map of kind %s', (gridType, lands) => {
    // A square of 57 pixels, so a pixel is no round part of one.
    h.set({ currentMap: mapWith(gridType, 57) });
    render(<MapCanvas />);
    show(goblin(0, 0));

    const from = { clientX: 5, clientY: 20 * 57 - 5 };
    carry(from, { clientX: 354, clientY: 20 * 57 - 435 });

    expect(sentOf('token.move')).toEqual([goblinAt(lands.x, lands.y)]);
    expect(sentOf('token.move.end')).toEqual([goblinAt(lands.x, lands.y)]);
  });

  it.each(['none', 'square'] as const)('is sent whole on the map when it is carried past the edge, on a map of kind %s', (gridType) => {
    h.set({ currentMap: mapWith(gridType) });
    render(<MapCanvas />);
    show(goblin(4, 4, { size: { width: 2, height: 2 } }));

    carry(at(4.5, 4.5), at(19.9, -0.6));

    expect(sentOf('token.move')).toEqual([goblinAt(18, 0)]);
    expect(sentOf('token.move.end')).toEqual([goblinAt(18, 0)]);
  });
});

describe('how far a carried token has come', () => {
  const carried = () => screen.queryByText(/^Carried /)?.textContent?.replace(/\s+/g, ' ') ?? null;

  it('is the straight line from where it stood, with no count of squares', () => {
    render(<MapCanvas />);
    show(goblin(3.5, 4.24));
    click(at(3.7, 4.84));
    expect(carried()).toBe('Carried 0 ft');
    mouse.move(surface(), at(6.9, 6.04));
    expect(carried()).toBe('Carried 17 ft');
  });

  it("is in the map's unit", () => {
    h.set({ currentMap: { ...mapWith('none'), distanceUnit: 'm', distancePerCell: 1.5, feetPerSquare: 2 } });
    render(<MapCanvas />);
    show(goblin(3.5, 4.24));
    click(at(3.7, 4.84));
    mouse.move(surface(), at(6.9, 6.04));
    expect(carried()).toBe('Carried 5.1 m');
  });
});

describe('picking a token up', () => {
  it('takes the one under the pointer, not one in the same square', () => {
    render(<MapCanvas />);
    show(goblin(3.5, 4.24));

    click(at(3.4, 4.9));
    expect(sentOf('token.move.start')).toEqual([]);

    click(at(3.54, 4.9));
    expect(sentOf('token.move.start')).toHaveLength(1);
  });

  it('and putting it down at the same point leaves it where it was, to the digit', () => {
    render(<MapCanvas />);
    show(goblin(3.337, 4.241));

    click(at(3.7, 4.84));
    click(at(3.7, 4.84));

    expect(sentOf('token.move.end')).toEqual([goblinAt(3.337, 4.241)]);
  });
});

// The part of a token it is held by is a fraction on a map with no grid and
// a whole square on the other. A hold carried from one to the other put the
// token down a square from the pointer.
describe("a token held as the map's kind of grid changes", () => {
  /** Edit Map saved by another page: the map comes again, its tokens where the server put them. */
  const becomes = (gridType: GridType, ...tokens: Token[]) => act(() => {
    h.set({ currentMap: mapWith(gridType) });
    useGameStore.getState().setTokens(tokens, 'map-a');
  });
  const held = () => screen.queryByText(/^Carried /) !== null;

  it.each([
    ['square', 'none', goblin(3.6, 4.4), goblin(4, 4)],
    ['none', 'square', goblin(3, 4), goblin(3, 4)],
  ] as const)('goes back to its own place: to %s from %s', (to, from, before, after) => {
    h.set({ currentMap: mapWith(from) });
    render(<MapCanvas />);
    show(before);
    click(at(3.7, 4.84));
    mouse.move(surface(), at(9.2, 12.5));
    expect(held()).toBe(true);

    becomes(to, after);

    expect(held()).toBe(false);
    // Everyone else saw it carried, and is shown it where it stands.
    expect(sentOf('token.move').pop()).toEqual(goblinAt(after.position.x, after.position.y));
    click(at(9.2, 12.5));
    expect(sentOf('token.move.end')).toEqual([]);
    expect(positionOf('tok-goblin')).toEqual(after.position);
  });

  it('goes back under a finger too, which puts nothing down where it lifts', () => {
    render(<MapCanvas />);
    show(goblin(3.6, 4.4));
    const finger = contact('touch', 5);
    finger.down(surface(), at(3.7, 4.84));
    finger.move(surface(), at(9.2, 12.5));
    becomes('square', goblin(4, 4));
    finger.move(surface(), at(9.4, 12.7));
    finger.up(surface(), at(9.4, 12.7));

    expect(sentOf('token.move.end')).toEqual([]);
    expect(sentOf('token.move').pop()).toEqual(goblinAt(4, 4));
    expect(positionOf('tok-goblin')).toEqual({ x: 4, y: 4 });
  });

  it('is still held when the map comes again with the grid it had', () => {
    render(<MapCanvas />);
    show(goblin(3.6, 4.4));
    click(at(3.7, 4.84));
    mouse.move(surface(), at(9.2, 12.5));
    becomes('none', goblin(3.6, 4.4));
    expect(held()).toBe(true);
  });
});

describe('tapping the token in hand', () => {
  const tap = (kind: 'touch' | 'pen', point: { clientX: number; clientY: number }) => {
    const finger = contact(kind, 5);
    finger.down(surface(), point);
    finger.up(surface(), point);
    finger.leave(surface());
  };

  // A second tap lands a little way from the first: without a rule of its
  // own, that would be a move of the distance between the two.
  it.each(['touch', 'pen'] as const)('puts it back exactly where it was (%s)', (kind) => {
    render(<MapCanvas />);
    show(goblin(3.337, 4.241));
    tap(kind, at(3.7, 4.84));
    tap(kind, at(4.1, 4.5));

    expect(sentOf('token.move.end')).toEqual([]);
    expect(sentOf('token.move').pop()).toEqual(goblinAt(3.337, 4.241));
    expect(positionOf('tok-goblin')).toEqual({ x: 3.337, y: 4.241 });
    expect(useGameStore.getState().selectedTokenId).toBe('tok-goblin');

    // It is in nobody's hand: the next tap beside it moves nothing.
    tap(kind, at(9, 9));
    expect(sentOf('token.move.end')).toEqual([]);
  });

  it('puts it back past a creature that overlaps it, with no note', () => {
    h.set({ userRole: 'PLAYER' });
    render(<MapCanvas />);
    show(mine(3.5, 10), goblin(4.1, 10));
    tap('touch', at(3.7, 10.5));
    tap('touch', at(3.8, 10.4));
    expect(screen.queryByText(/already standing there/)).toBeNull();
    expect(positionOf('tok-mine')).toEqual({ x: 3.5, y: 10 });
  });

  it('beside it puts it down there, by the part it was taken by', () => {
    render(<MapCanvas />);
    show(goblin(3.5, 4.24));
    tap('touch', at(3.7, 4.84));
    tap('touch', at(4.7, 4.84));
    expect(sentOf('token.move.end')).toEqual([goblinAt(4.5, 4.24)]);
  });

  it('puts it down on the square tapped on a map of squares, another of its own included', () => {
    h.set({ currentMap: mapWith('square') });
    render(<MapCanvas />);
    show(goblin(3, 4, { size: { width: 2, height: 2 } }));
    tap('touch', at(3.5, 4.5));
    tap('touch', at(4.5, 4.5));
    expect(sentOf('token.move.end')).toEqual([goblinAt(4, 4)]);
  });
});

describe('where another creature stands', () => {
  it("stops a player's token over it, and puts it back", async () => {
    h.set({ userRole: 'PLAYER' });
    render(<MapCanvas />);
    show(mine(2, 10), goblin(5.5, 10));

    CARRIES['the mouse'](at(2.5, 10.5), at(5.3, 10.5));

    expect(await screen.findByText('Goblin is already standing there. Leave a little more room.')).toBeInTheDocument();
    expect(sentOf('token.move.end')).toEqual([]);
    expect(sentOf('token.move').pop()).toEqual({ tokenId: 'tok-mine', mapId: 'map-a', x: 2, y: 10 });
  });

  it('names no creature the screen does not draw', async () => {
    h.set({ userRole: 'PLAYER', currentMap: { ...mapWith('none'), fogEnabled: true } });
    render(<MapCanvas />);
    fire('fog:cells', { mapId: 'map-a', revealedCells: [] });
    show(mine(2, 10), goblin(5.5, 10));

    CARRIES['the mouse'](at(2.5, 10.5), at(5.3, 10.5));

    expect(await screen.findByText('Someone is already standing there. Leave a little more room.')).toBeInTheDocument();
  });

  it('is said without a word on room on a map of squares', async () => {
    h.set({ userRole: 'PLAYER', currentMap: mapWith('square') });
    render(<MapCanvas />);
    show(mine(2, 10), goblin(5, 10));

    CARRIES['the mouse'](at(2.5, 10.5), at(5.3, 10.5));

    expect(await screen.findByText('Goblin is already standing there.')).toBeInTheDocument();
  });

  it('lets it stand beside, in a square the creature is partly in', () => {
    h.set({ userRole: 'PLAYER' });
    render(<MapCanvas />);
    show(mine(2, 10), goblin(5.5, 10));

    CARRIES['the mouse'](at(2.5, 10.5), at(5.1, 10.5));

    expect(sentOf('token.move.end')).toEqual([{ tokenId: 'tok-mine', mapId: 'map-a', x: 4.6, y: 10 }]);
  });

  it('stops nothing the GM moves', () => {
    render(<MapCanvas />);
    show(mine(2, 10), goblin(5.5, 10));

    CARRIES['the mouse'](at(2.5, 10.5), at(5.5, 10.5));

    expect(sentOf('token.move.end')).toEqual([{ tokenId: 'tok-mine', mapId: 'map-a', x: 5, y: 10 }]);
  });
});

describe('an arrow key', () => {
  const press = (key: string, extra: { shiftKey?: boolean } = {}) => {
    const map = screen.getByRole('application', { name: 'Map' });
    if (document.activeElement !== map) map.focus();
    fireEvent.keyDown(map, { key, ...extra });
  };
  const select = (id: string) => act(() => { useGameStore.getState().selectToken(id); });

  it("moves a token one square's worth from where it stands, five with Shift, and stops at the edge", () => {
    render(<MapCanvas />);
    show(goblin(3.337, 7.123));
    select('tok-goblin');

    press('ArrowRight');
    press('ArrowUp');
    press('ArrowUp', { shiftKey: true });
    press('ArrowLeft', { shiftKey: true });

    expect(sentOf('token.move.end')).toEqual([goblinAt(4.337, 7.123), goblinAt(4.337, 8.123), goblinAt(4.337, 13.123), goblinAt(0, 13.123)]);
    expect(positionOf('tok-goblin')).toEqual({ x: 0, y: 13.123 });
  });

  // The server sends each back as it stored it. An earlier one must not pull
  // the token back, and the last must end the wait.
  it("is not pulled back by the server's echo of an earlier step", () => {
    render(<MapCanvas />);
    show(goblin(3.337, 7.123));
    select('tok-goblin');
    press('ArrowUp');
    press('ArrowUp');

    fire('token.moved', { ...goblinAt(3.337, 8.123), movedBy: 'me' });
    expect(positionOf('tok-goblin')).toEqual({ x: 3.337, y: 9.123 });

    // The last one ends the wait: a move after it is drawn as it is sent.
    fire('token.moved', { ...goblinAt(3.337, 9.123), movedBy: 'me' });
    fire('token.moved', { ...goblinAt(5.5, 2.25), movedBy: 'me' });
    expect(positionOf('tok-goblin')).toEqual({ x: 5.5, y: 2.25 });
  });
});

// Another screen's move glides over a fifth of a second. The table's word on a
// move this page has shown already is no move: a glide from a place to itself
// held the token there while the next step was made.
describe('a token that is where the server says it is', () => {
  const step = () => {
    const map = screen.getByRole('application', { name: 'Map' });
    map.focus();
    fireEvent.keyDown(map, { key: 'ArrowRight' });
  };

  it.each(['none', 'square'] as const)("does not glide at the echo of this page's own move (%s)", (gridType) => {
    h.set({ currentMap: mapWith(gridType) });
    render(<MapCanvas />);
    show(goblin(3, 7));
    act(() => { useGameStore.getState().selectToken('tok-goblin'); });
    step();
    fire('token.moved', { ...goblinAt(4, 7), movedBy: 'me' });
    expect(glides.now.size).toBe(0);
  });

  it('does not glide when it was put down where it stood', () => {
    render(<MapCanvas />);
    show(goblin(3.337, 4.241));
    click(at(3.7, 4.84));
    click(at(3.7, 4.84));
    fire('token.moved', { ...goblinAt(3.337, 4.241), movedBy: 'me' });
    expect(glides.now.size).toBe(0);
    expect(positionOf('tok-goblin')).toEqual({ x: 3.337, y: 4.241 });
  });

  it('finishes the glide of the last frame when it is put down there', () => {
    render(<MapCanvas />);
    show(goblin(3.337, 4.241));
    fire('token.moved', { ...goblinAt(6.5, 4.241), movedBy: 'them', dragging: true });
    fire('token.moved', { ...goblinAt(6.5, 4.241), movedBy: 'them' });
    expect(glides.now.get('tok-goblin')).toMatchObject({ fromX: 3.337, toX: 6.5 });
  });

  it('glides back from where it was carried when it is returned to its start', () => {
    render(<MapCanvas />);
    show(goblin(3.337, 4.241));
    fire('token.moved', { ...goblinAt(6.5, 4.241), movedBy: 'them', dragging: true });
    fire('token.moved', { ...goblinAt(3.337, 4.241), movedBy: 'them' });
    expect(glides.now.get('tok-goblin')).toMatchObject({ fromX: 6.5, toX: 3.337, toY: 4.241 });
    expect(positionOf('tok-goblin')).toEqual({ x: 3.337, y: 4.241 });
  });

  it("leaves someone else's glide at once for this page's own move", () => {
    render(<MapCanvas />);
    show(goblin(3, 7));
    act(() => { useGameStore.getState().selectToken('tok-goblin'); });
    fire('token.moved', { ...goblinAt(5.5, 7), movedBy: 'them' });
    expect(glides.now.size).toBe(1);
    step();
    expect(positionOf('tok-goblin')).toEqual({ x: 6.5, y: 7 });
    expect(glides.now.size).toBe(0);
  });
});

describe('a new token', () => {
  async function dropCharacter(point: { clientX: number; clientY: number }) {
    const drag = JSON.stringify({ type: 'character-token', characterId: 'char-1', name: 'Aria', imageUrl: '', userId: 'player-1' });
    const event = new MouseEvent('drop', { bubbles: true, cancelable: true, ...point });
    Object.defineProperty(event, 'dataTransfer', { value: { getData: () => drag } });
    await act(async () => { fireEvent(surface(), event); });
  }
  const placed = () => h.addToken.mock.calls.map(([, , request]) => (request as { position: unknown }).position);

  it('dropped from the roster is centred under the pointer, and whole on the map at its edge', async () => {
    render(<MapCanvas />);
    await dropCharacter(at(3.7, 12.2));
    await dropCharacter(at(0.1, 19.9));
    expect(placed()).toEqual([{ x: 3.2, y: 11.7 }, { x: 0, y: 19 }]);
  });

  it('dropped from the roster goes on the square under the pointer on a map of squares', async () => {
    h.set({ currentMap: mapWith('square') });
    render(<MapCanvas />);
    await dropCharacter(at(3.7, 12.2));
    expect(placed()).toEqual([{ x: 3, y: 12 }]);
  });

  it.each([['none', { x: 5.5, y: 4.24 }], ['square', { x: 5, y: 4 }]] as const)('duplicated goes beside its original, on a map of kind %s', async (gridType, lands) => {
    h.set({ currentMap: mapWith(gridType) });
    render(<MapCanvas />);
    show(goblin(gridType === 'none' ? 3.5 : 3, gridType === 'none' ? 4.24 : 4, { size: { width: 2, height: 2 } }));
    fireEvent.contextMenu(surface(), at(4, 5));
    await act(async () => { fireEvent.click(screen.getByText('Duplicate Token')); });
    expect(placed()).toEqual([lands]);
  });
});

describe('where things stand', () => {
  const press = (point: { clientX: number; clientY: number }) => { const finger = contact('touch', 5); finger.down(surface(), point); finger.up(surface(), point); finger.leave(surface()); };

  it('is how far the point under the pointer is from the edges, in the corner of the map', () => {
    render(<MapCanvas />);
    mouse.move(surface(), at(3.7, 12.2));
    // 3.7 squares of 5 ft across, and 7.8 down.
    expect(screen.getByText('19 ft across, 39 ft down')).toBeInTheDocument();
    mouse.move(surface(), at(3.3, 12.2));
    expect(screen.getByText('17 ft across, 39 ft down')).toBeInTheDocument();
    expect(screen.queryByText(/^\(\d+, \d+\)$/)).toBeNull();
  });

  it('goes back to the square when a map of squares comes on under a still pointer', () => {
    render(<MapCanvas />);
    mouse.move(surface(), at(3.7, 12.2));
    act(() => { h.set({ currentMap: mapWith('square') }); });
    expect(screen.getByText('(3, 12)')).toBeInTheDocument();
  });

  it("is the token's own centre on the card of the one under the pointer, wherever on it the pointer is", () => {
    render(<MapCanvas />);
    show(goblin(3.5, 4.24));
    for (const point of [at(3.6, 4.4), at(4.4, 5.1)]) {
      mouse.move(surface(), point);
      expect(screen.getByText('20 ft across, 76 ft down')).toBeInTheDocument();
    }
    // It moves under the pointer: the card says where it is now.
    fire('token.moved', { ...goblinAt(3.9, 4.24), movedBy: 'them' });
    expect(screen.getByText('22 ft across, 76 ft down')).toBeInTheDocument();
  });

  it('is said when a token is selected, and again as it moves', () => {
    render(<MapCanvas />);
    show(goblin(3.5, 4.24));
    act(() => { useGameStore.getState().selectToken('tok-goblin'); });
    expect(screen.getByText('Selected Goblin, 20 ft from the left edge, 76 ft from the top edge')).toBeInTheDocument();
    fire('token.moved', { ...goblinAt(10, 4.24), movedBy: 'them' });
    expect(screen.getByText('Selected Goblin, 53 ft from the left edge, 76 ft from the top edge')).toBeInTheDocument();
  });

  // A GM's save in Edit Map: in another tab it arrives as map:settings:updated, in this one as the map itself.
  const FLAGS = { lightingEnabled: false, fogEnabled: false, globalIllumination: true, explorationEnabled: false };
  const saved: [string, (change: Partial<CampaignMap>) => void][] = [
    ['another tab', (change) => fire('map:settings:updated', { mapId: 'map-a', ...FLAGS, ...change })],
    ['this tab', (change) => act(() => { h.set({ currentMap: { ...mapWith('none'), ...change } }); })],
  ];

  describe.each(saved)("follows the map's unit and scale as they are saved in %s", (_where, save) => {
    it('in the corner, under a pointer that stays still', () => {
      render(<MapCanvas />);
      mouse.move(surface(), at(3.7, 12.2));
      expect(screen.getByText('19 ft across, 39 ft down')).toBeInTheDocument();
      save({ distanceUnit: 'm', distancePerCell: 1.5, feetPerSquare: 2 });
      expect(screen.getByText('5.6 m across, 11.7 m down')).toBeInTheDocument();
      save({ distanceUnit: 'm', distancePerCell: 2, feetPerSquare: 2 });
      expect(screen.getByText('7.4 m across, 15.6 m down')).toBeInTheDocument();
    });

    it('on the card and to a screen reader', () => {
      render(<MapCanvas />);
      show(goblin(3.5, 4.24));
      act(() => { useGameStore.getState().selectToken('tok-goblin'); });
      mouse.move(surface(), at(3.7, 4.6));
      save({ distanceUnit: 'm', distancePerCell: 1.5, feetPerSquare: 2 });
      expect(screen.getByText('6 m across, 22.9 m down')).toBeInTheDocument();
      expect(screen.getByText('Selected Goblin, 6 m from the left edge, 22.9 m from the top edge')).toBeInTheDocument();
    });
  });

  it('says nothing of a place once the pointer has left the map', () => {
    render(<MapCanvas />);
    mouse.move(surface(), at(3.7, 12.2));
    mouse.leave(surface());
    fire('map:settings:updated', { mapId: 'map-a', ...FLAGS, distanceUnit: 'm', distancePerCell: 1.5, feetPerSquare: 2 });
    expect(screen.queryByText(/across, .* down$/)).toBeNull();
  });

  it("counts a square again when the map's height changes under a still pointer", () => {
    h.set({ currentMap: mapWith('square') });
    render(<MapCanvas />);
    mouse.move(surface(), at(3.7, 12.2));
    expect(screen.getByText('(3, 12)')).toBeInTheDocument();
    fire('map:settings:updated', { mapId: 'map-a', ...FLAGS, height: 15 });
    expect(screen.getByText('(3, 7)')).toBeInTheDocument();
    fire('map:settings:updated', { mapId: 'map-a', ...FLAGS, height: 5 });
    expect(screen.queryByText(/^\(\d+, \d+\)$/)).toBeNull();
  });

  it('is on the card a tap opens', () => {
    render(<MapCanvas />);
    show(goblin(3.5, 4.24));
    press(at(3.7, 4.6));
    expect(screen.getByText('20 ft across, 76 ft down')).toBeInTheDocument();
  });

  it('is the square on a map of squares', () => {
    h.set({ currentMap: mapWith('square') });
    render(<MapCanvas />);
    show(goblin(3, 4));
    mouse.move(surface(), at(9.5, 12.5));
    expect(screen.getByText('(9, 12)')).toBeInTheDocument();
    mouse.move(surface(), at(3.7, 4.6));
    expect(screen.getByText('(3, 4)')).toBeInTheDocument();
    act(() => { useGameStore.getState().selectToken('tok-goblin'); });
    expect(screen.getByText('Selected Goblin, square 3, 4')).toBeInTheDocument();
  });
});

describe("the toolbar's grid buttons", () => {
  const offered = () => ['Toggle Grid', 'Grid Color: Black'].map((name) => screen.queryByRole('button', { name }) !== null);

  it('are there on a map of squares and with no map open, and not on a map with no grid', () => {
    h.set({ currentMap: mapWith('square') });
    render(<MapCanvas />);
    expect(offered()).toEqual([true, true]);

    act(() => { h.set({ currentMap: mapWith('none') }); });
    expect(offered()).toEqual([false, false]);

    act(() => { h.set({ currentMap: null }); });
    expect(offered()).toEqual([true, true]);
  });

  it('keep what they were set to while a map with no grid is on the table', () => {
    h.set({ currentMap: mapWith('square') });
    render(<MapCanvas />);
    fireEvent.click(screen.getByRole('button', { name: 'Toggle Grid' }));
    act(() => { h.set({ currentMap: mapWith('none') }); });
    act(() => { h.set({ currentMap: mapWith('square') }); });
    expect(offered()).toEqual([true, false]);
  });
});

// On 20 cells by 20, a row of hexes is 0.866 of a cell below the last, and an odd one half a hex further right.
describe('on a map of hexes', () => {
  /** Where a token one hex wide stands, by its row and its number there, both from 0 at the top left. */
  const onHex = (row: number, hex: number) => ({ x: hex + (row % 2) / 2, y: Math.round((18.92265 - row * 0.8660254) * 1000) / 1000 });
  const middleOf = ({ x, y }: { x: number; y: number }) => at(x + 0.5, y + 0.5);

  beforeEach(() => { h.set({ currentMap: mapWith('hex-rows') }); });

  it.each(BY)('a token carried by %s goes to the hex it is let go on, and is sent on the way as it would be put down', (_how, carry) => {
    const [from, to] = [onHex(4, 3), onHex(9, 11)];
    render(<MapCanvas />);
    show(goblin(from.x, from.y));

    // Let go a little off the middle of the hex, by the part it was taken by.
    carry(at(from.x + 0.7, from.y + 0.6), at(to.x + 0.95, to.y + 0.4));

    expect(sentOf('token.move')).toEqual([goblinAt(to.x, to.y)]);
    expect(sentOf('token.move.end')).toEqual([goblinAt(to.x, to.y)]);
    expect(positionOf('tok-goblin')).toEqual(to);
  });

  it('a click takes the token of the hex it is in, where the box of the one above it is over it too', () => {
    const [above, below] = [onHex(0, 0), onHex(1, 0)];
    render(<MapCanvas />);
    show(token('tok-heron', 'Heron', below.x, below.y), goblin(above.x, above.y));

    // Nine tenths of a cell across and 1.05 down.
    click(at(0.9, 18.95));

    expect(sentOf('token.move.start')).toEqual([{ tokenId: 'tok-heron', mapId: 'map-a' }]);
  });

  it('a token added with no drop goes to the hex in the middle of the view, by the exact point', async () => {
    const box = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 600));
    // Cells of 57 pixels, so the middle of the view is a part of one from a line both ways.
    const map = mapWith('hex-rows', 57);
    h.set({ currentMap: map });
    await act(async () => { render(<MapCanvas />); });
    show();
    const size = { width: 1, height: 1 };
    // The sixth row from the top, and the seventh hex of it.
    expect(droppedPosition(mapCells(map), { x: 400 / 57, y: 20 - 300 / 57 }, size)).toEqual({ x: 6.5, y: 14.593 });
    expect(autoPlacement(map, { size }).position).toEqual({ x: 6.5, y: 14.593 });
    box.mockRestore();
  });

  it('a token two hexes wide goes where three hexes meet', () => {
    render(<MapCanvas />);
    show(goblin(2.5, 16.113, { size: { width: 2, height: 2 } }));
    CARRIES['the mouse'](at(3, 17), at(6.1, 17.1));
    // The point between two hexes of the first row or the third, with one below or above it.
    const [end] = sentOf('token.move.end') as Array<{ x: number; y: number }>;
    const down = (20 - end.y - 1) / 0.8660254;
    expect(Math.abs(down * 3 - Math.round(down * 3))).toBeLessThan(0.01);
    expect(Math.round(down * 3) % 3).not.toBe(2);
    expect(end.x * 2).toBe(Math.round(end.x * 2));
  });

  it("a player's token is refused a hex another creature covers, and let onto the six about it", async () => {
    h.set({ userRole: 'PLAYER' });
    render(<MapCanvas />);
    const stood = onHex(9, 11);
    const about = [onHex(9, 10), onHex(9, 12), onHex(8, 11), onHex(8, 12), onHex(10, 11), onHex(10, 12)];
    show(mine(onHex(4, 3).x, onHex(4, 3).y), goblin(stood.x, stood.y));

    CARRIES['the mouse'](middleOf(onHex(4, 3)), middleOf(stood));
    expect(await screen.findByText('Goblin is already standing there.')).toBeInTheDocument();
    expect(sentOf('token.move.end')).toEqual([]);

    let from = onHex(4, 3);
    for (const to of about) {
      CARRIES['the mouse'](middleOf(from), middleOf(to));
      expect(positionOf('tok-mine')).toEqual(to);
      from = to;
    }
    expect(sentOf('token.move.end')).toHaveLength(6);
  });

  it('an arrow key moves a token from hex to hex, five with Shift', () => {
    render(<MapCanvas />);
    const from = onHex(8, 3);
    show(goblin(from.x, from.y));
    act(() => { useGameStore.getState().selectToken('tok-goblin'); });
    const map = screen.getByRole('application', { name: 'Map' });
    map.focus();
    for (const [key, shiftKey] of [['ArrowRight', false], ['ArrowUp', false], ['ArrowUp', false], ['ArrowDown', true]] as const) fireEvent.keyDown(map, { key, shiftKey });
    expect(sentOf('token.move.end')).toEqual([onHex(8, 4), onHex(7, 4), onHex(6, 4), onHex(11, 4)].map(({ x, y }) => goblinAt(x, y)));
  });

  it('a second tap on a token puts it back, also over the corner of the next hex', () => {
    render(<MapCanvas />);
    const stands = onHex(8, 3);
    show(goblin(stands.x, stands.y));
    for (const point of [middleOf(stands), at(stands.x + 0.05, stands.y + 0.05)]) {
      const finger = contact('touch', 5);
      finger.down(surface(), point);
      finger.up(surface(), point);
      finger.leave(surface());
    }
    expect(sentOf('token.move.end')).toEqual([]);
    expect(sentOf('token.move').pop()).toEqual(goblinAt(stands.x, stands.y));
  });

  it('a character dropped from the roster goes on the hex under the pointer, and a copy on one beside its original', async () => {
    render(<MapCanvas />);
    const stands = onHex(9, 11);
    const drag = JSON.stringify({ type: 'character-token', characterId: 'char-1', name: 'Aria', imageUrl: '', userId: 'player-1' });
    const event = new MouseEvent('drop', { bubbles: true, cancelable: true, ...at(stands.x + 0.8, stands.y + 0.3) });
    Object.defineProperty(event, 'dataTransfer', { value: { getData: () => drag } });
    await act(async () => { fireEvent(surface(), event); });
    show(goblin(stands.x, stands.y));
    fireEvent.contextMenu(surface(), middleOf(stands));
    await act(async () => { fireEvent.click(screen.getByText('Duplicate Token')); });
    expect(h.addToken.mock.calls.map(([, , request]) => (request as { position: unknown }).position)).toEqual([stands, onHex(9, 12)]);
  });

  it('the corner of the map says which hex the pointer is over, and the card and a screen reader which one a token is on', () => {
    render(<MapCanvas />);
    const stands = onHex(4, 3);
    mouse.move(surface(), at(stands.x + 0.9, stands.y + 0.4));
    expect(screen.getByText('Row 5, hex 4')).toBeInTheDocument();
    mouse.move(surface(), at(stands.x + 1.1, stands.y + 0.4));
    expect(screen.getByText('Row 5, hex 5')).toBeInTheDocument();
    expect(screen.queryByText(/^\(\d+, \d+\)$/)).toBeNull();

    show(goblin(stands.x, stands.y));
    act(() => { useGameStore.getState().selectToken('tok-goblin'); });
    mouse.move(surface(), middleOf(stands));
    expect(screen.getByText('Row 5, hex 4')).toBeInTheDocument();
    expect(screen.getByText('Selected Goblin, row 5, hex 4')).toBeInTheDocument();
    const next = onHex(5, 3);
    fire('token.moved', { ...goblinAt(next.x, next.y), movedBy: 'them' });
    expect(screen.getByText('Selected Goblin, row 6, hex 4')).toBeInTheDocument();
  });

  it('the corner of the map counts columns on a map in columns', () => {
    h.set({ currentMap: mapWith('hex-columns') });
    render(<MapCanvas />);
    mouse.move(surface(), at(4.04, 16.5));
    expect(screen.getByText('Column 5, hex 4')).toBeInTheDocument();
  });

  it('a token in hand as the map becomes one of hexes goes back to its own place', () => {
    h.set({ currentMap: mapWith('square') });
    render(<MapCanvas />);
    show(goblin(3, 4));
    click(at(3.7, 4.84));
    mouse.move(surface(), at(9.2, 12.5));
    act(() => { h.set({ currentMap: mapWith('hex-rows') }); });
    expect(sentOf('token.move').pop()).toEqual(goblinAt(3, 4));
    click(at(9.2, 12.5));
    expect(sentOf('token.move.end')).toEqual([]);
  });
});

// A Full Art picture is a rectangle that turns with its token. The banner is
// five squares long and stood on end: up and down through (7.5, 9.5).
describe.each(['square', 'none', 'hex-rows'] as const)('a turned picture on a map of kind %s', (gridType) => {
  const banner = () => token('tok-banner', 'Banner', 5, 9, { size: { width: 5, height: 1 }, rotation: 90, imageUrl: '/api/assets/tokens/b' });
  const [end, side] = [at(7.4, 11.8), at(5.2, 9.5)];
  /** Whom the card over the map names. */
  const card = () => ['Banner', 'Goblin'].filter((name) => screen.queryAllByText(name).some((found) => found.closest('.glass-panel')));

  beforeEach(() => {
    h.set({ currentMap: mapWith(gridType) });
    pictures.now = new Map([['tok-banner', document.createElement('img')]]);
  });

  it('is named by the card where it is drawn, over a creature under it, and not beside it', () => {
    render(<MapCanvas />);
    show(goblin(7, 11), banner());
    mouse.move(surface(), end);
    expect(card()).toEqual(['Banner']);
    mouse.move(surface(), side);
    expect(card()).toEqual([]);
  });

  it('is picked up by its visible end, and leaves a click beside it to the map', () => {
    render(<MapCanvas />);
    show(banner());
    click(side);
    expect(sentOf('token.move.start')).toEqual([]);
    click(end);
    expect(sentOf('token.move.start')).toEqual([{ tokenId: 'tok-banner', mapId: 'map-a' }]);
  });

  it('has its menu opened there too', () => {
    render(<MapCanvas />);
    show(banner());
    fireEvent.contextMenu(surface(), side);
    expect(screen.queryByText('Duplicate Token')).toBeNull();
    fireEvent.contextMenu(surface(), end);
    expect(screen.getByText('Duplicate Token')).toBeInTheDocument();
  });

  it('held by a tap, is carried by a finger that lands on its visible end', () => {
    render(<MapCanvas />);
    show(banner());
    const finger = contact('touch', 5);
    finger.down(surface(), end);
    finger.up(surface(), end);
    finger.leave(surface());
    expect(sentOf('token.move.start')).toHaveLength(1);
    CARRIES['a finger'](end, at(10.4, 11.8));
    expect(sentOf('token.move.end')).toHaveLength(1);
    expect(positionOf('tok-banner')?.x).toBeGreaterThan(7);
  });

  // The page holds the picture; the preview draws the token as the players
  // are sent it, a circle with no picture, facing up.
  it('of a token kept from the players is not under the pointer in Player Preview', () => {
    h.set({
      currentMap: { ...mapWith(gridType), lightingEnabled: true },
      memberships: [{ userId: 'alice', role: 'PLAYER', user: { displayName: 'Alice' } }],
    });
    render(<MapCanvas />);
    show({ ...banner(), obscured: true }, token('tok-alya', 'Alya', 12, 9, { type: TokenType.PLAYER, controlledBy: 'alice' }));
    fireEvent.click(screen.getByRole('button', { name: 'Preview Player View' }));
    mouse.move(surface(), end);
    expect(card()).toEqual([]);
    expect(useGameStore.getState().peekTokenId).toBeNull();
    mouse.move(surface(), side);
    expect(useGameStore.getState().peekTokenId).toBe('tok-banner');

    // Taken by a tap and tapped again, it is still judged so.
    for (let taps = 0; taps < 2; taps += 1) {
      const finger = contact('touch', 5);
      finger.down(surface(), side);
      finger.up(surface(), side);
      finger.leave(surface());
    }
    expect(sentOf('token.move.start')).toHaveLength(1);
    if (gridType !== 'square') expect(sentOf('token.move.end')).toEqual([]);
  });
});
