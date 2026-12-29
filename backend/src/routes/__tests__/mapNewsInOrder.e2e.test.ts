/**
 * Everything an edit of a map changes reaches the pages in one piece, before
 * any other news of that map.
 *
 * An edit used to give the map's turn back when it was saved, and queue again
 * to tell each part. What was already in line went first: a page was sent the
 * new map while it still held the old squares of fog, which it then drew in
 * other places, and the walls and lights an edit had moved arrived after a
 * later change of them and undid it on every screen.
 *
 * Each test puts what it sends in line behind a turn it holds itself, so the
 * order is the queue's and no wait decides it.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import type { Socket } from 'socket.io-client';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { createWsTestServer, WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { whenPagesAreRead, type HookedReads } from '../../__tests__/helpers/tellingReads';
import { prisma as appPrisma } from '../../config/database';
import { backgroundWork } from '../../utils/backgroundWork';
import { withMapsLocked, writersWaitingFor } from '../../utils/mapTokens';
import { toJson } from '../../utils/prisma-json';
import { mapsWithUntoldNews, tellNews } from '../../websocket/shared';
import { getSocketInstance } from '../../websocket/utils';

jest.setTimeout(20000);

const app = createTestApp();
let server: WsTestServer;
let gmId: string;
let playerId: string;
let campaignId: string;
let mapId: string;
let agent: ReturnType<typeof request.agent>;
let gm: Socket;
let otherGm: Socket;
let player: Socket;

type Wall = { id: string; x1: number; y1: number; x2: number; y2: number; type: string };
type Light = { id: string; x: number; y: number; brightRadius: number; dimRadius: number; color: string; enabled: boolean };
const WALL: Wall = { id: randomUUID(), x1: 100, y1: 100, x2: 200, y2: 100, type: 'wall' };
const DOOR: Wall = { id: randomUUID(), x1: 200, y1: 100, x2: 250, y2: 100, type: 'door-closed' };
const LIGHT: Light = { id: randomUUID(), x: 100, y: 60, brightRadius: 2, dimRadius: 4, color: '#ffcc66', enabled: true };
const ADDED_WALL: Wall = { id: randomUUID(), x1: 0, y1: 0, x2: 50, y2: 0, type: 'wall' };
const ADDED_LIGHT: Light = { ...LIGHT, id: randomUUID(), x: 50 };

const until = async (what: string, done: () => boolean): Promise<void> => {
  for (let tries = 0; !done(); tries += 1) {
    if (tries > 300) throw new Error(`never came: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

beforeAll(async () => {
  const stamp = Date.now();
  const gmUser = await createTestUser({ email: `order-gm-${stamp}@test.cozyvtt.local`, displayName: 'GM' });
  const playerUser = await createTestUser({ email: `order-player-${stamp}@test.cozyvtt.local`, displayName: 'Player' });
  gmId = gmUser.id;
  playerId = playerUser.id;
  campaignId = (await createTestCampaign(gmId, { name: `Order ${stamp}` })).id;
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gmId, campaignId, role: 'GM', characterIds: [] },
      { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] },
    ],
  });
  agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: gmUser.email, password: TEST_PASSWORD })).status).toBe(200);
  server = await createWsTestServer();
  gm = await server.connectAndAuth(await server.loginAs(gmId), campaignId);
  otherGm = await server.connectAndAuth(await server.loginAs(gmId), campaignId);
  player = await server.connectAndAuth(await server.loginAs(playerId), campaignId);
});

beforeEach(async () => {
  mapId = (await prisma.map.create({
    data: {
      campaignId, name: 'Ordered', imageUrl: '', baseLayerUrl: '', width: 10, height: 10, gridSize: 50, tokens: [], annotations: [],
      fogEnabled: true, wallSegments: toJson([WALL, DOOR]), lights: toJson([LIGHT]),
      fogData: toJson({ cellPx: 50, fogCols: 10, fogRows: 10, revealed: Array.from({ length: 100 }, () => true) }),
    },
  })).id;
  await tableIsOn(mapId);
});
afterEach(async () => {
  jest.restoreAllMocks();
  for (const socket of [gm, otherGm, player]) socket.offAny();
  await backgroundWork.finished();
});

afterAll(async () => {
  for (const socket of [gm, otherGm, player]) socket?.disconnect();
  await server?.close();
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: null } });
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId, playerId]);
  await prisma.$disconnect();
});

const tableIsOn = (id: string | null) => prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: id } });
const address = () => `/api/campaigns/${campaignId}/maps/${mapId}`;
const resize = async (change: object = { width: 20 }): Promise<void> => {
  expect((await agent.put(address()).send(change)).status).toBe(200);
};
const stored = () => prisma.map.findUniqueOrThrow({ where: { id: mapId } });
/** Light the map, with a token of the player's by its light, so what becomes of its lights is theirs to hear. */
const lightItForThePlayer = async (): Promise<void> => {
  const scout = { id: randomUUID(), name: 'Scout', position: { x: 3, y: 8 }, size: { width: 1, height: 1 }, layer: 'token', visible: true, controlledBy: playerId };
  await prisma.map.update({ where: { id: mapId }, data: { lightingEnabled: true, tokens: toJson([scout]) } });
};

