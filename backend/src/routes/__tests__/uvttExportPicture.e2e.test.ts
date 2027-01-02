/**
 * What a Universal VTT export says of the map's picture.
 *
 * A file gives how many of the picture's pixels one square is, and other
 * programs lay their grid over the picture by it. A photo taken with the
 * camera on its side is stored lying down with a note to turn it, and every
 * program shows it turned, so its pixels are counted as it is shown.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';

const UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cozyvtt-uvtt-export-picture-'));
process.env.UPLOAD_DIR = UPLOAD_DIR;

import { randomBytes, randomUUID } from 'crypto';
import { ServerResponse } from 'http';
import request from 'supertest';
import sharp from 'sharp';
import { createTestApp } from '../../__tests__/helpers/test-app';
import type { PicturePlacement } from '../../validators/maps';
import { LINED_UP_TOO_LARGE_WARNING } from '../../services/uvttParser';
import { readLights, readWalls } from '../../utils/prisma-json';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';

const app = createTestApp();
let gmId: string;
let campaignId: string;
let gm: ReturnType<typeof request.agent>;

beforeAll(async () => {
  const user = await createTestUser({ displayName: 'Export GM' });
  gmId = user.id;
  campaignId = (await createTestCampaign(gmId, { name: 'Exported pictures' })).id;
  await prisma.campaignMembership.create({ data: { userId: gmId, campaignId, role: 'GM', characterIds: [] } });
  gm = request.agent(app);
  expect((await gm.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
});

afterAll(async () => {
  await prisma.map.deleteMany({ where: { campaignId } });
  await prisma.asset.deleteMany({ where: { uploadedById: gmId } });
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId]);
  await prisma.$disconnect();
  fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
});

const plain = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#336699' } });

type Wall = { id: string; type: string; x1: number; y1: number; x2: number; y2: number };
type Light = { id: string; x: number; y: number; brightRadius: number; dimRadius: number; color: string; enabled: boolean };

/** A map whose picture is these bytes. */
async function mapOf(picture: Buffer, ext: string, map: Partial<PicturePlacement> & { width: number; height: number; gridSize?: number; gridType?: string; wallSegments?: Wall[]; lights?: Light[] }) {
  const filename = `${randomUUID()}.${ext}`;
  const filePath = path.join(UPLOAD_DIR, filename);
  fs.writeFileSync(filePath, picture);
  const asset = await prisma.asset.create({
    data: { type: 'MAP', scope: 'USER', uploadedById: gmId, filename, originalName: filename, mimeType: `image/${ext}`, fileSize: picture.length, filePath, name: filename },
  });
  const imageUrl = `/api/assets/maps/${asset.id}`;
  return prisma.map.create({ data: { campaignId, name: 'Quay', imageUrl, baseLayerUrl: imageUrl, gridSize: 50, annotations: [], tokens: [], ...map } });
}

interface Point { x: number; y: number }
interface Resolution { map_origin: Point; map_size: Point; pixels_per_grid: number }
interface Exported { resolution: Resolution; line_of_sight: Point[][]; portals: { bounds: Point[] }[]; lights: { position: Point }[] }

/** The file, as it is downloaded. */
async function fileOf(mapId: string): Promise<Buffer> {
  const res = await gm.get(`/api/campaigns/${campaignId}/maps/${mapId}/export-uvtt`).buffer(true).parse((r, done) => {
    const chunks: Buffer[] = [];
    r.on('data', (c: Buffer) => chunks.push(c));
    r.on('end', () => done(null, Buffer.concat(chunks)));
  });
  expect(res.status).toBe(200);
  return res.body as Buffer;
}

const exportOf = async (mapId: string) => JSON.parse((await fileOf(mapId)).toString('utf8')) as Exported;
const resolutionOf = async (mapId: string) => (await exportOf(mapId)).resolution;

