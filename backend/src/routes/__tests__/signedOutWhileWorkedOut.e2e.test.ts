/**
 * What a player is sent of a lit map can take long to work out, and waits for
 * other tables' maps. Whoever signed out meanwhile is not answered with it, and
 * makes no change after it. A change made before that stands.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { cleanupCampaigns, cleanupUsers, createTestCampaign, createTestUser, prisma, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { SIGN_IN_ASKED } from '../../middleware/oneAfterAnother';
import { backgroundWork } from '../../utils/backgroundWork';
import { toJson } from '../../utils/prisma-json';
import * as spiritLayer from '../../utils/spirit-layer';

jest.setTimeout(20000);

const app = createTestApp();
const LIGHT = { id: randomUUID(), x: 100, y: 100, brightRadius: 2, dimRadius: 4, color: '#ffcc66', enabled: true };
const SCOUT = { id: randomUUID(), name: 'Scout', imageUrl: '', position: { x: 2, y: 2 }, size: { width: 1, height: 1 }, layer: 'token', visible: true };
let [gmId, playerId, email, campaignId, mapId] = ['', '', '', '', ''];

beforeAll(async () => {
  const stamp = Date.now();
  const [gm, player] = [await createTestUser({ email: `out-gm-${stamp}@test.cozyvtt.local` }), await createTestUser({ email: `out-player-${stamp}@test.cozyvtt.local` })];
  [gmId, playerId, email] = [gm.id, player.id, player.email];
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
/** The player, signed in, and how they sign out from another tab. */
async function signedIn(): Promise<{ player: Agent; signOut: () => Promise<void> }> {
  const player = request.agent(app);
  const res = await player.post('/api/auth/login').send({ email, password: TEST_PASSWORD });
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

it('a change stands that was made before its sender signed out, and they are not answered with the map', async () => {
  jest.replaceProperty(SIGN_IN_ASKED, 'againAfterMs', 0);
  const { player, signOut } = await signedIn();
  signedOutDuring('filterMapData', signOut);
  const res = await player.put(path(`/tokens/${SCOUT.id}`)).send({ position: { x: 4, y: 4 } });
  expect([res.status, Object.keys(res.body as object).sort()]).toEqual([401, ['error', 'message']]);
  expect(await place()).toEqual({ x: 4, y: 4 });
});
