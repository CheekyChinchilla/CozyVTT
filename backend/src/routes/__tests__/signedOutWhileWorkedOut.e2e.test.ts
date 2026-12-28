/**
 * What a player is sent of a lit map can take long to work out, and waits for
 * other tables' maps, and a change of a map waits for those before it. Whoever
 * signed out meanwhile is not answered with the map, and makes no change after
 * it. A change made before that stands, and is answered as made.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { cleanupCampaigns, cleanupUsers, createTestCampaign, createTestUser, prisma, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { prisma as appPrisma } from '../../config/database';
import { REQUEST_WAITS } from '../../middleware/oneAfterAnother';
import { SIGN_IN_ASKED } from '../../services/signedIn';
import { backgroundWork } from '../../utils/backgroundWork';
import { READING } from '../../utils/longWork';
import { MAP_TURN_LIMITS, withMapsLocked, writersWaitingFor } from '../../utils/mapTokens';
import { toJson } from '../../utils/prisma-json';
import * as spiritLayer from '../../utils/spirit-layer';
import * as mapAccess from '../../websocket/mapAccess';

jest.setTimeout(20000);

const app = createTestApp();
const LIGHT = { id: randomUUID(), x: 100, y: 100, brightRadius: 2, dimRadius: 4, color: '#ffcc66', enabled: true };
const SCOUT = { id: randomUUID(), name: 'Scout', imageUrl: '', position: { x: 2, y: 2 }, size: { width: 1, height: 1 }, layer: 'token', visible: true };
let [gmId, playerId, email, gmEmail, campaignId, mapId] = ['', '', '', '', '', ''];

beforeAll(async () => {
  const stamp = Date.now();
  const [gm, player] = [await createTestUser({ email: `out-gm-${stamp}@test.cozyvtt.local` }), await createTestUser({ email: `out-player-${stamp}@test.cozyvtt.local` })];
  [gmId, playerId, email, gmEmail] = [gm.id, player.id, player.email, gm.email];
  campaignId = (await createTestCampaign(gmId, { name: `Signed out ${stamp}` })).id;
  await prisma.campaignMembership.createMany({
    data: [{ userId: gmId, campaignId, role: 'GM', characterIds: [] }, { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] }],
  });
  mapId = (await prisma.map.create({
    data: {
      campaignId, name: 'Cellar', imageUrl: '', baseLayerUrl: '', width: 10, height: 10, gridSize: 50, tokens: [], annotations: [],
      fogEnabled: false, lightingEnabled: true, globalIllumination: false, lights: toJson([LIGHT]),
    },
  })).id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId, status: 'ACTIVE' } });
});
beforeEach(async () => {
  await prisma.map.update({ where: { id: mapId }, data: { tokens: toJson([{ ...SCOUT, controlledBy: playerId }]) } });
});
afterEach(async () => {
  jest.restoreAllMocks();
  await backgroundWork.finished();
});
afterAll(async () => {
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: null } });
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId, playerId]);
  await prisma.$disconnect();
});

type Agent = ReturnType<typeof request.agent>;
/** The player, signed in, or whoever has this email, and how they sign out from another tab. */
async function signedIn(as = email): Promise<{ player: Agent; signOut: () => Promise<void> }> {
  const player = request.agent(app);
  const res = await player.post('/api/auth/login').send({ email: as, password: TEST_PASSWORD });
  expect(res.status).toBe(200);
  const cookie = res.get('Set-Cookie') ?? [];
  return { player, signOut: async () => { expect((await request(app).post('/api/auth/logout').set('Cookie', cookie)).status).toBe(200); } };
}
const path = (rest = '') => `/api/campaigns/${campaignId}/maps/${mapId}${rest}`;
const place = async () => {
  const { tokens } = await prisma.map.findUniqueOrThrow({ where: { id: mapId }, select: { tokens: true } });
  return (tokens as Array<{ position: unknown }>)[0].position;
};

