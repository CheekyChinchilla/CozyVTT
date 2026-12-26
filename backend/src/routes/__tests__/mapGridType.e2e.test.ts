/**
 * How a map is laid out, and the unit and scale of its distances, over the
 * map routes.
 *
 * A map is made and edited with `gridType`, `distanceUnit` and
 * `distancePerCell`, each held to its list or limits: a value outside them
 * is refused and nothing of the request is stored. Left out on create, the
 * map is a square map measured in feet whose scale is `feetPerSquare`, as
 * every map from before the fields is. A program that knows only
 * `feetPerSquare` still sets the whole scale with it, so the two fields
 * never disagree.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import request from 'supertest';
import type { Socket as ClientSocket } from 'socket.io-client';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupCampaigns, cleanupUsers, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { createWsTestServer, waitForEvent, WsTestServer } from '../../__tests__/helpers/websocket-test-server';

jest.setTimeout(30000);

const GRID_TYPE_MESSAGE = 'Grid type must be square, none, hex-rows or hex-columns';
const UNIT_MESSAGE = 'Distance unit must be ft, m, mi or km';
const SCALE_MESSAGE = 'Distance per cell must be a number from 0.1 to 1000';

/** A 1x1 PNG, enough for the importer to decode and store. */
const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const UVTT = Buffer.from(
  JSON.stringify({
    format: 0.3,
    resolution: { map_origin: { x: 0, y: 0 }, map_size: { x: 10, y: 10 }, pixels_per_grid: 140 },
    line_of_sight: [],
    portals: [],
    lights: [],
    image: PNG_BASE64,
  })
);

const app = createTestApp();
let server: WsTestServer;
let gmId: string;
let playerId: string;
let campaignId: string;
let imageUrl: string;
let imported: request.Response;
let gm: ReturnType<typeof request.agent>;
let player: ReturnType<typeof request.agent>;

beforeAll(async () => {
  const stamp = randomUUID().slice(0, 8);
  const gmUser = await createTestUser({ email: `grid-type-gm-${stamp}@test.cozyvtt.local`, displayName: 'GM' });
  const playerUser = await createTestUser({ email: `grid-type-player-${stamp}@test.cozyvtt.local`, displayName: 'Player' });
  gmId = gmUser.id;
  playerId = playerUser.id;
  campaignId = (await createTestCampaign(gmId, { name: `Grid types ${stamp}` })).id;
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
  imported = await gm.post(`/api/campaigns/${campaignId}/maps/import-uvtt`).attach('file', UVTT, 'grid.uvtt');
  expect(imported.status).toBe(201);
  imageUrl = imported.body.map.imageUrl;
  server = await createWsTestServer();
});

afterAll(async () => {
  await server.close();
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: null } });
  await prisma.asset.deleteMany({ where: { uploadedById: gmId } });
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId, playerId]);
  await prisma.$disconnect();
});

const maps = () => `/api/campaigns/${campaignId}/maps`;
const create = (body: Record<string, unknown>) => gm.post(maps()).send({ name: 'Moor', imageUrl, width: 10, height: 10, ...body });
/** A request body as text, for a number JSON.stringify would not write. */
const rawPut = (mapId: string, body: string) => gm.put(`${maps()}/${mapId}`).set('Content-Type', 'application/json').send(body);

async function newMap(over: Record<string, unknown> = {}): Promise<string> {
  const map = await prisma.map.create({
    data: { campaignId, name: 'Fen', imageUrl, baseLayerUrl: imageUrl, width: 10, height: 10, tokens: [], annotations: [], ...over },
  });
  return map.id;
}
const put = (mapId: string, body: Record<string, unknown>) => gm.put(`${maps()}/${mapId}`).send(body);
const stored = (mapId: string) =>
  prisma.map.findUniqueOrThrow({
    where: { id: mapId },
    select: { name: true, gridType: true, distanceUnit: true, distancePerCell: true, feetPerSquare: true },
  });

