/**
 * Who is told of a drop on a lit map with no grid is who the map, opened
 * then, gives the token to.
 *
 * There a token may stand on a fraction, so whether a player sees it can
 * turn on a part of a cell: beside a wall, at the edge of a light, at the
 * edge of what a token sees in the dark. The drop decides it over the
 * socket and the map's fetch over REST, each for itself, from the same
 * stored position.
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

type Point = { x: number; y: number };
interface Member { id: string; agent: ReturnType<typeof request.agent>; socket: ClientSocket }

const app = createTestApp();
const LURKER = 'lurker';
let server: WsTestServer;
let campaignId: string;
let mapId: string;
let gm: Member;
/** One with a token west of the wall, one with a token east of it, and one with none. */
let west: Member;
let east: Member;
let looker: Member;

const token = (id: string, position: Point, over: Record<string, unknown> = {}) => ({
  id, name: id, imageUrl: '', position, size: { width: 1, height: 1 }, layer: 'token', visible: true,
  controlledBy: null, rotation: 0, conditions: [], metadata: {}, sightRadius: 0, ...over,
});

beforeAll(async () => {
  const stamp = randomUUID().slice(0, 8);
  const users = await Promise.all(['gm', 'west', 'east', 'looker'].map((name) => createTestUser({ email: `lit-drop-${name}-${stamp}@test.cozyvtt.local` })));
  campaignId = (await createTestCampaign(users[0].id, { name: `Lit drops ${stamp}` })).id;
  await prisma.campaignMembership.createMany({
    data: users.map((user, i) => ({ userId: user.id, campaignId, role: i === 0 ? 'GM' as const : 'PLAYER' as const, characterIds: [] })),
  });
  // 50 pixel cells, and a wall from top to bottom ten cells in.
  mapId = (await prisma.map.create({
    data: {
      campaignId, name: 'Undercroft', imageUrl: '/api/assets/maps/none', baseLayerUrl: '/api/assets/maps/none',
      width: 20, height: 20, gridSize: 50, gridType: 'none', annotations: [], tokens: [], fogEnabled: false, lightingEnabled: true,
      wallSegments: [{ id: 'wall', x1: 500, y1: 0, x2: 500, y2: 1000, type: 'wall' }],
    },
  })).id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId, status: 'ACTIVE' } });
  server = await createWsTestServer();
  const members: Member[] = [];
  // One at a time: passwords being checked together count against the sign-in limit.
  for (const user of users) {
    const agent = request.agent(app);
    expect((await agent.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
    members.push({ id: user.id, agent, socket: await server.connectAndAuth(await server.loginAs(user.id), campaignId) });
  }
  [gm, west, east, looker] = members;
});

afterAll(async () => {
  await server?.close();
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: null } });
  await prisma.map.deleteMany({ where: { campaignId } });
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gm, west, east, looker].map(({ id }) => id));
  await prisma.$disconnect();
});

/** Where the token is as this member's fetch of the map gives it, or null where the map leaves it out. */
async function fetched(member: Member): Promise<Point | null> {
  const res = await member.agent.get(`/api/campaigns/${campaignId}/maps/${mapId}`);
  expect(res.status).toBe(200);
  const tokens: { id: string; position: Point }[] = res.body.map.tokens;
  return tokens.find((t) => t.id === LURKER)?.position ?? null;
}

/** Drop the token at `at` and answer where each of `members` was told it is, null for one told nothing. */
async function toldOfDrop(at: Point, members: Member[]): Promise<(Point | null)[]> {
  const heard = members.map(({ socket }) => {
    const got: Point[] = [];
    const keep = (moved: { tokenId: string } & Point) => { if (moved.tokenId === LURKER) got.push({ x: moved.x, y: moved.y }); };
    socket.on('token.moved', keep);
    return { got, stop: () => socket.off('token.moved', keep) };
  });
  const done = waitForEvent(gm.socket, 'token.moved');
  gm.socket.emit('token.move.end', { tokenId: LURKER, mapId, ...at });
  await done;
  // Whatever was sent to a member with the drop comes before the answer to this.
  await Promise.all(members.map(async ({ socket }) => {
    const pong = waitForEvent(socket, 'pong');
    socket.emit('ping');
    await pong;
  }));
  return heard.map(({ got, stop }) => {
    stop();
    expect(got.length).toBeLessThanOrEqual(1);
    return got[0] ?? null;
  });
}

const SEEN = 'seen';
const NOT = 'not';
describe.each<[string, Record<string, unknown>, number, [Point, string, string][]]>([
  ['everything lit', { globalIllumination: true, lights: [] }, 0, [
    // A token one cell wide: its middle is half a cell past its corner.
    [{ x: 9.4, y: 5.25 }, SEEN, NOT],
    [{ x: 9.6, y: 5.25 }, NOT, SEEN],
    [{ x: 9.49949, y: 5 }, SEEN, NOT],
    [{ x: 2.125, y: 17.875 }, SEEN, NOT],
  ]],
  ['one light, two cells across', { globalIllumination: false, lights: [{ id: 'lamp', x: 250, y: 725, brightRadius: 1, dimRadius: 2, color: '#ffffff', enabled: true }] }, 0, [
    [{ x: 6.4, y: 5 }, SEEN, NOT],
    [{ x: 6.6, y: 5 }, NOT, NOT],
  ]],
  ['no light, and tokens that see three cells in the dark', { globalIllumination: false, lights: [] }, 3, [
    [{ x: 7.9, y: 5 }, SEEN, NOT],
    [{ x: 8.1, y: 5 }, NOT, NOT],
    [{ x: 12.6, y: 5.25 }, NOT, SEEN],
  ]],
])('a drop on a map with no grid and %s', (_what, lighting, sightRadius, drops) => {
  beforeEach(async () => {
    await prisma.map.update({
      where: { id: mapId },
      data: {
        ...lighting,
        tokens: toJson([
          token('western', { x: 5, y: 5 }, { controlledBy: west.id, sightRadius }),
          token('eastern', { x: 15.5, y: 5.25 }, { controlledBy: east.id, sightRadius }),
          token(LURKER, { x: 1, y: 1 }),
        ]),
      },
    });
  });

  it.each(drops)('at %j is told to those the map gives it to, and to nobody else', async (at, toWest, toEast) => {
    const members = [gm, west, east, looker];
    const told = await toldOfDrop(at, members);
    const given = await Promise.all(members.map(fetched));
    expect(told).toEqual(given);
    const stored = { x: Math.round(at.x * 1000) / 1000, y: at.y };
    expect(given).toEqual([stored, toWest === SEEN ? stored : null, toEast === SEEN ? stored : null, null]);
  });
});
