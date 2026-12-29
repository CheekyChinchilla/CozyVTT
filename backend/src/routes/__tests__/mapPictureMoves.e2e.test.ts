/**
 * What an edit that moves a map's picture under its grid does to what
 * stands on it.
 *
 * Walls, lights and drawings go to where the same point of the picture now
 * is, and so does each token, to the nearest whole square on a map of
 * squares and to that place on any other. It is one write under the map's
 * lock. A picture drawn at its own shape keeps its size when the map's width
 * or height changes, so then nothing on it moves; it hangs from the map's
 * top, and tokens count from the bottom, so a new height changes their `y`.
 * An edit that changes the picture itself leaves everything on its cells.
 *
 * Going from stretched to lined up, or back, takes the picture's size, read
 * from the stored file as the caller may read it.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';

const UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cozyvtt-picture-moves-'));
process.env.UPLOAD_DIR = UPLOAD_DIR;

import { randomUUID } from 'crypto';
import request from 'supertest';
import sharp from 'sharp';
import type { Socket as ClientSocket } from 'socket.io-client';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { createWsTestServer, waitForEvent, WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import * as mapTokens from '../../utils/mapTokens';
import * as exploration from '../../websocket/handlers/exploration';
import { isLight, isWall, readJsonArray, readTokens, toJson } from '../../utils/prisma-json';

jest.setTimeout(30000);

// The delete of explored areas, for a test to fail.
jest.mock('../../websocket/handlers/exploration', () => {
  const actual = jest.requireActual<typeof exploration>('../../websocket/handlers/exploration');
  return { ...actual, deleteExplored: jest.fn(actual.deleteExplored), deleteExploredNow: jest.fn(actual.deleteExploredNow) };
});
const deleteExplored = jest.mocked(exploration.deleteExplored);
const deleteExploredNow = jest.mocked(exploration.deleteExploredNow);

const UNREADABLE_MESSAGE = "The map's picture could not be read, so its grid cannot be lined up with it.";

const app = createTestApp();
let server: WsTestServer;
let gmId: string;
let playerId: string;
let strangerId: string;
let campaignId: string;
let agent: ReturnType<typeof request.agent>;
let gm: ClientSocket;
let player: ClientSocket;
/** Addresses of a picture 3874 by 2700 pixels, and of one 1400 by 700. */
let wide: string;
let small: string;

type Point = { x: number; y: number };

const plain = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#336699' } });

/** The address of a map picture whose file holds `bytes`, or whose file is missing. */
async function picture(bytes: Buffer | null, ext = 'png', uploadedById = gmId): Promise<string> {
  const filename = `${randomUUID()}.${ext}`;
  const filePath = path.join(UPLOAD_DIR, filename);
  if (bytes) fs.writeFileSync(filePath, bytes);
  const asset = await prisma.asset.create({
    data: { type: 'MAP', scope: 'USER', uploadedById, filename, originalName: filename, mimeType: `image/${ext}`, fileSize: bytes?.length ?? 1, filePath, name: filename },
  });
  return `/api/assets/maps/${asset.id}`;
}

beforeAll(async () => {
  const stamp = randomUUID().slice(0, 8);
  const gmUser = await createTestUser({ email: `picture-moves-gm-${stamp}@test.cozyvtt.local` });
  const playerUser = await createTestUser({ email: `picture-moves-player-${stamp}@test.cozyvtt.local` });
  gmId = gmUser.id;
  playerId = playerUser.id;
  strangerId = (await createTestUser({ email: `picture-moves-stranger-${stamp}@test.cozyvtt.local` })).id;
  campaignId = (await createTestCampaign(gmId, { name: `Picture moves ${stamp}` })).id;
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gmId, campaignId, role: 'GM', characterIds: [] },
      { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] },
    ],
  });
  agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: gmUser.email, password: TEST_PASSWORD })).status).toBe(200);
  wide = await picture(await plain(3874, 2700).png().toBuffer());
  small = await picture(await plain(1400, 700).png().toBuffer());
  server = await createWsTestServer();
  gm = await server.connectAndAuth(await server.loginAs(gmId), campaignId);
  player = await server.connectAndAuth(await server.loginAs(playerId), campaignId);
});

afterAll(async () => {
  await server?.close();
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: null } });
  await prisma.map.deleteMany({ where: { campaignId } });
  await prisma.asset.deleteMany({ where: { uploadedById: { in: [gmId, strangerId] } } });
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId, playerId, strangerId]);
  await prisma.$disconnect();
  fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
});

const token = (id: string, x: number, y: number, over: Record<string, unknown> = {}) => ({
  id, name: id, imageUrl: '', position: { x, y }, size: { width: 1, height: 1 }, layer: 'token', visible: true, controlledBy: null, notes: 'Kept as written.', ...over,
});
const wall = (id: string, x1: unknown, y1: unknown, x2: unknown, y2: unknown) => ({ id, x1, y1, x2, y2, type: 'wall' });
const light = (id: string, x: unknown, y: unknown) => ({ id, x, y, brightRadius: 2, dimRadius: 4, color: '#ffcc66', enabled: true });

/** What a map starts with: a wall, a light and a drawing with an end at each of two points, and tokens. */
const TRACED = { wallSegments: [wall('w', 1000, 1000, 0, 0)], lights: [light('l', 1000, 1000)], points: [[1000, 1000], [0, 0]] };

async function newMap(over: Record<string, unknown>, holds: { wallSegments?: unknown[]; lights?: unknown[]; points?: unknown; tokens?: unknown[] } = {}): Promise<string> {
  const { wallSegments = TRACED.wallSegments, lights = TRACED.lights, points = TRACED.points, tokens = [] } = holds;
  const map = await prisma.map.create({
    data: {
      campaignId, name: 'Weir', imageUrl: wide, baseLayerUrl: wide, width: 35, height: 24, gridSize: 112, annotations: [], ...over,
      tokens: toJson(tokens), wallSegments: toJson(wallSegments), lights: toJson(lights),
    },
  });
  await prisma.mapDrawing.create({ data: { mapId: map.id, authorId: gmId, kind: 'pen', color: '#3d8bd9', width: 4, points: toJson(points) } });
  return map.id;
}
const edit = (mapId: string, body: Record<string, unknown>) => agent.put(`/api/campaigns/${campaignId}/maps/${mapId}`).send(body);