/** Has what `name` works out take until the player has signed out, or no longer than it does where they do not. */
function signedOutDuring(name: 'filterMapData' | 'lightsSentTo', signOut: (() => Promise<void>) | null): void {
  let isOut = signOut === null;
  const asked = () => { if (signOut) void signOut().then(() => { isOut = true; }); };
  if (name === 'filterMapData') {
    const real = spiritLayer.filterMapData;
    const spy: typeof real = function* (...of) {
      asked();
      while (!isOut) yield;
      return yield* real(...of);
    };
    jest.spyOn(spiritLayer, name).mockImplementation(spy);
  } else {
    const real = spiritLayer.lightsSentTo;
    const spy: typeof real = function* (...of) {
      asked();
      while (!isOut) yield;
      return yield* real(...of);
    };
    jest.spyOn(spiritLayer, name).mockImplementation(spy);
  }
}

const CASES: Array<[string, string, 'filterMapData' | 'lightsSentTo']> = [['a map', '', 'filterMapData'], ['the lights of one', '/lights', 'lightsSentTo']];

it.each(CASES)('%s is not answered to whoever signed out while it was worked out', async (_what, of, name) => {
  jest.replaceProperty(SIGN_IN_ASKED, 'againAfterMs', 0);
  const { player, signOut } = await signedIn();
  signedOutDuring(name, signOut);
  const res = await player.get(path(of));
  expect([res.status, Object.keys(res.body as object).sort()]).toEqual([401, ['error', 'message']]);
});

it.each(CASES)('%s is answered to whoever is signed in still', async (_what, of, name) => {
  jest.replaceProperty(SIGN_IN_ASKED, 'againAfterMs', 0);
  const { player } = await signedIn();
  signedOutDuring(name, null);
  expect((await player.get(path(of))).status).toBe(200);
});

it('a token is not changed by whoever signed out while it was looked for', async () => {
  jest.replaceProperty(SIGN_IN_ASKED, 'againAfterMs', 0);
  const { player, signOut } = await signedIn();
  const real = spiritLayer.tokenNamed;
  jest.spyOn(spiritLayer, 'tokenNamed').mockImplementationOnce(async (...of) => {
    await signOut();
    return real(...of);
  });
  expect((await player.put(path(`/tokens/${SCOUT.id}`)).send({ position: { x: 4, y: 4 } })).status).toBe(401);
  expect(await place()).toEqual({ x: 2, y: 2 });
});

it('a change stands that was made before its sender signed out, and is answered as one that is, without the map', async () => {
  jest.replaceProperty(SIGN_IN_ASKED, 'againAfterMs', 0);
  const { player, signOut } = await signedIn();
  signedOutDuring('filterMapData', signOut);
  const res = await player.put(path(`/tokens/${SCOUT.id}`)).send({ position: { x: 4, y: 4 } });
  expect([res.status, res.body]).toEqual([200, { message: 'Token updated successfully', token: null, map: null }]);
  expect(await place()).toEqual({ x: 4, y: 4 });
});

it('and so is one whose sender left the campaign before the map was read for the answer', async () => {
  const { player } = await signedIn();
  // In the change's transaction they are a member still, and after it none.
  const real = mapAccess.roleNow;
  jest.spyOn(mapAccess, 'roleNow').mockImplementation(async (db, member) => (db === appPrisma ? undefined : real(db, member)));
  const res = await player.put(path(`/tokens/${SCOUT.id}`)).send({ position: { x: 5, y: 4 } });
  expect([res.status, res.body]).toEqual([200, { message: 'Token updated successfully', token: null, map: null }]);
  expect(await place()).toEqual({ x: 5, y: 4 });
});

