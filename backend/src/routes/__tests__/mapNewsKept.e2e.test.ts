/**
 * What the pages of a map could not be told is kept, and told as the map then
 * stands.
 *
 * News of a wall, a light, a drawing, a fog operation or a drop was lost when
 * the reads it needs failed, and every page went on showing the map as it was
 * until someone reloaded it. What was kept of an edit waited for the next
 * change of the map, however long that took, and carried the edit's deletion
 * of the explored areas with it: what the players had explored meanwhile went
 * too. And a read that never came back held the map until the server was
 * restarted.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import type { Socket } from 'socket.io-client';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { createWsTestServer, WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { failReadsOfTellings, whenPagesAreRead } from '../../__tests__/helpers/tellingReads';
import { backgroundWork } from '../../utils/backgroundWork';
import { bytesHeld } from '../../utils/bytesHeld';
import { MAP_TURN_LIMITS, withMapsLocked } from '../../utils/mapTokens';
import { readLights, toJson } from '../../utils/prisma-json';
import * as spiritLayer from '../../utils/spirit-layer';
import type { LightSource } from '../../types/walls';
import { keepNews, mapsWithUntoldNews, TELL_LATER, untoldKept, UNTOLD_KEPT } from '../../websocket/shared';
import { applyRoleToLiveSockets } from '../../websocket/utils';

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

const WALL = { id: randomUUID(), x1: 100, y1: 100, x2: 200, y2: 100, type: 'wall' };
const DOOR = { id: randomUUID(), x1: 200, y1: 100, x2: 250, y2: 100, type: 'door-closed' };
const LIGHT = { id: randomUUID(), x: 100, y: 60, brightRadius: 2, dimRadius: 4, color: '#ffcc66', enabled: true };
const TOKEN = { id: randomUUID(), name: 'Rook', position: { x: 2, y: 2 }, size: { width: 1, height: 1 }, layer: 'token', visible: true, controlledBy: null };
const [NEW_WALL, NEW_LIGHT] = [{ ...WALL, id: randomUUID(), y1: 300 }, { ...LIGHT, id: randomUUID(), x: 300 }];
const LINE = { kind: 'line', color: '#3d8bd9', width: 4, points: [[100, 100], [200, 200]] };

const until = async (what: string, done: () => boolean): Promise<void> => {
  for (let tries = 0; !done(); tries += 1) {
    if (tries > 500) throw new Error(`never came: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

beforeAll(async () => {
  const stamp = Date.now();
  const gmUser = await createTestUser({ email: `kept-gm-${stamp}@test.cozyvtt.local`, displayName: 'GM' });
  const playerUser = await createTestUser({ email: `kept-player-${stamp}@test.cozyvtt.local`, displayName: 'Player' });
  gmId = gmUser.id;
  playerId = playerUser.id;
  campaignId = (await createTestCampaign(gmId, { name: `Kept ${stamp}` })).id;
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
      campaignId, name: 'Kept', imageUrl: '', baseLayerUrl: '', width: 10, height: 10, gridSize: 50, tokens: toJson([TOKEN]), annotations: [],
      fogEnabled: true, explorationEnabled: true, wallSegments: toJson([WALL, DOOR]), lights: toJson([LIGHT]),
      fogData: toJson({ cellPx: 50, fogCols: 10, fogRows: 10, revealed: Array.from({ length: 100 }, () => false) }),
      drawings: { create: { authorId: gmId, ...LINE, kind: 'line', layer: 'MARKUP', audience: 'ALL', sortKey: 1 } },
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
  await tableIsOn(null);
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId, playerId]);
  await prisma.$disconnect();
});

const tableIsOn = (id: string | null) => prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: id } });
const address = () => `/api/campaigns/${campaignId}/maps/${mapId}`;
const ok = (res: { status: number }) => expect(res.status).toBeLessThan(300);
const stored = () => prisma.map.findUniqueOrThrow({ where: { id: mapId } });
/** Light the map, with a token of the player's by its light, so what becomes of its lights is theirs to hear. */
const lightItForThePlayer = async (): Promise<void> => {
  const scout = { id: randomUUID(), name: 'Scout', position: { x: 3, y: 8 }, size: { width: 1, height: 1 }, layer: 'token', visible: true, controlledBy: playerId };
  await prisma.map.update({ where: { id: mapId }, data: { lightingEnabled: true, tokens: toJson([TOKEN, scout]) } });
};
/** Players are told of a token wherever it is put. */
const withoutFog = () => prisma.map.update({ where: { id: mapId }, data: { fogEnabled: false } });
/** Once every event sent to a page so far has arrived. */
async function everythingArrived(socket: Socket): Promise<void> {
  const pong = new Promise((resolve) => { socket.once('pong', resolve); });
  socket.emit('ping');
  await pong;
}
/** Until everyone in the map's line now has had their turn. */
const lineIsFree = () => withMapsLocked([mapId], async () => undefined);
/** Send an event of this map, and wait until what it changes is saved. */
async function sendAndSave(event: string, data: object): Promise<void> {
  const { updatedAt } = await stored();
  const drawings = await prisma.mapDrawing.count({ where: { mapId } });
  gm.emit(event, { mapId, ...data });
  for (let tries = 0; tries < 300; tries += 1) {
    if ((await stored()).updatedAt.getTime() !== updatedAt.getTime() || (await prisma.mapDrawing.count({ where: { mapId } })) !== drawings) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`never saved: ${event}`);
}