/** What stands on a map, and where, as it is stored: the ends of its walls, its lights, its one drawing and its tokens. */
async function standing(mapId: string) {
  const map = await prisma.map.findUniqueOrThrow({ where: { id: mapId }, include: { drawings: true } });
  return {
    walls: readJsonArray(map.wallSegments).filter(isWall).map((w) => [w.x1, w.y1, w.x2, w.y2]),
    lights: readJsonArray(map.lights).filter(isLight).map((l) => [l.x, l.y]),
    points: map.drawings[0].points,
    tokens: spots(readTokens(map.tokens)),
  };
}
const spots = (tokens: { id: string; position: Point }[]) => Object.fromEntries(tokens.map((t) => [t.id, [t.position.x, t.position.y]]));
/** TRACED with its far end at one point and its near end at another. */
const tracedAt = ([x, y]: [number, number], [x0, y0]: [number, number]) => ({ walls: [[x, y, x0, y0]], lights: [[x, y]], points: [[x, y], [x0, y0]] });

const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });
/** Send each edit once the one before it waits for the map's lock, so they are saved in this order. */
async function queued(mapId: string, bodies: Record<string, unknown>[]): Promise<request.Response[]> {
  const answers: Promise<request.Response>[] = [];
  await mapTokens.withMapsLocked([mapId], async () => {
    for (const body of bodies) {
      answers.push(edit(mapId, body).then((res) => res));
      while (mapTokens.writersWaitingFor(mapId) < answers.length) await pause(10);
    }
  });
  return Promise.all(answers);
}

type Sent = [string, unknown][];
/** What each socket is sent while `act` runs, and for a while after. */
async function sentWhile(act: () => Promise<unknown>): Promise<{ toGm: Sent; toPlayer: Sent }> {
  const listening = [gm, player].map((socket) => {
    const got: Sent = [];
    const keep = (event: string, data: unknown) => { got.push([event, data]); };
    socket.onAny(keep);
    return { got, stop: () => socket.offAny(keep) };
  });
  await act();
  await pause(400);
  for (const { stop } of listening) stop();
  return { toGm: listening[0].got, toPlayer: listening[1].got };
}
const named = (sent: Sent) => sent.map(([event]) => event).sort();

const LINE_UP = { imageCellSize: 112, imageOffsetX: 26, imageOffsetY: 0, width: 36, height: 25 };

describe('a stretched picture lined up with the grid', () => {
  it('takes walls, lights, drawings and tokens to the same point of the picture', async () => {
    const mapId = await newMap({}, { tokens: [token('ash', 10, 7)] });
    const res = await edit(mapId, LINE_UP);
    expect(res.status).toBe(200);
    expect(await standing(mapId)).toEqual({ ...tracedAt([1074, 1004], [86, 0]), tokens: { ash: [11, 8] } });
    expect(spots(res.body.map.tokens)).toEqual({ ash: [11, 8] });
    expect(res.body.map.wallSegments).toEqual([wall('w', 1074, 1004, 86, 0)]);
    const [kept] = readTokens((await prisma.map.findUniqueOrThrow({ where: { id: mapId } })).tokens);
    expect(kept).toEqual(token('ash', 11, 8));
  });

  it('puts a token at that very place on a map with no grid', async () => {
    const mapId = await newMap({ gridType: 'none' }, { tokens: [token('ash', 10, 7), token('elm', 3.25, 20.5, { size: { width: 2, height: 3 } })] });
    expect((await edit(mapId, LINE_UP)).status).toBe(200);
    expect((await standing(mapId)).tokens).toEqual({ ash: [10.645, 7.926], elm: [3.968, 21.491] });
  });

  // An older map holds the id alone, and a drawn one the version its picture
  // was saved at. The same picture sent in another form is still the same.
  it.each([
    ['its id, sent as its address', (id: string) => id, (id: string) => `/api/assets/maps/${id}`],
    ['its id, sent as it is', (id: string) => id, (id: string) => id],
    ['a version, sent as its id', (id: string) => `/api/assets/maps/${id}?v=5`, (id: string) => id],
    ['a version, sent as it is', (id: string) => `/api/assets/maps/${id}?v=5`, (id: string) => `/api/assets/maps/${id}?v=5`],
  ])('takes everything with it where the map holds %s with the edit', async (_what, held, sent) => {
    const id = wide.split('/').pop() ?? '';
    const mapId = await newMap({ imageUrl: held(id), baseLayerUrl: held(id) }, { tokens: [token('ash', 10, 7)] });
    expect((await edit(mapId, { ...LINE_UP, imageUrl: sent(id) })).status).toBe(200);
    expect(await standing(mapId)).toEqual({ ...tracedAt([1074, 1004], [86, 0]), tokens: { ash: [11, 8] } });
  });

  it('goes back to where it was when it is stretched again', async () => {
    const mapId = await newMap({ width: 36, height: 25, imageCellSize: 112, imageOffsetX: 26 }, {
      wallSegments: [wall('w', 1074, 1004, 86, 0)], lights: [light('l', 1074, 1004)], points: [[1074, 1004], [86, 0]], tokens: [token('ash', 11, 8)],
    });
    expect((await edit(mapId, { imageCellSize: null, width: 35, height: 24 })).status).toBe(200);
    expect(await standing(mapId)).toEqual({ ...tracedAt([1000, 1000], [0, 0]), tokens: { ash: [10, 7] } });
  });

  // Stored 600 by 300 and shown 300 by 600, which is what the page draws:
  // 5 by 10 squares of 60 are its own shape, so lining it up moves nothing.
  it('is measured as a photo stored on its side is shown', async () => {
    const photo = await picture(await plain(600, 300).jpeg().withMetadata({ orientation: 6 }).toBuffer(), 'jpeg');
    const at = { width: 5, height: 10, gridSize: 60, imageUrl: photo, baseLayerUrl: photo };
    const mapId = await newMap(at, { wallSegments: [wall('w', 100, 500, 0, 0)], lights: [], points: [], tokens: [token('ash', 4, 1)] });
    expect((await edit(mapId, { imageCellSize: 60 })).status).toBe(200);
    expect(await standing(mapId)).toMatchObject({ walls: [[100, 500, 0, 0]], tokens: { ash: [4, 1] } });
  });

  it('scales a drawing\'s width by the mean of the two factors', async () => {
    const mapId = await newMap({ width: 20, height: 20, gridSize: 70, imageUrl: small, baseLayerUrl: small });
    // 1400 by 700 on 1400 by 1400: halved down, the same across.
    expect((await edit(mapId, { imageCellSize: 70, height: 10 })).status).toBe(200);
    expect(await standing(mapId)).toMatchObject(tracedAt([1000, 500], [0, 0]));
    expect(await prisma.mapDrawing.findFirstOrThrow({ where: { mapId } })).toMatchObject({ width: 3 });
  });
});