const NOT_GRID_TYPES = ['hexes', 'Square', ' none', 'hex', 'hex_rows', 'Hex-Columns', 'hex-rows ', '', 1, true, null, ['none'], { type: 'none' }];
const NOT_UNITS = ['feet', 'M', 'ft ', '<b>ft</b>', '', 5, false, null, ['ft'], {}];
const NOT_SCALES = [0, -1.5, 0.09, 1000.01, 1e9, '1.5', '', true, [1.5], {}];

describe('a map made with none of the three', () => {
  it('is a square map in feet, its scale the whole number', async () => {
    const res = await create({});
    expect(res.status).toBe(201);
    expect(res.body.map).toMatchObject({ gridType: 'square', distanceUnit: 'ft', distancePerCell: null, feetPerSquare: 5 });
  });

  it('from a Universal VTT file is the same', () => {
    expect(imported.body.map).toMatchObject({ gridType: 'square', distanceUnit: 'ft', distancePerCell: null, feetPerSquare: 5 });
  });
});

describe('the grid type', () => {
  it.each(['none', 'hex-rows', 'hex-columns'])('is stored as %s on create and on update, and given back with the map', async (gridType) => {
    const made = await create({ gridType });
    expect(made.status).toBe(201);
    expect(made.body.map.gridType).toBe(gridType);
    const mapId: string = made.body.map.id;
    expect((await gm.get(`${maps()}/${mapId}`)).body.map.gridType).toBe(gridType);

    const back = await put(mapId, { gridType: 'square' });
    expect(back.status).toBe(200);
    expect(back.body.map.gridType).toBe('square');
    expect((await stored(mapId)).gridType).toBe('square');

    const again = await put(mapId, { gridType });
    expect(again.status).toBe(200);
    expect(again.body.map.gridType).toBe(gridType);
    expect((await stored(mapId)).gridType).toBe(gridType);
  });

  it.each(NOT_GRID_TYPES)('is refused as %p on create, and no map is made', async (gridType) => {
    const before = await prisma.map.count({ where: { campaignId } });
    const res = await create({ gridType });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Validation Error', message: GRID_TYPE_MESSAGE });
    expect(await prisma.map.count({ where: { campaignId } })).toBe(before);
  });

  it.each(NOT_GRID_TYPES)('is refused as %p on update, and nothing of the request is stored', async (gridType) => {
    const mapId = await newMap();
    const res = await put(mapId, { name: 'Renamed', gridType });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Validation Error', message: GRID_TYPE_MESSAGE });
    expect(await stored(mapId)).toMatchObject({ name: 'Fen', gridType: 'square' });
  });
});

describe('the unit of distance', () => {
  it.each(['ft', 'm', 'mi', 'km'])('is stored as %s on create and on update', async (distanceUnit) => {
    const made = await create({ distanceUnit });
    expect(made.status).toBe(201);
    expect(made.body.map.distanceUnit).toBe(distanceUnit);

    const mapId = await newMap();
    expect((await put(mapId, { distanceUnit })).body.map.distanceUnit).toBe(distanceUnit);
    // A label: no number follows it.
    expect(await stored(mapId)).toMatchObject({ distanceUnit, feetPerSquare: 5, distancePerCell: null });
  });

  it.each(NOT_UNITS)('is refused as %p on create and on update', async (distanceUnit) => {
    const made = await create({ distanceUnit });
    expect(made.status).toBe(400);
    expect(made.body).toEqual({ error: 'Validation Error', message: UNIT_MESSAGE });
    const mapId = await newMap();
    const res = await put(mapId, { distanceUnit });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Validation Error', message: UNIT_MESSAGE });
    expect((await stored(mapId)).distanceUnit).toBe('ft');
  });
});