/** Take the map's turn, and answer what gives it back. */
async function holdTurn(): Promise<() => Promise<void>> {
  let letGo!: () => void;
  const free = new Promise<void>((resolve) => { letGo = resolve; });
  let holding!: Promise<void>;
  await new Promise<void>((resolve) => {
    holding = withMapsLocked([mapId], () => { resolve(); return free; });
  });
  return () => { letGo(); return holding; };
}

/**
 * Hold the map's turn, put each of `sends` in line behind it in this order,
 * let go, and wait until none of them is left and the pages have been sent
 * what follows. Each send makes one change, or as many as it is given with.
 */
async function inLine(...sends: Array<(() => unknown) | [number, () => unknown]>): Promise<void> {
  const letGo = await holdTurn();
  const sent: unknown[] = [];
  let inTheLine = 0;
  for (const entry of sends) {
    const [changes, send] = typeof entry === 'function' ? [1, entry] as const : entry;
    sent.push(send());
    inTheLine += changes;
    await until(`${inTheLine} in the line`, () => writersWaitingFor(mapId) === inTheLine);
  }
  await letGo();
  await Promise.all(sent);
  await settled();
}

/** Until the line is empty and nothing more is due, and what was sent has arrived. */
async function settled(): Promise<void> {
  await withMapsLocked([mapId], async () => undefined);
  await new Promise((resolve) => setTimeout(resolve, 100));
  await backgroundWork.finished();
  await new Promise((resolve) => setTimeout(resolve, 100));
}

/** Until both tries to tell the pages of the map have failed, and what they have missed is kept. */
const keptForLater = () => until('the news kept', () => mapsWithUntoldNews().includes(mapId));

/** The names of the events of this map a page is sent, in order. */
function eventsOf(socket: Socket): string[] {
  const names: string[] = [];
  socket.onAny((name: string, data?: { mapId?: string }) => { if (data?.mapId === mapId) names.push(name); });
  return names;
}

/** The walls and lights a page holds: those it loaded, with each event of them applied as the page applies it. */
function heldBy(socket: Socket): { walls: Wall[]; lights: Light[] } {
  const page = { walls: [WALL, DOOR], lights: [LIGHT] };
  const without = <T extends { id: string }>(list: T[], id: string) => list.filter((one) => one.id !== id);
  const put = <T extends { id: string }>(list: T[], one: T) => (list.some(({ id }) => id === one.id) ? list.map((was) => (was.id === one.id ? one : was)) : [...list, one]);
  socket.onAny((name: string, data?: { mapId?: string; segments?: Wall[]; segment?: Wall; segmentId?: string; lights?: Light[]; light?: Light; lightId?: string }) => {
    if (data?.mapId !== mapId) return;
    if (name === 'walls:replaced') page.walls = data.segments ?? [];
    if ((name === 'wall:added' || name === 'wall:updated') && data.segment) page.walls = put(page.walls, data.segment);
    if (name === 'wall:removed' && data.segmentId) page.walls = without(page.walls, data.segmentId);
    if (name === 'lights:replaced') page.lights = data.lights ?? [];
    if ((name === 'light:added' || name === 'light:updated') && data.light) page.lights = put(page.lights, data.light);
    if (name === 'light:removed' && data.lightId) page.lights = without(page.lights, data.lightId);
  });
  return page;
}
const inOrderOfId = <T extends { id: string }>(list: T[]) => [...list].sort((a, b) => a.id.localeCompare(b.id));

it('sends players the covered fog before the new map, when a send of the map was waiting behind the edit', async () => {
  await lightItForThePlayer();
  const [toGm, toPlayer] = [eventsOf(gm), eventsOf(player)];
  await inLine(() => resize(), () => gm.emit('map.change', { mapId }));
  expect(toPlayer[0]).toBe('fog:cells');
  expect(toGm[0]).toBe('fog:updated');
  expect(toPlayer).toEqual(['fog:cells', 'walls:replaced', 'light:updated', 'map.changed', 'exploration:state', 'map.changed']);
});