// 1400 by 700 pixels at 70 to a cell: 20 by 10 cells, drawn at 70 a cell.
describe('a picture lined up before and after', () => {
  const at = () => ({ width: 20, height: 10, gridSize: 70, imageUrl: small, baseLayerUrl: small, imageCellSize: 70 });
  const TOKENS = [token('ash', 3, 7), token('elm', 0, 0)];

  it.each([
    ['another offset', {}, { imageOffsetX: 26 }, [1044, 1000], [44, 0], { ash: [4, 7], elm: [1, 0] }],
    ['both offsets', {}, { imageOffsetX: 26, imageOffsetY: 60 }, [1044, 1010], [44, 10], { ash: [4, 7], elm: [1, 0] }],
    ['an offset taken away', { imageOffsetX: 26, imageOffsetY: 26 }, { imageOffsetX: 0 }, [956, 1000], [-44, 0], { ash: [2, 7], elm: [0, 0] }],
    ['a cell half the size', {}, { imageCellSize: 35 }, [2000, 2000], [0, 0], { ash: [7, 5], elm: [1, 0] }],
    ['a cell size and a grid size that keep the picture\'s size', {}, { imageCellSize: 35, gridSize: 35 }, [1000, 1000], [0, 0], { ash: [7, 5], elm: [1, 0] }],
  ] as [string, Record<string, unknown>, Record<string, unknown>, [number, number], [number, number], Record<string, number[]>][])(
    'takes everything with it: %s', async (_what, before, body, far, near, tokens) => {
      const mapId = await newMap({ ...at(), ...before }, { tokens: TOKENS });
      expect((await edit(mapId, body)).status).toBe(200);
      expect(await standing(mapId)).toEqual({ ...tracedAt(far, near), tokens });
    });

  it.each([
    ['the stored three, sent back', { imageCellSize: 70, imageOffsetX: 0, imageOffsetY: 0, width: 20, height: 10, gridSize: 70 }],
    ['a new width', { width: 25 }],
    ['the picture\'s own address, sent back', { imageUrl: 'its own' }],
    ['no grid', { gridType: 'none' }],
  ])('moves nothing with %s', async (_what, body) => {
    const mapId = await newMap(at(), { tokens: TOKENS, wallSegments: [wall('w', '1000', 1000.4, 0, 0)], points: [[1000.4, 1000], [0, 0]] });
    expect((await edit(mapId, 'imageUrl' in body ? { imageUrl: small } : body)).status).toBe(200);
    expect(await standing(mapId)).toEqual({
      walls: [['1000', 1000.4, 0, 0]], lights: [[1000, 1000]], points: [[1000.4, 1000], [0, 0]], tokens: { ash: [3, 7], elm: [0, 0] },
    });
  });

  // The picture starts a repeat of the grid less its offset in, and hexes
  // repeat every √3 cells on one side: 0.732 of a cell further, 51 pixels.
  it.each([
    ['square', 'hex-rows', { imageOffsetY: 26 }, [1000, 1051], [0, 51], { ash: [3, 6.268], elm: [0, 0] }],
    ['none', 'hex-columns', { imageOffsetX: 26 }, [1051, 1000], [51, 0], { ash: [3.732, 7], elm: [0.732, 0] }],
    ['hex-rows', 'none', { imageOffsetY: 26 }, [1000, 949], [0, -51], { ash: [3, 7.732], elm: [0, 0.732] }],
    ['hex-rows', 'square', { imageOffsetY: 26 }, [1000, 949], [0, -51], { ash: [3, 8], elm: [0, 1] }],
    ['hex-rows', 'hex-columns', { imageOffsetX: 26, imageOffsetY: 26 }, [1051, 949], [51, -51], { ash: [3.732, 7.732], elm: [0.732, 0.732] }],
    ['square', 'hex-rows', { imageOffsetX: 26 }, [1000, 1000], [0, 0], { ash: [3, 7], elm: [0, 0] }],
  ] as [string, string, Record<string, number>, [number, number], [number, number], Record<string, number[]>][])(
    'takes everything with it when a %s map becomes a %s one and nothing else is sent, with %j', async (from, to, offsets, far, near, tokens) => {
      const mapId = await newMap({ ...at(), gridType: from, ...offsets, fogEnabled: true, fogData: { fogCols: 20, fogRows: 10, cellPx: 70, revealed: Array.from({ length: 200 }, (_, cell) => cell === 0) } }, { tokens: TOKENS });
      expect((await edit(mapId, { gridType: to })).status).toBe(200);
      expect(await standing(mapId)).toEqual({ ...tracedAt(far, near), tokens });
      // Under a square, so what is revealed stays.
      expect((await prisma.map.findUniqueOrThrow({ where: { id: mapId } })).fogData).toMatchObject({ fogCols: 20 });
    });

  it('keeps tokens in place on the picture when the height changes, and moves no wall', async () => {
    const mapId = await newMap(at(), { tokens: TOKENS });
    expect((await edit(mapId, { height: 12 })).status).toBe(200);
    expect(await standing(mapId)).toEqual({ ...tracedAt([1000, 1000], [0, 0]), tokens: { ash: [3, 9], elm: [0, 2] } });
    // Back again, and one row shorter still: the lowest token is brought inside.
    expect((await edit(mapId, { height: 9 })).status).toBe(200);
    expect(await standing(mapId)).toEqual({ ...tracedAt([1000, 1000], [0, 0]), tokens: { ash: [3, 6], elm: [0, 0] } });
  });

  it('scales walls, lights and drawings with the grid size, and no token', async () => {
    const mapId = await newMap({ ...at(), imageOffsetX: 26 }, { tokens: TOKENS });
    expect((await edit(mapId, { gridSize: 35 })).status).toBe(200);
    expect(await standing(mapId)).toEqual({ ...tracedAt([500, 500], [0, 0]), tokens: { ash: [3, 7], elm: [0, 0] } });
  });

  it('rounds a token to a whole square once, when the map becomes one of squares in the same edit', async () => {
    const mapId = await newMap({ ...at(), gridType: 'none' }, { tokens: [token('ash', 3.4, 7)] });
    // A shift of 0.2 of a cell: 3.6, which is 4. Squared first it would be 3.2.
    expect((await edit(mapId, { gridType: 'square', imageOffsetX: 56 })).status).toBe(200);
    expect((await standing(mapId)).tokens).toEqual({ ash: [4, 7] });
  });

  it('moves things once when two edits set the same offset at once', async () => {
    const mapId = await newMap(at(), { tokens: TOKENS });
    const answers = await queued(mapId, [{ imageOffsetX: 26 }, { imageOffsetX: 26 }]);
    expect(answers.map((res) => res.status)).toEqual([200, 200]);
    expect(await standing(mapId)).toEqual({ ...tracedAt([1044, 1000], [44, 0]), tokens: { ash: [4, 7], elm: [1, 0] } });
  });
});

