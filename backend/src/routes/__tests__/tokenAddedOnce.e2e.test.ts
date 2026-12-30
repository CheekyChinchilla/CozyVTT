/**
 * A page that has no answer to a token it adds asks again, though the first may
 * be made still: it sends both under one `clientId`, and the map has one token
 * of them, which both are answered with.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { cleanupCampaigns, cleanupUsers, createTestCampaign, createTestUser, prisma, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { backgroundWork } from '../../utils/backgroundWork';
import { withMapsLocked, writersWaitingFor } from '../../utils/mapTokens';
import { readTokens, toJson } from '../../utils/prisma-json';
import { MAP_LIMITS } from '../../validators/mapLimits';

const app = createTestApp();
let [gmId, campaignId, mapId] = ['', '', ''];
let gm: ReturnType<typeof request.agent>;

const newMap = async (tokens: unknown[] = []) => (await prisma.map.create({
  data: { campaignId, name: 'Once', imageUrl: '', baseLayerUrl: '', width: 10, height: 10, gridSize: 50, tokens: toJson(tokens), annotations: [] },
})).id;
const stored = async (id = mapId) => readTokens((await prisma.map.findUniqueOrThrow({ where: { id }, select: { tokens: true } })).tokens);
const add = (body: Record<string, unknown> = {}, id = mapId) =>
  gm.post(`/api/campaigns/${campaignId}/maps/${id}/tokens`).send({ name: 'Marsh Warden', position: { x: 5, y: 5 }, autoPlace: true, ...body });

beforeAll(async () => {
  const user = await createTestUser({ email: `once-gm-${Date.now()}@test.cozyvtt.local` });
  gmId = user.id;
  campaignId = (await createTestCampaign(gmId, { name: 'Added once' })).id;
  await prisma.campaignMembership.create({ data: { userId: gmId, campaignId, role: 'GM', characterIds: [] } });
  gm = request.agent(app);
  expect((await gm.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
});
beforeEach(async () => { mapId = await newMap(); });
afterEach(() => backgroundWork.finished());
afterAll(async () => {
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId]);
  await prisma.$disconnect();
});

it('an add sent again is answered with the token the first made', async () => {
  const clientId = randomUUID();
  const first = await add({ clientId });
  const again = await add({ clientId, position: { x: 2, y: 2 } });

  expect([first.status, again.status]).toEqual([201, 201]);
  expect(again.body.token).toEqual(first.body.token);
  expect(again.body.map.tokens).toEqual([first.body.token]);
  expect(await stored()).toEqual([first.body.token]);
});

it('an add given up on while it waited for the map is made once, though it is sent again', async () => {
  const clientId = randomUUID();
  let letGo = () => { /* set below */ };
  const held = new Promise<void>((resolve) => { letGo = resolve; });
  let turn: Promise<void> = held;
  await new Promise<void>((begun) => { turn = withMapsLocked([mapId], () => { begun(); return held; }); });
  const waits = async (many: number) => { while (writersWaitingFor(mapId) < many) await new Promise((resolve) => { setTimeout(resolve, 10); }); };

  const first = add({ clientId });
  const gone = first.then(() => null, () => null);
  await waits(1);
  first.abort();
  const again = Promise.resolve(add({ clientId }));
  await waits(2);
  letGo();
  await turn;

  expect((await again).status).toBe(201);
  expect(await stored()).toHaveLength(1);
  await Promise.race([gone, new Promise((resolve) => { setTimeout(resolve, 50); })]);
});

it('is answered with the token as it is by then, on a full map too', async () => {
  const others = Array.from({ length: MAP_LIMITS.maxTokens - 1 }, () => ({ id: randomUUID(), name: 'Reed', imageUrl: '', position: { x: 0, y: 0 }, size: { width: 1, height: 1 }, layer: 'token', visible: true }));
  mapId = await newMap(others);
  const clientId = randomUUID();
  const { body } = await add({ clientId });
  await gm.put(`/api/campaigns/${campaignId}/maps/${mapId}/tokens/${body.token.id}`).send({ name: 'Marsh Captain' });

  const again = await add({ clientId });
  expect([again.status, again.body.token.id, again.body.token.name]).toEqual([201, body.token.id, 'Marsh Captain']);
  expect((await add()).status).toBe(400);
});

it('adds sent under two names, under none or to another map are each their own', async () => {
  const clientId = randomUUID();
  for (const body of [{ clientId }, { clientId: randomUUID() }, {}, {}]) expect((await add(body)).status).toBe(201);
  expect(new Set((await stored()).map(({ id }) => id)).size).toBe(4);
  const other = await newMap();
  expect((await add({ clientId }, other)).status).toBe(201);
  expect((await stored(other))[0].id).not.toBe((await stored())[0].id);
});

it('an add sent again once its token has gone to another map is a token of its own, and both are kept', async () => {
  const clientId = randomUUID();
  const move = (ids: string[], targetMapId: string) => gm.post(`/api/campaigns/${campaignId}/maps/${mapId}/tokens/move`).send({ tokenIds: ids, targetMapId });
  const other = await newMap();
  const first = (await add({ clientId, name: 'Reed Warden' })).body.token;
  expect((await move([first.id], other)).status).toBe(200);

  const again = await add({ clientId, name: 'Reed Warden' });
  expect(again.status).toBe(201);
  expect(again.body.token.id).not.toBe(first.id);
  expect((await stored()).map(({ id }) => id)).toEqual([again.body.token.id]);

  expect((await move([again.body.token.id], other)).status).toBe(200);
  expect((await stored(other)).map(({ id }) => id)).toEqual([first.id, again.body.token.id]);
});

it('the id is the server’s own, one a token may have, and not what was sent', async () => {
  const clientId = randomUUID();
  const { body } = await add({ clientId });
  expect(body.token.id).not.toBe(clientId);
  expect((await gm.get(`/api/campaigns/${campaignId}/maps/${mapId}`)).body.map.tokens).toHaveLength(1);
  expect((await gm.post(`/api/campaigns/${campaignId}/maps/${mapId}/tokens/move`).send({ tokenIds: [body.token.id], targetMapId: await newMap() })).status).toBe(200);
});

it.each([[''], ['a b'], ['x'.repeat(65)], [7], [null], [{}]])('refuses %j for one, and adds nothing', async (clientId) => {
  const res = await add({ clientId });
  expect([res.status, res.body]).toEqual([400, { error: 'Validation Error', message: 'clientId must be 1 to 64 letters, digits, hyphens or underscores' }]);
  expect(await stored()).toEqual([]);
});
