/**
 * Editing the map, and keeping it in step with the server, driven through
 * MapCanvas itself: wall undo and shortcuts, wall and light events, map
 * changes after a role change, rejoins, map settings and token removal.
 *
 * The campaign, socket and sign-in contexts are replaced by small stand-ins:
 * the campaign's current map and the viewer's role live in a store the test
 * changes, and the socket records what the page emits and lets the test
 * deliver server events to the listeners the page registered. Canvas drawing
 * is switched off; what is checked is what the page sends and what its
 * panels show.
 */

import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import type { CampaignMap } from '@/types';
import type { WallSegment } from '@/types/walls';


const h = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let version = 0;
  const state = {
    userRole: 'GM' as string,
    currentMap: null as unknown,
    joinedEpoch: 1,
    characters: [] as Array<{ id: string; userId: string; name: string }>,
  };
  const handlers = new Map<string, Set<(data: never) => void>>();
  const emitted: Array<[string, unknown]> = [];
  const setPlayerSpiritVisible = vi.fn();
  const deleteToken = vi.fn();
  const getCharacter = vi.fn();
  const updateToken = vi.fn();
  const sayNotSent = vi.fn();
  const table = { joined: true };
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
      emitted.push([event, payload]);
      return raw;
    },
  };
  return {
    state,
    setPlayerSpiritVisible,
    deleteToken,
    getCharacter,
    updateToken,
    sayNotSent,
    table,
    handlers,
    emitted,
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
  const mapActions = (await import('@/test/viewedMapContext')).mapActionsFor(() => h.state.currentMap, (map) => h.set({ currentMap: map }));
  const setCurrentMap = (next: unknown) => {
    h.set({ currentMap: typeof next === 'function' ? (next as (p: unknown) => unknown)(h.state.currentMap) : next });
  };
  const noop = () => undefined;
  const campaign = {
    id: 'campaign-1', name: 'Test', spiritLayerEnabled: false, memberships: [],
    get characters() { return h.state.characters; },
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
        setPlayerSpiritVisible: h.setPlayerSpiritVisible,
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
  const client = new Proxy({
    getSocket: () => h.raw,
    onMapChanged: (cb: (data: never) => void) => { h.raw.on('map.changed', cb); },
    off: (event: string, cb: (data: never) => void) => { h.raw.off(event, cb); },
    isAtTable: () => h.table.joined,
    sayNotSent: h.sayNotSent,
  } as Record<string, unknown>, {
    get(target, prop: string) {
      if (prop in target) return target[prop];
      return () => () => undefined;
    },
  });
  return {
    useWebSocket: () => {
      useSyncExternalStore(h.subscribe, h.snapshot);
      return { socket: client, joinedEpoch: h.state.joinedEpoch, status: 'connected', reconnectCount: 0 };
    },
  };
});

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'dm-user', displayName: 'The GM' } }),
}));

vi.mock('@/services/map.service', () => ({
  default: { updateMap: vi.fn(), getMaps: vi.fn().mockResolvedValue([]), getMap: vi.fn() },
}));

vi.mock('@/services/api', () => {
  const client = new Proxy({}, {
    get: (_target, prop: string) =>
      prop === 'deleteToken' ? h.deleteToken
        : prop === 'getCharacter' ? h.getCharacter
        : prop === 'updateToken' ? h.updateToken
        : vi.fn().mockResolvedValue({}),
  });
  return { api: client, default: client };
});

import MapCanvas from '../MapCanvas';
import { useGameStore } from '@/stores/gameStore';
import { reportSignedIn, reportSignedOut } from '@/services/signInEnded';
import { holdUnsavedWork } from '@/services/unsavedWork';
import type { Token } from '@/types';

const wall = (id: string, x: number, type: WallSegment['type'] = 'wall'): WallSegment => ({ id, x1: x, y1: 100, x2: x + 100, y2: 100, type });

function mapWith(id: string, walls: WallSegment[]): CampaignMap {
  return {
    id,
    campaignId: 'campaign-1',
    name: `Map ${id}`,
    imageUrl: '/api/assets/maps/x',
    width: 20,
    height: 20,
    gridSize: 50,
    tokens: [],
    wallSegments: walls,
    lights: [],
    fogEnabled: false,
    lightingEnabled: false,
    globalIllumination: true,
    explorationEnabled: false,
  } as unknown as CampaignMap;
}

