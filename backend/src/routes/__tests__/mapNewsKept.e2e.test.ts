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
import { MAP_TURN_LIMITS, withMapsLocked } from '../../utils/mapTokens';
import { toJson } from '../../utils/prisma-json';
import * as spiritLayer from '../../utils/spirit-layer';
import { mapsWithUntoldNews } from '../../websocket/shared';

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
const LIGHT = { id: randomUUID(), x: 100, y: 100, brightRadius: 2, dimRadius: 4, color: '#ffcc66', enabled: true };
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

describe('a change whose reads for telling the pages fail', () => {
  const ids = (list: unknown) => (list as Array<{ id: string }>).map(({ id }) => id).sort();
  const wallsAreStored = async (events: ReturnType<typeof eventsOf>) => expect(ids(last(events, 'walls:replaced')?.segments)).toEqual(ids((await stored()).wallSegments));
  const lightsAreStored = async (events: ReturnType<typeof eventsOf>) => expect(ids(last(events, 'lights:replaced')?.lights)).toEqual(ids((await stored()).lights));
  const drawingsAreStored = async (events: ReturnType<typeof eventsOf>) => (
    expect(ids(last(events, 'drawings:state')?.drawings)).toEqual(ids(await prisma.mapDrawing.findMany({ where: { mapId } })))
  );
  const CHANGES: Array<[what: string, change: () => Promise<unknown>, event: string, whole: string, isStored: (events: ReturnType<typeof eventsOf>) => Promise<void>]> = [
    ['a wall added over the socket', () => sendAndSave('wall:add', { segment: NEW_WALL }), 'wall:added', 'walls:replaced', wallsAreStored],
    ['a wall removed over the socket', () => sendAndSave('wall:remove', { segmentId: WALL.id }), 'wall:removed', 'walls:replaced', wallsAreStored],
    ['a door opened', () => sendAndSave('wall:update', { segment: { ...DOOR, type: 'door-open' } }), 'wall:updated', 'walls:replaced', wallsAreStored],
    ['every wall replaced', () => sendAndSave('walls:replace', { segments: [NEW_WALL] }), 'walls:replaced', 'walls:replaced', wallsAreStored],
    ['a wall added over REST', () => agent.post(`${address()}/walls`).send(NEW_WALL).then(ok), 'wall:added', 'walls:replaced', wallsAreStored],
    ['a wall removed over REST', () => agent.delete(`${address()}/walls/${WALL.id}`).then(ok), 'wall:removed', 'walls:replaced', wallsAreStored],
    ['a light added over the socket', () => sendAndSave('light:add', { light: NEW_LIGHT }), 'light:added', 'lights:replaced', lightsAreStored],
    ['a light removed over the socket', () => sendAndSave('light:remove', { lightId: LIGHT.id }), 'light:removed', 'lights:replaced', lightsAreStored],
    ['a light changed over REST', () => agent.patch(`${address()}/lights/${LIGHT.id}`).send({ dimRadius: 6 }).then(ok), 'light:updated', 'lights:replaced', lightsAreStored],
    ['a drawing added', () => sendAndSave('drawing:add', { drawing: LINE }), 'drawing:added', 'drawings:state', drawingsAreStored],
    ['the drawings cleared', () => sendAndSave('drawing:clear', { layer: 'MARKUP' }), 'drawings:cleared', 'drawings:state', drawingsAreStored],
    ['a fog operation over the socket', () => sendAndSave('fog:operation', { operation: { op: 'reveal', cells: [3] } }), 'fog:cells', 'fog:cells', async (events) => {
      expect(last(events, 'fog:cells')?.revealedCells).toEqual([3]);
    }],
    ['a fog operation over REST', () => agent.post(`${address()}/fog/operation`).send({ op: 'reveal', cells: [3] }).then(ok), 'fog:cells', 'fog:cells', async (events) => {
      expect(last(events, 'fog:cells')?.revealedCells).toEqual([3]);
    }],
    ['a token dropped', () => sendAndSave('token.move.end', { tokenId: TOKEN.id, x: 7, y: 2 }), 'token.moved', 'map.changed', async (events) => {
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

  it('is tried again later each time, and is one entry of its map', async () => {
    const at: number[] = [];
    whenPagesAreRead(() => { at.push(Date.now()); return Promise.reject(new Error('the database is down')); });
    ok(await agent.put(address()).send({ width: 20 }));
    await until('the news kept', () => mapsWithUntoldNews().includes(mapId));
    await until('three tellings', () => at.length >= 6);
    expect(mapsWithUntoldNews().filter((id) => id === mapId)).toHaveLength(1);
    // Two tries each.
    const [first, second] = [at[2] - at[1], at[4] - at[3]];
    expect(first).toBeGreaterThanOrEqual(990);
    expect(second).toBeGreaterThanOrEqual(1980);
  });

  it('goes with its map', async () => {
    await tableIsOn(null);
    whenPagesAreRead(() => Promise.reject(new Error('the database is down')));
    ok(await agent.put(address()).send({ width: 20 }));
    await until('the news kept', () => mapsWithUntoldNews().includes(mapId));
    ok(await agent.delete(address()));
    expect(mapsWithUntoldNews()).not.toContain(mapId);
    await backgroundWork.finished();
  });

  it('is told without a part that cannot be worked out', async () => {
    const [toGm, toPlayer] = [eventsOf(otherGm), eventsOf(player)];
    const { filterMapData } = spiritLayer;
    jest.spyOn(spiritLayer, 'filterMapData').mockImplementation((...args) => {
      if (args[1] !== 'GM') throw new Error('a token no rule can read');
      return filterMapData(...args);
    });
    ok(await agent.put(address()).send({ width: 20 }));
    await until('the map', () => names(toGm).includes('map.changed'));
    await backgroundWork.finished();
    expect(names(toPlayer)).toEqual(['fog:cells', 'walls:replaced', 'lights:replaced', 'drawings:state', 'exploration:state']);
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
    const pong = new Promise((resolve) => { player.once('pong', resolve); });
    player.emit('ping');
    await pong;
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
