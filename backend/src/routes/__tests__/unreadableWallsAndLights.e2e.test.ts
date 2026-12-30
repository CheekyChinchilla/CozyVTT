/**
 * A map whose stored wall and light lists hold entries that are neither.
 *
 * Each is one JSON column that nothing checks as it is read, like the token
 * list (unreadableTokenEntries.e2e.test.ts): one null in it answered 500 to a
 * player opening the map and to every edit of its walls and lights, and
 * stopped tokens moving at a lit table. Every reader is given the walls and
 * the lights alone, and every edit of one gives the other entries back as
 * they were stored, in their places.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import request from 'supertest';
import type { Socket as ClientSocket } from 'socket.io-client';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { createWsTestServer, waitForEvent, WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { toJson } from '../../utils/prisma-json';

jest.setTimeout(30000);

const app = createTestApp();
let server: WsTestServer;
let gmId: string;
let playerId: string;
let campaignId: string;
let mapId: string;
let agents: Record<'gm' | 'player', ReturnType<typeof request.agent>>;
let gm: ClientSocket;
let player: ClientSocket;

const token = (id: string, x: number, y: number, controlledBy: string | null = null) => ({
  id, name: id, imageUrl: '', position: { x, y }, size: { width: 1, height: 1 }, layer: 'token', visible: true, controlledBy,
  rotation: 0, conditions: [], metadata: {},
});
const [WALL_ID, DOOR_ID, LAMP_ID, SPARE_ID] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
/** Between the hero, at the left, and the wolf, at the right. */
const WALL = { id: WALL_ID, x1: 250, y1: 0, x2: 250, y2: 500, type: 'wall' };
const DOOR = { id: DOOR_ID, x1: 100, y1: 400, x2: 150, y2: 400, type: 'door-closed' };
const LAMP = { id: LAMP_ID, x: 100, y: 450, brightRadius: 4, dimRadius: 8, color: '#ffcc88', enabled: true };
const SPARE = { id: SPARE_ID, x: 200, y: 450, brightRadius: 1, dimRadius: 2, color: '#ffcc88', enabled: false };

/** Entries that are no wall and no light. */
const JUNK: unknown[] = [null, 'text', 7, true, ['a', 1]];
const listOf = (first: unknown, second: unknown): unknown[] => [JUNK[0], first, ...JUNK.slice(1, 3), second, ...JUNK.slice(3)];
const isJunk = (entry: unknown) => JUNK.some((junk) => JSON.stringify(junk) === JSON.stringify(entry));

const at = (path = '') => `/api/campaigns/${campaignId}/maps/${mapId}${path}`;
/** A stored list without the entries that are none, after checking those are there as they were, in their order. */
async function stored(column: 'wallSegments' | 'lights'): Promise<unknown[]> {
  const list = (await prisma.map.findUniqueOrThrow({ where: { id: mapId } }))[column];
  if (!Array.isArray(list)) throw new Error('No list is stored');
  expect(list.filter(isJunk)).toEqual(JUNK);
  return list.filter((entry) => !isJunk(entry));
}

beforeAll(async () => {
  const stamp = randomUUID().slice(0, 8);
  const gmUser = await createTestUser({ email: `odd-gm-${stamp}@test.cozyvtt.local` });
  const playerUser = await createTestUser({ email: `odd-player-${stamp}@test.cozyvtt.local` });
  gmId = gmUser.id;
  playerId = playerUser.id;
  campaignId = (await createTestCampaign(gmId, { name: `Odd ${stamp}` })).id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { status: 'ACTIVE' } });
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gmId, campaignId, role: 'GM', characterIds: [] },
      { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] },
    ],
  });
  const signIn = async (email: string) => {
    const agent = request.agent(app);
    expect((await agent.post('/api/auth/login').send({ email, password: TEST_PASSWORD })).status).toBe(200);
    return agent;
  };
  agents = { gm: await signIn(gmUser.email), player: await signIn(playerUser.email) };
  server = await createWsTestServer();
});