describe('a picture stretched across its map', () => {
  it('is written with its own pixels to a square', async () => {
    const map = await mapOf(await plain(600, 300).jpeg().toBuffer(), 'jpeg', { width: 10, height: 5 });
    expect(await resolutionOf(map.id)).toEqual({ map_origin: { x: 0, y: 0 }, map_size: { x: 10, y: 5 }, pixels_per_grid: 60 });
  });

  it.each([5, 6, 7, 8])('and stored lying on its side (orientation %i) with those of the picture as it is shown', async (orientation) => {
    // Stored 600 by 300, shown 300 by 600: 5 squares of 60 across.
    const map = await mapOf(await plain(600, 300).jpeg().withMetadata({ orientation }).toBuffer(), 'jpeg', { width: 5, height: 10 });
    expect((await resolutionOf(map.id)).pixels_per_grid).toBe(60);
  });

  it('and stored upside down with the same', async () => {
    const map = await mapOf(await plain(600, 300).jpeg().withMetadata({ orientation: 3 }).toBuffer(), 'jpeg', { width: 10, height: 5 });
    expect((await resolutionOf(map.id)).pixels_per_grid).toBe(60);
  });

  it.each([[1408, 20, 70.4], [1000, 30, 33.33], [1000, 7, 142.86]])('of %i pixels across %i squares with %d of them to a square', async (across, squares, perSquare) => {
    const map = await mapOf(await plain(across, 300).png().toBuffer(), 'png', { width: squares, height: 4 });
    expect((await resolutionOf(map.id)).pixels_per_grid).toBe(perSquare);
  });

  it('comes back from the file with the same squares on it, and nothing to say', async () => {
    const map = await mapOf(await plain(1408, 704).png().toBuffer(), 'png', { width: 20, height: 10 });
    const res = await gm.post(`/api/campaigns/${campaignId}/maps/import-uvtt`).attach('file', await fileOf(map.id), 'quay.uvtt');
    expect(res.body).toMatchObject({ map: { width: 20, height: 10, imageCellSize: 70.4, imageOffsetX: 0, imageOffsetY: 0 }, warnings: [] });
  });
});