describe('the decimal scale', () => {
  it.each([
    [1.5, 1.5, 2], [0.4, 0.4, 1], [0.1, 0.1, 1], [2.25, 2.25, 2], [10, 10, 10], [250.5, 250.5, 100], [1000, 1000, 100],
    // Kept to two decimal places.
    [1.234, 1.23, 1], [1.239, 1.24, 1], [0.1049, 0.1, 1], [999.999, 1000, 100],
  ])('sent as %p is stored as %p, with %p beside it for programs that know only the whole number', async (sent, distancePerCell, feetPerSquare) => {
    const made = await create({ distancePerCell: sent });
    expect(made.status).toBe(201);
    expect(made.body.map).toMatchObject({ distancePerCell, feetPerSquare });
    const mapId = await newMap({ feetPerSquare: 30 });
    const res = await put(mapId, { distancePerCell: sent });
    expect(res.status).toBe(200);
    expect(res.body.map).toMatchObject({ distancePerCell, feetPerSquare });
    expect(await stored(mapId)).toMatchObject({ distancePerCell, feetPerSquare });
  });

  it.each(NOT_SCALES)('is refused as %p on create and on update', async (distancePerCell) => {
    const made = await create({ distancePerCell });
    expect(made.status).toBe(400);
    expect(made.body).toEqual({ error: 'Validation Error', message: SCALE_MESSAGE });
    const mapId = await newMap({ feetPerSquare: 10 });
    const res = await put(mapId, { distancePerCell });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Validation Error', message: SCALE_MESSAGE });
    expect(await stored(mapId)).toMatchObject({ distancePerCell: null, feetPerSquare: 10 });
  });

  it.each(['1e999', '-1e999', '"NaN"'])('is refused as the text %s in a hand-written request', async (value) => {
    const mapId = await newMap();
    const res = await rawPut(mapId, `{"distancePerCell":${value}}`);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Validation Error', message: SCALE_MESSAGE });
    expect((await stored(mapId)).distancePerCell).toBeNull();
  });
});

// What a save does with the two scale fields, on a map at 1.5 with 2 beside it.
describe('the two scale fields on an update', () => {
  const at = { distancePerCell: 1.5, feetPerSquare: 2 };
  it.each([
    ['the whole number alone sets the scale and clears the decimal one', { feetPerSquare: 10 }, { feetPerSquare: 10, distancePerCell: null }],
    ['the whole number alone clears the decimal one when it is the number stored', { feetPerSquare: 2 }, { feetPerSquare: 2, distancePerCell: null }],
    ['with both, the decimal one is the scale and the whole one is written from it', { feetPerSquare: 10, distancePerCell: 3.2 }, { feetPerSquare: 3, distancePerCell: 3.2 }],
    ['with both, a whole number that would be refused alone is not read', { feetPerSquare: 1.5, distancePerCell: 1.5 }, { feetPerSquare: 2, distancePerCell: 1.5 }],
    ['null clears the decimal one and leaves the whole one', { distancePerCell: null }, { feetPerSquare: 2, distancePerCell: null }],
    ['null beside a whole number leaves the whole one as the scale', { distancePerCell: null, feetPerSquare: 30 }, { feetPerSquare: 30, distancePerCell: null }],
    ['neither changes nothing', { name: 'Fen', distanceUnit: 'm' }, { feetPerSquare: 2, distancePerCell: 1.5, distanceUnit: 'm' }],
  ])('%s', async (_what, body, after) => {
    const mapId = await newMap(at);
    expect((await put(mapId, body)).status).toBe(200);
    expect(await stored(mapId)).toMatchObject(after);
  });

  it.each([0, 101, 1.5, '5', null])('the whole number alone is refused as %p, as before', async (feetPerSquare) => {
    const mapId = await newMap(at);
    const res = await put(mapId, { feetPerSquare });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Validation Error', message: 'Scale per square must be a whole number from 1 to 100' });
    expect(await stored(mapId)).toMatchObject(at);
  });
});