/** Deliver a server event to every listener the page registered for it. */
function fire(event: string, payload: unknown) {
  act(() => {
    h.handlers.get(event)?.forEach((fn) => (fn as (data: unknown) => void)(payload));
  });
}

function emittedOf(event: string): unknown[] {
  return h.emitted.filter(([e]) => e === event).map(([, p]) => p);
}

beforeAll(() => {
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', { value: () => null, configurable: true });
  class RO { observe() {} unobserve() {} disconnect() {} }
  Object.defineProperty(window, 'ResizeObserver', { value: RO, configurable: true });
});

beforeEach(() => {
  h.emitted.length = 0;
  h.setPlayerSpiritVisible.mockClear();
  h.deleteToken.mockReset().mockResolvedValue({});
  h.getCharacter.mockReset();
  h.updateToken.mockReset().mockResolvedValue({});
  h.sayNotSent.mockClear();
  h.table.joined = true;
  useGameStore.getState().setTokens([]);
  h.handlers.clear();
  h.set({ userRole: 'GM', joinedEpoch: 1, characters: [], currentMap: mapWith('map-a', [wall('a1', 100), wall('a2', 300)]) });
});

function openWallSelect() {
  fireEvent.click(screen.getByText('Walls'));
  fireEvent.click(screen.getByLabelText('Wall select mode'));
}

/** A key pressed with nothing focused, as on the map. */
function press(key: string, opts: { ctrlKey?: boolean; shiftKey?: boolean } = {}) {
  return fireEvent.keyDown(document.body, { key, ...opts });
}

describe('wall undo after a map switch', () => {
  it('has nothing to undo on the new map, so Ctrl+Z writes nothing to it', () => {
    render(<MapCanvas />);
    openWallSelect();
    press('a', { ctrlKey: true });
    press('Delete');
    expect(emittedOf('walls:replace')).toHaveLength(1);

    act(() => { h.set({ currentMap: mapWith('map-b', [wall('b1', 100), wall('b2', 300), wall('b3', 500)]) }); });
    h.emitted.length = 0;
    press('z', { ctrlKey: true });

    expect(emittedOf('walls:replace')).toEqual([]);
  });

  it('turns the Undo button off on the new map', () => {
    render(<MapCanvas />);
    openWallSelect();
    press('a', { ctrlKey: true });
    press('Delete');
    expect(screen.getByLabelText('Undo wall edit')).toBeEnabled();

    act(() => { h.set({ currentMap: mapWith('map-b', [wall('b1', 100)]) }); });

    expect(screen.getByLabelText('Undo wall edit')).toBeDisabled();
  });
});

describe('wall shortcuts while typing', () => {
  function renderWithChat() {
    render(
      <>
        <MapCanvas />
        <textarea aria-label="Chat message" />
        <input aria-label="Note title" />
      </>
    );
    return {
      chat: screen.getByLabelText('Chat message'),
      note: screen.getByLabelText('Note title'),
    };
  }

  it('lets Backspace reach the chat box and deletes no selected walls', () => {
    const { chat } = renderWithChat();
    openWallSelect();
    press('a', { ctrlKey: true });

    chat.focus();
    const reachedTheBox = fireEvent.keyDown(chat, { key: 'Backspace' });
    fireEvent.keyDown(chat, { key: 'Delete' });

    expect(emittedOf('walls:replace')).toEqual([]);
    expect(screen.getByText('(2)')).toBeInTheDocument();
    expect(reachedTheBox).toBe(true);
  });

  it('does not undo or redo a wall edit on Ctrl+Z or Ctrl+Y in a text box', () => {
    const { note } = renderWithChat();
    openWallSelect();
    press('a', { ctrlKey: true });
    press('Delete');
    expect(emittedOf('walls:replace')).toHaveLength(1);

    note.focus();
    const undoReached = fireEvent.keyDown(note, { key: 'z', ctrlKey: true });
    const redoReached = fireEvent.keyDown(note, { key: 'y', ctrlKey: true });

    expect(emittedOf('walls:replace')).toHaveLength(1);
    expect(undoReached).toBe(true);
    expect(redoReached).toBe(true);
  });

  it('leaves Ctrl+A and the arrow keys to a text box', () => {
    const { note } = renderWithChat();
    openWallSelect();

    note.focus();
    expect(fireEvent.keyDown(note, { key: 'a', ctrlKey: true })).toBe(true);
    note.blur();
    press('Delete');
    expect(emittedOf('walls:replace')).toEqual([]);

    press('a', { ctrlKey: true });
    note.focus();
    expect(fireEvent.keyDown(note, { key: 'ArrowRight' })).toBe(true);
    expect(emittedOf('walls:replace')).toEqual([]);
  });

  it('keeps the selection when Escape is pressed in a text box', () => {
    const { note } = renderWithChat();
    openWallSelect();
    press('a', { ctrlKey: true });

    note.focus();
    fireEvent.keyDown(note, { key: 'Escape' });
    note.blur();
    press('Delete');

    expect(emittedOf('walls:replace')).toEqual([{ mapId: 'map-a', segments: [] }].map((p) => expect.objectContaining(p)));
  });

  it('sends the edit on a page served over plain HTTP, where crypto.randomUUID is missing', () => {
    const original = Object.getOwnPropertyDescriptor(globalThis.crypto, 'randomUUID');
    Object.defineProperty(globalThis.crypto, 'randomUUID', { value: undefined, configurable: true });
    try {
      render(<MapCanvas />);
      openWallSelect();
      press('a', { ctrlKey: true });
      press('Delete');

      expect(emittedOf('walls:replace')).toEqual([expect.objectContaining({ mapId: 'map-a', segments: [] })]);
    } finally {
      if (original) Object.defineProperty(globalThis.crypto, 'randomUUID', original);
      else delete (globalThis.crypto as { randomUUID?: unknown }).randomUUID;
    }
  });

  it('still works with focus on a tool button', () => {
    render(<MapCanvas />);
    openWallSelect();
    const selectButton = screen.getByLabelText('Wall select mode');
    selectButton.focus();

    fireEvent.keyDown(selectButton, { key: 'a', ctrlKey: true });
    fireEvent.keyDown(selectButton, { key: 'Delete' });

    expect(emittedOf('walls:replace')).toEqual([expect.objectContaining({ mapId: 'map-a', segments: [] })]);
  });
});