describe('a picture that is most of the file', () => {
  /** A picture that does not get smaller for being a PNG: some 600 KB. */
  const noise = () => sharp(randomBytes(450 * 450 * 3), { raw: { width: 450, height: 450, channels: 3 } }).png().toBuffer();

  it('is sent a piece at a time, byte for byte, with the length of the file said first', async () => {
    const picture = await noise();
    const map = await mapOf(picture, 'png', { width: 9, height: 9 });
    const longest = { made: 0, sent: 0 };
    const size = (piece: unknown) => (typeof piece === 'string' || Buffer.isBuffer(piece) ? piece.length : 0);
    const { write, end } = ServerResponse.prototype;
    const toString = Buffer.prototype.toString;
    const spies = [
      jest.spyOn(ServerResponse.prototype, 'write').mockImplementation(function (this: ServerResponse, ...args: unknown[]) {
        longest.sent = Math.max(longest.sent, size(args[0]));
        return Reflect.apply(write, this, args) as boolean;
      }),
      jest.spyOn(ServerResponse.prototype, 'end').mockImplementation(function (this: ServerResponse, ...args: unknown[]) {
        longest.sent = Math.max(longest.sent, size(args[0]));
        return Reflect.apply(end, this, args) as ServerResponse;
      }),
      jest.spyOn(Buffer.prototype, 'toString').mockImplementation(function (this: Buffer, ...args) {
        const made = Reflect.apply(toString, this, args) as string;
        if (args[0] === 'base64') longest.made = Math.max(longest.made, made.length);
        return made;
      }),
    ];
    const readFile = jest.spyOn(fs.promises, 'readFile');
    const res = await gm.get(`/api/campaigns/${campaignId}/maps/${map.id}/export-uvtt`).buffer(true).expect(200);
    const wholeFiles = readFile.mock.calls.map(([file]) => String(file)).filter((file) => file.startsWith(UPLOAD_DIR));
    for (const spy of [...spies, readFile]) spy.mockRestore();

    const { image } = JSON.parse(res.text) as { image: string };
    expect(Buffer.from(image, 'base64').equals(picture)).toBe(true);
    expect(res.headers['content-length']).toBe(String(Buffer.byteLength(res.text)));
    expect(wholeFiles).toEqual([]);
    expect(longest.made).toBeLessThanOrEqual(64 * 1024);
    expect(longest.sent).toBeLessThanOrEqual(64 * 1024);
  });

  it('cuts the download off where the file holds less than it did', async () => {
    const map = await mapOf(await noise(), 'png', { width: 9, height: 9 });
    const file = (await prisma.asset.findUniqueOrThrow({ where: { id: map.imageUrl!.split('/').pop() } })).filePath;
    const write = ServerResponse.prototype.write;
    const spy = jest.spyOn(ServerResponse.prototype, 'write').mockImplementation(function (this: ServerResponse, ...args: unknown[]) {
      fs.truncateSync(file, 1000);
      return Reflect.apply(write, this, args) as boolean;
    });
    try {
      await expect(gm.get(`/api/campaigns/${campaignId}/maps/${map.id}/export-uvtt`).buffer(true)).rejects.toThrow(/aborted|hang up/);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('a picture lined up with the grid', () => {
  // 1,464 by 845 pixels with cells of 70.4, the first whole one 26 in.
  const LINED_UP = { width: 22, height: 12, imageCellSize: 70.4, imageOffsetX: 26, imageOffsetY: 0 };
  const picture = () => plain(1464, 845).png().toBuffer();
  const wall = (id: string, type: string, x1: number, y1: number, x2: number, y2: number): Wall => ({ id, type, x1, y1, x2, y2 });
  const lamp = (x: number, y: number): Light => ({ id: 'lamp', x, y, brightRadius: 2, dimRadius: 4, color: '#ffcc66', enabled: true });

  it('is written with the size of its cells, its own size in cells and where its corner stands', async () => {
    const { map_origin, map_size, pixels_per_grid } = await resolutionOf((await mapOf(await picture(), 'png', LINED_UP)).id);
    expect(pixels_per_grid).toBe(70.4);
    expect(map_size.x).toBeCloseTo(1464 / 70.4, 9);
    expect(map_size.y).toBeCloseTo(845 / 70.4, 9);
    expect(map_origin.x).toBeCloseTo((70.4 - 26) / 70.4, 9);
    expect(map_origin.y).toBe(0);
  });

  it('with the part of a cell above its first whole row as well', async () => {
    const map = await mapOf(await picture(), 'png', { ...LINED_UP, height: 13, imageOffsetX: 0, imageOffsetY: 17.6 });
    expect((await resolutionOf(map.id)).map_origin).toEqual({ x: 0, y: expect.closeTo(0.75, 9) });
  });

  // The picture starts one repeat of the hexes less its offset in, which is
  // √3 cells on one side; worked out for squares, every wall would be off it.
  it.each([
    ['hex-rows', { imageOffsetX: 35.2, imageOffsetY: 105.6 }, { x: 0.5, y: Math.sqrt(3) - 1.5 }],
    ['hex-columns', { imageOffsetX: 105.6, imageOffsetY: 35.2 }, { x: Math.sqrt(3) - 1.5, y: 0.5 }],
  ])('from where its first hex is whole on a %s map', async (gridType, offsets, origin) => {
    const map = await mapOf(await picture(), 'png', { ...LINED_UP, gridType, ...offsets });
    const { map_origin } = await resolutionOf(map.id);
    expect(map_origin.x).toBeCloseTo(origin.x, 9);
    expect(map_origin.y).toBeCloseTo(origin.y, 9);
  });

  it('from the corner where its first cell is whole, whatever size the map is drawn at', async () => {
    const map = await mapOf(await plain(600, 300).png().toBuffer(), 'png', { width: 14, height: 9, gridSize: 120, imageCellSize: 50, imageOffsetX: 0, imageOffsetY: 0 });
    expect(await resolutionOf(map.id)).toEqual({ map_origin: { x: 0, y: 0 }, map_size: { x: 12, y: 6 }, pixels_per_grid: 50 });
  });

  it('and stored lying on its side with the size it is shown at', async () => {
    const photo = await plain(600, 300).jpeg().withMetadata({ orientation: 6 }).toBuffer();
    const map = await mapOf(photo, 'jpeg', { width: 5, height: 10, imageCellSize: 60, imageOffsetX: 0, imageOffsetY: 0 });
    expect((await resolutionOf(map.id)).map_size).toEqual({ x: 5, y: 10 });
  });

  it('with its walls, doors and lights in the squares of the map', async () => {
    const map = await mapOf(await picture(), 'png', {
      ...LINED_UP,
      wallSegments: [wall('w', 'wall', 50, 100, 550, 100), wall('d', 'door-closed', 550, 100, 550, 175)],
      lights: [lamp(225, 325)],
    });
    const { line_of_sight, portals, lights } = await exportOf(map.id);
    expect(line_of_sight).toEqual([[{ x: 1, y: 2 }, { x: 11, y: 2 }]]);
    expect(portals.map((door) => door.bounds)).toEqual([[{ x: 11, y: 2 }, { x: 11, y: 3.5 }]]);
    expect(lights.map((light) => light.position)).toEqual([{ x: 4.5, y: 6.5 }]);
  });

  /** What of a map a file carries, as it is stored. */
  const carried = async (id: string) => {
    const { width, height, gridSize, imageCellSize, imageOffsetX, imageOffsetY, wallSegments, lights } = await prisma.map.findUniqueOrThrow({ where: { id } });
    const ends = readWalls(wallSegments).map(({ type, x1, y1, x2, y2 }) => ({ type, x1, y1, x2, y2 }));
    const lamps = readLights(lights).map(({ id: _id, ...light }) => light);
    return { width, height, gridSize, imageCellSize, imageOffsetX, imageOffsetY, ends, lamps };
  };

  // Walls go out in hundredths of a square, half a pixel at 100 pixels a
  // square, so up to there they come back on the pixel they were on.
  it.each([
    ['its first whole square inside the picture across', 1464, 845, LINED_UP],
    ['its first whole square inside the picture both ways', 1464, 845, { ...LINED_UP, height: 13, imageOffsetY: 17.6 }],
    ['a hair of a square before the first whole one', 1464, 845, { ...LINED_UP, imageOffsetX: 70.39, width: 21 }],
    ['a hair of its first square cut off', 1464, 845, { ...LINED_UP, imageOffsetX: 0.01 }],
    ['whole squares alone', 1408, 704, { ...LINED_UP, width: 20, height: 10, imageOffsetX: 0 }],
    ['a square size with no short decimal in cells', 3874, 2700, { ...LINED_UP, width: 36, height: 25, imageCellSize: 112 }],
  ])('comes back from the file as the same map, with %s', async (_what, across, down, lying) => {
    const map = await mapOf(await plain(across, down).png().toBuffer(), 'png', {
      ...lying,
      gridSize: 70,
      wallSegments: [wall('near', 'wall', 3, 0, 71, 533), wall('far', 'door-closed', 1391, 50, 1391, 691)],
      lights: [lamp(1387, 577)],
    });
    const res = await gm.post(`/api/campaigns/${campaignId}/maps/import-uvtt`).field('gridSize', '70').attach('file', await fileOf(map.id), 'quay.uvtt');
    expect(res.status).toBe(201);
    const { map: back, warnings } = res.body as { map: { id: string }; warnings: string[] };
    expect(await carried(back.id)).toEqual(await carried(map.id));
    expect(warnings).toEqual([]);
  });

  // The picture is written whole, and a map holds 500 squares a side. Up to
  // there it comes back lined up; the file's own size, rounded, still fits
  // up to half a square more, with the picture stretched. The guide says so.
  it.each([
    ['500 squares', 5000, 'lined up'],
    ['500.4 squares', 5004, 'stretched'],
    ['500.6 squares', 5006, 'refused'],
    ['501 squares', 5010, 'refused'],
  ])('%s across: how the file comes back', async (_what, across, outcome) => {
    const map = await mapOf(await plain(across, 100).png().toBuffer(), 'png', { width: 400, height: 10, imageCellSize: 10 });
    const res = await gm.post(`/api/campaigns/${campaignId}/maps/import-uvtt`).attach('file', await fileOf(map.id), 'long.uvtt');
    const body = res.body as { message?: string; map?: { width: number; imageCellSize: number | null }; warnings?: string[] };
    if (outcome === 'refused') {
      expect([res.status, body.message]).toEqual([400, "This file's map is 501 by 10 squares. A map can be from 1 to 500 squares on each side."]);
      return;
    }
    expect(res.status).toBe(201);
    expect(body.map).toMatchObject({ width: 500, imageCellSize: outcome === 'lined up' ? 10 : null });
    expect(body.warnings).toEqual(outcome === 'lined up' ? [] : [LINED_UP_TOO_LARGE_WARNING]);
  });
});