it('sends it first when the first try to tell the pages fails', async () => {
  const toPlayer = eventsOf(player);
  let failing = true;
  const { in: room } = server.io;
  jest.spyOn(server.io, 'in').mockImplementation((...args) => {
    if (!failing) return room.apply(server.io, args);
    setTimeout(() => { failing = false; }, 100);
    throw new Error('not now');
  });
  await inLine(() => resize(), () => gm.emit('map.change', { mapId }));
  expect(toPlayer[0]).toBe('fog:cells');
  expect(toPlayer).toContain('map.changed');
});

it('sends no map until the covered fog has gone, when both tries fail, and the fog with the next news of the map', async () => {
  await lightItForThePlayer();
  const toPlayer = eventsOf(player);
  const down = jest.spyOn(server.io, 'in').mockImplementation(() => { throw new Error('the database is down'); });
  await resize();
  await keptForLater();
  expect(toPlayer).toEqual([]);
  down.mockRestore();
  gm.emit('map.change', { mapId });
  await until('the map', () => toPlayer.includes('map.changed'));
  await settled();
  expect(toPlayer).toEqual(['fog:cells', 'walls:replaced', 'light:updated', 'map.changed', 'exploration:state']);
});

it('does not send the later fog of an operation ahead of the edit the pages have not heard of', async () => {
  await lightItForThePlayer();
  const toPlayer = eventsOf(player);
  const down = jest.spyOn(server.io, 'in').mockImplementation(() => { throw new Error('the database is down'); });
  await resize();
  await keptForLater();
  down.mockRestore();
  expect((await agent.post(`${address()}/fog/operation`).send({ op: 'reveal', cells: [3] })).status).toBe(200);
  await settled();
  expect(toPlayer).toEqual(['fog:cells', 'walls:replaced', 'light:updated', 'map.changed', 'exploration:state']);
});