/** The events of this map a page is sent, in order. */
function eventsOf(socket: Socket): Array<[string, Record<string, unknown>]> {
  const events: Array<[string, Record<string, unknown>]> = [];
  socket.onAny((name: string, data?: { mapId?: string }) => { if (data?.mapId === mapId) events.push([name, { ...data }]); });
  return events;
}
const names = (events: ReturnType<typeof eventsOf>) => events.map(([name]) => name);
const last = (events: ReturnType<typeof eventsOf>, name: string) => events.filter(([event]) => event === name).at(-1)?.[1];

const byId = (lights: LightSource[]) => [...lights].sort((a, b) => a.id.localeCompare(b.id));
/** The lights a page has that held the map's first one, once it has taken these events. */
function lightsAfter(events: ReturnType<typeof eventsOf>): LightSource[] {
  return events.reduce<LightSource[]>((held, [name, data]) => {
    if (name === 'lights:replaced') return readLights(data.lights);
    if (name === 'light:removed') return held.filter(({ id }) => id !== data.lightId);
    if (name !== 'light:added' && name !== 'light:updated') return held;
    const [light] = readLights([data.light]);
    return [...held.filter(({ id }) => id !== light.id), light];
  }, readLights([LIGHT]));
}

describe('a change whose reads for telling the pages fail', () => {
  beforeEach(() => { jest.replaceProperty(TELL_LATER, 'ms', 100); });
  const ids = (list: unknown) => (list as Array<{ id: string }>).map(({ id }) => id).sort();
  const wallsAreStored = async (events: ReturnType<typeof eventsOf>) => expect(ids(last(events, 'walls:replaced')?.segments)).toEqual(ids((await stored()).wallSegments));
  const lightsAreStored = async (events: ReturnType<typeof eventsOf>) => expect(byId(lightsAfter(events))).toEqual(byId(readLights((await stored()).lights)));
  const drawingsAreStored = async (events: ReturnType<typeof eventsOf>) => (
    expect(ids(last(events, 'drawings:state')?.drawings)).toEqual(ids(await prisma.mapDrawing.findMany({ where: { mapId } })))
  );
  const CHANGES: Array<[what: string, change: () => Promise<unknown>, event: string, whole: string, isStored: (events: ReturnType<typeof eventsOf>) => Promise<void>]> = [
    ['a wall added over the socket', () => sendAndSave('wall:add', { segment: NEW_WALL }), 'wall:added', 'walls:replaced', wallsAreStored],
    ['a wall removed over the socket', () => sendAndSave('wall:remove', { segmentId: WALL.id }), 'wall:removed', 'walls:replaced', wallsAreStored],
    ['a wall split', () => sendAndSave('wall:split', { segmentId: WALL.id, segments: [NEW_WALL] }), 'walls:replaced', 'walls:replaced', wallsAreStored],
    ['a door opened', () => sendAndSave('wall:update', { segment: { ...DOOR, type: 'door-open' } }), 'wall:updated', 'walls:replaced', wallsAreStored],
    ['every wall replaced', () => sendAndSave('walls:replace', { segments: [NEW_WALL] }), 'walls:replaced', 'walls:replaced', wallsAreStored],
    ['a wall added over REST', () => agent.post(`${address()}/walls`).send(NEW_WALL).then(ok), 'wall:added', 'walls:replaced', wallsAreStored],
    ['a wall removed over REST', () => agent.delete(`${address()}/walls/${WALL.id}`).then(ok), 'wall:removed', 'walls:replaced', wallsAreStored],
    ['a light added over the socket', () => lightItForThePlayer().then(() => sendAndSave('light:add', { light: NEW_LIGHT })), 'light:added', 'light:added', lightsAreStored],
    ['a light removed over the socket', () => lightItForThePlayer().then(() => sendAndSave('light:remove', { lightId: LIGHT.id })), 'light:removed', 'light:removed', lightsAreStored],
    ['a light changed over REST', () => lightItForThePlayer().then(() => agent.patch(`${address()}/lights/${LIGHT.id}`).send({ dimRadius: 6 })).then(ok), 'light:updated', 'light:updated', lightsAreStored],
    ['a drawing added', () => sendAndSave('drawing:add', { drawing: LINE }), 'drawing:added', 'drawings:state', drawingsAreStored],
    ['the drawings cleared', () => sendAndSave('drawing:clear', { layer: 'MARKUP' }), 'drawings:cleared', 'drawings:state', drawingsAreStored],
    ['a fog operation over the socket', () => sendAndSave('fog:operation', { operation: { op: 'reveal', cells: [3] } }), 'fog:cells', 'fog:cells', async (events) => {
      expect(last(events, 'fog:cells')?.revealedCells).toEqual([3]);
    }],
    ['a fog operation over REST', () => agent.post(`${address()}/fog/operation`).send({ op: 'reveal', cells: [3] }).then(ok), 'fog:cells', 'fog:cells', async (events) => {
      expect(last(events, 'fog:cells')?.revealedCells).toEqual([3]);
    }],
    ['a token dropped', () => withoutFog().then(() => sendAndSave('token.move.end', { tokenId: TOKEN.id, x: 7, y: 2 })), 'token.moved', 'map.changed', async (events) => {
      expect(last(events, 'map.changed')?.mapData).toMatchObject({ tokens: [{ id: TOKEN.id, position: { x: 7, y: 2 } }] });
    }],
  ];

  it.each(CHANGES)('tells the pages of %s at the second try', async (_what, change, event) => {
    const [toGm, toPlayer] = [eventsOf(otherGm), eventsOf(player)];
    const failing = failReadsOfTellings(1);
    await change();
    await until('the event', () => names(toPlayer).includes(event));
    expect(failing.calls).toBe(1);
    expect(names(toGm)).toContain(event === 'fog:cells' ? 'fog:updated' : event);
    expect(mapsWithUntoldNews()).not.toContain(mapId);
  });

  it.each(CHANGES)('tells them of %s as it stands, once the reads work again, with no other change of the map', async (_what, change, _event, whole, isStored) => {
    const [toGm, toPlayer] = [eventsOf(otherGm), eventsOf(player)];
    const failing = failReadsOfTellings();
    await change();
    await lineIsFree();
    expect([...toGm, ...toPlayer]).toEqual([]);
    expect(mapsWithUntoldNews()).toContain(mapId);
    failing.mend();
    await until('the news', () => names(toPlayer).includes(whole));
    await isStored(toPlayer);
    await backgroundWork.finished();
    expect(mapsWithUntoldNews()).not.toContain(mapId);
  });

  it("tells the GM's pages of a token dropped on a map they are preparing", async () => {
    await tableIsOn(null);
    const [toGm, toPlayer] = [eventsOf(otherGm), eventsOf(player)];
    const failing = failReadsOfTellings();
    await sendAndSave('token.move.end', { tokenId: TOKEN.id, x: 7, y: 2 });
    await lineIsFree();
    failing.mend();
    await until('the token', () => names(toGm).includes('token:appeared'));
    expect(last(toGm, 'token:appeared')).toMatchObject({ token: { id: TOKEN.id, position: { x: 7, y: 2 } } });
    expect(toPlayer).toEqual([]);
  });

  it('puts a token back whose drop was refused', async () => {
    const toMover = eventsOf(gm);
    const failing = failReadsOfTellings();
    gm.emit('token.move.end', { tokenId: TOKEN.id, mapId, x: 40, y: 2 });
    await until('the news kept', () => mapsWithUntoldNews().includes(mapId));
    failing.mend();
    await until('the token', () => names(toMover).includes('map.changed'));
    expect(last(toMover, 'map.changed')?.mapData).toMatchObject({ tokens: [{ id: TOKEN.id, position: TOKEN.position }] });
  });
});