describe('an edit that changes the picture itself', () => {
  it.each([
    ['on a lined-up map', { imageCellSize: 112, imageOffsetX: 26 }, { imageCellSize: 50 }],
    ['that keeps its placement', { imageCellSize: 112, imageOffsetX: 26 }, {}],
    ['and lines the map up', {}, { imageCellSize: 70 }],
    ['and stretches it again', { imageCellSize: 112, imageOffsetX: 26 }, { imageCellSize: null }],
  ])('leaves everything on its cells: %s', async (_what, before, body) => {
    const mapId = await newMap(before, { tokens: [token('ash', 10, 7)] });
    expect((await edit(mapId, { imageUrl: small, ...body })).status).toBe(200);
    expect(await standing(mapId)).toEqual({ ...tracedAt([1000, 1000], [0, 0]), tokens: { ash: [10, 7] } });
  });

  it('counts the cells from the top left corner, at the new grid size', async () => {
    const mapId = await newMap({ imageCellSize: 112 }, { tokens: [token('ash', 10, 7)] });
    expect((await edit(mapId, { imageUrl: small, imageCellSize: 70, width: 20, height: 20, gridSize: 56 })).status).toBe(200);
    expect(await standing(mapId)).toEqual({ ...tracedAt([500, 500], [0, 0]), tokens: { ash: [10, 3] } });
  });

  // A copy of the picture at twice the size, so each point of it is at twice
  // the pixels: 1000, 500 of the first is 2000, 1000 of the copy.
  describe('for a copy at twice the size', () => {
    const at = () => ({ width: 20, height: 10, gridSize: 70, imageUrl: small, baseLayerUrl: small });
    const placed = { imageCellSize: 140, imageOffsetX: 52, imageOffsetY: 0 };
    const copy = async () => picture(await plain(2800, 1400).png().toBuffer());
    /** Which pixel of the copy, lined up as `placed`, the far end of the map's wall is on. */
    const wallOnCopy = async (mapId: string) => {
      const [[x, y]] = (await standing(mapId)).walls;
      return [((x - 44) * 140) / 70, (y * 140) / 70];
    };

    it('keeps walls on the same point of it when a lined-up map takes the copy and its placement in one request', async () => {
      const mapId = await newMap({ ...at(), imageCellSize: 70, imageOffsetX: 26 }, { wallSegments: [wall('w', 1044, 500, 44, 0)] });
      expect((await edit(mapId, { imageUrl: await copy(), ...placed })).status).toBe(200);
      expect(await wallOnCopy(mapId)).toEqual([2000, 1000]);
    });

    it('keeps them there when a stretched map takes the copy first and is lined up after', async () => {
      const mapId = await newMap(at(), { wallSegments: [wall('w', 1000, 500, 0, 0)] });
      expect((await edit(mapId, { imageUrl: await copy() })).status).toBe(200);
      expect((await edit(mapId, placed)).status).toBe(200);
      expect(await wallOnCopy(mapId)).toEqual([2000, 1000]);
    });
  });

  it('does not read the picture', async () => {
    const mapId = await newMap({});
    const lost = await picture(null);
    expect((await edit(mapId, { imageUrl: lost, imageCellSize: 70 })).status).toBe(200);
    expect(await standing(mapId)).toMatchObject(tracedAt([1000, 1000], [0, 0]));
  });

  it.each([['', '?v=2'], ['?v=1', '?v=2']])('is a drawn map\'s picture saved over, its address given a new version: "%s", then "%s"', async (held, sent) => {
    const mapId = await newMap({ imageCellSize: 112, imageUrl: `${wide}${held}`, baseLayerUrl: `${wide}${held}` }, { tokens: [token('ash', 10, 7)] });
    expect((await edit(mapId, { imageUrl: `${wide}${sent}`, imageCellSize: null })).status).toBe(200);
    expect(await standing(mapId)).toEqual({ ...tracedAt([1000, 1000], [0, 0]), tokens: { ash: [10, 7] } });
  });

  it('on a stretched map stays as it was: a new size scales what is traced on it', async () => {
    const mapId = await newMap({}, { tokens: [token('ash', 10, 7)] });
    expect((await edit(mapId, { imageUrl: small, width: 70, height: 48 })).status).toBe(200);
    expect(await standing(mapId)).toEqual({ ...tracedAt([2000, 2000], [0, 0]), tokens: { ash: [10, 7] } });
  });

  // 1400 by 700 at 70 is the shape the map is stretched to, so nothing moves
  // where the size counted is the new picture's.
  it('is seen by an edit that waited behind it', async () => {
    const mapId = await newMap({ width: 20, height: 10, gridSize: 70 });
    const answers = await queued(mapId, [{ imageUrl: small }, { imageCellSize: 70 }]);
    expect(answers.map((res) => res.status)).toEqual([200, 200]);
    expect(await standing(mapId)).toMatchObject(tracedAt([1000, 1000], [0, 0]));
  });

  // The file is read before the edit waits its turn, so a save ahead of it
  // can change the picture: the edit then measures again, and has one limit
  // for both its turns, so its answer comes before the page stops waiting.
  it('is seen by an edit that had already read the size of the old one', async () => {
    const mapId = await newMap({ width: 20, height: 10, gridSize: 70 });
    const turns = jest.spyOn(mapTokens, 'withMapsLocked');
    let answer: Promise<request.Response> | undefined;
    await mapTokens.withMapsLocked([mapId], async (tx) => {
      answer = edit(mapId, { imageCellSize: 70 }).then((res) => res);
      while (mapTokens.writersWaitingFor(mapId) < 1) await pause(10);
      await tx.map.update({ where: { id: mapId }, data: { imageUrl: small, baseLayerUrl: small } });
    });
    expect((await answer)?.status).toBe(200);
    const limits = turns.mock.calls.flatMap(([, , change]) => (change?.sender === gmId ? [change.until] : []));
    turns.mockRestore();
    expect(limits).toEqual([expect.any(Number), limits[0]]);
    expect(await prisma.map.findUniqueOrThrow({ where: { id: mapId } })).toMatchObject({ imageUrl: small, imageCellSize: 70 });
    expect(await standing(mapId)).toMatchObject(tracedAt([1000, 1000], [0, 0]));
  });

  // The map was lined up as the edit came, so it had read no picture.
  it('is measured by an edit that finds it needs to only on its turn', async () => {
    const mapId = await newMap({ width: 20, height: 10, gridSize: 70, imageUrl: small, baseLayerUrl: small, imageCellSize: 70 });
    const answers = await queued(mapId, [{ imageCellSize: null }, { imageCellSize: 70 }]);
    expect(answers.map((res) => res.status)).toEqual([200, 200]);
    expect(await standing(mapId)).toMatchObject(tracedAt([1000, 1000], [0, 0]));
    expect(await prisma.map.findUniqueOrThrow({ where: { id: mapId } })).toMatchObject({ imageCellSize: 70 });
  });
});

