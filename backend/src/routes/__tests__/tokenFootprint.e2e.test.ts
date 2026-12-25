/**
 * A token stands on whole squares, with its whole footprint on the map.
 *
 * The routes checked only that a token's corner square was on the map, and
 * took a fractional square, so a script could store positions the client
 * never produces: a token mostly off the map, or half a square from where
 * other clients draw it. A fraction is now refused, and a footprint that
 * would hang off the far edge is pulled back onto the map, the rule the
 * client applies when it offers a move (clampTokenPosition). Placing a large
 * creature at the centre of a small map lands it on the map.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import request from 'supertest';
import { randomUUID } from 'crypto';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { readTokens, toJson } from '../../utils/prisma-json';

const app = createTestApp();
let gmId: string;
let campaignId: string;
let gm: ReturnType<typeof request.agent>;

const token = (over: Record<string, unknown>) => ({
  id: randomUUID(), name: 'Ogre', imageUrl: '', position: { x: 1, y: 1 }, size: { width: 2, height: 2 },
  layer: 'token', visible: true, controlledBy: null, rotation: 0, conditions: [], metadata: {}, ...over,
});

async function newMap(tokens: unknown[] = [], gridType = 'square'): Promise<string> {
  const map = await prisma.map.create({
    data: {
      campaignId, name: 'Footprint', imageUrl: '/api/assets/maps/x', baseLayerUrl: '/api/assets/maps/x',
      width: 10, height: 10, gridSize: 50, gridType, tokens: toJson(tokens), annotations: [],
    },
  });
  return map.id;
}
const storedTokens = async (mapId: string) =>
  readTokens((await prisma.map.findUniqueOrThrow({ where: { id: mapId }, select: { tokens: true } })).tokens);
const tokens = (mapId: string) => `/api/campaigns/${campaignId}/maps/${mapId}/tokens`;

beforeAll(async () => {
  const stamp = Date.now();
  const user = await createTestUser({ email: `footprint-${stamp}@test.cozyvtt.local` });
  gmId = user.id;
  campaignId = (await createTestCampaign(gmId, { name: `Footprint ${stamp}` })).id;
  await prisma.campaignMembership.create({ data: { userId: gmId, campaignId, role: 'GM', characterIds: [] } });
  gm = request.agent(app);
  expect((await gm.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
});

afterAll(async () => {
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId]);
  await prisma.$disconnect();
});

describe('POST /tokens', () => {
  it('refuses a position between squares', async () => {
    const mapId = await newMap();

    const res = await gm.post(tokens(mapId)).send({ name: 'Ogre', position: { x: 5.5, y: 3 } });

    expect(res.status).toBe(400);
    expect(await storedTokens(mapId)).toEqual([]);
  });

  it('pulls a footprint that would hang off the far edge back onto the map', async () => {
    const mapId = await newMap();

    const res = await gm.post(tokens(mapId)).send({ name: 'Giant', position: { x: 8, y: 9 }, size: { width: 4, height: 4 } });

    expect(res.status).toBe(201);
    expect(res.body.token.position).toEqual({ x: 6, y: 6 });
    expect((await storedTokens(mapId))[0].position).toEqual({ x: 6, y: 6 });
  });

  it('puts a token larger than the map at its corner', async () => {
    const mapId = await newMap();

    const res = await gm.post(tokens(mapId)).send({ name: 'Colossus', position: { x: 5, y: 5 }, size: { width: 10, height: 10 } });

    expect(res.body.token.position).toEqual({ x: 0, y: 0 });
  });

  it('still refuses a corner off the map', async () => {
    const mapId = await newMap();

    expect((await gm.post(tokens(mapId)).send({ name: 'Ogre', position: { x: 10, y: 0 } })).status).toBe(400);
  });
});

describe('PUT /tokens/:tokenId', () => {
  it('refuses a position between squares, and leaves the token where it was', async () => {
    const ogre = token({});
    const mapId = await newMap([ogre]);

    const res = await gm.put(`${tokens(mapId)}/${ogre.id}`).send({ position: { x: 2.5, y: 1 } });

    expect(res.status).toBe(400);
    expect((await storedTokens(mapId))[0].position).toEqual({ x: 1, y: 1 });
  });

  it('pulls a move that would hang off the edge back onto the map, by the token\'s size', async () => {
    const ogre = token({});
    const mapId = await newMap([ogre]);

    const res = await gm.put(`${tokens(mapId)}/${ogre.id}`).send({ position: { x: 9, y: 0 } });

    expect(res.status).toBe(200);
    expect((await storedTokens(mapId))[0].position).toEqual({ x: 8, y: 0 });
  });

  it('uses the new size when the same request changes it', async () => {
    const ogre = token({});
    const mapId = await newMap([ogre]);

    await gm.put(`${tokens(mapId)}/${ogre.id}`).send({ position: { x: 8, y: 8 }, size: { width: 3, height: 3 } });

    expect((await storedTokens(mapId))[0].position).toEqual({ x: 7, y: 7 });
  });

  // A `size` with no `position`: the token stays where it is unless it no longer fits there.
  it.each([
    ['square', { x: 9, y: 3 }, { width: 3, height: 3 }, { x: 7, y: 3 }],
    ['square', { x: 9, y: 9 }, { width: 2, height: 4 }, { x: 8, y: 6 }],
    ['square', { x: 4, y: 5 }, { width: 3, height: 3 }, { x: 4, y: 5 }],
    ['square', { x: 4, y: 5 }, { width: 1, height: 1 }, { x: 4, y: 5 }],
    // Left on a fraction by a version that reads every map as one of squares:
    // any size sent puts it on a whole one.
    ['square', { x: 4.5, y: 5.25 }, { width: 1, height: 1 }, { x: 5, y: 5 }],
    ['square', { x: 8.6, y: 3.4 }, { width: 3, height: 3 }, { x: 7, y: 3 }],
    ['none', { x: 7.25, y: 3.125 }, { width: 3, height: 3 }, { x: 7, y: 3.125 }],
    ['none', { x: 4.5, y: 5.25 }, { width: 3, height: 3 }, { x: 4.5, y: 5.25 }],
  ])('on a %s map, a token at %j made the size %j stands at %j', async (gridType, position, size, at) => {
    const ogre = token({ position, size: { width: 1, height: 1 } });
    const beside = token({ position: { x: 9, y: 9 } });
    const mapId = await newMap([ogre, beside], gridType);

    const res = await gm.put(`${tokens(mapId)}/${ogre.id}`).send({ size });

    expect(res.status).toBe(200);
    expect(res.body.token).toMatchObject({ position: at, size });
    expect(await storedTokens(mapId)).toEqual([{ ...ogre, position: at, size }, beside]);
  });

  // Nobody has said where it stands, so a new size is no word on it either.
  it.each([
    ['square', { x: '9', y: 9 }], ['square', { x: null, y: null }], ['none', { y: 9.5 }], ['none', {}],
  ])('on a %s map, a token whose stored position is %j takes the size and keeps the position as stored', async (gridType, position) => {
    const ogre = { ...token({}), position };
    const mapId = await newMap([ogre], gridType);

    const res = await gm.put(`${tokens(mapId)}/${ogre.id}`).send({ size: { width: 3, height: 3 } });

    expect(res.status).toBe(200);
    expect(await storedTokens(mapId)).toEqual([{ ...ogre, size: { width: 3, height: 3 } }]);
    // A position sent puts it down, by the size it has now.
    expect((await gm.put(`${tokens(mapId)}/${ogre.id}`).send({ position: { x: 9, y: 9 } })).body.token.position).toEqual({ x: 7, y: 7 });
  });

  it('leaves where a token stands alone when its size is not sent', async () => {
    const ogre = token({ position: { x: 9, y: 9 } });
    const mapId = await newMap([ogre]);

    expect((await gm.put(`${tokens(mapId)}/${ogre.id}`).send({ name: 'Ogre chief' })).status).toBe(200);

    expect((await storedTokens(mapId))[0].position).toEqual({ x: 9, y: 9 });
  });
});
