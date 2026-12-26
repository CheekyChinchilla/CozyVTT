/**
 * How a map's picture lies under its grid, over the map routes.
 *
 * A map is made and edited with `imageCellSize`, `imageOffsetX` and
 * `imageOffsetY`. A value outside their limits, or an offset the cell size
 * does not allow, is refused and nothing of the request is stored. Left out,
 * the picture is stretched across the map, as on every map from before the
 * fields. An offset is compared with the cell size the write leaves, under
 * the map's lock. What moves with the picture is mapPictureMoves.e2e.test.ts.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import request from 'supertest';
import type { Socket as ClientSocket } from 'socket.io-client';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupCampaigns, cleanupUsers, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { createWsTestServer, waitForEvent, WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { withMapsLocked, writersWaitingFor } from '../../utils/mapTokens';

jest.setTimeout(30000);

const CELL_MESSAGE = 'Image cell size must be a number from 4 to 2000 pixels';
const X_MESSAGE = 'Image offset (x) must be a number from 0 to less than the image cell size';
const Y_MESSAGE = 'Image offset (y) must be a number from 0 to less than the image cell size';
const NO_CELL_MESSAGE = 'An image offset needs an image cell size';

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
let spectatorId: string;
let otherGmId: string;
let campaignId: string;
let otherCampaignId: string;
let imageUrl: string;
let gm: ReturnType<typeof request.agent>;
let player: ReturnType<typeof request.agent>;
let spectator: ReturnType<typeof request.agent>;
let otherGm: ReturnType<typeof request.agent>;

beforeAll(async () => {
  const stamp = randomUUID().slice(0, 8);
  const gmUser = await createTestUser({ email: `placement-gm-${stamp}@test.cozyvtt.local`, displayName: 'GM' });
  const playerUser = await createTestUser({ email: `placement-player-${stamp}@test.cozyvtt.local`, displayName: 'Player' });
  const spectatorUser = await createTestUser({ email: `placement-spectator-${stamp}@test.cozyvtt.local`, displayName: 'Spectator' });
  const otherGmUser = await createTestUser({ email: `placement-other-gm-${stamp}@test.cozyvtt.local`, displayName: 'Other GM' });
  gmId = gmUser.id;
  playerId = playerUser.id;
  spectatorId = spectatorUser.id;
  otherGmId = otherGmUser.id;
  campaignId = (await createTestCampaign(gmId, { name: `Placement ${stamp}` })).id;
  otherCampaignId = (await createTestCampaign(otherGmId, { name: `Placement elsewhere ${stamp}` })).id;
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gmId, campaignId, role: 'GM', characterIds: [] },
      { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] },
      { userId: spectatorId, campaignId, role: 'SPECTATOR', characterIds: [] },
      { userId: otherGmId, campaignId: otherCampaignId, role: 'GM', characterIds: [] },
    ],
  });
  const signedIn = async (user: { email: string }) => {
    const agent = request.agent(app);
    expect((await agent.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
    return agent;
  };
  gm = await signedIn(gmUser);
  player = await signedIn(playerUser);
  spectator = await signedIn(spectatorUser);
  otherGm = await signedIn(otherGmUser);
  const imported = await importUvtt();
  expect(imported.status).toBe(201);
  imageUrl = imported.body.map.imageUrl;
  server = await createWsTestServer();
});

afterAll(async () => {
  await server.close();
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: null } });
  await prisma.asset.deleteMany({ where: { uploadedById: gmId } });
  await cleanupCampaigns([campaignId, otherCampaignId]);
  await cleanupUsers([gmId, playerId, spectatorId, otherGmId]);
  await prisma.$disconnect();
});

type Placement = { imageCellSize: number | null; imageOffsetX: number; imageOffsetY: number };
const placed = (imageCellSize: number | null, imageOffsetX = 0, imageOffsetY = 0): Placement => ({ imageCellSize, imageOffsetX, imageOffsetY });
const STRETCHED = placed(null);

const maps = () => `/api/campaigns/${campaignId}/maps`;
const importUvtt = (fields: Record<string, string> = {}) => {
  const sending = gm.post(`${maps()}/import-uvtt`);
  for (const [name, value] of Object.entries(fields)) void sending.field(name, value);
  return sending.attach('file', UVTT, 'grid.uvtt');
};
const create = (body: Record<string, unknown>) => gm.post(maps()).send({ name: 'Moor', imageUrl, width: 10, height: 10, ...body });
const put = (mapId: string, body: Record<string, unknown>) => gm.put(`${maps()}/${mapId}`).send(body);
/** A request body as text, for a number JSON.stringify would not write. */
const raw = (sending: request.Test, body: string) => sending.set('Content-Type', 'application/json').send(body);