describe('a change saved first and slow to be sent', () => {
  const SLOW_MS = 400;
  /** `sends` in line, where the first that then asks which map the table is on waits for the answer, as when the database is busy. */
  async function inLineWithTheFirstSlow(...sends: Array<() => unknown>): Promise<void> {
    const ask = appPrisma.campaign.findUnique.bind(appPrisma.campaign);
    let slowed = false;
    jest.spyOn(appPrisma.campaign, 'findUnique').mockImplementation(((args: Parameters<typeof ask>[0]) => {
      if (slowed || JSON.stringify(args.select) !== '{"currentMapId":true}') return ask(args);
      slowed = true;
      return new Promise((resolve) => setTimeout(resolve, SLOW_MS)).then(() => ask(args));
    }) as never);
    await inLine(...sends);
    // Until it has gone wherever it stands in the order.
    await new Promise((resolve) => setTimeout(resolve, SLOW_MS));
  }

  it('does not put its list back over a later one', async () => {
    await lightItForThePlayer();
    const held = [gm, otherGm, player].map(heldBy);
    await inLineWithTheFirstSlow(
      () => gm.emit('walls:replace', { mapId, segments: [WALL] }),
      () => gm.emit('walls:replace', { mapId, segments: [ADDED_WALL] }),
      () => gm.emit('lights:replace', { mapId, lights: [ADDED_LIGHT] }),
    );
    for (const page of held) expect(page).toEqual({ walls: [ADDED_WALL], lights: [ADDED_LIGHT] });
  });

  it('does not put the fog of before an edit back after it', async () => {
    const fogs: number[] = [];
    player.onAny((name: string, data?: { mapId?: string; fogCols: number }) => { if (name === 'fog:cells' && data?.mapId === mapId) fogs.push(data.fogCols); });
    await inLineWithTheFirstSlow(() => gm.emit('fog:operation', { mapId, operation: { op: 'hide', cells: [1] } }), () => resize());
    expect(fogs).toEqual([10, 20]);
  });

  it('does not put a drawing back where it was before an edit moved it', async () => {
    const drawn = new Map<string, unknown>();
    type Drawing = { id: string; points: unknown };
    player.onAny((_name: string, data?: { mapId?: string; drawing?: Drawing; drawings?: Drawing[] }) => {
      if (data?.mapId !== mapId) return;
      for (const drawing of [data.drawing ?? [], data.drawings ?? []].flat()) drawn.set(drawing.id, drawing.points);
    });
    const drawing = { kind: 'line', color: '#3d8bd9', width: 4, points: [[100, 100], [200, 200]] };
    await inLineWithTheFirstSlow(() => gm.emit('drawing:add', { mapId, drawing }), () => resize());
    const [row] = await prisma.mapDrawing.findMany({ where: { mapId } });
    expect(row.points).toEqual([[200, 100], [400, 200]]);
    expect([...drawn]).toEqual([[row.id, row.points]]);
  });

  describe('with a token on the map', () => {
    const TOKEN = { id: randomUUID(), name: 'Rook', position: { x: 8, y: 2 }, size: { width: 1, height: 1 }, visible: true, controlledBy: null };
    type Held = { id: string; position: { x: number; y: number } };
    beforeEach(() => prisma.map.update({ where: { id: mapId }, data: { tokens: toJson([TOKEN]) } }));

    /** Where a page has the token, by the last it was sent of it, and what sent it there. */
    function tokenHeldBy(page: Socket): { x?: number; by: string[] } {
      const held: { x?: number; by: string[] } = { by: [] };
      page.onAny((name: string, data?: { mapId?: string; tokenId?: string; x?: number; token?: Held; mapData?: { tokens: Held[] } }) => {
        if (data?.mapId !== mapId) return;
        const x = data.mapData?.tokens.find(({ id }) => id === TOKEN.id)?.position.x ?? data.token?.position.x ?? (data.tokenId === TOKEN.id ? data.x : undefined);
        if (x !== undefined) { held.x = x; held.by.push(name); }
      });
      return held;
    }
    /** The first question asked of who is connected, or of what each player sees, once a change is saved: answered late. */
    let planes: HookedReads;
    function slowly(ask: 'sockets' | 'planes'): void {
      const wait = () => new Promise((resolve) => setTimeout(resolve, SLOW_MS));
      if (ask === 'planes') {
        planes = whenPagesAreRead(async (read) => { await wait(); return read(); }, 1);
        return;
      }
      const room = server.io.in.bind(server.io);
      jest.spyOn(server.io, 'in').mockImplementationOnce((name) => {
        const those = room(name);
        const fetch = those.fetchSockets.bind(those);
        those.fetchSockets = async () => { await wait(); return fetch(); };
        return those;
      });
    }

    it.each([['unlit', false], ['lit', true]])('does not put a token dropped on an %s map back past the edge an edit gave it', async (_name, lightingEnabled) => {
      await prisma.map.update({ where: { id: mapId }, data: { lightingEnabled, globalIllumination: true } });
      const held = [gm, otherGm].map(tokenHeldBy);
      slowly('planes');
      await inLine(() => gm.emit('token.move.end', { tokenId: TOKEN.id, mapId, x: 9, y: 2 }), () => resize({ width: 5 }));
      await new Promise((resolve) => setTimeout(resolve, SLOW_MS));
      for (const page of held) expect(page).toEqual({ x: 4, by: ['token.moved', 'map.changed'] });
    });

    it('does not put a token back where a drop past the edge found it', async () => {
      const held = tokenHeldBy(gm);
      slowly('planes');
      await inLine(() => gm.emit('token.move.end', { tokenId: TOKEN.id, mapId, x: 40, y: 2 }), () => resize({ width: 5 }));
      await new Promise((resolve) => setTimeout(resolve, SLOW_MS));
      expect(held).toEqual({ x: 4, by: ['token.moved', 'map.changed'] });
    });

    it.each([
      ['a drag whose page has gone', (page: Socket) => { page.disconnect(); }],
      ['a drop refused for who made it', (page: Socket) => { page.emit('token.move.end', { tokenId: TOKEN.id, mapId, x: 9, y: 2 }); }],
    ])('does not put a token back where %s found it', async (_name, end) => {
      const carrier = await server.connectAndAuth(await server.loginAs(playerId), campaignId);
      try {
        const tokens = [{ ...TOKEN, controlledBy: playerId }];
        await prisma.map.update({ where: { id: mapId }, data: { tokens: toJson(tokens) } });
        const lifted = new Promise((resolve) => { gm.once('token.move.start', resolve); });
        carrier.emit('token.move.start', { tokenId: TOKEN.id, mapId });
        await lifted;
        await prisma.map.update({ where: { id: mapId }, data: { tokens: toJson([{ ...TOKEN, controlledBy: gmId }]) } });
        const held = tokenHeldBy(gm);
        slowly('planes');
        end(carrier);
        await until('the question', () => planes.calls > 0);
        await resize({ width: 5 });
        await new Promise((resolve) => setTimeout(resolve, SLOW_MS));
        await settled();
        expect(held).toEqual({ x: 4, by: ['token.moved', 'map.changed'] });
      } finally {
        carrier.disconnect();
      }
    });

    it('does not put a hidden token of a prepared map back where it was before an edit', async () => {
      await tableIsOn(null);
      const held = [gm, otherGm].map(tokenHeldBy);
      slowly('sockets');
      await inLine(() => gm.emit('spirit_layer.token.toggle', { mapId, tokenId: TOKEN.id, visible: false }), () => resize({ width: 5 }));
      await new Promise((resolve) => setTimeout(resolve, SLOW_MS));
      for (const page of held) expect(page).toEqual({ x: 4, by: ['spirit_layer.token.toggled', 'token.moved'] });
    });
  });
});