beforeEach(async () => {
  mapId = (await prisma.map.create({
    data: {
      campaignId, name: 'Cellar', imageUrl: '/api/assets/maps/x', baseLayerUrl: '/api/assets/maps/x',
      width: 10, height: 10, gridSize: 50, annotations: [], fogEnabled: false, lightingEnabled: true, globalIllumination: false,
      tokens: toJson([token('hero', 1, 1, playerId), token('cat', 3, 1), token('wolf', 7, 1)]),
      wallSegments: toJson(listOf(WALL, DOOR)), lights: toJson(listOf(LAMP, SPARE)),
    },
  })).id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
  gm = await server.connectAndAuth(await server.loginAs(gmId), campaignId);
  player = await server.connectAndAuth(await server.loginAs(playerId), campaignId);
});

afterEach(() => {
  gm.disconnect();
  player.disconnect();
});

afterAll(async () => {
  await server?.close();
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: null } });
  await prisma.map.deleteMany({ where: { campaignId } });
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId, playerId]);
  await prisma.$disconnect();
});

describe('opening the map', () => {
  it('sends a player the walls, the lights that are on and the tokens they see', async () => {
    const res = await agents.player.get(at());
    expect(res.status).toBe(200);
    expect(res.body.map.wallSegments).toEqual([WALL, DOOR]);
    expect(res.body.map.lights).toEqual([LAMP]);
    expect(res.body.map.tokens.map((t: { id: string }) => t.id)).toEqual(['hero', 'cat']);
  });

  it('sends the GM the walls and the lights alone', async () => {
    const res = await agents.gm.get(at());
    expect(res.status).toBe(200);
    expect(res.body.map).toMatchObject({ wallSegments: [WALL, DOOR], lights: [LAMP, SPARE] });
  });

  // An older map's wall may have no id, and it blocks sight all the same: one
  // left out would show a player what stands behind it.
  it('keeps a wall with no id in the way of sight, and a light that says nothing but that it is on', async () => {
    const unnamed = { x1: WALL.x1, y1: WALL.y1, x2: WALL.x2, y2: WALL.y2, type: WALL.type };
    await prisma.map.update({
      where: { id: mapId },
      data: { wallSegments: toJson([null, unnamed, {}, { type: 'wall', x1: 'a', y1: null }]), lights: toJson([null, LAMP, { ...LAMP, id: SPARE_ID, x: 450 }, { enabled: true }, {}]) },
    });
    const res = await agents.player.get(at());
    expect(res.status).toBe(200);
    expect(res.body.map.tokens.map((t: { id: string }) => t.id)).toEqual(['hero', 'cat']);
    expect(res.body.map.wallSegments[0]).toEqual(unnamed);
  });

  // Its ends reach the angles sight is cast along, and one that is no number
  // among them left the outline open on the viewer's left.
  it.each([
    ['text and null for ends', { type: 'wall', x1: 'a', y1: null }],
    ['one end missing', { type: 'door-closed', x1: 10, y1: 10, x2: 20 }],
  ])('a wall with %s, stored last, shows a player nothing behind the others', async (_what, wall) => {
    await prisma.map.update({
      where: { id: mapId },
      data: {
        tokens: toJson([token('hero', 7, 1, playerId), token('cat', 8, 1), token('wolf', 1, 1)]),
        wallSegments: toJson([WALL, DOOR, wall]), lights: toJson([LAMP, { ...LAMP, id: SPARE_ID, x: 450 }]),
      },
    });
    const res = await agents.player.get(at());
    expect(res.status).toBe(200);
    expect(res.body.map.tokens.map((t: { id: string }) => t.id)).toEqual(['hero', 'cat']);
  });

  it.each([
    ['text for ends', { ...WALL, x1: '250', y1: '0', x2: '250', y2: '500' }],
    ['null for an end that is 0', { ...WALL, y1: null }],
  ])('a wall with %s hides what is behind it, on a map made larger too', async (_what, wall) => {
    await prisma.map.update({ where: { id: mapId }, data: { wallSegments: toJson([wall]) } });
    const seen = async () => {
      const res = await agents.player.get(at());
      expect(res.status).toBe(200);
      return res.body.map.tokens.map((t: { id: string }) => t.id);
    };
    expect(await seen()).toEqual(['hero', 'cat']);
    expect((await agents.gm.put(at()).send({ gridSize: 100 })).status).toBe(200);
    expect(await seen()).toEqual(['hero', 'cat']);
    expect((await prisma.map.findUniqueOrThrow({ where: { id: mapId } })).wallSegments).toEqual([{ ...WALL, x1: 500, x2: 500, y2: 1000 }]);
  });

  // The hero makes nothing out unlit, so the cat is seen by the lamp or not at all.
  it.each<[string, Record<string, unknown>, Record<string, unknown>, boolean]>([
    ['text', { x: '100', y: '450', brightRadius: '1', dimRadius: '8' }, { x: 100, y: 450, brightRadius: 1, dimRadius: 8 }, true],
    ['null for a side, which is the edge of the map, where a light reaches nothing', { x: null }, { x: 0 }, false],
    ['text, and too far from the cat', { x: '100', y: '0', brightRadius: '1', dimRadius: '2' }, { x: 100, y: 0, brightRadius: 1, dimRadius: 2 }, false],
    ['a side that gives no number', { x: 'left' }, { x: 'left' }, false],
    ['no dim radius', { dimRadius: undefined }, { dimRadius: 4 }, true],
    ['a dim radius of 0', { dimRadius: 0 }, { dimRadius: 4 }, true],
    ['neither radius', { brightRadius: null, dimRadius: null }, { brightRadius: 0, dimRadius: 3 }, true],
    ['radii that give no number', { brightRadius: 'wide', dimRadius: {} }, { brightRadius: 0, dimRadius: 0 }, false],
    ['text for being on', { enabled: 'false' }, { enabled: false }, false],
  ])('a light stored with %s lights what it is read as, and is sent so where it lights anything', async (_what, held, read, lit) => {
    await prisma.map.update({ where: { id: mapId }, data: { wallSegments: [], lights: toJson([{ ...LAMP, ...held }]) } });
    const res = await agents.player.get(at());
    expect(res.status).toBe(200);
    expect(res.body.map.tokens.map((t: { id: string }) => t.id)).toEqual(lit ? expect.arrayContaining(['hero', 'cat']) : ['hero']);
    expect(res.body.map.lights).toEqual(lit ? [{ ...LAMP, ...read }] : []);
    expect((await agents.gm.get(at('/lights'))).body.lights).toEqual([{ ...LAMP, ...read }]);
  });

  it.each(['gm', 'player'] as const)('answers the lists alone to a %s', async (who) => {
    const [walls, lights] = [await agents[who].get(at('/walls')), await agents[who].get(at('/lights'))];
    expect([walls.status, lights.status]).toEqual([200, 200]);
    expect(walls.body.segments).toEqual([WALL, DOOR]);
    expect(lights.body.lights).toEqual(who === 'gm' ? [LAMP, SPARE] : [LAMP]);
  });

  it('answers them over the socket', async () => {
    const [walls, lights] = [waitForEvent(player, 'walls:replaced'), waitForEvent(player, 'lights:replaced')];
    player.emit('walls:request', { mapId });
    player.emit('lights:request', { mapId });
    expect(await walls).toEqual({ mapId, segments: [WALL, DOOR] });
    expect(await lights).toEqual({ mapId, lights: [LAMP] });
  });
});