describe('a picture whose size cannot be read', () => {
  const unreadable: [string, () => Promise<string>][] = [
    ['its file is missing', () => picture(null)],
    ['its file is no picture', () => picture(Buffer.from('%PDF-1.7 not a picture'))],
    ['its file is empty', () => picture(Buffer.alloc(0))],
    ['its file is a picture cut short', async () => picture((await plain(1400, 700).png().toBuffer()).subarray(0, 20))],
    ['its asset is gone', async () => `/api/assets/maps/${randomUUID()}`],
    ['its address names no asset', async () => '/api/assets/maps/../../../../etc/passwd'],
    ['it has no address', async () => ''],
  ];

  it.each(unreadable)('is not lined up, and nothing of the request is stored: %s', async (_what, address) => {
    const imageUrl = await address();
    const mapId = await newMap({ imageUrl, baseLayerUrl: imageUrl }, { tokens: [token('ash', 10, 7)] });
    const res = await edit(mapId, { ...LINE_UP, name: 'Renamed' });
    expect([res.status, res.body]).toEqual([400, { error: 'Validation Error', message: UNREADABLE_MESSAGE }]);
    expect(await prisma.map.findUniqueOrThrow({ where: { id: mapId } })).toMatchObject({ name: 'Weir', width: 35, imageCellSize: null, imageOffsetX: 0 });
    expect(await standing(mapId)).toEqual({ ...tracedAt([1000, 1000], [0, 0]), tokens: { ash: [10, 7] } });
  });

  it.each(unreadable)('is stretched again, and everything keeps its cells: %s', async (_what, address) => {
    const imageUrl = await address();
    const mapId = await newMap({ imageUrl, baseLayerUrl: imageUrl, imageCellSize: 112, imageOffsetX: 26 }, { tokens: [token('ash', 10, 7)] });
    expect((await edit(mapId, { imageCellSize: null })).status).toBe(200);
    expect(await standing(mapId)).toEqual({ ...tracedAt([1000, 1000], [0, 0]), tokens: { ash: [10, 7] } });
  });

  // A map from before addresses were checked can name anyone's file.
  it('is one the caller may not read, answered as one that is not there', async () => {
    const theirs = await picture(await plain(1400, 700).png().toBuffer(), 'png', strangerId);
    const mapId = await newMap({ imageUrl: `/api/assets/maps/x/${theirs.split('/').pop()}` });
    const res = await edit(mapId, { imageCellSize: 70 });
    expect([res.status, res.body]).toEqual([400, { error: 'Validation Error', message: UNREADABLE_MESSAGE }]);
    const named = await newMap({ imageUrl: theirs, baseLayerUrl: theirs });
    expect((await edit(named, { imageCellSize: 70 })).body).toEqual({ error: 'Validation Error', message: UNREADABLE_MESSAGE });
  });

  it('is not asked for between two placements', async () => {
    const lost = await picture(null);
    const mapId = await newMap({ imageUrl: lost, baseLayerUrl: lost, imageCellSize: 112 });
    expect((await edit(mapId, { imageCellSize: 56 })).status).toBe(200);
    expect(await standing(mapId)).toMatchObject(tracedAt([2000, 2000], [0, 0]));
  });
});

// Lists nothing checks as they are read, and numbers no route would take.
describe('what a map holds that cannot be read, when its picture moves', () => {
  const at = () => ({ width: 20, height: 10, gridSize: 70, imageUrl: small, baseLayerUrl: small, imageCellSize: 70 });

  it('stays as it is stored, in its place, and what is beside it moves', async () => {
    const odd = [null, 7, { id: 'odd', position: null }, { id: 'half', position: { x: 'far', y: 2 }, size: { width: 1, height: 1 } }];
    const mapId = await newMap(at(), {
      tokens: [...odd, token('ash', 3, 7), token('sized', 3, 7, { size: { width: 'wide', height: null } })],
      wallSegments: [null, wall('text', 'a', '100', null, {}), 'wall', wall('w', 1, 2, 3, 4)],
      lights: ['light', light('text', '100', [1, 2]), light('l', 1, 2)],
      points: [[1, 2], ['a', '100'], 7, null],
    });
    expect((await edit(mapId, { imageOffsetX: 26 })).status).toBe(200);
    const map = await prisma.map.findUniqueOrThrow({ where: { id: mapId }, include: { drawings: true } });
    expect(map.tokens).toEqual([...odd, token('ash', 4, 7), token('sized', 4, 7, { size: { width: 'wide', height: null } })]);
    expect(map.wallSegments).toEqual([null, wall('text', 'a', '100', 44, {}), 'wall', wall('w', 45, 2, 47, 4)]);
    expect(map.lights).toEqual(['light', light('text', 144, [1, 2]), light('l', 45, 2)]);
    expect(map.drawings[0].points).toEqual([[45, 2], ['a', '100'], 7, null]);
  });

  it('or stands far outside is kept within 500 squares of the map, a wall that comes no nearer aside, and a token inside it', async () => {
    const mapId = await newMap({ ...at(), imageCellSize: 2000 }, {
      tokens: [token('far', 1e308, -1e308), token('huge', -1e308, 1e308, { size: { width: 1e308, height: 1e308 } }), token('ash', 19, 0)],
      wallSegments: [wall('w', 35000, -35000, 0, 0), wall('gone', 35000, -35000, '1e308', '-1e308')], lights: [light('l', -1e308, 1e308)], points: [[35000, -35000], ['1e308', 5]],
    });
    expect((await edit(mapId, { imageCellSize: 4 })).status).toBe(200);
    expect(await standing(mapId)).toEqual({
      walls: [[35000, -35000, 0, 0], [17500000, -17500000, Number.MAX_SAFE_INTEGER, -Number.MAX_SAFE_INTEGER]], lights: [[-35000, 35700]], points: [[36400, -35000], [36400, 2500]],
      tokens: { far: [19, 0], huge: [0, 0], ash: [19, 0] },
    });
  });
});

