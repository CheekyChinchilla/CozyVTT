/**
 * What position a map takes, by how the map is laid out, over the three
 * token routes: a token added, moved, and sent to another map.
 *
 * A square map stores whole squares and refuses a fraction. A map with no
 * grid or one of hexes stores a fraction, to a thousandth of a cell. None
 * stores anything that is not a finite number, and all keep the whole
 * footprint on the map. The map's type is read under its lock, so a change of type
 * landing while a request waits decides what that request may store.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { sessionOf, untilBlockedBy } from '../../__tests__/helpers/lockWaits';
import { readTokens, toJson } from '../../utils/prisma-json';

jest.setTimeout(30000);

const app = createTestApp();
let gmId: string;
let playerId: string;
let campaignId: string;
let gm: ReturnType<typeof request.agent>;
let player: ReturnType<typeof request.agent>;

const FREE = ['none', 'hex-rows', 'hex-columns'] as const;
const TYPES = ['square', ...FREE] as const;
type GridType = (typeof TYPES)[number];
const token = (over: Record<string, unknown> = {}) => ({
  id: randomUUID(), name: 'Heron', imageUrl: '', position: { x: 1, y: 1 }, size: { width: 1, height: 1 },
  layer: 'token', visible: true, controlledBy: null, rotation: 0, conditions: [], metadata: {}, ...over,
});

async function newMap(gridType: GridType, tokens: unknown[] = [], size = { width: 10, height: 10 }): Promise<string> {
  const map = await prisma.map.create({
    data: {
      campaignId, name: `Marsh ${gridType}`, imageUrl: '/api/assets/maps/x', baseLayerUrl: '/api/assets/maps/x',
      ...size, gridSize: 50, gridType, tokens: toJson(tokens), annotations: [],
    },
  });
  return map.id;
}
const storedTokens = async (mapId: string) =>
  readTokens((await prisma.map.findUniqueOrThrow({ where: { id: mapId }, select: { tokens: true } })).tokens);
const tokensOf = (mapId: string) => `/api/campaigns/${campaignId}/maps/${mapId}/tokens`;
/** A position in a request body as text, for a number JSON.stringify would not write. */
const withPosition = (x: string, y: string, rest = '') => `{"position":{"x":${x},"y":${y}}${rest}}`;

beforeAll(async () => {
  const stamp = randomUUID().slice(0, 8);
  const gmUser = await createTestUser({ email: `position-gm-${stamp}@test.cozyvtt.local` });
  const playerUser = await createTestUser({ email: `position-player-${stamp}@test.cozyvtt.local` });
  gmId = gmUser.id;
  playerId = playerUser.id;
  campaignId = (await createTestCampaign(gmId, { name: `Positions ${stamp}` })).id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { status: 'ACTIVE' } });
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gmId, campaignId, role: 'GM', characterIds: [] },
      { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] },
    ],
  });
  gm = request.agent(app);
  expect((await gm.post('/api/auth/login').send({ email: gmUser.email, password: TEST_PASSWORD })).status).toBe(200);
  player = request.agent(app);
  expect((await player.post('/api/auth/login').send({ email: playerUser.email, password: TEST_PASSWORD })).status).toBe(200);
});

afterAll(async () => {
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: null } });
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId, playerId]);
  await prisma.$disconnect();
});

const WHOLE = 'must be a whole number of squares';
const NUMBER = 'must be a number';

type Sent = { x: number; y: number };
const ONE = { width: 1, height: 1 };
const TWO = { width: 2, height: 2 };