describe('wall and light events on the GM page', () => {
  const door = wall('d1', 100, 'door-closed');
  const other = wall('a2', 300);
  const lastReplace = () => {
    const all = emittedOf('walls:replace');
    return all[all.length - 1] as { segments: WallSegment[] } | undefined;
  };

  beforeEach(() => {
    h.set({ currentMap: mapWith('map-a', [door, other]) });
  });

  it("applies a player's door toggle, so the GM's next bulk edit keeps it", () => {
    render(<MapCanvas />);
    fire('wall:updated', { mapId: 'map-a', segment: { ...door, type: 'door-open' } });

    openWallSelect();
    press('a', { ctrlKey: true });
    press('ArrowRight');

    expect(lastReplace()?.segments.find((s) => s.id === 'd1')?.type).toBe('door-open');
  });

  it("keeps a player's door toggle through the GM's Undo", () => {
    render(<MapCanvas />);
    openWallSelect();
    press('a', { ctrlKey: true });
    press('ArrowRight');
    fire('wall:updated', { mapId: 'map-a', segment: { ...door, x1: door.x1 + 1, x2: door.x2 + 1, type: 'door-open' } });

    press('z', { ctrlKey: true });

    expect(lastReplace()?.segments.find((s) => s.id === 'd1')).toEqual({ ...door, type: 'door-open' });
  });

  it('shows walls added or replaced elsewhere, such as through the API', () => {
    render(<MapCanvas />);
    fire('wall:added', { mapId: 'map-a', segment: wall('a3', 500) });
    expect(screen.getByText('(3)')).toBeInTheDocument();

    fire('walls:replaced', { mapId: 'map-a', segments: [wall('r1', 100)] });
    expect(screen.getByText('(1)')).toBeInTheDocument();
  });

  it('shows a light added elsewhere', () => {
    render(<MapCanvas />);
    fire('light:added', { mapId: 'map-a', light: { id: 'l1', x: 100, y: 100, brightRadius: 2, dimRadius: 4, color: '#ffcc66', enabled: true } });
    expect(screen.getByText('(1)')).toBeInTheDocument();
  });

  it('skips only the echo of its own edit', () => {
    render(<MapCanvas />);
    openWallSelect();
    press('a', { ctrlKey: true });
    press('Delete');
    const [deleted] = emittedOf('walls:replace') as Array<{ opId?: unknown }>;
    expect(typeof deleted.opId).toBe('string');

    press('z', { ctrlKey: true });
    expect(screen.getByText('(2)')).toBeInTheDocument();

    // The delete's echo arrives after the undo: it is this page's own, and
    // the walls stay as the undo left them.
    fire('walls:replaced', { mapId: 'map-a', segments: [], opId: deleted.opId });
    expect(screen.getByText('(2)')).toBeInTheDocument();
  });

  it('sends an id with every wall and light edit', () => {
    const lamp = { id: 'l1', x: 100, y: 100, brightRadius: 2, dimRadius: 4, color: '#ffcc66', enabled: true };
    h.set({ currentMap: { ...mapWith('map-a', [door, other]), lights: [lamp] } });
    render(<MapCanvas />);
    openWallSelect();
    press('a', { ctrlKey: true });
    press('ArrowLeft');
    press('Delete');
    fireEvent.click(screen.getByText('Lights'));
    fireEvent.click(screen.getByText('Clear All (1)'));
    fireEvent.click(screen.getByText('Confirm Clear All'));

    const edits = h.emitted.filter(([event]) => /^(wall|walls|light|lights):(add|remove|update|replace)$/.test(event));
    expect(edits.length).toBeGreaterThan(0);
    for (const [, payload] of edits) expect(typeof (payload as { opId?: unknown }).opId).toBe('string');
  });

  it('applies what arrived while the GM was a player, after the GM seat comes back', () => {
    render(<MapCanvas />);
    act(() => { h.set({ userRole: 'PLAYER' }); });
    fire('wall:added', { mapId: 'map-a', segment: wall('a3', 500) });
    act(() => { h.set({ userRole: 'GM' }); });

    expect(screen.getByText('(3)')).toBeInTheDocument();
  });
});