/** Changes that wait for the map's turn, by who sends each. */
const WAITING: Array<[string, () => string, (agent: Agent) => PromiseLike<{ status: number; body: Record<string, unknown> }>]> = [
  ['the GM’s, of the map’s walls', () => gmEmail, (agent) => agent.put(path('/walls')).send({ segments: [{ id: randomUUID(), x1: 10, y1: 10, x2: 200, y2: 10, type: 'wall' }] })],
  ['the GM’s, of a token', () => gmEmail, (agent) => agent.put(path(`/tokens/${SCOUT.id}`)).send({ position: { x: 7, y: 7 } })],
  ['a player’s, of their token', () => email, (agent) => agent.put(path(`/tokens/${SCOUT.id}`)).send({ position: { x: 7, y: 7 } })],
];
const asStored = () => prisma.map.findUniqueOrThrow({ where: { id: mapId }, select: { tokens: true, wallSegments: true } });

/** The map's turn, taken until it is let go. */
async function turnHeld(): Promise<() => Promise<void>> {
  let letGo = () => { /* set below */ };
  const held = new Promise<void>((resolve) => { letGo = resolve; });
  let isIn = () => { /* set below */ };
  const taken = new Promise<void>((resolve) => { isIn = resolve; });
  const turn = withMapsLocked([mapId], async () => { isIn(); await held; });
  await taken;
  return async () => { letGo(); await turn; };
}
const soon = async (is: () => boolean) => { for (let tries = 0; tries < 200 && !is(); tries += 1) await new Promise((resolve) => { setTimeout(resolve, 10); }); };

it.each(WAITING)('a change is not made whose sender signed out while it waited for the map: %s', async (_what, who, change) => {
  jest.replaceProperty(SIGN_IN_ASKED, 'againAfterMs', 100);
  const { player: agent, signOut } = await signedIn(who());
  const before = await asStored();
  const letGo = await turnHeld();
  const asked = Promise.resolve(change(agent));
  await soon(() => writersWaitingFor(mapId) === 1);
  await signOut();
  await new Promise((resolve) => { setTimeout(resolve, 150); });
  await letGo();
  const res = await asked;
  expect([res.status, res.body]).toEqual([401, { error: 'Unauthorized', message: 'You must be logged in to access this resource' }]);
  expect(await asStored()).toEqual(before);
});

it.each(WAITING)('a change is not made whose turn did not come in time, and its sender may ask again: %s', async (_what, who, change) => {
  const { player: agent } = await signedIn(who());
  const before = await asStored();
  const letGo = await turnHeld();
  jest.replaceProperty(MAP_TURN_LIMITS, 'waitMs', 200);
  try {
    const res = await change(agent);
    expect([res.status, res.body]).toEqual([503, { error: 'Service Unavailable', message: 'The server is busy with other requests, so nothing was done. Try again in a moment.' }]);
  } finally {
    await letGo();
  }
  expect(await asStored()).toEqual(before);
});

/** What `asked` was answered, and after how long. */
async function timed(asked: PromiseLike<{ status: number }>): Promise<{ status: number; ms: number }> {
  const since = performance.now();
  const { status } = await asked;
  return { status, ms: performance.now() - since };
}

it('one who sends a change behind another of theirs is told of both in the time one waits', async () => {
  const { player: agent } = await signedIn();
  const letGo = await turnHeld();
  jest.replaceProperty(MAP_TURN_LIMITS, 'waitMs', 800);
  jest.replaceProperty(REQUEST_WAITS, 'inAllMs', 800);
  const change = () => timed(agent.put(path(`/tokens/${SCOUT.id}`)).send({ position: { x: 7, y: 7 } }));
  try {
    const both = await Promise.all([change(), change()]);
    expect(both.map(({ status }) => status)).toEqual([503, 503]);
    expect(Math.max(...both.map(({ ms }) => ms))).toBeLessThan(1_400);
  } finally {
    await letGo();
  }
});

it.each([['a map', ''], ['the lights of one', '/lights']])('%s that there is no place to read is answered as not read in the time a request waits', async (_what, of) => {
  const { player: agent } = await signedIn();
  jest.replaceProperty(READING, 'inAll', 0);
  jest.replaceProperty(REQUEST_WAITS, 'inAllMs', 300);
  const { status, ms } = await timed(agent.get(path(of)));
  expect(status).toBe(503);
  expect(ms).toBeLessThan(2_000);
});