it('sends the map a token was hidden on with the news of it, before a later edit', async () => {
  const token = { id: randomUUID(), name: 'Rook', position: { x: 2, y: 2 }, size: { width: 1, height: 1 }, layer: 'token', visible: true, controlledBy: null };
  await prisma.map.update({ where: { id: mapId }, data: { tokens: toJson([token]) } });
  const [toGm, toPlayer] = [eventsOf(gm), eventsOf(player)];
  const held: string[][] = [];
  player.on('map.changed', ({ mapData }: { mapData: { tokens: Array<{ id: string }> } }) => held.push(mapData.tokens.map(({ id }) => id)));
  await inLine(() => gm.emit('spirit_layer.token.toggle', { mapId, tokenId: token.id, visible: false }), () => gm.emit('wall:add', { mapId, segment: ADDED_WALL }));
  player.off('map.changed');
  expect(toGm).toEqual(['spirit_layer.token.toggled', 'map.changed', 'wall:added']);
  expect(toPlayer).toEqual(['map.changed', 'wall:added']);
  expect(held).toEqual([[]]);
});

describe('while the pages are told', () => {
  /** Whether a transaction holds the map's lock now. */
  const lockIsHeld = async (): Promise<boolean> => {
    const [{ free }] = await prisma.$queryRaw<{ free: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext(${mapId})) AS free`;
    return !free;
  };

  it('holds no transaction open, for an edit, a map sent again or its drawings', async () => {
    const held: boolean[] = [];
    whenPagesAreRead(async (read) => {
      held.push(await lockIsHeld());
      return read();
    });
    await resize();
    gm.emit('map.change', { mapId });
    await until('both maps', () => held.length === 2);
    await tellNews(getSocketInstance(), campaignId, mapId, { drawings: true });
    expect(held).toEqual([false, false, false]);
  });

  // As the update or the removal of a game system does, until it commits.
  it('sends a map the table is moved to though another transaction holds its lock', async () => {
    await tableIsOn(null);
    let commit!: () => void;
    const committed = new Promise<void>((resolve) => { commit = resolve; });
    let locked!: () => void;
    const lockTaken = new Promise<void>((resolve) => { locked = resolve; });
    const walk = prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${mapId}))`;
      locked();
      await committed;
    }, { timeout: 15_000 });
    try {
      await lockTaken;
      const toPlayer = eventsOf(player);
      const switched = agent.put(`${address()}/set-current`).send().then((res) => res.status);
      await until('the map', () => toPlayer.includes('map.changed'));
      expect(await switched).toBe(200);
    } finally {
      commit();
      await walk;
    }
  });

  it('answers the edit once a first try to tell them has failed, and goes on telling them', async () => {
    const toPlayer = eventsOf(player);
    const { in: room } = server.io;
    let tries = 0;
    jest.spyOn(server.io, 'in').mockImplementation((...args) => {
      tries += 1;
      if (tries === 1) throw new Error('not now');
      return room.apply(server.io, args);
    });
    await resize();
    expect(tries).toBe(1);
    expect(backgroundWork.count).toBeGreaterThan(0);
    await backgroundWork.finished();
    await until('the map', () => toPlayer.includes('map.changed'));
    expect(toPlayer[0]).toBe('fog:cells');
  });

  it('answers the edit though a read for telling them does not come back', async () => {
    let comeBack!: () => void;
    const back = new Promise<void>((resolve) => { comeBack = resolve; });
    whenPagesAreRead(async (read) => { await back; return read(); }, 1);
    let answered = false;
    const edit = resize().then(() => { answered = true; });
    await until('the answer', () => answered);
    comeBack();
    await edit;
    expect((await stored()).width).toBe(20);
  });
});