describe('fog and explored areas, when a picture moves', () => {
  const grid = (cells: number[]) => ({ fogCols: 20, fogRows: 10, cellPx: 70, revealed: Array.from({ length: 200 }, (_, i) => cells.includes(i)) });
  /** A map its picture fits exactly, 20 squares by 10, with square 21 revealed. */
  const fogged = (over: Record<string, unknown> = {}) => ({
    width: 20, height: 10, gridSize: 70, imageUrl: small, baseLayerUrl: small, imageCellSize: 70, fogEnabled: true, fogData: grid([21]), ...over,
  });
  const lit = (over: Record<string, unknown> = {}) => fogged({ fogEnabled: false, lightingEnabled: true, explorationEnabled: true, ...over });
  /** Its far edge by nearly four squares, and by a hundredth less than one. */
  const FAR = { imageCellSize: 60, imageOffsetX: 26 };
  const NEAR = { imageCellSize: 66.67 };

  /** A map with what the player and the GM's other player have explored of it, which the table is on or is not. */
  async function explored(over: Record<string, unknown>, onTable = true): Promise<string> {
    const mapId = await newMap(over);
    await prisma.mapExploration.createMany({ data: [playerId, strangerId].map((userId) => ({ mapId, userId, explored: grid([5, 21]) })) });
    await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: onTable ? mapId : null } });
    return mapId;
  }
  const save = (mapId: string, body: Record<string, unknown>) => sentWhile(async () => { expect((await edit(mapId, body)).status).toBe(200); });
  const kept = async (mapId: string) => {
    const [map, rows] = await Promise.all([prisma.map.findUniqueOrThrow({ where: { id: mapId } }), prisma.mapExploration.count({ where: { mapId } })]);
    return { fog: map.fogData, explored: rows };
  };
  const AS_IT_WAS = { fog: grid([21]), explored: 2 };
  const FORGOTTEN = { fog: null, explored: 0 };
  /** What a socket is answered when it asks what is revealed and explored: as cells, whichever form it is sent. */
  const revealedTo = async (socket: ClientSocket, mapId: string) => {
    const [event, cells] = socket === gm
      ? ['fog:updated', (sent: { fogState: { revealed: boolean[] } }) => sent.fogState.revealed.flatMap((shown, i) => (shown ? [i] : []))] as const
      : ['fog:cells', (sent: { revealedCells: number[] }) => sent.revealedCells] as const;
    const state = waitForEvent<{ fogState: { revealed: boolean[] } } & { revealedCells: number[] }>(socket, event);
    socket.emit('fog:request_state', { mapId });
    return cells(await state);
  };
  const exploredBy = async (socket: ClientSocket, mapId: string, userId: string) => {
    const state = waitForEvent<{ cells: number[] }>(socket, 'exploration:state');
    socket.emit('exploration:request', { mapId, userId });
    return (await state).cells;
  };
  const about = (sent: Sent, event: string) => sent.flatMap(([name, data]) => (name === event ? [data] : []));

  it('are covered again and forgotten once it moves by a square, and a player is sent the covered fog before the map', async () => {
    const mapId = await explored(fogged());
    expect([await revealedTo(player, mapId), await revealedTo(gm, mapId)]).toEqual([[21], [21]]);
    const { toGm, toPlayer } = await save(mapId, FAR);
    expect(about(toPlayer, 'fog:cells')).toEqual([{ mapId, revealedCells: [], fogCols: 20, fogRows: 10, cellPx: 70 }]);
    expect(about(toGm, 'fog:updated')).toEqual([{ mapId, fogState: grid([]) }]);
    // Drawn with the squares it had, the picture where it now is would show
    // what the GM has not revealed.
    expect(toPlayer[0][0]).toBe('fog:cells');
    expect(toGm[0][0]).toBe('fog:updated');
    expect([await revealedTo(player, mapId), await revealedTo(gm, mapId)]).toEqual([[], []]);
    expect(await kept(mapId)).toEqual(FORGOTTEN);
  });

  it('and with the fog go the tokens that stood in the clear, but a player\'s own', async () => {
    const mapId = await newMap(fogged(), { tokens: [token('wolf', 1, 8), token('hero', 12, 3, { controlledBy: playerId }), token('bat', 5, 5)] });
    await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
    const at = `/api/campaigns/${campaignId}/maps/${mapId}`;
    const { email } = await prisma.user.findUniqueOrThrow({ where: { id: playerId }, select: { email: true } });
    const rest = request.agent(app);
    expect((await rest.post('/api/auth/login').send({ email, password: TEST_PASSWORD })).status).toBe(200);
    const asPlayer = async () => ((await rest.get(at)).body.map.tokens as { id: string }[]).map((t) => t.id);
    expect(await asPlayer()).toEqual(['wolf', 'hero']);
    const { toPlayer } = await save(mapId, FAR);
    expect(toPlayer[0][0]).toBe('fog:cells');
    expect(about(toPlayer, 'map.changed').map((sent) => (sent as { mapData: { tokens: { id: string }[] } }).mapData.tokens.map((t) => t.id))).toEqual([['hero']]);
    expect(JSON.stringify(toPlayer)).not.toMatch(/wolf|bat/);
    expect(await asPlayer()).toEqual(['hero']);
  });

  it('and on a lit map each page forgets what it held once it has the map', async () => {
    const mapId = await explored(lit());
    expect(await exploredBy(player, mapId, playerId)).toEqual([5, 21]);
    const { toGm, toPlayer } = await save(mapId, FAR);
    for (const sent of [toGm, toPlayer]) {
      expect(about(sent, 'exploration:state')).toEqual([{ mapId, userId: null, cells: [] }]);
      expect(sent.findIndex(([event]) => event === 'exploration:state')).toBeGreaterThan(sent.findIndex(([event]) => event === 'map.changed'));
    }
    expect(await exploredBy(player, mapId, playerId)).toEqual([]);
    expect(await exploredBy(gm, mapId, strangerId)).toEqual([]);
    expect(await kept(mapId)).toEqual(FORGOTTEN);
  });

  // The second report within a second waits to be written with the next.
  it('and what a page had reported and nobody had written yet is not written after', async () => {
    const mapId = await explored(lit());
    const written = waitForEvent(player, 'exploration:state');
    player.emit('exploration:reveal', { mapId, cells: [40] });
    await written;
    player.emit('exploration:reveal', { mapId, cells: [41] });
    await pause(100);
    const { toPlayer } = await sentWhile(async () => {
      expect((await edit(mapId, FAR)).status).toBe(200);
      await pause(1200);
    });
    expect(about(toPlayer, 'exploration:state')).toEqual([{ mapId, userId: null, cells: [] }]);
    expect(await kept(mapId)).toEqual(FORGOTTEN);
  });

  // A page goes on seeing the map as it had it until the new one arrives,
  // and reports that as it goes.
  it('and what a page reports of the map as it was, while the edit is told, is forgotten too', async () => {
    const mapId = await explored(lit());
    const { deleteExploredNow: works } = jest.requireActual<typeof exploration>('../../websocket/handlers/exploration');
    // Forgotten with the save, then once more when the report is written.
    let written = 0;
    deleteExploredNow.mockImplementationOnce(async (sender, id, isWanted) => {
      const giveUp = Date.now() + 3000;
      while (written === 0 && Date.now() < giveUp) {
        await pause(20);
        written = await prisma.mapExploration.count({ where: { mapId } });
      }
      await works(sender, id, isWanted);
    });
    const reported = waitForEvent(player, 'walls:replaced').then(() => { player.emit('exploration:reveal', { mapId, cells: [40] }); });
    await save(mapId, FAR);
    await reported;
    expect(await exploredBy(player, mapId, playerId)).toEqual([]);
    expect(written).toBe(1);
  });

  // A page that slept through the change joins again, asks what it has
  // explored and is answered nothing, while it still holds the map as it
  // was: all it sees then is news, in squares of a map that is gone.
  it('and a page that joins again with the map as it was has nothing of it remembered', async () => {
    const mapId = await explored(lit());
    const asItWas = { width: 20, height: 10, imageCellSize: 70, imageOffsetX: 0, imageOffsetY: 0 };
    await save(mapId, FAR);
    const back = await server.connectAndAuth(await server.loginAs(playerId), campaignId);
    try {
      expect(await exploredBy(back, mapId, playerId)).toEqual([]);
      const told: Sent = [];
      back.onAny((event: string, data: unknown) => { told.push([event, data]); });
      for (const drawn of [asItWas, { ...asItWas, ...FAR, width: 24 }, { ...asItWas, ...FAR, height: 9 }, { ...asItWas, ...FAR, imageOffsetX: 0 }, { ...asItWas, ...FAR, imageOffsetY: 1 }, { ...asItWas, ...FAR, imageCellSize: null }]) {
        back.emit('exploration:reveal', { mapId, cells: [40], ...drawn });
      }
      await pause(400);
      expect(told).toEqual([]);
      expect(await kept(mapId)).toEqual(FORGOTTEN);

      const written = waitForEvent<{ cells: number[] }>(back, 'exploration:state');
      back.emit('exploration:reveal', { mapId, cells: [41], ...asItWas, ...FAR });
      expect((await written).cells).toEqual([41]);
    } finally {
      back.disconnect();
    }
  });

  describe('where the map is saved and they cannot be deleted once more', () => {
    /** Fails every delete that comes after the save, and not the one that is part of it. */
    async function saveWithNoDeleteAfter(mapId: string) {
      const { deleteExploredNow: works } = jest.requireActual<typeof exploration>('../../websocket/handlers/exploration');
      deleteExploredNow.mockRejectedValue(new Error('The database has gone away'));
      try {
        return await save(mapId, FAR);
      } finally {
        deleteExploredNow.mockImplementation(works);
      }
    }

    it('each page is told all the same', async () => {
      const { toGm, toPlayer } = await saveWithNoDeleteAfter(await explored(lit()));
      for (const sent of [toGm, toPlayer]) expect(about(sent, 'exploration:state')).toHaveLength(1);
    });

    it('they have gone all the same, in the write that saved the map', async () => {
      const mapId = await explored(lit());
      await saveWithNoDeleteAfter(mapId);
      expect(await kept(mapId)).toEqual(FORGOTTEN);
    });
  });

  it('are as they were, and nobody is told, where they cannot be deleted and the map is not saved', async () => {
    const mapId = await explored(lit());
    deleteExplored.mockRejectedValueOnce(new Error('The database has gone away'));
    const { toGm, toPlayer } = await sentWhile(async () => { expect((await edit(mapId, FAR)).status).toBe(500); });
    expect([...toGm, ...toPlayer]).toEqual([]);
    expect(await kept(mapId)).toEqual(AS_IT_WAS);
    expect((await prisma.map.findUniqueOrThrow({ where: { id: mapId } })).imageCellSize).toBe(70);
  });

  it('are as they were while it moves by less', async () => {
    for (const map of [fogged(), lit()]) {
      const mapId = await explored(map);
      for (const body of [NEAR, { imageOffsetX: 26, imageOffsetY: 60 }, { gridSize: 140 }]) {
        const { toGm, toPlayer } = await save(mapId, body);
        for (const event of ['fog:cells', 'fog:updated', 'exploration:state']) expect([...about(toGm, event), ...about(toPlayer, event)]).toEqual([]);
      }
      expect(await kept(mapId)).toEqual(AS_IT_WAS);
    }
  });

  it('are as they were when the picture is another one', async () => {
    const mapId = await explored(fogged());
    const { toPlayer } = await save(mapId, { ...FAR, imageUrl: wide });
    expect(about(toPlayer, 'fog:cells')).toEqual([]);
    expect(await kept(mapId)).toEqual(AS_IT_WAS);
    expect(await revealedTo(player, mapId)).toEqual([21]);
  });

  it('are the GM\'s to be told of on a map being prepared', async () => {
    const mapId = await explored(fogged({ lightingEnabled: true }), false);
    const { toGm, toPlayer } = await save(mapId, FAR);
    expect(about(toGm, 'fog:updated')).toEqual([{ mapId, fogState: grid([]) }]);
    expect(about(toGm, 'exploration:state')).toEqual([{ mapId, userId: null, cells: [] }]);
    expect(toPlayer).toEqual([]);
    expect(await kept(mapId)).toEqual(FORGOTTEN);
  });

  it('are forgotten on a map with no fog or light on, and nobody is told of fog it does not show', async () => {
    const mapId = await explored(fogged({ fogEnabled: false, explorationEnabled: false }));
    const { toGm, toPlayer } = await save(mapId, FAR);
    expect([...about(toGm, 'fog:updated'), ...about(toPlayer, 'fog:cells')]).toEqual([]);
    expect(await kept(mapId)).toEqual(FORGOTTEN);
  });

  it.each<[string, Record<string, unknown>, Record<string, unknown>, unknown]>([
    ['stretched, lined up where it already was', { imageCellSize: null }, { imageCellSize: 70 }, AS_IT_WAS],
    ['stretched, lined up elsewhere', { imageCellSize: null }, { imageCellSize: 100 }, FORGOTTEN],
    ['stretched again', { imageCellSize: 100 }, { imageCellSize: null }, FORGOTTEN],
    ['on a map with no grid, by a square of its scale', { gridType: 'none' }, FAR, FORGOTTEN],
    ['on a map with no grid, by less', { gridType: 'none' }, NEAR, AS_IT_WAS],
  ])('follow the same rule: %s', async (_what, over, body, state) => {
    const mapId = await explored(fogged(over));
    await save(mapId, body);
    expect(await kept(mapId)).toEqual(state);
  });

  it('are forgotten where the picture\'s size cannot be read and nobody can say how far it moved', async () => {
    const lost = await picture(null);
    for (const imageCellSize of [60, null]) {
      const mapId = await explored(fogged({ imageUrl: lost, baseLayerUrl: lost }));
      await save(mapId, { imageCellSize });
      expect(await kept(mapId)).toEqual(FORGOTTEN);
    }
    const mapId = await explored(fogged({ imageUrl: lost, baseLayerUrl: lost }));
    await save(mapId, { imageOffsetX: 26 });
    expect(await kept(mapId)).toEqual(AS_IT_WAS);
  });

  // A page draws the squares it holds by their numbers, row by row, so over
  // another number of columns they are other squares.
  it.each<[string, Record<string, unknown>, () => Record<string, unknown>]>([
    ['stretched', { imageCellSize: null }, () => ({ width: 24 })],
    ['lined up, and moved with it', {}, () => ({ imageCellSize: 60, width: 24 })],
    ['given another picture', {}, () => ({ imageUrl: wide, width: 24 })],
  ])('start again when the map has another number of squares, and each page is told: %s', async (_what, over, body) => {
    const mapId = await explored(fogged({ lightingEnabled: true, ...over }));
    const { toGm, toPlayer } = await save(mapId, body());
    expect(toPlayer[0]).toEqual(['fog:cells', { mapId, revealedCells: [], fogCols: 24, fogRows: 10, cellPx: 70 }]);
    expect(about(toGm, 'fog:updated')).toEqual([{ mapId, fogState: { ...grid([]), fogCols: 24, revealed: Array(240).fill(false) } }]);
    for (const sent of [toGm, toPlayer]) {
      expect(about(sent, 'exploration:state')).toEqual([{ mapId, userId: null, cells: [] }]);
      expect(sent.findIndex(([event]) => event === 'exploration:state')).toBeGreaterThan(sent.findIndex(([event]) => event === 'map.changed'));
    }
    // And the number it had before brings nothing back.
    await save(mapId, { width: 20 });
    expect([await revealedTo(player, mapId), await exploredBy(player, mapId, playerId)]).toEqual([[], []]);
  });
});