describe('map changes after a role change without a reload', () => {
  const changed = (spiritVisible: boolean) => ({ mapId: 'map-a', mapData: mapWith('map-a', []), spiritVisible });

  it('no longer tracks a crossing to the spirit realm for a player who became GM', () => {
    h.set({ userRole: 'PLAYER' });
    render(<MapCanvas />);
    act(() => { h.set({ userRole: 'GM' }); });

    fire('map.changed', changed(true));

    expect(h.setPlayerSpiritVisible).not.toHaveBeenCalled();
  });

  it('tracks their own crossing for a GM who became a player', () => {
    render(<MapCanvas />);
    act(() => { h.set({ userRole: 'PLAYER' }); });

    fire('map.changed', changed(true));

    expect(h.setPlayerSpiritVisible).toHaveBeenCalledWith(true);
  });
});

describe('walls and lights after a reconnect', () => {
  it('asks for the walls and lights again once the page has rejoined', () => {
    render(<MapCanvas />);
    h.emitted.length = 0;

    act(() => { h.set({ joinedEpoch: 2 }); });

    expect(emittedOf('walls:request')).toEqual([{ mapId: 'map-a' }]);
    expect(emittedOf('lights:request')).toEqual([{ mapId: 'map-a' }]);
  });

  it('does not ask before the page has joined the campaign', () => {
    h.set({ joinedEpoch: 0 });
    render(<MapCanvas />);
    expect(emittedOf('walls:request')).toEqual([]);

    act(() => { h.set({ joinedEpoch: 1 }); });

    expect(emittedOf('walls:request')).toEqual([{ mapId: 'map-a' }]);
    expect(emittedOf('lights:request')).toEqual([{ mapId: 'map-a' }]);
  });

  it('takes the answer, so a door opened while disconnected shows', () => {
    h.set({ currentMap: mapWith('map-a', [wall('d1', 100, 'door-closed')]) });
    render(<MapCanvas />);
    act(() => { h.set({ joinedEpoch: 2 }); });

    fire('walls:replaced', { mapId: 'map-a', segments: [wall('d1', 100, 'door-open')] });
    openWallSelect();
    press('a', { ctrlKey: true });
    press('ArrowRight');

    const [sent] = emittedOf('walls:replace') as Array<{ segments: WallSegment[] }>;
    expect(sent.segments[0].type).toBe('door-open');
  });
});

