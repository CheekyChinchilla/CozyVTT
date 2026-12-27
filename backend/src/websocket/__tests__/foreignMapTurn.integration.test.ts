/**
 * An event or a request that names a map which is not its sender's never
 * waits for that map.
 *
 * Every change of a map joined the map's line first and asked whose map it
 * was once its turn came. Anyone may run a campaign of their own, so a member
 * of any campaign could fill the line of a map of another one, whose table
 * then waited behind them; and an answer that came late or soon said whether
 * the map was in use.
 *
 * Each test holds the map's turn, so an answer that comes was given before
 * the line was joined.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import type { Socket } from 'socket.io-client';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { createWsTestServer, waitForEvent, WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { prisma as appPrisma } from '../../config/database';
import { withMapsLocked, writersWaitingFor } from '../../utils/mapTokens';

jest.setTimeout(20000);

const app = createTestApp();
let server: WsTestServer;
let ownerId: string;
let outsiderId: string;
let playerId: string;
let campaignId: string;
let theirCampaignId: string;
/** A map of the table's, the one it is on and one the GM prepares; and one of the outsider's own. */
let tableMapId: string;
let preparedMapId: string;
let theirMapId: string;
let outsider: Socket;
let player: Socket;
let agent: ReturnType<typeof request.agent>;

const WALL = { id: randomUUID(), x1: 100, y1: 100, x2: 200, y2: 100, type: 'door-closed' };
const LIGHT = { id: randomUUID(), x: 100, y: 100, brightRadius: 2, dimRadius: 4, color: '#ffcc66', enabled: true };
const DRAWING = { kind: 'line', color: '#3d8bd9', width: 4, points: [[100, 100], [200, 200]] };

beforeAll(async () => {
  const stamp = Date.now();
  const user = (name: string) => createTestUser({ email: `foreign-${name}-${stamp}@test.cozyvtt.local`, displayName: name });
  const [owner, other, member] = [await user('owner'), await user('outsider'), await user('player')];
  [ownerId, outsiderId, playerId] = [owner.id, other.id, member.id];
  campaignId = (await createTestCampaign(ownerId, { name: `Table ${stamp}` })).id;
  theirCampaignId = (await createTestCampaign(outsiderId, { name: `Outside ${stamp}` })).id;
  await prisma.campaignMembership.createMany({
    data: [
      { userId: ownerId, campaignId, role: 'GM', characterIds: [] },
      { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] },
      { userId: outsiderId, campaignId: theirCampaignId, role: 'GM', characterIds: [] },
    ],
  });
  const made = async (inCampaign: string, name: string) => (await prisma.map.create({
    data: { campaignId: inCampaign, name, imageUrl: '', baseLayerUrl: '', width: 10, height: 10, gridSize: 50, tokens: [], annotations: [], fogEnabled: true },
  })).id;
  [tableMapId, preparedMapId, theirMapId] = [await made(campaignId, 'Table'), await made(campaignId, 'Prepared'), await made(theirCampaignId, 'Theirs')];
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: tableMapId, status: 'ACTIVE', playersMayDraw: true } });
  await prisma.campaign.update({ where: { id: theirCampaignId }, data: { currentMapId: theirMapId } });
  agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: other.email, password: TEST_PASSWORD })).status).toBe(200);
  server = await createWsTestServer();
  outsider = await server.connectAndAuth(await server.loginAs(outsiderId), theirCampaignId);
  player = await server.connectAndAuth(await server.loginAs(playerId), campaignId);
});

afterAll(async () => {
  for (const socket of [outsider, player]) socket?.disconnect();
  await server?.close();
  await prisma.campaign.updateMany({ where: { id: { in: [campaignId, theirCampaignId] } }, data: { currentMapId: null } });
  await cleanupCampaigns([campaignId, theirCampaignId]);
  await cleanupUsers([ownerId, outsiderId, playerId]);
  await prisma.$disconnect();
});