describe('news that is kept', () => {
  it('never deletes what players have explored since the edit it is of', async () => {
    const toPlayer = eventsOf(player);
    const failing = failReadsOfTellings();
    ok(await agent.put(address()).send({ width: 20 }));
    await lineIsFree();
    const revealed = Array.from({ length: 200 }, (_cell, index) => index === 5);
    await prisma.mapExploration.create({ data: { mapId, userId: playerId, explored: { cellPx: 50, fogCols: 20, fogRows: 10, revealed } } });
    failing.mend();
    gm.emit('map.change', { mapId });
    await until('the map', () => names(toPlayer).includes('map.changed'));
    await backgroundWork.finished();
    expect(await prisma.mapExploration.count({ where: { mapId } })).toBe(1);
    await until('the explored areas', () => names(toPlayer).filter((name) => name === 'exploration:state').length >= 2);
    // Every page forgets the old squares, and the player is sent what is stored.
    expect(toPlayer.filter(([name]) => name === 'exploration:state').map(([, { userId, cells }]) => ({ userId, cells })))
      .toEqual([{ userId: null, cells: [] }, { userId: playerId, cells: [5] }]);
  });

  it('keeps so many bytes of what was before and no more, of one map and in all, and its lights are then sent whole', async () => {
    jest.replaceProperty(UNTOLD_KEPT, 'ofMap', 40_000);
    jest.replaceProperty(UNTOLD_KEPT, 'inAll', 100_000);
    await lightItForThePlayer();
    const toPlayer = eventsOf(player);
    const lights = (count: number) => Array.from({ length: count }, () => ({ ...LIGHT, id: randomUUID() }));
    const [small, large] = [bytesHeld(lights(50)), bytesHeld(lights(200))];
    expect([small < 40_000, large > 40_000]).toEqual([true, true]);
    // Maps nobody has: what is missed of them is dropped once it is looked for.
    const others = Array.from({ length: 10 }, () => randomUUID());
    for (const other of others) keepNews(server.io, campaignId, other, { lights: { before: lights(50) } });
    expect(untoldKept()).toBeGreaterThan(2 * small);
    expect(untoldKept()).toBeLessThan(100_000 + 10 * 1_000);
    for (const other of others) keepNews(server.io, campaignId, other, { deleted: true });
    // More than is kept of one map: whether its lights are other to a player is not known any more.
    keepNews(server.io, campaignId, mapId, { lights: { before: lights(200) } });
    expect(untoldKept()).toBeLessThan(100_000 + 10 * 1_000);
    await until('its lights', () => names(toPlayer).includes('lights:replaced'));
    await until('all told', () => mapsWithUntoldNews().length === 0);
    expect(untoldKept()).toBe(0);
  });

  it('is tried again later each time, and is one entry of its map', async () => {
    expect(TELL_LATER).toEqual({ ms: 1000, atMostMs: 60_000 });
    jest.replaceProperty(TELL_LATER, 'ms', 200);
    const at: number[] = [];
    whenPagesAreRead(() => { at.push(Date.now()); return Promise.reject(new Error('the database is down')); });
    ok(await agent.put(address()).send({ width: 20 }));
    await until('the news kept', () => mapsWithUntoldNews().includes(mapId));
    await until('three tellings', () => at.length >= 6);
    expect(mapsWithUntoldNews().filter((id) => id === mapId)).toHaveLength(1);
    // Two tries each.
    const [first, second] = [at[2] - at[1], at[4] - at[3]];
    expect(first).toBeGreaterThanOrEqual(190);
    expect(second).toBeGreaterThanOrEqual(380);
  });

  it("ends with its map: the GM's pages are told that it is gone, and players nothing", async () => {
    await tableIsOn(null);
    const [toGm, toPlayer] = [eventsOf(otherGm), eventsOf(player)];
    const failing = failReadsOfTellings();
    ok(await agent.put(address()).send({ width: 20 }));
    await until('the news kept', () => mapsWithUntoldNews().includes(mapId));
    ok(await agent.delete(address()));
    await lineIsFree();
    expect([...toGm, ...toPlayer]).toEqual([]);
    failing.mend();
    await until('that it is gone', () => names(toGm).includes('map.deleted'));
    await backgroundWork.finished();
    await Promise.all([otherGm, player].map(everythingArrived));
    expect(names(toGm)).toEqual(['map.deleted']);
    expect(toPlayer).toEqual([]);
    expect(mapsWithUntoldNews()).not.toContain(mapId);
  });

  it('of a map told just before it was deleted comes before that it is gone', async () => {
    await tableIsOn(null);
    const toGm = eventsOf(otherGm);
    let letGo!: () => void;
    const free = new Promise<void>((resolve) => { letGo = resolve; });
    const reads = whenPagesAreRead(async (read) => { const row = await read(); await free; return row; }, 1);
    // Answered as made, with the map as it is by then, and there is none.
    const edited = agent.put(address()).send({ name: 'Renamed' }).then((res) => expect([res.status, res.body]).toEqual([200, { map: null }]));
    await until('its read', () => reads.calls === 1);
    const deleted = agent.delete(address()).then(ok);
    // Long enough for a delete that did not wait for the pages to be told.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(names(toGm)).not.toContain('map.deleted');
    letGo();
    await Promise.all([edited, deleted]);
    await until('that it is gone', () => names(toGm).includes('map.deleted'));
    await backgroundWork.finished();
    await everythingArrived(otherGm);
    expect(names(toGm).at(-1)).toBe('map.deleted');
  });

  it.each([
    ['an edit of the map', () => agent.put(address()).send({ name: 'Renamed' }), { map: null }],
    ['a fog operation', () => agent.post(`${address()}/fog/operation`).send({ op: 'reveal_all' }), { fogState: null }],
    ['a move of a token', async () => {
      const target = await prisma.map.create({ data: { campaignId, name: 'Below', imageUrl: '', baseLayerUrl: '', width: 10, height: 10, gridSize: 50, tokens: [], annotations: [] } });
      return agent.post(`${address()}/tokens/move`).send({ tokenIds: [TOKEN.id], targetMapId: target.id });
    }, { message: '1 token(s) moved', moved: [] }],
  ])('%s is answered as made, with nothing of the map, to one who is not its GM any more once the pages are told', async (_what, change, answer) => {
    let letGo!: () => void;
    const free = new Promise<void>((resolve) => { letGo = resolve; });
    const reads = whenPagesAreRead(async (read) => { const row = await read(); await free; return row; }, 1);
    const seat = { userId_campaignId: { userId: gmId, campaignId } };
    const answered = change().then((res) => [res.status, res.body]);
    try {
      await until('its read', () => reads.calls === 1);
      await prisma.campaignMembership.update({ where: seat, data: { role: 'PLAYER' } });
      letGo();
      expect(await answered).toEqual([200, answer]);
    } finally {
      letGo();
      await prisma.campaignMembership.update({ where: seat, data: { role: 'GM' } });
    }
  });

  it('that came while the pages were told is not dropped with what they were told', async () => {
    const toPlayer = eventsOf(player);
    whenPagesAreRead((read) => {
      // As a save given up on is, once it is found to have been stored.
      keepNews(server.io, campaignId, mapId, { drawings: true });
      return read();
    }, 1);
    ok(await agent.put(address()).send({ name: 'Renamed' }));
    await until('the map', () => names(toPlayer).includes('map.changed'));
    await until('the drawings', () => names(toPlayer).includes('drawings:state'));
  });

  it('is tried soon however many changes of the map were missed', async () => {
    const failing = failReadsOfTellings();
    for (let added = 0; added < 5; added += 1) {
      await sendAndSave('wall:add', { segment: { ...WALL, id: randomUUID(), y1: 100 + added } });
      await lineIsFree();
    }
    failing.mend();
    const [mended, toPlayer] = [Date.now(), eventsOf(player)];
    await until('the walls', () => names(toPlayer).includes('walls:replaced'));
    expect(Date.now() - mended).toBeLessThan(4000);
  });

  describe('of two changes', () => {
    beforeEach(() => { jest.replaceProperty(TELL_LATER, 'ms', 100); });
    /** Miss the first change, have the player read the map as it then is, and miss the second. */
    async function missedAround(first: () => Promise<void>, ask: [event: string, answer: string], second: () => Promise<void>) {
      const failing = failReadsOfTellings();
      await first();
      await lineIsFree();
      const read = new Promise((resolve) => { player.once(ask[1], resolve); });
      player.emit(ask[0], { mapId });
      await read;
      await second();
      await lineIsFree();
      const [toGm, toPlayer] = [eventsOf(otherGm), eventsOf(player)];
      failing.mend();
      await until('the news', () => !mapsWithUntoldNews().includes(mapId));
      await backgroundWork.finished();
      await Promise.all([otherGm, player].map(everythingArrived));
      return { toGm, toPlayer };
    }

    it('reaches a page that read the map between them: a wall that came and went', async () => {
      const { toPlayer } = await missedAround(
        () => sendAndSave('wall:add', { segment: NEW_WALL }), ['walls:request', 'walls:replaced'], () => sendAndSave('wall:remove', { segmentId: NEW_WALL.id })
      );
      expect((last(toPlayer, 'walls:replaced')?.segments as Array<{ id: string }>).map(({ id }) => id)).toEqual([WALL.id, DOOR.id]);
    });

    it('answers a page that asked for the lights between them, once it can: without a light that came and went', async () => {
      await lightItForThePlayer();
      const failing = failReadsOfTellings();
      const toPlayer = eventsOf(player);
      await sendAndSave('light:add', { light: NEW_LIGHT });
      await lineIsFree();
      player.emit('lights:request', { mapId });
      await everythingArrived(player);
      await sendAndSave('light:remove', { lightId: NEW_LIGHT.id });
      await lineIsFree();
      expect(toPlayer).toEqual([]);
      failing.mend();
      await until('the answer', () => names(toPlayer).includes('lights:replaced'));
      await backgroundWork.finished();
      await everythingArrived(player);
      // And the map, whose tokens may be others by those lights.
      expect(names(toPlayer)).toEqual(['lights:replaced', 'map.changed']);
      expect(last(toPlayer, 'lights:replaced')?.lights).toEqual([LIGHT]);
    });

    it('says nothing to players of a door locked and unlocked', async () => {
      const { toGm, toPlayer } = await missedAround(
        () => sendAndSave('wall:update', { segment: { ...DOOR, type: 'door-locked' } }), ['walls:request', 'walls:replaced'], () => sendAndSave('wall:update', { segment: { ...DOOR, type: 'door-closed' } })
      );
      expect(names(toGm)).toContain('walls:replaced');
      expect(toPlayer).toEqual([]);
    });
  });

  describe('goes to each as they may see it when it is sent', () => {
    beforeEach(() => { jest.replaceProperty(TELL_LATER, 'ms', 100); });
    const LOCKED = { ...DOOR, type: 'door-locked' };
    /** Miss a change, make `meanwhile` true, and hear what the pages are sent once they can be. */
    async function toldAfter(change: () => Promise<unknown>, meanwhile: () => Promise<unknown>, also: Socket[] = []) {
      const failing = failReadsOfTellings();
      await change();
      await until('the news kept', () => mapsWithUntoldNews().includes(mapId));
      await meanwhile();
      const heard = [otherGm, player, ...also].map(eventsOf);
      failing.mend();
      await until('the news', () => !mapsWithUntoldNews().includes(mapId));
      await backgroundWork.finished();
      await everythingArrived(player);
      return heard;
    }

    it('without a token hidden since', async () => {
      await withoutFog();
      const [toGm, toPlayer] = await toldAfter(
        () => sendAndSave('token.move.end', { tokenId: TOKEN.id, x: 7, y: 2 }),
        () => prisma.map.update({ where: { id: mapId }, data: { tokens: toJson([{ ...TOKEN, visible: false }]) } })
      );
      expect(last(toGm, 'map.changed')?.mapData).toMatchObject({ tokens: [{ id: TOKEN.id }] });
      expect(last(toPlayer, 'map.changed')?.mapData).toMatchObject({ tokens: [] });
      expect(JSON.stringify(toPlayer)).not.toContain(TOKEN.id);
    });

    it('to nobody but the GM once the table has gone to another map', async () => {
      const elsewhere = await prisma.map.create({ data: { campaignId, name: 'Elsewhere', imageUrl: '', baseLayerUrl: '', width: 5, height: 5, gridSize: 50, tokens: [], annotations: [] } });
      const [toGm, toPlayer] = await toldAfter(() => agent.put(address()).send({ width: 20 }).then(ok), () => tableIsOn(elsewhere.id));
      expect(names(toGm)).toEqual(expect.arrayContaining(['fog:updated', 'walls:replaced', 'map:settings:updated']));
      expect(names(toGm)).not.toContain('map.changed');
      expect(toPlayer).toEqual([]);
    });

    it('as a player, to a GM who handed the seat over', async () => {
      const seat = { userId_campaignId: { userId: gmId, campaignId } };
      const become = async (role: 'GM' | 'PLAYER') => {
        await prisma.campaignMembership.update({ where: seat, data: { role } });
        await applyRoleToLiveSockets(gmId, campaignId, role);
      };
      try {
        const [toGm] = await toldAfter(() => sendAndSave('walls:replace', { segments: [WALL, LOCKED, NEW_WALL] }), () => become('PLAYER'));
        expect(names(toGm)).toContain('walls:replaced');
        expect(JSON.stringify(toGm)).not.toContain('door-locked');
        await tableIsOn(null);
        await become('GM');
        const [prepared] = await toldAfter(() => agent.put(address()).send({ name: 'Renamed' }).then(ok), () => become('PLAYER'));
        expect(prepared).toEqual([]);
      } finally {
        await become('GM');
      }
    });

    it('and not to a member who has been removed', async () => {
      const user = await createTestUser({ email: `kept-removed-${Date.now()}@test.cozyvtt.local`, displayName: 'Removed' });
      await prisma.campaignMembership.create({ data: { userId: user.id, campaignId, role: 'PLAYER', characterIds: [] } });
      const removed = await server.connectAndAuth(await server.loginAs(user.id), campaignId);
      try {
        const [, toPlayer, toRemoved] = await toldAfter(
          () => sendAndSave('wall:add', { segment: NEW_WALL }),
          () => agent.delete(`/api/campaigns/${campaignId}/members/${user.id}`).then(ok), [removed]
        );
        expect(names(toPlayer)).toContain('walls:replaced');
        expect(toRemoved).toEqual([]);
      } finally {
        removed.disconnect();
        await cleanupUsers([user.id]);
      }
    });
  });

  it('is told without a part that cannot be worked out', async () => {
    await lightItForThePlayer();
    const [toGm, toPlayer] = [eventsOf(otherGm), eventsOf(player)];
    const { filterMapData } = spiritLayer;
    jest.spyOn(spiritLayer, 'filterMapData').mockImplementation((...args) => {
      if (args[1] !== 'GM') throw new Error('a token no rule can read');
      return filterMapData(...args);
    });
    ok(await agent.put(address()).send({ width: 20 }));
    await until('the map', () => names(toGm).includes('map.changed'));
    await backgroundWork.finished();
    await everythingArrived(player);
    expect(names(toPlayer)).toEqual(['fog:cells', 'walls:replaced', 'light:updated', 'drawings:state', 'exploration:state']);
    expect(mapsWithUntoldNews()).not.toContain(mapId);
  });
});