describe('who is told', () => {
  const at = () => ({ width: 20, height: 10, gridSize: 70, imageUrl: small, baseLayerUrl: small, imageCellSize: 70, fogEnabled: false });
  const move = { imageOffsetX: 26, imageOffsetY: 60 };

  // On a map with dynamic lighting, since a player hears of no light of any
  // other: the scout is theirs, in its light.
  it('every member at the table, once, of everything where it now stands', async () => {
    const mapId = await newMap({ ...at(), lightingEnabled: true, globalIllumination: true }, {
      lights: [light('l', 1000, 400)], tokens: [token('ash', 3, 7), token('hidden', 0, 0, { visible: false }), token('scout', 14, 4, { controlledBy: playerId })],
    });
    await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
    const { toGm, toPlayer } = await sentWhile(async () => { expect((await edit(mapId, move)).status).toBe(200); });
    const moved = light('l', 1044, 410);
    for (const [sent, tokens, lights, asSent] of [
      [toGm, { ash: [4, 7], hidden: [1, 0], scout: [15, 4] }, 'lights:replaced', { lights: [moved] }],
      [toPlayer, { ash: [4, 7], scout: [15, 4] }, 'light:updated', { light: moved }],
    ] as const) {
      expect(named(sent)).toEqual(['drawings:state', lights, 'map.changed', 'walls:replaced']);
      const told = Object.fromEntries(sent) as Record<string, Record<string, unknown>>;
      expect(told['walls:replaced']).toMatchObject({ mapId, segments: [wall('w', 1044, 1010, 44, 10)] });
      expect(told[lights]).toMatchObject({ mapId, ...asSent });
      expect(told['drawings:state']).toMatchObject({ mapId, drawings: [{ points: [[1044, 1010], [44, 10]] }] });
      const map = told['map.changed'].mapData as { tokens: { id: string; position: Point }[] };
      expect(map).toMatchObject({ id: mapId, imageCellSize: 70, ...move });
      expect(spots(map.tokens)).toEqual(tokens);
    }
  });

  it('the GM alone, of a map the table is not on, each token that moved by its own event', async () => {
    const mapId = await newMap(at(), { tokens: [token('ash', 3, 7), token('corner', 19, 0)] });
    const tableMap = await newMap({});
    await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: tableMap } });
    const { toGm, toPlayer } = await sentWhile(async () => { expect((await edit(mapId, move)).status).toBe(200); });
    expect(named(toGm)).toEqual(['drawings:state', 'lights:replaced', 'map:settings:updated', 'token.moved', 'walls:replaced']);
    expect(toGm.find(([event]) => event === 'token.moved')?.[1]).toEqual({ tokenId: 'ash', mapId, x: 4, y: 7, movedBy: null });
    expect(toGm.find(([event]) => event === 'map:settings:updated')?.[1]).toMatchObject({ mapId, imageCellSize: 70, ...move });
    expect(toPlayer).toEqual([]);
  });
});