afterEach(() => { jest.restoreAllMocks(); });

/** The reads of a map from now on that come to a row. A foreign map's never does, so one that exists costs what an unknown one does. */
function mapsRead(): string[] {
  const read: string[] = [];
  const { map } = appPrisma;
  const ask = map.findUnique.bind(map) as (args: never) => unknown;
  jest.spyOn(map, 'findUnique').mockImplementation((async (args: never) => {
    const row = await ask(args);
    if (row !== null) read.push(JSON.stringify(args));
    return row;
  }) as never);
  return read;
}

/** Run `during` while someone else has the map's turn. */
async function whileHeld<T>(mapId: string, during: () => Promise<T>): Promise<T> {
  let letGo!: () => void;
  const free = new Promise<void>((resolve) => { letGo = resolve; });
  let holding!: Promise<void>;
  await new Promise<void>((resolve) => { holding = withMapsLocked([mapId], () => { resolve(); return free; }); });
  try {
    return await during();
  } finally {
    letGo();
    await holding;
  }
}

/** The refusal of an event: through its acknowledgement, or as `error` where it takes none. */
async function refusalOf(socket: Socket, event: string, data: object, acknowledged: boolean): Promise<string> {
  if (acknowledged) return ((await socket.timeout(3000).emitWithAck(event, data)) as { error: string }).error;
  const refused = waitForEvent<{ message: string }>(socket, 'error', 3000);
  socket.emit(event, data);
  return (await refused).message;
}

type Event = [event: string, data: object, acknowledged: boolean];
const GM_EVENTS: Event[] = [
  ['wall:add', { segment: WALL }, true],
  ['wall:remove', { segmentId: WALL.id }, false],
  ['wall:split', { segmentId: WALL.id, segments: [WALL] }, true],
  ['wall:update', { segment: WALL }, false],
  ['walls:replace', { segments: [WALL] }, true],
  ['light:add', { light: LIGHT }, true],
  ['light:remove', { lightId: LIGHT.id }, false],
  ['light:update', { light: LIGHT }, false],
  ['lights:replace', { lights: [LIGHT] }, false],
  ['fog:operation', { operation: { op: 'reveal_all' } }, false],
  ['drawing:add', { drawing: DRAWING }, true],
  ['drawing:remove', { drawingId: randomUUID() }, true],
  ['drawing:clear_mine', {}, true],
  ['drawing:clear', { layer: 'MARKUP' }, true],
  ['spirit_layer.token.toggle', { tokenId: randomUUID(), visible: true }, false],
  ['token.move.end', { tokenId: randomUUID(), x: 1, y: 1 }, false],
  ['token.move.start', { tokenId: randomUUID() }, false],
  ['initiative.set', { tokenId: randomUUID(), value: 3 }, false],
  ['initiative.add', { tokenId: randomUUID() }, false],
  ['initiative.roll', { tokenId: randomUUID() }, false],
];
const PLAYER_EVENTS = GM_EVENTS.filter(([event]) => ['wall:update', 'drawing:add', 'drawing:remove', 'drawing:clear_mine', 'token.move.end', 'token.move.start', 'initiative.roll'].includes(event));

it.each(GM_EVENTS)("%s from another campaign's GM is refused before the map's line, as for a map that does not exist", async (event, data, acknowledged) => {
  const read = mapsRead();
  const refusal = await whileHeld(tableMapId, async () => {
    const answer = await refusalOf(outsider, event, { mapId: tableMapId, ...data }, acknowledged);
    expect(writersWaitingFor(tableMapId)).toBe(0);
    return answer;
  });
  expect(refusal).toBe('Map not found');
  expect(read).toEqual([]);
  expect(await refusalOf(outsider, event, { mapId: randomUUID(), ...data }, acknowledged)).toBe(refusal);
});

