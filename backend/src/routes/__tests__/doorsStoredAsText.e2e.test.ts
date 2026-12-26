/**
 * A door whose stored ends are text or null, asked for by a player.
 *
 * A map's walls are one JSON column that nothing checks as it is read. An end
 * may be the text "100", which every canvas and the server's sight read as
 * 100, or null, which they read as 0. Such a door is drawn, so a player may
 * open it exactly where, and only where, they may open the same door held in
 * numbers. One with an end that gives no number is drawn nowhere, so no
 * player opens it.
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

const [WALL_ID, DOOR_ID] = [randomUUID(), randomUUID()];
/** Down the whole map, with the player's token at its left. */
const WALL = { id: WALL_ID, x1: 250, y1: 0, x2: 250, y2: 500, type: 'wall' };
const DOOR = { id: DOOR_ID, x1: 100, y1: 400, x2: 150, y2: 400, type: 'door-closed' };
const LAMP = { id: randomUUID(), x: 100, y: 450, brightRadius: 4, dimRadius: 8, color: '#ffcc88', enabled: true };
const HERO = {
  id: 'hero', name: 'hero', imageUrl: '', position: { x: 1, y: 1 }, size: { width: 1, height: 1 }, layer: 'token', visible: true,
  rotation: 0, conditions: [], metadata: {},
};

const at = (path = '') => `/api/campaigns/${campaignId}/maps/${mapId}${path}`;

beforeAll(async () => {
  const stamp = randomUUID().slice(0, 8);
  const gmUser = await createTestUser({ email: `doors-gm-${stamp}@test.cozyvtt.local` });
  const playerUser = await createTestUser({ email: `doors-player-${stamp}@test.cozyvtt.local` });
  gmId = gmUser.id;
  playerId = playerUser.id;
  campaignId = (await createTestCampaign(gmId, { name: `Doors ${stamp}` })).id;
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
  mapId = (await prisma.map.create({
    data: {
      campaignId, name: 'Cellar', imageUrl: '/api/assets/maps/x', baseLayerUrl: '/api/assets/maps/x',
      width: 10, height: 10, gridSize: 50, annotations: [], tokens: toJson([{ ...HERO, controlledBy: playerId }]),
    },
  })).id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
  server = await createWsTestServer();
  gm = await server.connectAndAuth(await server.loginAs(gmId), campaignId);
  player = await server.connectAndAuth(await server.loginAs(playerId), campaignId);
});

beforeEach(async () => {
  await prisma.map.update({
    where: { id: mapId },
    data: { lightingEnabled: true, globalIllumination: false, fogEnabled: false, lights: toJson([LAMP]) },
  });
});

afterAll(async () => {
  gm?.disconnect();
  player?.disconnect();
  await server?.close();
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: null } });
  await prisma.map.deleteMany({ where: { campaignId } });
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId, playerId]);
  await prisma.$disconnect();
});