async function newMap(over: Record<string, unknown> = {}): Promise<string> {
  const map = await prisma.map.create({
    data: { campaignId, name: 'Fen', imageUrl, baseLayerUrl: imageUrl, width: 10, height: 10, tokens: [], annotations: [], ...over },
  });
  return map.id;
}
const stored = (mapId: string): Promise<Placement> =>
  prisma.map.findUniqueOrThrow({ where: { id: mapId }, select: { imageCellSize: true, imageOffsetX: true, imageOffsetY: true } });
const nameOf = async (mapId: string) => (await prisma.map.findUniqueOrThrow({ where: { id: mapId }, select: { name: true } })).name;

const refusedWith = (res: request.Response, message: string) => {
  expect(res.status).toBe(400);
  expect(res.body).toEqual({ error: 'Validation Error', message });
};

const NOT_CELL_SIZES: unknown[] = [3.99, 0, -70, 2000.01, 1e9, 1e308, '70', '', 'NaN', true, false, [70], {}, { valueOf: 70 }];
const NOT_OFFSETS: unknown[] = [-0.01, -26, 70, 70.4, 1e9, 1e308, '26', '', 'NaN', null, true, false, [26], {}];

describe('a map made with none of the three', () => {
  it('has its picture stretched across it', async () => {
    const res = await create({});
    expect(res.status).toBe(201);
    expect(res.body.map).toMatchObject(STRETCHED);
    expect(await stored(res.body.map.id)).toEqual(STRETCHED);
  });

  it('from a Universal VTT file is the same, whatever the form sends beside the file', async () => {
    const res = await importUvtt({ imageCellSize: '70', imageOffsetX: '26', imageOffsetY: '1' });
    expect(res.status).toBe(201);
    expect(res.body.map).toMatchObject(STRETCHED);
    expect(await stored(res.body.map.id)).toEqual(STRETCHED);
  });
});

// What a request that is taken stores, on a new map and on a stretched one.
const TAKEN: [string, Record<string, unknown>, Placement][] = [
  ['a cell size alone', { imageCellSize: 70.4 }, placed(70.4)],
  ['a cell size and one offset', { imageCellSize: 70.4, imageOffsetX: 26 }, placed(70.4, 26)],
  ['all three', { imageCellSize: 112, imageOffsetX: 26, imageOffsetY: 111.99 }, placed(112, 26, 111.99)],
  ['the smallest cell size', { imageCellSize: 4 }, placed(4)],
  ['the largest cell size', { imageCellSize: 2000, imageOffsetY: 1999.99 }, placed(2000, 0, 1999.99)],
  ['more than two decimal places', { imageCellSize: 70.456, imageOffsetX: 26.004, imageOffsetY: 1.239 }, placed(70.46, 26, 1.24)],
  ['a cell size of null', { imageCellSize: null }, STRETCHED],
  ['a cell size of null with offsets of 0, as a stretched map is sent', { ...STRETCHED }, STRETCHED],
  ['offsets of 0 alone', { imageOffsetX: 0, imageOffsetY: 0 }, STRETCHED],
  ['an offset alone that rounds to 0', { imageOffsetX: 0.004 }, STRETCHED],
];

// What a request that is refused answers, on a new map and on a stretched one.
const REFUSED: [string, Record<string, unknown>, string][] = [
  ['an offset with no cell size', { imageOffsetX: 26 }, NO_CELL_MESSAGE],
  ['the other offset with no cell size', { imageOffsetY: 0.01 }, NO_CELL_MESSAGE],
  ['an offset beside a cell size of null', { imageCellSize: null, imageOffsetX: 26 }, NO_CELL_MESSAGE],
  ['an offset of the whole cell size', { imageCellSize: 70, imageOffsetX: 70 }, X_MESSAGE],
  ['an offset past the cell size', { imageCellSize: 70, imageOffsetY: 71 }, Y_MESSAGE],
  ['an offset that rounds to the cell size', { imageCellSize: 70, imageOffsetX: 69.996 }, X_MESSAGE],
  ['an offset under a cell size that rounds down to it', { imageCellSize: 70.004, imageOffsetY: 70.001 }, Y_MESSAGE],
  ['a bad cell size before a bad offset', { imageCellSize: 3, imageOffsetX: -1 }, CELL_MESSAGE],
];

