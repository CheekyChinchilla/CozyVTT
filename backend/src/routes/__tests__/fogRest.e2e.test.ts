/**
 * A fog operation applied over REST reaches the table like one applied over
 * the socket.
 *
 * The REST route kept its own copies of the fog helpers and told nobody what
 * it changed: a reveal made through the API landed in the database and on the
 * GM's next reload, and nowhere else. Both paths now share one implementation
 * and one broadcast, and both refuse to touch a map whose fog is off.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { Prisma } from '@prisma/client';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import {
  prisma,
  createTestUser,
  createTestCampaign,
  cleanupUsers,
  cleanupCampaigns,
  TEST_PASSWORD,
} from '../../__tests__/helpers/db';
import { createWsTestServer, waitForEvent, expectNoEvent, WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { toJson } from '../../utils/prisma-json';

jest.setTimeout(20000);

const app = createTestApp();
let server: WsTestServer;
let gmId: string;
let playerId: string;
let campaignId: string;
let mapId: string;
let agent: ReturnType<typeof request.agent>;

beforeAll(async () => {
  const stamp = Date.now();
  const gm = await createTestUser({ email: `fr-dm-${stamp}@test.cozyvtt.local`, displayName: 'GM' });
  const player = await createTestUser({ email: `fr-player-${stamp}@test.cozyvtt.local`, displayName: 'Player' });
  gmId = gm.id;
  playerId = player.id;
  const campaign = await createTestCampaign(gmId, { name: `Fog REST ${stamp}` });
  campaignId = campaign.id;
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gmId, campaignId, role: 'GM', characterIds: [] },
      { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] },
    ],
  });
  const map = await prisma.map.create({
    data: {
      campaignId, name: 'Fogged', imageUrl: '/api/assets/maps/x', baseLayerUrl: '/api/assets/maps/x',
      width: 4, height: 4, gridSize: 50, tokens: [], annotations: [], fogEnabled: true,
    },
  });
  mapId = map.id;
  // Players are told of fog on the map the table is on.
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
  agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: gm.email, password: TEST_PASSWORD })).status).toBe(200);
  server = await createWsTestServer();
});

afterAll(async () => {
  await server.close();
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId, playerId]);
  await prisma.$disconnect();
});

const operation = (body: object) => agent.post(`/api/campaigns/${campaignId}/maps/${mapId}/fog/operation`).send(body);

it('a reveal over REST is broadcast: the GM gets the grid, a player gets revealed cells', async () => {
  const gm = await server.connectAndAuth(await server.loginAs(gmId), campaignId);
  const player = await server.connectAndAuth(await server.loginAs(playerId), campaignId);

  const gmSees = waitForEvent<{ mapId: string; fogState: { revealed: boolean[] } }>(gm, 'fog:updated');
  const playerSees = waitForEvent<{ mapId: string; revealedCells: number[]; fogCols: number }>(player, 'fog:cells');

  const res = await operation({ op: 'reveal', cells: [0, 1, 5] });
  expect(res.status).toBe(200);
  expect(res.body.fogState.revealed[5]).toBe(true);

  expect((await gmSees).fogState.revealed[1]).toBe(true);
  const forPlayer = await playerSees;
  expect(forPlayer.mapId).toBe(mapId);
  expect(forPlayer.revealedCells).toEqual([0, 1, 5]);
  expect(forPlayer.fogCols).toBe(4);

  gm.disconnect();
  player.disconnect();
});

it('shows a player the squares stored as open and no other, and keeps them through a change, with the sizes held as text', async () => {
  const revealed = Object.assign(new Array<unknown>(16).fill(null), { 2: true, 3: 'false', 4: 1, 5: 'true', 6: 'yes', 8: 0 });
  await prisma.map.update({ where: { id: mapId }, data: { fogData: toJson({ fogCols: '4', fogRows: '4', cellPx: '50', revealed }) } });
  const player = await server.connectAndAuth(await server.loginAs(playerId), campaignId);
  const grid = { mapId, fogCols: 4, fogRows: 4, cellPx: 50 };

  const asked = waitForEvent(player, 'fog:cells');
  player.emit('fog:request_state', { mapId });
  expect(await asked).toEqual({ ...grid, revealedCells: [2, 4, 5] });

  const changed = waitForEvent(player, 'fog:cells');
  expect((await operation({ op: 'reveal', cells: [7] })).status).toBe(200);
  expect(await changed).toEqual({ ...grid, revealedCells: [2, 4, 5, 7] });
  const stored = await prisma.map.findUniqueOrThrow({ where: { id: mapId }, select: { fogData: true } });
  expect(stored.fogData).toEqual({ fogCols: 4, fogRows: 4, cellPx: 50, revealed: Array.from({ length: 16 }, (_, cell) => [2, 4, 5, 7].includes(cell)) });
  player.disconnect();
});

it('refuses to change fog while fog is off for the map, and broadcasts nothing', async () => {
  await prisma.map.update({ where: { id: mapId }, data: { fogEnabled: false } });
  const player = await server.connectAndAuth(await server.loginAs(playerId), campaignId);
  const nothing = expectNoEvent(player, 'fog:cells');

  const res = await operation({ op: 'reveal_all' });
  expect(res.status).toBe(409);
  expect(res.body.message).toMatch(/off/);
  await nothing;

  const map = await prisma.map.findUniqueOrThrow({ where: { id: mapId }, select: { fogData: true } });
  expect((map.fogData as unknown as { revealed: boolean[] }).revealed.every((v) => v === true)).toBe(false);
  player.disconnect();
});

describe('an operation that says which map its squares are numbered on', () => {
  const DRAWN = { width: 4, height: 4, imageCellSize: 70.4, imageOffsetX: 26, imageOffsetY: 0 };
  const stored = async () => (await prisma.map.findUniqueOrThrow({ where: { id: mapId } })).fogData;
  beforeEach(() => prisma.map.update({ where: { id: mapId }, data: { ...DRAWN, fogEnabled: true, fogData: Prisma.DbNull } }));

  it.each<[string, object]>([
    ['all of it', DRAWN],
    ['part of it', { width: 4 }],
    ['nothing of it, as before', {}],
  ])('is applied when it says %s', async (_what, drawn) => {
    const res = await operation({ op: 'reveal', cells: [5], ...drawn });
    expect(res.status).toBe(200);
    expect(await stored()).toMatchObject({ revealed: Array.from({ length: 16 }, (_, cell) => cell === 5) });
  });

  it.each<[string, object, object]>([
    ['another width', { op: 'reveal', cells: [5] }, { width: 5 }],
    ['another height', { op: 'hide', cells: [5] }, { height: 3 }],
    ['a stretched picture', { op: 'reveal', cells: [5] }, { imageCellSize: null, imageOffsetX: 0 }],
    ['a picture a little to the side', { op: 'reveal', cells: [5] }, { imageOffsetX: 27 }],
    ['a picture a little lower', { op: 'reveal', cells: [5] }, { imageOffsetY: 1 }],
    ['another width, for the whole map', { op: 'reveal_all' }, { width: 5 }],
  ])('is refused, with nothing stored or broadcast, when the map had %s', async (_what, op, odd) => {
    const player = await server.connectAndAuth(await server.loginAs(playerId), campaignId);
    const nothing = expectNoEvent(player, 'fog:cells', 300);
    const res = await operation({ ...op, ...DRAWN, ...odd });
    expect([res.status, res.body]).toEqual([409, {
      error: 'Conflict',
      code: 'MAP_CHANGED',
      message: 'This map was changed after you read it, so its squares may be other places now. Read the map and its fog again, then send the change for the map as it is.',
    }]);
    await nothing;
    expect(await stored()).toBeNull();
    player.disconnect();
  });

  // It names no square, and refused it would leave players seeing the map.
  it('is applied when it hides the whole map, whatever map it says', async () => {
    expect((await operation({ op: 'reveal_all' })).status).toBe(200);
    const player = await server.connectAndAuth(await server.loginAs(playerId), campaignId);
    const covered = waitForEvent<{ revealedCells: number[] }>(player, 'fog:cells');
    const res = await operation({ op: 'hide_all', ...DRAWN, width: 5, imageCellSize: null });
    expect(res.status).toBe(200);
    expect((await covered).revealedCells).toEqual([]);
    expect(await stored()).toMatchObject({ revealed: Array.from({ length: 16 }, () => false) });
    player.disconnect();
  });

  it.each<[string, object]>([
    ['text', { width: '4' }],
    ['an offset below 0', { imageOffsetX: -1 }],
    ['an object', { imageCellSize: { valueOf: 'x' } }],
  ])('is a bad request when it says something no map is: %s', async (_what, odd) => {
    const res = await operation({ op: 'reveal', cells: [5], ...DRAWN, ...odd });
    expect([res.status, res.body.error]).toEqual([400, 'Validation Error']);
    expect(await stored()).toBeNull();
  });
});