const stored: [GridType, string, Sent, typeof ONE, Sent][] = [
  ['square', 'a whole square', { x: 3, y: 4 }, ONE, { x: 3, y: 4 }],
  ['square', 'a footprint past the far edges, brought inside', { x: 9, y: 9 }, TWO, { x: 8, y: 8 }],
  ...FREE.flatMap((type): [GridType, string, Sent, typeof ONE, Sent][] => [
    [type, 'a whole cell', { x: 3, y: 4 }, ONE, { x: 3, y: 4 }],
    [type, 'a fraction, as sent', { x: 3.5, y: 4.25 }, ONE, { x: 3.5, y: 4.25 }],
    [type, 'more than three decimals, to a thousandth', { x: 3.12345, y: 4 }, ONE, { x: 3.123, y: 4 }],
    [type, 'a sum a computer cannot hold exactly', { x: 0.1 + 0.2, y: 1.0005 }, ONE, { x: 0.3, y: 1.001 }],
    [type, 'a footprint past the far edges, brought inside', { x: 8.6, y: 9.99999 }, TWO, { x: 8, y: 8 }],
    [type, 'a footprint as large as the map, at its corner', { x: 0.7, y: 0.2 }, { width: 10, height: 10 }, { x: 0, y: 0 }],
  ]),
];
const refused: [GridType, string, string, string, string][] = [
  ['square', '3.5', '4', 'x', WHOLE],
  ['square', '3', '4.25', 'y', WHOLE],
  ['square', '3.0000001', '4', 'x', WHOLE],
  ...TYPES.flatMap((type): [GridType, string, string, string, string][] => [
    [type, '1e999', '4', 'x', NUMBER],
    [type, '3', '-1e999', 'y', NUMBER],
    [type, '"3"', '4', 'x', NUMBER],
    [type, '"NaN"', '4', 'x', NUMBER],
    [type, 'null', '4', 'x', NUMBER],
    [type, '[3]', '4', 'x', NUMBER],
    [type, '3', 'true', 'y', NUMBER],
  ]),
];