describe('the three on create', () => {
  it.each(TAKEN)('stores %s', async (_what, body, after) => {
    const res = await create(body);
    expect(res.status).toBe(201);
    expect(res.body.map).toMatchObject(after);
    expect(await stored(res.body.map.id)).toEqual(after);
  });

  it.each([
    ...REFUSED,
    ...NOT_CELL_SIZES.map((value): [string, Record<string, unknown>, string] => [`a cell size of ${JSON.stringify(value)}`, { imageCellSize: value }, CELL_MESSAGE]),
    ...NOT_OFFSETS.map((value): [string, Record<string, unknown>, string] => [`an offset (x) of ${JSON.stringify(value)}`, { imageCellSize: 70, imageOffsetX: value }, X_MESSAGE]),
    ...NOT_OFFSETS.map((value): [string, Record<string, unknown>, string] => [`an offset (y) of ${JSON.stringify(value)}`, { imageCellSize: 70, imageOffsetY: value }, Y_MESSAGE]),
  ])('refuses %s, and makes no map', async (_what, body, message) => {
    const before = await prisma.map.count({ where: { campaignId } });
    refusedWith(await create(body), message);
    expect(await prisma.map.count({ where: { campaignId } })).toBe(before);
  });

  it('takes them on a map with no grid', async () => {
    const res = await create({ gridType: 'none', imageCellSize: 70.4, imageOffsetX: 26 });
    expect(res.status).toBe(201);
    expect(res.body.map).toMatchObject({ gridType: 'none', ...placed(70.4, 26) });
  });
});

describe('the three on an update of a stretched map', () => {
  it.each(TAKEN)('stores %s', async (_what, body, after) => {
    const mapId = await newMap();
    const res = await put(mapId, body);
    expect(res.status).toBe(200);
    expect(res.body.map).toMatchObject(after);
    expect(await stored(mapId)).toEqual(after);
  });

  it.each([
    ...REFUSED,
    ...NOT_CELL_SIZES.map((value): [string, Record<string, unknown>, string] => [`a cell size of ${JSON.stringify(value)}`, { imageCellSize: value }, CELL_MESSAGE]),
    ...NOT_OFFSETS.map((value): [string, Record<string, unknown>, string] => [`an offset (x) of ${JSON.stringify(value)}`, { imageCellSize: 70, imageOffsetX: value }, X_MESSAGE]),
  ])('refuses %s, and stores nothing of the request', async (_what, body, message) => {
    const mapId = await newMap();
    refusedWith(await put(mapId, { name: 'Renamed', ...body }), message);
    expect(await stored(mapId)).toEqual(STRETCHED);
    expect(await nameOf(mapId)).toBe('Fen');
  });

  it.each([
    ['{"imageCellSize":1e999}', CELL_MESSAGE], ['{"imageCellSize":-1e999}', CELL_MESSAGE],
    ['{"imageCellSize":70,"imageOffsetX":1e999}', X_MESSAGE], ['{"imageCellSize":70,"imageOffsetY":-1e999}', Y_MESSAGE],
  ])('refuses the hand-written %s, on create too', async (body, message) => {
    const mapId = await newMap();
    refusedWith(await raw(gm.put(`${maps()}/${mapId}`), body), message);
    expect(await stored(mapId)).toEqual(STRETCHED);
    refusedWith(await raw(gm.post(maps()), body.replace('{', `{"name":"Moor","imageUrl":"${imageUrl}","width":10,"height":10,`)), message);
  });
});