describe('the two scale fields on create', () => {
  it.each([
    ['the whole number alone is the scale', { feetPerSquare: 10 }, { feetPerSquare: 10, distancePerCell: null }],
    ['an unusable whole number gets the default, as before', { feetPerSquare: 1.5 }, { feetPerSquare: 5, distancePerCell: null }],
    ['with both, the decimal one is the scale', { feetPerSquare: 10, distancePerCell: 1.5 }, { feetPerSquare: 2, distancePerCell: 1.5 }],
    ['null is no decimal scale', { feetPerSquare: 10, distancePerCell: null }, { feetPerSquare: 10, distancePerCell: null }],
  ])('%s', async (_what, body, after) => {
    const res = await create(body);
    expect(res.status).toBe(201);
    expect(res.body.map).toMatchObject(after);
  });
});

// A server taken back to 1.9.0 knows feetPerSquare alone, saves it and leaves
// distancePerCell as it was. Upgraded again, the whole number is the later one.
describe('a whole number changed by a version that knows no other scale', () => {
  /** What 1.9.0 leaves of a map whose Grid Scale is changed there. */
  const savedOn190 = (mapId: string, feetPerSquare: number) => prisma.map.update({ where: { id: mapId }, data: { feetPerSquare } });
  const ten = { feetPerSquare: 10, distancePerCell: null };

  async function wentBack(): Promise<string> {
    const made = await create({ distancePerCell: 5 });
    expect(made.body.map).toMatchObject({ feetPerSquare: 5, distancePerCell: 5 });
    const mapId: string = made.body.map.id;
    await savedOn190(mapId, 10);
    expect(await stored(mapId)).toMatchObject({ feetPerSquare: 10, distancePerCell: 5 });
    return mapId;
  }

  it('is the scale in every answer and event that carries the map', async () => {
    const mapId = await wentBack();
    await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
    for (const agent of [gm, player]) {
      expect((await agent.get(`${maps()}/${mapId}`)).body.map).toMatchObject(ten);
      const listed: { id: string }[] = (await agent.get(maps())).body.maps;
      expect(listed.find((m) => m.id === mapId)).toMatchObject(ten);
      const inCampaign: { id: string }[] = (await agent.get(`/api/campaigns/${campaignId}`)).body.campaign.maps;
      expect(inCampaign.find((m) => m.id === mapId)).toMatchObject(ten);
    }
    const added = await gm.post(`${maps()}/${mapId}/tokens`).send({
      name: 'Ash', position: { x: 1, y: 1 }, size: { width: 1, height: 1 }, type: 'npc',
    });
    expect(added.status).toBe(201);
    expect(added.body.map).toMatchObject(ten);

    const sockets = [
      await server.connectAndAuth(await server.loginAs(gmId), campaignId),
      await server.connectAndAuth(await server.loginAs(playerId), campaignId),
    ];
    try {
      const changed = sockets.map((s) => waitForEvent<{ mapData: Record<string, unknown> }>(s, 'map.changed'));
      sockets[0].emit('map.change', { mapId });
      for (const sent of await Promise.all(changed)) expect(sent.mapData).toMatchObject(ten);
    } finally {
      for (const s of sockets) s.disconnect();
    }
  });

  it('is the scale in what the GM is told of a map they are preparing', async () => {
    const mapId = await wentBack();
    await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: null } });
    const socket = await server.connectAndAuth(await server.loginAs(gmId), campaignId);
    try {
      const told = waitForEvent<Record<string, unknown>>(socket, 'map:settings:updated');
      const res = await gm.put(`${maps()}/${mapId}/lighting`).send({ enabled: true });
      expect(res.status).toBe(200);
      expect(await told).toMatchObject({ mapId, ...ten });
    } finally {
      socket.disconnect();
    }
  });

  it.each([
    ['its name', { name: 'Heath' }, ten],
    ['nothing', {}, ten],
    ['the size of the map', { width: 12 }, ten],
    ['a decimal scale', { distancePerCell: 1.5 }, { feetPerSquare: 2, distancePerCell: 1.5 }],
    ['the decimal scale it had before', { distancePerCell: 5 }, { feetPerSquare: 5, distancePerCell: 5 }],
    ['a whole number', { feetPerSquare: 20 }, { feetPerSquare: 20, distancePerCell: null }],
    ['no decimal scale', { distancePerCell: null }, ten],
  ])('is stored in step by an edit that sends %s', async (_what, body, after) => {
    const mapId = await wentBack();
    const res = await put(mapId, body);
    expect(res.status).toBe(200);
    expect(res.body.map).toMatchObject(after);
    expect(await stored(mapId)).toMatchObject(after);
  });

  it('is no change by itself: putting the two fields in step sends the table nothing', async () => {
    const mapId = await wentBack();
    await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
    const socket = await server.connectAndAuth(await server.loginAs(gmId), campaignId);
    try {
      const heard: string[] = [];
      socket.onAny((event: string) => heard.push(event));
      expect((await put(mapId, { name: 'Moor' })).status).toBe(200);
      const later = waitForEvent<{ mapData: { name: string } }>(socket, 'map.changed');
      expect((await put(mapId, { name: 'Heath' })).status).toBe(200);
      expect((await later).mapData.name).toBe('Heath');
      expect(heard.filter((event) => event === 'map.changed')).toHaveLength(1);
      expect(await stored(mapId)).toMatchObject(ten);
    } finally {
      socket.disconnect();
    }
  });

  it('keeps a decimal scale while the whole number beside it is the one a save writes', async () => {
    const mapId: string = (await create({ distancePerCell: 1.5, distanceUnit: 'm' })).body.map.id;
    await savedOn190(mapId, 2);
    expect((await gm.get(`${maps()}/${mapId}`)).body.map).toMatchObject({ feetPerSquare: 2, distancePerCell: 1.5, distanceUnit: 'm' });
    await savedOn190(mapId, 3);
    expect((await gm.get(`${maps()}/${mapId}`)).body.map).toMatchObject({ feetPerSquare: 3, distancePerCell: null, distanceUnit: 'm' });
  });
});

