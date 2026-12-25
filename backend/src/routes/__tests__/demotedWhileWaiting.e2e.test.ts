/**
 * A change of a map over REST is judged by the role its sender has when it is
 * made, as one over the socket is
 * (websocket/__tests__/demotedWhileWaiting.integration.test.ts): a GM who
 * handed the seat over while their request waited for the map still made it.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { backgroundWork } from '../../utils/backgroundWork';
import { withMapsLocked, writersWaitingFor } from '../../utils/mapTokens';
import { toJson } from '../../utils/prisma-json';

jest.setTimeout(20000);

const app = createTestApp();
type Agent = ReturnType<typeof request.agent>;
let sender: Agent;
let player: Agent;
let gmId: string;
let playerId: string;
let campaignId: string;
let mapId: string;
let otherMapId: string;

const WALL = { id: randomUUID(), x1: 100, y1: 100, x2: 200, y2: 100, type: 'wall' };
const LIGHT = { id: randomUUID(), x: 100, y: 100, brightRadius: 2, dimRadius: 4, color: '#ffcc66', enabled: true };
const token = (controlledBy: string | null) => ({
  id: randomUUID(), name: 'Rook', position: { x: 2, y: 2 }, size: { width: 1, height: 1 }, layer: 'token', visible: true, controlledBy, notes: 'keeps a ledger',
});
let ROOK: ReturnType<typeof token>;
let HELD: ReturnType<typeof token>;

beforeAll(async () => {
  const stamp = Date.now();
  const [gm, member] = [
    await createTestUser({ email: `rest-demoted-gm-${stamp}@test.cozyvtt.local`, displayName: 'GM' }),
    await createTestUser({ email: `rest-demoted-player-${stamp}@test.cozyvtt.local`, displayName: 'Player' }),
  ];
  [gmId, playerId] = [gm.id, member.id];
  campaignId = (await createTestCampaign(gmId, { name: `REST demoted ${stamp}` })).id;
  await prisma.campaignMembership.createMany({
    data: [{ userId: gmId, campaignId, role: 'GM', characterIds: [] }, { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] }],
  });
  const signedIn = async (email: string) => {
    const agent = request.agent(app);
    expect((await agent.post('/api/auth/login').send({ email, password: TEST_PASSWORD })).status).toBe(200);
    return agent;
  };
  [sender, player] = [await signedIn(gm.email), await signedIn(member.email)];
  [ROOK, HELD] = [token(null), token(gmId)];
});

beforeEach(async () => {
  const made = async (name: string, tokens: object[]) => (await prisma.map.create({
    data: {
      campaignId, name, imageUrl: '', baseLayerUrl: '', width: 10, height: 10, gridSize: 50, tokens: toJson(tokens), annotations: [],
      fogEnabled: true, wallSegments: toJson([WALL]), lights: toJson([LIGHT]),
    },
  })).id;
  [mapId, otherMapId] = [await made('Demoted', [ROOK, HELD]), await made('Other', [])];
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId, status: 'ACTIVE' } });
});

afterEach(async () => {
  await backgroundWork.finished();
  await become('GM');
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: null } });
  await prisma.map.deleteMany({ where: { campaignId } });
});

afterAll(async () => {
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId, playerId]);
  await prisma.$disconnect();
});

const membership = () => ({ userId_campaignId: { userId: gmId, campaignId } });
async function become(role: 'GM' | 'PLAYER' | 'SPECTATOR' | null): Promise<void> {
  if (role === null) await prisma.campaignMembership.delete({ where: membership() });
  else await prisma.campaignMembership.upsert({ where: membership(), update: { role }, create: { userId: gmId, campaignId, role, characterIds: [] } });
}

type Request = [method: 'post' | 'put' | 'patch' | 'delete', path: string, body: () => object];
async function answerOf(agent: Agent, [method, path, body]: Request): Promise<{ status: number; body: unknown }> {
  const { status, body: answer } = await agent[method](`/api/campaigns/${campaignId}/maps/${mapId}${path}`).send(body()).timeout(8000);
  return { status, body: answer as unknown };
}

/** Send a request as the GM, and take the seat away while it waits for the map. */
async function answerWhenDemoted(asked: Request, role: 'PLAYER' | 'SPECTATOR' | null = 'PLAYER') {
  let letGo!: () => void;
  const free = new Promise<void>((resolve) => { letGo = resolve; });
  let holding!: Promise<void>;
  await new Promise<void>((resolve) => { holding = withMapsLocked([mapId], () => { resolve(); return free; }); });
  try {
    const answer = answerOf(sender, asked);
    for (let tries = 0; writersWaitingFor(mapId) === 0; tries += 1) {
      if (tries > 300) throw new Error('the request never reached the line of its map');
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await become(role);
    letGo();
    return await answer;
  } finally {
    letGo();
    await holding;
  }
}

const everything = async () => (await prisma.map.findMany({ where: { campaignId }, orderBy: { name: 'asc' } }))
  .map(({ updatedAt: _updatedAt, ...map }) => map);

const GM_REQUESTS: Request[] = [
  ['put', '', () => ({ name: 'Renamed' })],
  ['post', '/tokens', () => ({ name: 'Pawn', position: { x: 1, y: 1 } })],
  ['post', '/tokens/move', () => ({ tokenIds: [ROOK.id], targetMapId: otherMapId })],
  ['put', '/walls', () => ({ segments: [] })],
  ['post', '/walls', () => ({ ...WALL, id: randomUUID() })],
  ['post', '/walls/batch', () => ({ segments: [{ ...WALL, id: randomUUID() }] })],
  ['patch', `/walls/${WALL.id}`, () => ({ type: 'door-open' })],
  ['delete', `/walls/${WALL.id}`, () => ({})],
  ['put', '/lights', () => ({ lights: [] })],
  ['post', '/lights', () => ({ ...LIGHT, id: randomUUID() })],
  ['patch', `/lights/${LIGHT.id}`, () => ({ enabled: false })],
  ['delete', `/lights/${LIGHT.id}`, () => ({})],
  ['post', '/fog/operation', () => ({ op: 'reveal_all' })],
  ['put', '/lighting', () => ({ enabled: true })],
];

it.each(GM_REQUESTS)('%s maps/:id%s ends as a player’s once its sender is no longer the GM', async (...asked) => {
  const before = await everything();
  const answer = await answerWhenDemoted(asked);
  expect(answer).toEqual(await answerOf(player, asked));
  expect(answer.status).toBe(403);
  await backgroundWork.finished();
  expect(await everything()).toEqual(before);
});

it('refuses the delete of a token, and one from someone who has left, as it refuses them any day', async () => {
  const [before, asked]: [unknown, Request] = [await everything(), ['delete', `/tokens/${ROOK.id}`, () => ({})]];
  expect(await answerWhenDemoted(asked)).toEqual(await answerOf(player, asked));
  await become('GM');
  expect(await answerWhenDemoted(asked, null)).toEqual(await answerOf(sender, asked));
  expect(await everything()).toEqual(before);
});

describe('an edit of a token', () => {
  const edit = (held: { id: string }, body: object): Request => ['put', `/tokens/${held.id}`, () => body];

  it.each<[string, () => Request, 'PLAYER' | 'SPECTATOR' | null, fogEnabled: boolean, status: number]>([
    ['of a field that is the GM’s', () => edit(HELD, { name: 'Renamed' }), 'PLAYER', false, 403],
    ['of a token that is not theirs', () => edit(ROOK, { position: { x: 5, y: 5 } }), 'PLAYER', false, 403],
    ['of their own, by one who only watches now', () => edit(HELD, { position: { x: 5, y: 5 } }), 'SPECTATOR', false, 403],
    ['by one who has left', () => edit(HELD, { position: { x: 5, y: 5 } }), null, false, 403],
    ['of a token under the fog, which a player is not sent,', () => edit(ROOK, { position: { x: 5, y: 5 } }), 'PLAYER', true, 404],
    ['of their own under it, by one who only watches now,', () => edit(HELD, { position: { x: 5, y: 5 } }), 'SPECTATOR', true, 404],
  ])('%s is refused', async (_what, asked, role, fogEnabled, status) => {
    await prisma.map.update({ where: { id: mapId }, data: { fogEnabled } });
    const before = await everything();
    const answer = await answerWhenDemoted(asked(), role);
    expect(answer).toEqual(await answerOf(sender, asked()));
    expect(answer.status).toBe(status);
    expect(await everything()).toEqual(before);
  });

  it('that a player may make is made, and answered as a player is', async () => {
    const answer = await answerWhenDemoted(edit(HELD, { position: { x: 5, y: 5 } }));
    expect(answer.status).toBe(200);
    expect(JSON.stringify(answer.body)).not.toContain('ledger');
    expect(JSON.stringify((await everything())[0].tokens)).toContain('"x":5');
  });

  it('waits for the session to go on again', async () => {
    await prisma.campaign.update({ where: { id: campaignId }, data: { status: 'PAUSED' } });
    const asked = edit(HELD, { position: { x: 5, y: 5 } });
    expect(await answerWhenDemoted(asked)).toEqual(await answerOf(sender, asked));
  });
});