// What a save does with the three on a map lined up at 70.4, from 26 and 10.
describe('the three on an update of a lined-up map', () => {
  const at = placed(70.4, 26, 10);

  it.each([
    ['none of the three changes nothing', { name: 'Heath' }, at],
    ['a cell size alone keeps the offsets', { imageCellSize: 80 }, placed(80, 26, 10)],
    ['a cell size and one offset keep the other', { imageCellSize: 80, imageOffsetX: 5 }, placed(80, 5, 10)],
    ['an offset alone keeps the rest', { imageOffsetY: 70.39 }, placed(70.4, 26, 70.39)],
    ['an offset of 0 alone is stored', { imageOffsetX: 0 }, placed(70.4, 0, 10)],
    ['a cell size of null clears both offsets', { imageCellSize: null }, STRETCHED],
    ['a new picture keeps the three', { imageUrl: 'the same' }, at],
    ['a new width and height keep the three', { width: 12, height: 9 }, at],
    ['a new grid size keeps the three', { gridSize: 70 }, at],
    ['another kind of grid keeps the three', { gridType: 'none' }, at],
  ])('%s', async (_what, body, after) => {
    const mapId = await newMap(at);
    const res = await put(mapId, 'imageUrl' in body ? { imageUrl } : body);
    expect(res.status).toBe(200);
    expect(res.body.map).toMatchObject(after);
    expect(await stored(mapId)).toEqual(after);
  });

  it.each([
    ['a cell size alone no larger than a stored offset', { imageCellSize: 26 }, X_MESSAGE],
    ['a cell size alone smaller than the other stored offset', { imageCellSize: 10, imageOffsetX: 0 }, Y_MESSAGE],
    ['an offset alone that does not fit the stored cell size', { imageOffsetX: 70.4 }, X_MESSAGE],
    ['a cell size of null with an offset', { imageCellSize: null, imageOffsetY: 10 }, NO_CELL_MESSAGE],
    ['an offset of null', { imageOffsetX: null }, X_MESSAGE],
  ])('refuses %s, and stores nothing of the request', async (_what, body, message) => {
    const mapId = await newMap(at);
    refusedWith(await put(mapId, { name: 'Renamed', ...body }), message);
    expect(await stored(mapId)).toEqual(at);
    expect(await nameOf(mapId)).toBe('Fen');
  });

  // Each reads the map before it has the lock: checked there, an offset of
  // 26 would be stored beside the cell size of 20 the other one left.
  it('compares an offset with the cell size the save before it left', async () => {
    const mapId = await newMap(placed(70.4));
    const waiting = async (count: number) => {
      while (writersWaitingFor(mapId) < count) await new Promise((resolve) => { setTimeout(resolve, 10); });
    };
    const answers: Promise<request.Response>[] = [];
    await withMapsLocked([mapId], async () => {
      answers.push(put(mapId, { imageCellSize: 20 }).then((res) => res));
      await waiting(1);
      answers.push(put(mapId, { imageOffsetX: 26 }).then((res) => res));
      await waiting(2);
    });
    const [first, second] = await Promise.all(answers);
    expect(first.status).toBe(200);
    refusedWith(second, X_MESSAGE);
    expect(await stored(mapId)).toEqual(placed(20));
  });
});

