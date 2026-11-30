/**
 * A token added with no drop position: Add to Map, a library creature, a
 * token template. The client sends `autoPlace` with the middle of what it
 * shows, and the server settles the square and the name under the map's lock,
 * so two GMs adding at once cannot take the same square or the same number:
 * the nearest square the footprint fits on clear of the other tokens of its
 * layer, and the name numbered when the map already has it ("Goblin 2").
 * A token sent without `autoPlace` stands where it is put, as before.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { readTokens, toJson } from '../../utils/prisma-json';

const app = createTestApp();
let gmId: string;
let playerId: string;
let campaignId: string;
let gm: ReturnType<typeof request.agent>;
let player: ReturnType<typeof request.agent>;

async function newMap(): Promise<string> {
  const map = await prisma.map.create({
    data: {
      campaignId, name: 'Auto place', imageUrl: '/api/assets/maps/x', baseLayerUrl: '/api/assets/maps/x',
      width: 10, height: 10, gridSize: 50, tokens: toJson([]), annotations: [],
    },
  });
  return map.id;
}
const storedTokens = async (mapId: string) =>
  readTokens((await prisma.map.findUniqueOrThrow({ where: { id: mapId }, select: { tokens: true } })).tokens);
const tokens = (mapId: string) => `/api/campaigns/${campaignId}/maps/${mapId}/tokens`;
const add = (mapId: string, body: Record<string, unknown>) =>
  gm.post(tokens(mapId)).send({ name: 'Goblin', position: { x: 5, y: 5 }, autoPlace: true, ...body });
const squareOf = (token: { position: { x: number; y: number } }) => `${token.position.x},${token.position.y}`;

beforeAll(async () => {
  const stamp = Date.now();
  const user = await createTestUser({ email: `autoplace-gm-${stamp}@test.cozyvtt.local` });
  const other = await createTestUser({ email: `autoplace-p-${stamp}@test.cozyvtt.local` });
  gmId = user.id;
  playerId = other.id;
  campaignId = (await createTestCampaign(gmId, { name: `Auto place ${stamp}` })).id;
  await prisma.campaignMembership.create({ data: { userId: gmId, campaignId, role: 'GM', characterIds: [] } });
  await prisma.campaignMembership.create({ data: { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] } });
  gm = request.agent(app);
  player = request.agent(app);
  expect((await gm.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
  expect((await player.post('/api/auth/login').send({ email: other.email, password: TEST_PASSWORD })).status).toBe(200);
});

afterAll(async () => {
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId, playerId]);
  await prisma.$disconnect();
});

describe('POST /tokens with autoPlace', () => {
  it('puts the first token on the square asked for, under its own name', async () => {
    const mapId = await newMap();

    const res = await add(mapId, {});

    expect(res.status).toBe(201);
    expect(res.body.token.position).toEqual({ x: 5, y: 5 });
    expect(res.body.token.name).toBe('Goblin');
  });

  it('puts the next on the nearest free square and numbers a name the map already has', async () => {
    const mapId = await newMap();

    const first = await add(mapId, {});
    const second = await add(mapId, {});
    const third = await add(mapId, {});

    expect([first, second, third].map((r) => r.body.token.name)).toEqual(['Goblin', 'Goblin 2', 'Goblin 3']);
    const squares = [first, second, third].map((r) => squareOf(r.body.token));
    expect(new Set(squares).size).toBe(3);
    for (const { body } of [second, third]) {
      expect(Math.max(Math.abs(body.token.position.x - 5), Math.abs(body.token.position.y - 5))).toBe(1);
    }
    expect((await storedTokens(mapId)).map((t) => t.name)).toEqual(['Goblin', 'Goblin 2', 'Goblin 3']);
  });

  it('leaves a name the map does not have, and keeps different names apart', async () => {
    const mapId = await newMap();
    await add(mapId, {});

    const wolf = await add(mapId, { name: 'Wolf' });

    expect(wolf.body.token.name).toBe('Wolf');
  });

  it('keeps a large footprint off every token it would touch', async () => {
    const mapId = await newMap();
    await add(mapId, {});

    const ogre = await add(mapId, { name: 'Ogre', size: { width: 2, height: 2 } });

    const { x, y } = ogre.body.token.position;
    expect(x < 6 && x + 2 > 5 && y < 6 && y + 2 > 5).toBe(false);
  });

  it('does not let a spirit-layer token block a material one, nor the reverse', async () => {
    const mapId = await newMap();
    await add(mapId, { layer: 'spirit' });

    const material = await add(mapId, { name: 'Wolf' });

    expect(material.body.token.position).toEqual({ x: 5, y: 5 });
  });

  it('gives two adds at once two squares and two names', async () => {
    const mapId = await newMap();

    const [a, b] = await Promise.all([add(mapId, {}), add(mapId, {})]);

    expect(squareOf(a.body.token)).not.toBe(squareOf(b.body.token));
    expect([a.body.token.name, b.body.token.name].sort()).toEqual(['Goblin', 'Goblin 2']);
  });

  it('refuses a start off the map, as any position is', async () => {
    const mapId = await newMap();

    const res = await add(mapId, { position: { x: 10, y: 0 } });

    expect(res.status).toBe(400);
    expect(await storedTokens(mapId)).toEqual([]);
  });

  it('refuses a value that is not true or false', async () => {
    const mapId = await newMap();

    const res = await add(mapId, { autoPlace: 'yes' });

    expect(res.status).toBe(400);
    expect(await storedTokens(mapId)).toEqual([]);
  });

  it('is for the GM, as adding a token is', async () => {
    const mapId = await newMap();

    const res = await player.post(tokens(mapId)).send({ name: 'Goblin', position: { x: 5, y: 5 }, autoPlace: true });

    expect(res.status).toBe(403);
    expect(await storedTokens(mapId)).toEqual([]);
  });
});

describe('POST /tokens without autoPlace', () => {
  it('stands where it is put, under the name it was given', async () => {
    const mapId = await newMap();

    const first = await gm.post(tokens(mapId)).send({ name: 'Goblin', position: { x: 5, y: 5 } });
    const second = await gm.post(tokens(mapId)).send({ name: 'Goblin', position: { x: 5, y: 5 } });

    expect(second.body.token.position).toEqual(first.body.token.position);
    expect(second.body.token.name).toBe('Goblin');
  });
});
