/**
 * A token added beside something, as a copy of one is (Duplicate). The client
 * sends the place it worked out and `keepClear`, and the server keeps that
 * place unless another token of the layer is in its way there, under the
 * map's lock, so two tabs copying at once cannot put two tokens on one place.
 * The name stays as it was sent.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { GRID_TYPES, type GridType } from '../../utils/rules/mapGrid';
import { readTokens, toJson } from '../../utils/prisma-json';

const app = createTestApp();
let gmId: string;
let playerId: string;
let campaignId: string;
let gm: ReturnType<typeof request.agent>;
let player: ReturnType<typeof request.agent>;

type Point = { x: number; y: number };
const TWO = { width: 2, height: 2 };

/** A place of a map ten by ten a page would send for a copy, two and one cells wide, and the nearest to that of one cell. */
const BESIDE: Record<GridType, { two: Point; one: Point; next: Point }> = {
  square: { two: { x: 5, y: 4 }, one: { x: 5, y: 5 }, next: { x: 6, y: 5 } },
  none: { two: { x: 5.337, y: 4.5 }, one: { x: 4.4, y: 5.25 }, next: { x: 5.4, y: 5.25 } },
  'hex-rows': { two: { x: 4, y: 4.67 }, one: { x: 4, y: 5.459 }, next: { x: 3.5, y: 4.593 } },
  'hex-columns': { two: { x: 4.196, y: 4 }, one: { x: 3.541, y: 5 }, next: { x: 3.541, y: 4 } },
};

async function newMap(gridType: GridType, width = 10, height = width): Promise<string> {
  const map = await prisma.map.create({
    data: {
      campaignId, name: 'Keep clear', imageUrl: '/api/assets/maps/x', baseLayerUrl: '/api/assets/maps/x',
      width, height, gridSize: 50, gridType, tokens: toJson([]), annotations: [],
    },
  });
  return map.id;
}
const storedTokens = async (mapId: string) =>
  readTokens((await prisma.map.findUniqueOrThrow({ where: { id: mapId }, select: { tokens: true } })).tokens);
const tokens = (mapId: string) => `/api/campaigns/${campaignId}/maps/${mapId}/tokens`;
const copy = (mapId: string, position: Point, over: Record<string, unknown> = {}) =>
  gm.post(tokens(mapId)).send({ name: 'Goblin', position, keepClear: true, ...over });

beforeAll(async () => {
  const stamp = Date.now();
  const user = await createTestUser({ email: `keepclear-gm-${stamp}@test.cozyvtt.local` });
  const other = await createTestUser({ email: `keepclear-p-${stamp}@test.cozyvtt.local` });
  gmId = user.id;
  playerId = other.id;
  campaignId = (await createTestCampaign(gmId, { name: `Keep clear ${stamp}` })).id;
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

describe.each(GRID_TYPES)('POST /tokens with keepClear on a map of the type %s', (gridType) => {
  const { one, two, next } = BESIDE[gridType];

  it('keeps the place sent, to the digit, while it is clear', async () => {
    const mapId = await newMap(gridType);

    const res = await copy(mapId, two, { size: TWO });

    expect(res.status).toBe(201);
    expect(res.body.token).toMatchObject({ name: 'Goblin', position: two });
    expect(res.body.token).not.toHaveProperty('keepClear');
  });

  it('gives two copies sent at once a place each, under the name both have', async () => {
    const mapId = await newMap(gridType);

    const both = await Promise.all([copy(mapId, one), copy(mapId, one)]);

    expect(both.map(({ body }) => body.token.name)).toEqual(['Goblin', 'Goblin']);
    const places = both.map(({ body }): Point => body.token.position);
    expect(places).toContainEqual(one);
    expect(places).toContainEqual(next);
    expect((await storedTokens(mapId)).map(({ position }) => position)).toEqual(expect.arrayContaining([one, next]));
  });

  it('is not moved by a token of the other plane', async () => {
    const mapId = await newMap(gridType);
    await copy(mapId, one, { layer: 'spirit' });

    expect((await copy(mapId, one)).body.token.position).toEqual(one);
  });

  it('puts a copy where it was sent on a map with no room for it', async () => {
    const mapId = await newMap(gridType, 1);
    const first = await copy(mapId, { x: 0, y: 0 });

    const second = await copy(mapId, first.body.token.position);

    expect(second.status).toBe(201);
    expect(second.body.token.position).toEqual(first.body.token.position);
  });
});

describe('POST /tokens with keepClear', () => {
  // Such a token has its corner on the map's, and may still go along the other side.
  it.each<[GridType, number[]]>([
    ['square', [0, 3, 6]],
    ['none', [0, 3, 6]],
    ['hex-rows', [0, 3, 6]],
    ['hex-columns', [0, 3.407]],
  ])('gives copies of a token higher than the map a place each, while there is one, on a map of the type %s', async (gridType, across) => {
    const mapId = await newMap(gridType, 9, 2);
    for (let i = 0; i < across.length; i++) expect((await copy(mapId, { x: 0, y: 0 }, { size: { width: 3, height: 3 } })).status).toBe(201);

    expect((await storedTokens(mapId)).map(({ position }) => position)).toEqual(across.map((x) => ({ x, y: 0 })));
  });

  // The page puts tokens that near to each other with no grid (footprintsOverlap).
  it('keeps a place that shares a tenth of a square with another where there is no grid', async () => {
    const mapId = await newMap('none');
    await copy(mapId, { x: 4, y: 5.25 });

    expect((await copy(mapId, { x: 4.9, y: 5.25 })).body.token.position).toEqual({ x: 4.9, y: 5.25 });
    expect((await copy(mapId, { x: 3.101, y: 5.25 })).body.token.position).not.toEqual({ x: 3.101, y: 5.25 });
  });

  it('refuses a value that is not true or false, and adds nothing', async () => {
    const mapId = await newMap('square');

    for (const keepClear of ['yes', 1, null, {}, [true]]) {
      const res = await copy(mapId, { x: 5, y: 5 }, { keepClear });
      expect(res.status).toBe(400);
      expect(res.body.message).toBe('Token keepClear must be true or false');
    }
    expect(await storedTokens(mapId)).toEqual([]);
  });

  it('refuses a place off the map, as any position is', async () => {
    const mapId = await newMap('hex-rows');

    expect((await copy(mapId, { x: 10, y: 0 })).status).toBe(400);
    expect(await storedTokens(mapId)).toEqual([]);
  });

  it('numbers the name where autoPlace is sent too, which says where the token goes', async () => {
    const mapId = await newMap('none');
    await copy(mapId, { x: 5, y: 5 });

    const res = await copy(mapId, { x: 5.2, y: 5.2 }, { autoPlace: true });

    expect(res.body.token.name).toBe('Goblin 2');
    expect(Number.isInteger(res.body.token.position.x) && Number.isInteger(res.body.token.position.y)).toBe(true);
  });

  it('stands where it is put when it is false', async () => {
    const mapId = await newMap('square');
    await copy(mapId, { x: 5, y: 5 });

    expect((await copy(mapId, { x: 5, y: 5 }, { keepClear: false })).body.token.position).toEqual({ x: 5, y: 5 });
  });

  it('is for the GM, as adding a token is', async () => {
    const mapId = await newMap('square');

    const res = await player.post(tokens(mapId)).send({ name: 'Goblin', position: { x: 5, y: 5 }, keepClear: true });

    expect(res.status).toBe(403);
    expect(await storedTokens(mapId)).toEqual([]);
  });
});