describe('a read that never comes back', () => {
  it('holds the map no longer than its limit, and is not told once it does', async () => {
    jest.replaceProperty(MAP_TURN_LIMITS, 'tellMs', 400);
    const widths: unknown[] = [];
    player.onAny((name: string, data?: { mapId?: string; mapData?: { width: number } }) => { if (name === 'map.changed' && data?.mapId === mapId) widths.push(data.mapData?.width); });
    let comeBack!: () => void;
    const back = new Promise<void>((resolve) => { comeBack = resolve; });
    const reads = whenPagesAreRead(async (read) => { const row = await read(); await back; return row; }, 1);
    ok(await agent.put(address()).send({ width: 20 }));
    await until('the read', () => reads.calls === 1);
    const next = agent.put(address()).send({ width: 30 }).then(ok);
    await until('the later map', () => widths.length > 0);
    await next;
    comeBack();
    await backgroundWork.finished();
    // Whatever the first had to say has been said by now, or never is.
    await everythingArrived(player);
    expect(new Set(widths)).toEqual(new Set([30]));
  });
});

it('is let go once nobody of the campaign is connected', async () => {
  whenPagesAreRead(() => Promise.reject(new Error('the database is down')));
  ok(await agent.put(address()).send({ width: 20 }));
  await until('the news kept', () => mapsWithUntoldNews().includes(mapId));
  for (const socket of [gm, otherGm, player]) socket.disconnect();
  await until('it let go', () => !mapsWithUntoldNews().includes(mapId));
});