// When a map was changed moves with what players are not sent of it, so it is the GM's alone.
it('turns Lighting on in the order of the other changes of the map, and says when to the GM alone', async () => {
  const [before, told, toGm]: [Awaited<ReturnType<typeof stored>>, unknown[], unknown[]] = [await stored(), [], []];
  player.on('map:settings:updated', (sent) => told.push(sent));
  gm.on('map:settings:updated', (sent) => toGm.push(sent));
  const letGo = await holdTurn();
  const answer = agent.put(`${address()}/lighting`).send({ enabled: true }).then((res): unknown => res.body);
  await until('the change in the line', () => writersWaitingFor(mapId) === 1);
  expect((await stored()).lightingEnabled).toBe(false);
  await letGo();
  expect(await answer).toEqual({ lightingEnabled: true });
  await until('the flags', () => told.length === 1 && toGm.length === 1);
  const { updatedAt } = await stored();
  const flags = { mapId, lightingEnabled: true, fogEnabled: true, globalIllumination: before.globalIllumination, explorationEnabled: before.explorationEnabled };
  expect(told).toEqual([flags]);
  expect(toGm).toEqual([{ ...flags, updatedAt: updatedAt.toISOString() }]);
  for (const page of [player, gm]) page.off('map:settings:updated');
});

it('says when the map was last changed with a flag that sends no map, to the GM', async () => {
  const told: Array<{ updatedAt?: string }> = [];
  const events = eventsOf(gm);
  gm.on('map:settings:updated', (sent: { updatedAt?: string }) => told.push(sent));
  const res = await agent.put(address()).send({ explorationEnabled: true });
  await until('the flags', () => told.length === 1);
  expect(told[0].updatedAt).toBe(res.body.map.updatedAt);
  expect(events).not.toContain('map.changed');
  gm.off('map:settings:updated');
});

describe.each([['the table is on', true], ['the table is not on', false]])('on a map %s', (_what, onTable) => {
  beforeEach(async () => { if (!onTable) await tableIsOn(null); });
  const pages = () => (onTable ? [gm, otherGm, player] : [gm, otherGm]);

  it.each<[string, () => unknown]>([
    ['a wall and a light added over the socket', () => { gm.emit('wall:add', { mapId, segment: ADDED_WALL }); gm.emit('light:add', { mapId, light: ADDED_LIGHT }); }],
    ['a wall and a light added over REST', () => Promise.all([agent.post(`${address()}/walls`).send(ADDED_WALL), agent.post(`${address()}/lights`).send(ADDED_LIGHT)])],
    ['every wall and light replaced', () => { gm.emit('walls:replace', { mapId, segments: [ADDED_WALL] }); gm.emit('lights:replace', { mapId, lights: [ADDED_LIGHT] }); }],
    ['a wall and a light erased', () => { gm.emit('wall:remove', { mapId, segmentId: WALL.id }); gm.emit('light:remove', { mapId, lightId: LIGHT.id }); }],
  ])('leaves every page on the stored walls and lights, with %s behind an edit that moves them', async (_change, send) => {
    await lightItForThePlayer();
    const held = pages().map(heldBy);
    await inLine(() => resize(), [2, send], () => resize({ name: 'Ordered again' }));
    const { wallSegments, lights, width } = await stored();
    expect(width).toBe(20);
    for (const page of held) {
      expect(inOrderOfId(page.walls)).toEqual(inOrderOfId(wallSegments as unknown as Wall[]));
      expect(inOrderOfId(page.lights)).toEqual(inOrderOfId(lights as unknown as Light[]));
    }
  });

  it('leaves a door opened while an edit saves open on every page', async () => {
    const held = pages().map(heldBy);
    const opener = onTable ? player : otherGm;
    await inLine(
      () => resize(),
      // A player opens a door only beside a square that is revealed.
      () => gm.emit('fog:operation', { mapId, operation: { op: 'reveal_all' } }),
      () => opener.emit('wall:update', { mapId, segment: { ...DOOR, x1: 400, x2: 500, type: 'door-open' } }),
    );
    expect((await stored()).wallSegments).toContainEqual(expect.objectContaining({ id: DOOR.id, type: 'door-open' }));
    for (const page of held) expect(page.walls.find(({ id }) => id === DOOR.id)?.type).toBe('door-open');
  });
});