describe('POST /tokens', () => {
  const add = (mapId: string, body: string) => gm.post(tokensOf(mapId)).set('Content-Type', 'application/json').send(body);

  it.each(stored)('a %s map stores %s', async (type, _what, position, size, at) => {
    const mapId = await newMap(type);
    const res = await gm.post(tokensOf(mapId)).send({ name: 'Heron', position, size });
    expect(res.status).toBe(201);
    expect(res.body.token.position).toEqual(at);
    expect((await storedTokens(mapId)).map((t) => t.position)).toEqual([at]);
  });

  it.each(refused)('a %s map refuses %s, %s', async (type, x, y, side, why) => {
    const mapId = await newMap(type);
    const res = await add(mapId, withPosition(x, y, ',"name":"Heron"'));
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Validation Error', message: `Invalid token position (${side}): ${why}` });
    expect(await storedTokens(mapId)).toEqual([]);
  });

  it.each(TYPES)('a %s map refuses a corner off it, however large the number', async (type) => {
    const mapId = await newMap(type);
    for (const [x, y] of [['-1', '0'], ['0', '10'], ['1e300', '0'], ['0', '-1e300']]) {
      const res = await add(mapId, withPosition(x, y, ',"name":"Heron"'));
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: 'Validation Error', message: 'Token position must be within map bounds (0-9, 0-9)' });
    }
    expect(await storedTokens(mapId)).toEqual([]);
  });

  it.each(['square', 'none'] as const)('at the nearest free square stands on a whole square of a %s map', async (type) => {
    const mapId = await newMap(type, type === 'none' ? [token({ position: { x: 3.4, y: 4 } })] : [token({ position: { x: 3, y: 4 } })]);
    const res = await gm.post(tokensOf(mapId)).send({ name: 'Heron', position: { x: 3, y: 4 }, autoPlace: true });
    expect(res.status).toBe(201);
    // On the map with no grid the token there covers part of 3,4 and of 4,4.
    expect(res.body.token.position).toEqual({ x: 3, y: 3 });
    if (type === 'none') {
      const between = await gm.post(tokensOf(mapId)).send({ name: 'Heron', position: { x: 7.4, y: 7.6 }, autoPlace: true });
      expect(between.body.token.position).toEqual({ x: 7, y: 8 });
    }
  });

  /** A hex of each map, as a token one hex wide on it is stored; the one to its right or above it; and the two nearest free ones once it is taken. */
  const HEXES = {
    'hex-rows': { hex: { x: 4, y: 5.459 }, beside: { x: 5, y: 5.459 }, next: [{ x: 3.5, y: 4.593 }, { x: 4.5, y: 4.593 }] },
    'hex-columns': { hex: { x: 3.541, y: 5 }, beside: { x: 3.541, y: 6 }, next: [{ x: 3.541, y: 4 }, { x: 2.675, y: 4.5 }] },
  } as const;

  it.each(['hex-rows', 'hex-columns'] as const)('with autoPlace keeps the place sent on a %s map while it is free', async (type) => {
    const mapId = await newMap(type);
    const { hex, beside, next: [taken] } = HEXES[type];
    const place = (over: Record<string, unknown> = {}) =>
      gm.post(tokensOf(mapId)).send({ name: 'Heron', position: { x: hex.x, y: hex.y + 0.00032 }, autoPlace: true, ...over });
    const first = await place();
    expect(first.status).toBe(201);
    expect(first.body.token).toMatchObject({ name: 'Heron', position: hex });
    const other = await place({ layer: 'spirit' });
    expect(other.body.token).toMatchObject({ name: 'Heron 2', position: hex });
    const next = await place({ position: beside });
    expect(next.body.token.position).toEqual(beside);
    // The first of them again: taken by now, so the nearest free hex.
    const again = await place();
    expect(again.body.token.name).toBe('Heron 4');
    expect(again.body.token.position).toEqual(taken);
    // A footprint past the edge is brought inside before it is asked.
    const large = await place({ position: { x: 9.2, y: 0.4 }, size: TWO });
    expect(large.body.token.position).toEqual({ x: 8, y: 0.4 });
    expect((await storedTokens(mapId)).map((t) => t.position)).toEqual([first, other, next, again, large].map((res) => res.body.token.position));
  });

  it.each(['hex-rows', 'hex-columns'] as const)('with autoPlace gives adds at once a hex each on a %s map', async (type) => {
    const mapId = await newMap(type);
    const { hex, next } = HEXES[type];
    const place = () => gm.post(tokensOf(mapId)).send({ name: 'Heron', position: hex, autoPlace: true });
    const all = await Promise.all([place(), place(), place()]);
    const places = all.map((res) => res.body.token.position);
    expect(places).toHaveLength(3);
    expect(places).toEqual(expect.arrayContaining([hex, ...next]));
    expect(all.map((res) => res.body.token.name).sort()).toEqual(['Heron', 'Heron 2', 'Heron 3']);
  });

  it.each(['hex-rows', 'hex-columns'] as const)('with autoPlace refuses a place off a %s map, or one that is no number', async (type) => {
    const mapId = await newMap(type);
    for (const [x, y] of [['10', '4'], ['-0.001', '4'], ['1e999', '4'], ['"3"', '4'], ['null', '4']]) {
      const res = await add(mapId, withPosition(x, y, ',"name":"Heron","autoPlace":true'));
      expect(res.status).toBe(400);
    }
    expect(await storedTokens(mapId)).toEqual([]);
  });
});