it.each(PLAYER_EVENTS)('%s from a player is refused before the line of a map the GM is preparing', async (event, data, acknowledged) => {
  await whileHeld(preparedMapId, async () => {
    expect(await refusalOf(player, event, { mapId: preparedMapId, ...data }, acknowledged)).toBe('Map not found');
    expect(writersWaitingFor(preparedMapId)).toBe(0);
  });
});

it.each<[string, () => [from: string, to: string], string]>([
  ['from', () => [tableMapId, theirMapId], 'Map not found in this campaign'],
  ['to', () => [theirMapId, tableMapId], 'Target map not found in this campaign'],
])("moving tokens %s another campaign's map is refused before either map's line, as for a map that does not exist", async (_way, maps, message) => {
  const [from, to] = maps();
  const move = async (source: string, target: string) => {
    const { status, body } = await agent.post(`/api/campaigns/${theirCampaignId}/maps/${source}/tokens/move`)
      .send({ tokenIds: [randomUUID()], targetMapId: target }).timeout(3000);
    return { status, body: body as unknown };
  };
  const refused = await whileHeld(tableMapId, async () => {
    const answer = await move(from, to);
    expect([from, to].map(writersWaitingFor)).toEqual([0, 0]);
    return answer;
  });
  expect(refused).toEqual({ status: 404, body: { error: 'Not Found', message } });
  expect(await move(...([from, to].map((id) => (id === tableMapId ? randomUUID() : id)) as [string, string]))).toEqual(refused);
});

type Request = [method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string, body?: object];
const REQUESTS: Request[] = [
  ['get', ''],
  ['put', '', { name: 'Taken' }],
  ['delete', ''],
  ['put', '/set-current'],
  ['get', '/export-uvtt'],
  ['post', '/tokens', { name: 'Rook', position: { x: 1, y: 1 } }],
  ['put', `/tokens/${randomUUID()}`, { name: 'Rook' }],
  ['delete', `/tokens/${randomUUID()}`],
  ['get', '/walls'],
  ['put', '/walls', { segments: [WALL] }],
  ['post', '/walls', WALL],
  ['post', '/walls/batch', { segments: [WALL] }],
  ['patch', `/walls/${WALL.id}`, { type: 'door-open' }],
  ['delete', `/walls/${WALL.id}`],
  ['get', '/lights'],
  ['put', '/lights', { lights: [LIGHT] }],
  ['post', '/lights', LIGHT],
  ['patch', `/lights/${LIGHT.id}`, { enabled: false }],
  ['delete', `/lights/${LIGHT.id}`],
  ['get', '/drawings'],
  ['get', '/fog'],
  ['post', '/fog/operation', { op: 'reveal_all' }],
  ['put', '/lighting', { enabled: true }],
];

it.each(REQUESTS)("%s maps/:id%s for another campaign's map is answered before its line, as for a map that does not exist", async (...[method, path, body]) => {
  const ask = async (mapId: string) => {
    const answer = await agent[method](`/api/campaigns/${theirCampaignId}/maps/${mapId}${path}`).send(body).timeout(3000);
    return { status: answer.status, body: answer.body as unknown };
  };
  const read = mapsRead();
  const refused = await whileHeld(tableMapId, async () => {
    const answer = await ask(tableMapId);
    expect(writersWaitingFor(tableMapId)).toBe(0);
    return answer;
  });
  expect(refused).toEqual({ status: 404, body: { error: 'Not Found', message: 'Map not found' } });
  expect(read).toEqual([]);
  expect(await ask(randomUUID())).toEqual(refused);
});

it('events of one member still reach their own map in the order they were sent', async () => {
  const ids = Array.from({ length: 12 }, () => randomUUID());
  const added = Promise.all(ids.map((id) => outsider.timeout(5000).emitWithAck('wall:add', { mapId: theirMapId, segment: { ...WALL, id } })));
  await added;
  const { wallSegments } = await prisma.map.findUniqueOrThrow({ where: { id: theirMapId } });
  expect((wallSegments as Array<{ id: string }>).map(({ id }) => id)).toEqual(ids);
});