// Hexes repeat every √3 cells from line to line, so on that side the first
// whole hex may start further into the picture than a cell.
describe('an offset on a map of hexes', () => {
  const LONG_X = 'Image offset (x) must be a number from 0 to less than 1.732 times the image cell size';
  const LONG_Y = 'Image offset (y) must be a number from 0 to less than 1.732 times the image cell size';
  /** `along` is the side a line of hexes runs, `across` the one from line to line. */
  const layouts = [
    ['hex-rows', { along: 'imageOffsetX', across: 'imageOffsetY', alongMessage: X_MESSAGE, acrossMessage: LONG_Y }],
    ['hex-columns', { along: 'imageOffsetY', across: 'imageOffsetX', alongMessage: Y_MESSAGE, acrossMessage: LONG_X }],
  ] as const;

  it.each(layouts)('is taken up to one repeat of them, on create and on update: %s', async (gridType, { along, across }) => {
    // 121.24 of the 121.2436 the hexes of 70 repeat in.
    const longest = { imageCellSize: 70, [along]: 69.99, [across]: 121.24 };
    const made = await create({ gridType, ...longest });
    expect(made.status).toBe(201);
    expect(await stored(made.body.map.id)).toEqual(longest);

    const mapId = await newMap({ gridType });
    expect((await put(mapId, longest)).status).toBe(200);
    expect(await stored(mapId)).toEqual(longest);
  });

  it.each(layouts)('is refused past it on either side, in the words of that side: %s', async (gridType, { along, across, alongMessage, acrossMessage }) => {
    const mapId = await newMap({ gridType });
    for (const [body, message] of [
      [{ imageCellSize: 70, [along]: 70 }, alongMessage],
      [{ imageCellSize: 70, [across]: 121.25 }, acrossMessage],
      [{ imageCellSize: 70, [across]: 121.246 }, acrossMessage],
      [{ imageCellSize: 70, [across]: -1 }, acrossMessage],
      [{ imageCellSize: 70, [across]: '100' }, acrossMessage],
      [{ imageCellSize: 70, [along]: null }, alongMessage],
    ] as const) {
      refusedWith(await create({ gridType, ...body }), message);
      refusedWith(await put(mapId, { name: 'Renamed', ...body }), message);
      // The type the request gives the map decides, whatever it was.
      refusedWith(await put(await newMap(), { gridType, ...body }), message);
    }
    expect(await stored(mapId)).toEqual(STRETCHED);
    expect(await nameOf(mapId)).toBe('Fen');
  });

  it.each(layouts)('that no map of squares can have is refused when the type alone is changed: %s', async (gridType, { across }) => {
    const at = { ...placed(70), [across]: 105 };
    const mapId = await newMap({ gridType, ...at });
    for (const to of ['square', 'none', gridType === 'hex-rows' ? 'hex-columns' : 'hex-rows']) {
      refusedWith(await put(mapId, { name: 'Renamed', gridType: to }), across === 'imageOffsetX' ? X_MESSAGE : Y_MESSAGE);
    }
    expect(await stored(mapId)).toEqual(at);
    expect(await prisma.map.findUniqueOrThrow({ where: { id: mapId }, select: { name: true, gridType: true } })).toEqual({ name: 'Fen', gridType });

    // The same type sent back changes nothing, and with an offset that fits the new type the change is taken.
    expect((await put(mapId, { gridType })).status).toBe(200);
    expect((await put(mapId, { gridType: 'square', [across]: 35 })).status).toBe(200);
    expect(await stored(mapId)).toEqual({ ...placed(70), [across]: 35 });
  });

  // Each reads the map before it has the lock, where the offset it sends
  // still fits the type.
  it('is compared with the type the save before it left', async () => {
    const mapId = await newMap({ gridType: 'hex-rows', ...placed(70) });
    const waiting = async (count: number) => {
      while (writersWaitingFor(mapId) < count) await new Promise((resolve) => { setTimeout(resolve, 10); });
    };
    const answers: Promise<request.Response>[] = [];
    await withMapsLocked([mapId], async () => {
      answers.push(put(mapId, { gridType: 'square' }).then((res) => res));
      await waiting(1);
      answers.push(put(mapId, { imageOffsetY: 105 }).then((res) => res));
      await waiting(2);
    });
    const [first, second] = await Promise.all(answers);
    expect(first.status).toBe(200);
    refusedWith(second, Y_MESSAGE);
    expect(await stored(mapId)).toEqual(placed(70));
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
      const edits: [Record<string, unknown>, Placement][] = [
        [{ imageCellSize: 70.4 }, placed(70.4)],
        [{ imageOffsetX: 26 }, placed(70.4, 26)],
        [{ imageOffsetY: 10.5 }, placed(70.4, 26, 10.5)],
      ];
      for (const [body, after] of edits) {
        const changed = sockets.map((s) => waitForEvent<{ mapData: Record<string, unknown> }>(s, 'map.changed'));
        expect((await put(mapId, body)).status).toBe(200);
        for (const sent of await Promise.all(changed)) expect(sent.mapData).toMatchObject(after);
      }
      const three = placed(70.4, 26, 10.5);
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

  // The other GM names the map under this campaign, then under the one they
  // are the GM of.
  it.each([
    ['a player', () => player, () => campaignId, 403],
    ['a spectator', () => spectator, () => campaignId, 403],
    ['the GM of another campaign', () => otherGm, () => campaignId, 403],
    ['the GM of another campaign, by their own campaign', () => otherGm, () => otherCampaignId, 404],
  ] as const)('and they are not set by %s', async (_who, sender, campaign, status) => {
    const mapId = await newMap();
    // The map the table is on, so a player and a spectator may read it.
    await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
    const address = `/api/campaigns/${campaign()}/maps`;
    for (const body of [{ imageCellSize: 70 }, { imageOffsetX: 26 }, { imageOffsetY: 26 }, { imageCellSize: 70, imageOffsetX: 26, imageOffsetY: 1 }]) {
      expect((await sender().put(`${address}/${mapId}`).send(body)).status).toBe(status);
    }
    expect(await stored(mapId)).toEqual(STRETCHED);
  });

  it('and a map is made with them by the campaign\'s GM alone', async () => {
    const before = await prisma.map.count({ where: { campaignId } });
    for (const sender of [player, spectator, otherGm]) {
      expect((await sender.post(maps()).send({ name: 'Moor', imageUrl, width: 10, height: 10, imageCellSize: 70 })).status).toBe(403);
    }
    expect(await prisma.map.count({ where: { campaignId } })).toBe(before);
  });
});