describe('a wall or door stored as text or null', () => {
  const asText = (door: Record<string, unknown>) => ({ ...door, x1: String(door.x1), y1: String(door.y1), x2: String(door.x2), y2: String(door.y2) });
  const HERE = { ...DOOR };
  const BEHIND_THE_WALL = { ...DOOR, x1: 300, x2: 350 };
  const UNLIT = { lightingEnabled: false };
  /** Fog with one square open, the one below HERE's middle, or with every square open. */
  const fogged = (open: 'one' | 'all') => ({
    ...UNLIT, fogEnabled: true,
    fogData: toJson({ fogCols: 10, fogRows: 10, cellPx: 50, revealed: Array.from({ length: 100 }, (_, cell) => open === 'all' || cell === 82) }),
  });

  /** What the player is told on asking to open the door held so: a refusal's words, or the type it now has. */
  async function answerToOpening(door: Record<string, unknown>, map: Record<string, unknown> = {}): Promise<string> {
    await prisma.map.update({ where: { id: mapId }, data: { ...map, wallSegments: toJson([WALL, door]) } });
    const refused: string[] = [];
    const heard = (error: { message: string }) => { refused.push(error.message); };
    player.on('error', heard);
    const answered = waitForEvent<{ segment: { type: string } }>(player, 'wall:updated');
    player.emit('wall:update', { mapId, segment: { ...DOOR, type: 'door-open' } });
    const { segment } = await answered;
    player.off('error', heard);
    return refused[0] ?? segment.type;
  }
  const storedDoor = async () => {
    const list = (await prisma.map.findUniqueOrThrow({ where: { id: mapId } })).wallSegments;
    return Array.isArray(list) ? list[1] : undefined;
  };

  it.each<[string, Record<string, unknown>, Record<string, unknown>, string]>([
    ['in sight of their token, lit', HERE, {}, 'door-open'],
    ['behind a wall, lit', BEHIND_THE_WALL, {}, 'You cannot see that door'],
    ['in sight, by global illumination', HERE, { globalIllumination: true, lights: [] }, 'door-open'],
    ['in the dark', HERE, { lights: [] }, 'You cannot see that door'],
    ['beside an open square of fog', HERE, fogged('one'), 'door-open'],
    ['under fog', BEHIND_THE_WALL, fogged('one'), 'You cannot see that door'],
    ['on a map with neither light nor fog', BEHIND_THE_WALL, UNLIT, 'door-open'],
  ])('answers a player opening a door %s as it does the same door held in numbers', async (_where, door, map, answer) => {
    expect(await answerToOpening(door, map)).toBe(answer);
    expect(await answerToOpening(asText(door), map)).toBe(answer);
    // Opened, it is stored where it stood, as numbers; refused, it is left as it was.
    expect(await storedDoor()).toEqual(answer === 'door-open' ? { ...door, type: 'door-open' } : asText(door));
  });

  it('reads null for an end as 0 when a player opens a door', async () => {
    expect(await answerToOpening({ ...DOOR, x1: 0 })).toBe('door-open');
    expect(await answerToOpening({ ...DOOR, x1: null })).toBe('door-open');
    expect(await answerToOpening({ ...DOOR, x1: null, x2: 900 })).toBe('You cannot see that door');
    expect(await answerToOpening({ ...DOOR, x1: 0, x2: 900 })).toBe('You cannot see that door');
  });

  describe.each<[string, Record<string, unknown>]>([
    ['text', { x1: 'left' }], ['an object', { y2: {} }], ['nothing', { x2: undefined }],
  ])('with %s for an end', (_what, held) => {
    it.each<[string, Record<string, unknown>]>([
      ['a lit map', {}], ['a map lit throughout', { globalIllumination: true }], ['a map with its fog open', fogged('all')], ['a map with neither', UNLIT],
    ])('no player opens a door on %s, as it is drawn nowhere', async (_where, map) => {
      expect(await answerToOpening({ ...DOOR, ...held }, map)).toBe('You cannot see that door');
      expect(await storedDoor()).toEqual(JSON.parse(JSON.stringify({ ...DOOR, ...held })));
    });
  });

  it.each(['gm', 'player'] as const)('sends a %s each end that gives a number as that number, and any other as stored', async (who) => {
    const wall = { ...WALL, x1: '250', y1: null };
    const nowhere = { ...DOOR, x1: '100', y1: 'top' };
    await prisma.map.update({ where: { id: mapId }, data: { wallSegments: toJson([wall, nowhere]) } });
    const read = [WALL, { ...nowhere, x1: 100 }];
    expect((await agents[who].get(at())).body.map.wallSegments).toEqual(read);
    expect((await agents[who].get(at('/walls'))).body.segments).toEqual(read);
    const heard = waitForEvent(who === 'gm' ? gm : player, 'walls:replaced');
    (who === 'gm' ? gm : player).emit('walls:request', { mapId });
    expect(await heard).toEqual({ mapId, segments: read });
    // Reading the list changes nothing that is stored.
    expect((await prisma.map.findUniqueOrThrow({ where: { id: mapId } })).wallSegments).toEqual([wall, nowhere]);
  });
});