describe('who is sent the three', () => {
  it('every member who may read the map, on opening it, in the lists and on every edit', async () => {
    const mapId = await newMap();
    await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
    const sockets: ClientSocket[] = [
      await server.connectAndAuth(await server.loginAs(gmId), campaignId),
      await server.connectAndAuth(await server.loginAs(playerId), campaignId),
    ];
    try {
      const edits: [Record<string, unknown>, Record<string, unknown>][] = [
        [{ gridType: 'none' }, { gridType: 'none', distanceUnit: 'ft', distancePerCell: null }],
        [{ distanceUnit: 'm' }, { gridType: 'none', distanceUnit: 'm', distancePerCell: null }],
        [{ distancePerCell: 5 }, { gridType: 'none', distanceUnit: 'm', distancePerCell: 5, feetPerSquare: 5 }],
      ];
      for (const [body, after] of edits) {
        const changed = sockets.map((s) => waitForEvent<{ mapData: Record<string, unknown> }>(s, 'map.changed'));
        expect((await put(mapId, body)).status).toBe(200);
        for (const sent of await Promise.all(changed)) expect(sent.mapData).toMatchObject(after);
      }
      const three = { gridType: 'none', distanceUnit: 'm', distancePerCell: 5 };
      for (const agent of [gm, player]) {
        expect((await agent.get(`${maps()}/${mapId}`)).body.map).toMatchObject(three);
        const listed: { id: string }[] = (await agent.get(maps())).body.maps;
        expect(listed.find((m) => m.id === mapId)).toMatchObject(three);
        const inCampaign: { id: string }[] = (await agent.get(`/api/campaigns/${campaignId}`)).body.campaign.maps;
        expect(inCampaign.find((m) => m.id === mapId)).toMatchObject(three);
      }
    } finally {
      for (const s of sockets) s.disconnect();
    }
  });

  it('and only the GM may change them', async () => {
    const mapId = await newMap();
    await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
    const res = await player.put(`${maps()}/${mapId}`).send({ gridType: 'none' });
    expect(res.status).toBe(403);
    expect((await stored(mapId)).gridType).toBe('square');
  });
});