describe('PUT /tokens/:tokenId', () => {
  it.each(stored)('a %s map stores %s', async (type, _what, position, size, at) => {
    const there = token({ size });
    const mapId = await newMap(type, [there]);
    const res = await gm.put(`${tokensOf(mapId)}/${there.id}`).send({ position });
    expect(res.status).toBe(200);
    expect(res.body.token.position).toEqual(at);
    expect((await storedTokens(mapId))[0].position).toEqual(at);
  });

  it.each(refused)('a %s map refuses %s, %s, and the token stays', async (type, x, y, side, why) => {
    const there = token();
    const mapId = await newMap(type, [there]);
    const res = await gm.put(`${tokensOf(mapId)}/${there.id}`).set('Content-Type', 'application/json').send(withPosition(x, y, ',"rotation":90'));
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Validation Error', message: `Invalid token position (${side}): ${why}` });
    expect((await storedTokens(mapId))[0]).toMatchObject({ position: { x: 1, y: 1 }, rotation: 0 });
  });

  it('answers a player the same', async () => {
    const own = token({ controlledBy: playerId });
    const square = await newMap('square', [own]);
    await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: square } });
    const no = await player.put(`${tokensOf(square)}/${own.id}`).send({ position: { x: 3.5, y: 4 } });
    expect([no.status, no.body.message]).toEqual([400, `Invalid token position (x): ${WHOLE}`]);

    const none = await newMap('none', [own]);
    await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: none } });
    const yes = await player.put(`${tokensOf(none)}/${own.id}`).send({ position: { x: 3.5, y: 4 } });
    expect([yes.status, yes.body.token.position]).toEqual([200, { x: 3.5, y: 4 }]);
  });

  it('keeps nothing that arrives beside x and y', async () => {
    const there = token();
    const mapId = await newMap('none', [there]);
    await gm.put(`${tokensOf(mapId)}/${there.id}`).send({ position: { x: 3.5, y: 4, z: 9, gridType: 'none' }, gridType: 'none' });
    expect((await storedTokens(mapId))[0].position).toEqual({ x: 3.5, y: 4 });
  });

  it('takes no word of the map\'s type from the request', async () => {
    const there = token();
    const mapId = await newMap('square', [there]);
    const res = await gm.put(`${tokensOf(mapId)}/${there.id}`).send({ position: { x: 3.5, y: 4 }, gridType: 'none' });
    expect([res.status, res.body.message]).toEqual([400, `Invalid token position (x): ${WHOLE}`]);
  });

  // The request has read the map and waits for its lock, which this test
  // holds, while the map's type changes.
  it.each([
    ['square', 'none', 400, { x: 1, y: 1 }],
    ['square', 'hex-rows', 400, { x: 1, y: 1 }],
    ['none', 'square', 200, { x: 3.5, y: 4 }],
    ['hex-columns', 'square', 200, { x: 3.5, y: 4 }],
  ] as const)('is judged by the type the map has under its lock: %s by then', async (then, before, status, at) => {
    const there = token();
    const mapId = await newMap(before, [there]);
    const { answer } = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${mapId}))`;
      const waiting = gm.put(`${tokensOf(mapId)}/${there.id}`).send({ position: { x: 3.5, y: 4 } }).then((res) => res);
      await untilBlockedBy(prisma, await sessionOf(tx), 'The move');
      await tx.map.update({ where: { id: mapId }, data: { gridType: then } });
      return { answer: waiting };
    }, { timeout: 15_000 });
    expect((await answer).status).toBe(status);
    expect((await storedTokens(mapId))[0].position).toEqual(at);
  });
});

/**
 * Send `write` while the lock of the map `mapId`, one with no grid, is held;
 * once it waits, having read the map, make the map one of squares and let it
 * go on. Resolves with its answer.
 */
async function whileMapBecomesSquare<T>(mapId: string, write: () => Promise<T>): Promise<T> {
  const { answer } = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${mapId}))`;
    const waiting = write();
    await untilBlockedBy(prisma, await sessionOf(tx), 'The request');
    await tx.map.update({ where: { id: mapId }, data: { gridType: 'square' } });
    return { answer: waiting };
  }, { timeout: 15_000 });
  return answer;
}