describe('an edit over REST keeps what else the list holds', () => {
  const NEW_WALL = { id: randomUUID(), x1: 0, y1: 50, x2: 50, y2: 50, type: 'wall' };
  const NEW_LIGHT = { ...SPARE, id: randomUUID(), x: 300 };

  it.each([
    ['a wall added', () => agents.gm.post(at('/walls')).send(NEW_WALL), 201, 'wallSegments', [WALL, DOOR, NEW_WALL]],
    ['walls added together', () => agents.gm.post(at('/walls/batch')).send({ segments: [NEW_WALL] }), 200, 'wallSegments', [WALL, DOOR, NEW_WALL]],
    ['a door opened', () => agents.gm.patch(at(`/walls/${DOOR_ID}`)).send({ type: 'door-open' }), 200, 'wallSegments', [WALL, { ...DOOR, type: 'door-open' }]],
    ['a wall deleted', () => agents.gm.delete(at(`/walls/${WALL_ID}`)), 200, 'wallSegments', [DOOR]],
    ['a light added', () => agents.gm.post(at('/lights')).send(NEW_LIGHT), 201, 'lights', [LAMP, SPARE, NEW_LIGHT]],
    ['a light turned on', () => agents.gm.patch(at(`/lights/${SPARE_ID}`)).send({ enabled: true }), 200, 'lights', [LAMP, { ...SPARE, enabled: true }]],
    ['a light deleted', () => agents.gm.delete(at(`/lights/${LAMP_ID}`)), 200, 'lights', [SPARE]],
    ['the walls, on a map made larger', () => agents.gm.put(at()).send({ gridSize: 100 }), 200, 'wallSegments',
      [{ ...WALL, x1: 500, x2: 500, y2: 1000 }, { ...DOOR, x1: 200, y1: 800, x2: 300, y2: 800 }]],
    ['the lights, on a map made larger', () => agents.gm.put(at()).send({ gridSize: 100 }), 200, 'lights',
      [{ ...LAMP, x: 200, y: 900 }, { ...SPARE, x: 400, y: 900 }]],
  ] as const)('%s', async (_what, act, status, column, left) => {
    expect((await act()).status).toBe(status);
    expect(await stored(column)).toEqual(left);
  });

  it('answers a change of the map with the walls and the lights alone, and its fog as it is read', async () => {
    const revealed = Array.from({ length: 100 }, (_, cell) => (cell === 3 ? 'true' : cell === 4 ? 'false' : cell === 5));
    await prisma.map.update({ where: { id: mapId }, data: { fogData: toJson({ fogCols: '10', fogRows: '10', cellPx: '50', revealed }) } });
    const res = await agents.gm.put(at()).send({ name: 'Crypt' });
    expect(res.status).toBe(200);
    expect(res.body.map).toMatchObject({
      wallSegments: [WALL, DOOR], lights: [LAMP, SPARE],
      fogData: { fogCols: 10, fogRows: 10, cellPx: 50, revealed: revealed.map((_, cell) => cell === 3 || cell === 5) },
    });
  });

  it('keeps a coordinate that is no number as it is stored, on a map made larger', async () => {
    const [wall, light] = [{ ...WALL, x1: 'left' }, { enabled: true }];
    await prisma.map.update({ where: { id: mapId }, data: { wallSegments: toJson([wall]), lights: toJson([light]) } });
    expect((await agents.gm.put(at()).send({ gridSize: 100 })).status).toBe(200);
    const row = await prisma.map.findUniqueOrThrow({ where: { id: mapId } });
    expect(row.wallSegments).toEqual([{ ...wall, x2: 500, y2: 1000 }]);
    expect(row.lights).toEqual([light]);
  });

  it('scales a light stored as text with the map', async () => {
    await prisma.map.update({ where: { id: mapId }, data: { lights: toJson([{ ...LAMP, x: '100', y: null }]) } });
    expect((await agents.gm.put(at()).send({ gridSize: 100 })).status).toBe(200);
    expect((await prisma.map.findUniqueOrThrow({ where: { id: mapId } })).lights).toEqual([{ ...LAMP, x: 200, y: 0 }]);
  });

  it('counts the walls and the lights alone', async () => {
    expect((await agents.gm.post(at('/walls')).send(NEW_WALL)).body.total).toBe(3);
    expect((await agents.gm.post(at('/walls/batch')).send({ segments: [{ ...NEW_WALL, id: randomUUID() }] })).body.total).toBe(4);
    expect((await agents.gm.post(at('/lights')).send(NEW_LIGHT)).body.total).toBe(3);
  });

  it('a whole list sent takes the place of the one stored', async () => {
    expect((await agents.gm.put(at('/walls')).send({ segments: [WALL] })).status).toBe(200);
    expect((await agents.gm.put(at('/lights')).send({ lights: [SPARE] })).status).toBe(200);
    expect(await prisma.map.findUniqueOrThrow({ where: { id: mapId } })).toMatchObject({ wallSegments: [WALL], lights: [SPARE] });
  });
});