describe('map settings broadcast', () => {
  it('changes only the flags, keeping an edit made to the same map since it was opened', () => {
    render(<MapCanvas />);
    // Edit Map saves a new picture and grid size for the map showing.
    act(() => {
      h.set({ currentMap: { ...(h.state.currentMap as CampaignMap), imageUrl: '/api/assets/maps/new', gridSize: 70, name: 'Renamed' } });
    });

    fire('map:settings:updated', { mapId: 'map-a', lightingEnabled: true, fogEnabled: true, globalIllumination: false, explorationEnabled: true });

    expect(h.state.currentMap).toMatchObject({
      id: 'map-a', imageUrl: '/api/assets/maps/new', gridSize: 70, name: 'Renamed',
      lightingEnabled: true, fogEnabled: true, globalIllumination: false, explorationEnabled: true,
    });
  });

  it('ignores the flags of another map', () => {
    render(<MapCanvas />);
    fire('map:settings:updated', { mapId: 'map-b', lightingEnabled: true, fogEnabled: true, globalIllumination: false, explorationEnabled: true });
    expect(h.state.currentMap).toMatchObject({ id: 'map-a', lightingEnabled: false, fogEnabled: false });
  });
});

describe("the token menu's Remove from Map", () => {
  const goblin = {
    id: 'tok-1', name: 'Goblin', imageUrl: '', position: { x: 0, y: 19 }, size: { width: 1, height: 1 },
    layer: 'material', visible: true, type: 'npc', conditions: [],
  } as unknown as Token;

  function openTokenMenu() {
    act(() => { useGameStore.getState().setTokens([goblin], 'map-a'); });
    // The top canvas takes the pointer; the two beneath it ignore it.
    const input = document.querySelector('canvas[class*="cursor-"]');
    if (!input) throw new Error('no input canvas');
    // The top-left square, where the token stands (grid y counts up from the bottom).
    fireEvent.contextMenu(input, { clientX: 10, clientY: 10 });
    fireEvent.click(screen.getByText('Remove from Map'));
  }

  it('asks first, naming the token, and Cancel keeps it', () => {
    render(<MapCanvas />);
    openTokenMenu();

    expect(screen.getByText(/Remove "Goblin" from this map\?/)).toBeInTheDocument();
    expect(h.deleteToken).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(h.deleteToken).not.toHaveBeenCalled();
    expect(useGameStore.getState().tokens['tok-1']).toBeDefined();
  });

  it('removes the token once confirmed', async () => {
    render(<MapCanvas />);
    openTokenMenu();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Remove' })); });

    expect(h.deleteToken).toHaveBeenCalledWith('campaign-1', 'map-a', 'tok-1');
    expect(useGameStore.getState().tokens['tok-1']).toBeUndefined();
  });

  it('says so when the removal fails', async () => {
    h.deleteToken.mockRejectedValue(new Error('Network down'));
    render(<MapCanvas />);
    openTokenMenu();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Remove' })); });

    expect(await screen.findByText(/Network down|Failed to remove the token/)).toBeInTheDocument();
    expect(useGameStore.getState().tokens['tok-1']).toBeDefined();
  });
});

/**
 * The token menu offers View Character Sheet only for a character of this
 * campaign, which every member may read. A token keeps its character when
 * the character leaves the campaign, and the item used to be offered for it
 * anyway: the refusal reached only the console, so the click did nothing.
 * A sheet that cannot be loaded now says why.
 */
describe("the token menu's View Character Sheet", () => {
  const aldra = (characterId: string) => ({
    id: 'tok-pc', name: 'Aldra', imageUrl: '', position: { x: 0, y: 19 }, size: { width: 1, height: 1 },
    layer: 'material', visible: true, type: 'player', conditions: [], characterId,
  } as unknown as Token);

  function openMenuOn(token: Token) {
    act(() => { useGameStore.getState().setTokens([token], 'map-a'); });
    const input = document.querySelector('canvas[class*="cursor-"]');
    if (!input) throw new Error('no input canvas');
    fireEvent.contextMenu(input, { clientX: 10, clientY: 10 });
  }

  it('is not offered for a character that is not in this campaign', () => {
    render(<MapCanvas />);
    openMenuOn(aldra('char-elsewhere'));
    expect(screen.getByText('Remove from Map')).toBeInTheDocument();
    expect(screen.queryByText('View Character Sheet')).not.toBeInTheDocument();
  });

  it('is offered for a character of this campaign, and says why when the sheet cannot be loaded', async () => {
    h.set({ characters: [{ id: 'char-here', userId: 'player-1', name: 'Aldra' }] });
    h.getCharacter.mockRejectedValue({
      isAxiosError: true,
      response: { status: 403, data: { error: 'Forbidden', message: 'You do not have permission to view this character' } },
    });
    render(<MapCanvas />);
    openMenuOn(aldra('char-here'));
    await act(async () => { fireEvent.click(screen.getByText('View Character Sheet')); });

    expect(h.getCharacter).toHaveBeenCalledWith('char-here');
    expect(await screen.findByText('You do not have permission to view this character')).toBeInTheDocument();
  });
});

