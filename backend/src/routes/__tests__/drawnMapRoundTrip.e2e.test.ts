/**
 * What the API says of a map, a page or a script says back with a fog
 * operation or a report of explored ground, and it is taken: the numbers of
 * a map lined up at a decimal size come back exactly as they were sent.
 *
 * And the comparison is made with the map as it is when the operation's turn
 * comes, not as it was when the operation arrived: an edit ahead of it in the
 * line changes which squares its numbers are.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import type { Socket } from 'socket.io-client';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { createWsTestServer, waitForEvent, WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { withMapsLocked, writersWaitingFor } from '../../utils/mapTokens';
import { DrawnMapSchema } from '../../validators/walls';

jest.setTimeout(20000);

const app = createTestApp();
let server: WsTestServer;
let gmId: string;
let playerId: string;
let campaignId: string;
let mapId: string;
const agents: Record<'gm' | 'player', ReturnType<typeof request.agent>> = { gm: request.agent(app), player: request.agent(app) };
let gm: Socket;
let player: Socket;

beforeAll(async () => {
  const stamp = Date.now();
  const gmUser = await createTestUser({ email: `round-gm-${stamp}@test.cozyvtt.local`, displayName: 'GM' });
  const playerUser = await createTestUser({ email: `round-player-${stamp}@test.cozyvtt.local`, displayName: 'Player' });
  gmId = gmUser.id;
  playerId = playerUser.id;
  campaignId = (await createTestCampaign(gmId, { name: `Round trip ${stamp}` })).id;
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gmId, campaignId, role: 'GM', characterIds: [] },
      { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] },
    ],
  });
  for (const [who, user] of [['gm', gmUser], ['player', playerUser]] as const) {
    expect((await agents[who].post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
  }
  server = await createWsTestServer();
  gm = await server.connectAndAuth(await server.loginAs(gmId), campaignId);
  player = await server.connectAndAuth(await server.loginAs(playerId), campaignId);
});

beforeEach(async () => {
  mapId = (await prisma.map.create({
    data: {
      campaignId, name: 'Lined up', imageUrl: '', baseLayerUrl: '', width: 20, height: 15, gridSize: 50, tokens: [], annotations: [],
      fogEnabled: true, lightingEnabled: true, explorationEnabled: true, imageCellSize: 70.4, imageOffsetX: 26, imageOffsetY: 0.07,
    },
  })).id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
});

afterAll(async () => {
  gm?.disconnect();
  player?.disconnect();
  await server?.close();
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: null } });
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId, playerId]);
  await prisma.$disconnect();
});

const address = () => `/api/campaigns/${campaignId}/maps/${mapId}`;
/** The five values of a map in an answer that say which map its squares are numbered on, untouched. */
function drawnOf(map: Record<string, unknown>): Record<string, unknown> {
  const drawn = Object.fromEntries(Object.keys(DrawnMapSchema.shape).map((key) => [key, map[key]]));
  expect(Object.values(drawn)).toHaveLength(5);
  expect(Object.values(drawn).every((value) => typeof value === 'number')).toBe(true);
  return drawn;
}
const revealedNow = async (): Promise<number[]> => {
  const { fogData } = await prisma.map.findUniqueOrThrow({ where: { id: mapId } });
  const revealed = (fogData as { revealed: boolean[] } | null)?.revealed ?? [];
  return revealed.flatMap((open, cell) => (open ? [cell] : []));
};

const ANSWERS: [string, (who: 'gm' | 'player') => Promise<Record<string, unknown>>][] = [
  ['GET /maps/:id', async (who) => drawnOf((await agents[who].get(address())).body.map)],
  // Moved by less than a square, so the fog and what was explored stay.
  ['PUT /maps/:id', async () => {
    const res = await agents.gm.put(address()).send({ imageOffsetX: 40.33, imageOffsetY: 13.1 });
    expect(res.status).toBe(200);
    const drawn = drawnOf(res.body.map);
    expect(drawn).toEqual({ width: 20, height: 15, imageCellSize: 70.4, imageOffsetX: 40.33, imageOffsetY: 13.1 });
    return drawn;
  }],
];

describe.each(ANSWERS)('the map as %s answers it, said back unchanged', (_route, ask) => {
  it('has a fog operation over the socket applied', async () => {
    const drawn = await ask('gm');
    const told = waitForEvent(player, 'fog:cells');
    gm.emit('fog:operation', { mapId, operation: { op: 'reveal', cells: [3, 41] }, ...drawn });
    expect(await told).toMatchObject({ mapId, revealedCells: [3, 41] });
    expect(await revealedNow()).toEqual([3, 41]);
  });

  it('has a fog operation over REST applied', async () => {
    const res = await agents.gm.post(`${address()}/fog/operation`).send({ op: 'reveal', cells: [3, 41], ...(await ask('gm')) });
    expect(res.status).toBe(200);
    expect(await revealedNow()).toEqual([3, 41]);
  });

  it("has a player's report of explored ground kept", async () => {
    const drawn = await ask('player');
    // The edit's own news of the map can still be on its way.
    const told = waitForEvent(player, 'exploration:state');
    player.emit('exploration:reveal', { mapId, cells: [3, 41], ...drawn });
    expect(await told).toMatchObject({ mapId, cells: [3, 41] });
    const row = await prisma.mapExploration.findUniqueOrThrow({ where: { mapId_userId: { mapId, userId: playerId } } });
    expect((row.explored as { revealed: boolean[] }).revealed.flatMap((open, cell) => (open ? [cell] : []))).toEqual([3, 41]);
  });
});

describe('a fog operation that waits behind an edit of the map', () => {
  /** Hold the map's turn until an operation is in line for it, then save another width and let the operation have its turn. */
  async function editedAhead(send: () => Promise<unknown>): Promise<unknown> {
    let holding!: () => void;
    const held = new Promise<void>((resolve) => { holding = resolve; });
    const edit = withMapsLocked([mapId], async (tx) => {
      holding();
      for (let tries = 0; writersWaitingFor(mapId) === 0; tries += 1) {
        if (tries > 200) throw new Error('the operation never came to the line');
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      // Long enough for an operation that read the map before its turn to have read it.
      await new Promise((resolve) => setTimeout(resolve, 100));
      await tx.map.update({ where: { id: mapId }, data: { width: 24 } });
    });
    await held;
    const answer = send();
    await edit;
    return answer;
  }
  const asItWas = { width: 20, height: 15, imageCellSize: 70.4, imageOffsetX: 26, imageOffsetY: 0.07 };

  it('is compared with the map as the edit left it, over the socket', async () => {
    const answered = waitForEvent<{ mapData: { width: number } }>(gm, 'map.changed');
    await editedAhead(async () => { gm.emit('fog:operation', { mapId, operation: { op: 'reveal', cells: [41] }, ...asItWas }); });
    expect((await answered).mapData.width).toBe(24);
    expect(await revealedNow()).toEqual([]);
  });

  it('is compared with the map as the edit left it, over REST', async () => {
    const answer = await editedAhead(async () => agents.gm.post(`${address()}/fog/operation`).send({ op: 'reveal', cells: [41], ...asItWas }));
    expect(answer).toMatchObject({ status: 409, body: { code: 'MAP_CHANGED' } });
    expect(await revealedNow()).toEqual([]);
  });
});