describe('at the table', () => {
  it.each([
    ['wall:add', () => ({ segment: { ...WALL, id: SPARE_ID } }), 'wall:added', 'wallSegments', [WALL, DOOR, { ...WALL, id: SPARE_ID }]],
    ['wall:remove', () => ({ segmentId: WALL_ID }), 'wall:removed', 'wallSegments', [DOOR]],
    ['wall:split', () => ({ segmentId: WALL_ID, segments: [{ ...WALL, id: SPARE_ID }] }), 'walls:replaced', 'wallSegments', [DOOR, { ...WALL, id: SPARE_ID }]],
    ['wall:update', () => ({ segment: { ...WALL, x1: 300 } }), 'wall:updated', 'wallSegments', [{ ...WALL, x1: 300 }, DOOR]],
    ['light:add', () => ({ light: { ...LAMP, id: WALL_ID } }), 'light:added', 'lights', [LAMP, SPARE, { ...LAMP, id: WALL_ID }]],
    ['light:remove', () => ({ lightId: LAMP_ID }), 'light:removed', 'lights', [SPARE]],
    ['light:update', () => ({ light: { ...LAMP, x: 120 } }), 'light:updated', 'lights', [{ ...LAMP, x: 120 }, SPARE]],
  ] as const)('%s reaches the player, and keeps what else the list holds', async (event, data, heard, column, left) => {
    const told = waitForEvent(player, heard);
    gm.emit(event, { mapId, ...data() });
    await told;
    expect(await stored(column)).toEqual(left);
  });

  it.each([
    ['walls:replace', { segments: [DOOR] }, 'walls:replaced', { segments: [DOOR] }],
    ['lights:replace', { lights: [{ ...LAMP, x: 130 }] }, 'light:updated', { light: { ...LAMP, x: 130 } }],
  ])('%s reaches the player as what it changed', async (event, data, heard, sent) => {
    const told = waitForEvent(player, heard);
    gm.emit(event, { mapId, ...data });
    expect(await told).toEqual({ mapId, ...sent });
  });

  it('a player opens a door they can see', async () => {
    const told = waitForEvent<{ segment: { type: string } }>(gm, 'wall:updated');
    player.emit('wall:update', { mapId, segment: { ...DOOR, type: 'door-open' } });
    expect((await told).segment.type).toBe('door-open');
    expect(await stored('wallSegments')).toEqual([WALL, { ...DOOR, type: 'door-open' }]);
  });

  it('a player drags and drops their token', async () => {
    const seen = waitForEvent<{ x: number }>(gm, 'token.moved');
    player.emit('token.move.start', { tokenId: 'hero', mapId });
    player.emit('token.move', { tokenId: 'hero', mapId, x: 2, y: 1 });
    expect((await seen).x).toBe(2);
    const dropped = waitForEvent<{ x: number; dragging?: boolean }>(player, 'token.moved');
    player.emit('token.move.end', { tokenId: 'hero', mapId, x: 2, y: 2 });
    expect(await dropped).toMatchObject({ x: 2, y: 2 });
  });
});

it('the archive is made', async () => {
  const res = await agents.gm.get(`/api/campaigns/${campaignId}/export`).buffer(true).parse((r, done) => {
    let bytes = 0;
    r.on('data', (chunk: Buffer) => { bytes += chunk.length; });
    r.on('end', () => done(null, bytes));
  });
  expect(res.status).toBe(200);
  expect(res.body).toBeGreaterThan(0);
});