/**
 * Which way a token faces (#89). Rotate Left and Rotate Right turn it by 45
 * degrees, for the GM on any token and for a player on a token they control.
 * The menu stays open, so a few presses turn it further.
 */
describe("the token menu's Rotate Left and Rotate Right", () => {
  const wolf = (extra: Partial<Token> = {}) => ({
    id: 'tok-w', name: 'Wolf', imageUrl: '', position: { x: 0, y: 19 }, size: { width: 1, height: 1 },
    layer: 'material', visible: true, type: 'npc', conditions: [], rotation: 0, controlledBy: null, ...extra,
  } as unknown as Token);

  function openMenuOn(token: Token) {
    act(() => { useGameStore.getState().setTokens([token], 'map-a'); });
    const input = document.querySelector('canvas[class*="cursor-"]');
    if (!input) throw new Error('no input canvas');
    fireEvent.contextMenu(input, { clientX: 10, clientY: 10 });
  }

  it('turns the token a step each press, and keeps the menu open', async () => {
    render(<MapCanvas />);
    openMenuOn(wolf());

    await act(async () => { fireEvent.click(screen.getByText('Rotate Right')); });
    await act(async () => { fireEvent.click(screen.getByText('Rotate Right')); });

    expect(h.updateToken).toHaveBeenNthCalledWith(1, 'campaign-1', 'map-a', 'tok-w', { rotation: 45 });
    expect(h.updateToken).toHaveBeenNthCalledWith(2, 'campaign-1', 'map-a', 'tok-w', { rotation: 90 });
    expect(useGameStore.getState().tokens['tok-w'].rotation).toBe(90);
  });

  it('turns left through north', async () => {
    render(<MapCanvas />);
    openMenuOn(wolf());

    await act(async () => { fireEvent.click(screen.getByText('Rotate Left')); });

    expect(h.updateToken).toHaveBeenCalledWith('campaign-1', 'map-a', 'tok-w', { rotation: 315 });
  });

  it('puts the token back and says why when the turn is refused', async () => {
    h.updateToken.mockRejectedValue(new Error('Network down'));
    render(<MapCanvas />);
    openMenuOn(wolf({ rotation: 90 }));

    await act(async () => { fireEvent.click(screen.getByText('Rotate Right')); });

    expect(useGameStore.getState().tokens['tok-w'].rotation).toBe(90);
    expect(await screen.findByText(/Network down|Could not turn the token/)).toBeInTheDocument();
  });

  it.each([
    ['the connection is down', () => { h.table.joined = false; return () => undefined; }, new Error('Network Error')],
    ['the sign-in has ended', () => { const release = holdUnsavedWork(); reportSignedOut(); return () => { release(); reportSignedIn(); }; }, { response: { status: 401, data: { message: 'No' } } }],
  ])('puts the token back and has it told of as anything not sent is, where %s', async (_why, leave, refusal) => {
    h.updateToken.mockRejectedValue(refusal);
    render(<MapCanvas />);
    openMenuOn(wolf({ rotation: 90 }));
    const back = leave();
    try {
      await act(async () => { fireEvent.click(screen.getByText('Rotate Right')); });

      expect(useGameStore.getState().tokens['tok-w'].rotation).toBe(90);
      expect(h.sayNotSent).toHaveBeenCalledTimes(1);
      expect(screen.queryByText(/^No$|Could not turn the token/)).toBeNull();
    } finally {
      act(back);
    }
  });

  it('is offered to a player on a token they control, with nothing of the GM\'s', async () => {
    h.set({ userRole: 'PLAYER' });
    render(<MapCanvas />);
    openMenuOn(wolf({ controlledBy: 'dm-user' }));

    expect(screen.getByText('Rotate Right')).toBeInTheDocument();
    expect(screen.queryByText('Edit Token')).not.toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByText('Rotate Left')); });
    expect(h.updateToken).toHaveBeenCalledWith('campaign-1', 'map-a', 'tok-w', { rotation: 315 });
  });

  it('is not offered to a player on a token they do not control', () => {
    h.set({ userRole: 'PLAYER' });
    render(<MapCanvas />);
    openMenuOn(wolf({ controlledBy: 'someone-else' }));

    expect(screen.queryByText('Rotate Right')).not.toBeInTheDocument();
  });
});