describe('a map that becomes one of squares while a request waits for its lock', () => {
  it('refuses a token added at a fraction, and stores none', async () => {
    const mapId = await newMap('none');
    const res = await whileMapBecomesSquare(mapId, () => gm.post(tokensOf(mapId)).send({ name: 'Heron', position: { x: 3.5, y: 4 } }).then((r) => r));
    expect([res.status, res.body.message]).toEqual([400, `Invalid token position (x): ${WHOLE}`]);
    expect(await storedTokens(mapId)).toEqual([]);
  });

  it('refuses one to be put at the nearest free square to a fraction', async () => {
    const mapId = await newMap('none');
    const res = await whileMapBecomesSquare(mapId, () => gm.post(tokensOf(mapId)).send({ name: 'Heron', position: { x: 3, y: 4.25 }, autoPlace: true }).then((r) => r));
    expect([res.status, res.body.message]).toEqual([400, `Invalid token position (y): ${WHOLE}`]);
    expect(await storedTokens(mapId)).toEqual([]);
  });

  it('takes one added on a whole square', async () => {
    const mapId = await newMap('none');
    const res = await whileMapBecomesSquare(mapId, () => gm.post(tokensOf(mapId)).send({ name: 'Heron', position: { x: 3, y: 4 } }).then((r) => r));
    expect([res.status, res.body.token.position]).toEqual([201, { x: 3, y: 4 }]);
  });

  it.each(['the target', 'the source'])('gives tokens sent from another map whole squares when it is %s, and only then', async (which) => {
    const moving = [token({ position: { x: 3.5, y: 4.25 } }), token({ position: { x: 7.4, y: 8.6 }, size: TWO })];
    const source = await newMap('none', moving);
    const target = await newMap('none', [], { width: 8, height: 8 });
    const changing = which === 'the target' ? target : source;
    const at = which === 'the target' ? [{ x: 4, y: 4 }, { x: 6, y: 6 }] : [{ x: 3.5, y: 4.25 }, { x: 6, y: 6 }];
    const res = await whileMapBecomesSquare(changing, () =>
      gm.post(`${tokensOf(source)}/move`).send({ tokenIds: moving.map((t) => t.id), targetMapId: target }).then((r) => r));
    expect(res.status).toBe(200);
    expect(res.body.moved.map((t: { position: Sent }) => t.position)).toEqual(at);
    expect((await storedTokens(target)).map((t) => t.position)).toEqual(at);
    expect(await storedTokens(source)).toEqual([]);
  });
});

describe('POST /tokens/move', () => {
  it.each([
    ['none', 'square', 'to the nearest whole square', { x: 3.5, y: 4.25 }, ONE, { x: 4, y: 4 }],
    ['none', 'square', 'to a whole square inside', { x: 8.7, y: 9 }, ONE, { x: 5, y: 5 }],
    ['none', 'none', 'as it stands', { x: 3.5, y: 4.257 }, ONE, { x: 3.5, y: 4.257 }],
    ['hex-rows', 'square', 'to the nearest whole square', { x: 3.5, y: 4.25 }, ONE, { x: 4, y: 4 }],
    ['hex-columns', 'hex-rows', 'as it stands', { x: 3.366, y: 4.257 }, ONE, { x: 3.366, y: 4.257 }],
    ['square', 'hex-columns', 'as it stands', { x: 3, y: 4 }, ONE, { x: 3, y: 4 }],
    ['none', 'none', 'inside the smaller map', { x: 4.6, y: 0.2 }, TWO, { x: 4, y: 0.2 }],
    ['square', 'none', 'as it stands', { x: 3, y: 4 }, ONE, { x: 3, y: 4 }],
    ['square', 'square', 'inside the smaller map', { x: 9, y: 2 }, TWO, { x: 4, y: 2 }],
  ] as const)('from a %s map to a %s one puts a token %s', async (from, to, _what, position, size, at) => {
    const moving = token({ position, size });
    const source = await newMap(from, [moving]);
    const target = await newMap(to, [], { width: 6, height: 6 });
    const res = await gm.post(`${tokensOf(source)}/move`).send({ tokenIds: [moving.id], targetMapId: target });
    expect(res.status).toBe(200);
    expect(res.body.moved[0].position).toEqual(at);
    expect((await storedTokens(target))[0]).toMatchObject({ id: moving.id, position: at });
    expect(await storedTokens(source)).toEqual([]);
  });
});
