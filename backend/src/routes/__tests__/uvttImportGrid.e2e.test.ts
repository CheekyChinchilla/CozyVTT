/**
 * Importing a Universal VTT file with its grid lined up to its picture.
 *
 * The file says how large a square is in its picture. Where that size, times
 * the file's own number of squares, comes to the size the picture really has,
 * the map takes it as its `imageCellSize`, and its walls, doors and lights
 * are on the same spots of the picture. Anywhere else the picture is
 * stretched across the map, and the answer says why in `warnings`.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';

const UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cozyvtt-uvtt-grid-'));
process.env.UPLOAD_DIR = UPLOAD_DIR;

import request from 'supertest';
import sharp from 'sharp';
import { LINED_UP_TOO_LARGE_WARNING, NO_SQUARE_SIZE_WARNING, SQUARE_SIZE_DOES_NOT_FIT_WARNING } from '../../services/uvttParser';
import { readLights, readWalls } from '../../utils/prisma-json';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';

const app = createTestApp();
let gmId: string;
let campaignId: string;
let gm: ReturnType<typeof request.agent>;

beforeAll(async () => {
  const user = await createTestUser({ displayName: 'Import GM' });
  gmId = user.id;
  campaignId = (await createTestCampaign(gmId, { name: 'Imported grids' })).id;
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

/** The file: a wall, a door and a light 1, 7 and 19.5 squares in, by the corner `map_origin` counts from. */
const fileOf = (picture: Buffer, resolution: Record<string, unknown>, from = { x: 0, y: 0 }) => {
  const at = (x: number, y: number) => ({ x: x + from.x, y: y + from.y });
  return Buffer.from(JSON.stringify({
    format: 0.3,
    resolution,
    line_of_sight: [[at(1, 2), at(19.5, 2)]],
    portals: [{ bounds: [at(7, 3), at(7, 4)], closed: true }],
    lights: [{ position: at(19.5, 9.5), range: 4 }],
    image: picture.toString('base64'),
  }));
};
const importFile = (file: Buffer) => gm.post(`/api/campaigns/${campaignId}/maps/import-uvtt`).attach('file', file, 'cellar.uvtt');

/** The map an import made, as it is stored. */
async function imported(file: Buffer) {
  const res = await importFile(file);
  expect({ status: res.status, message: (res.body as { message?: string }).message }).toEqual({ status: 201, message: undefined });
  const { map, warnings } = res.body as { map: { id: string }; warnings?: string[] };
  const { width, height, gridSize, imageCellSize, imageOffsetX, imageOffsetY, wallSegments, lights } =
    await prisma.map.findUniqueOrThrow({ where: { id: map.id } });
  const [wall, door] = readWalls(wallSegments);
  const [light] = readLights(lights);
  return {
    map: { width, height, gridSize, imageCellSize, imageOffsetX, imageOffsetY },
    wall: [wall.x1, wall.y1, wall.x2, wall.y2],
    door: [door.x1, door.y1, door.x2, door.y2],
    light: [light.x, light.y],
    warnings,
  };
}

const LINED_UP = { width: 20, height: 10, gridSize: 70, imageCellSize: 70.4, imageOffsetX: 0, imageOffsetY: 0 };
const STRETCHED = { ...LINED_UP, imageCellSize: null };
/** Every wall, door and light of fileOf on its square of a map drawn at 70 pixels a square. */
const ON_THEIR_SQUARES = { wall: [70, 140, 1365, 140], door: [490, 210, 490, 280], light: [1365, 665] };

describe('a file whose square size fits its picture', () => {
  it('makes a map with that size, decimals included, and everything on its square', async () => {
    const picture = await plain(1408, 704).png().toBuffer();
    const file = fileOf(picture, { map_origin: { x: 0, y: 0 }, map_size: { x: 20, y: 10 }, pixels_per_grid: 70.4 });
    expect(await imported(file)).toEqual({ map: LINED_UP, ...ON_THEIR_SQUARES, warnings: [] });
  });

  it('does so for a part of a larger map, counted from the corner of that map', async () => {
    const picture = await plain(1408, 704).png().toBuffer();
    const file = fileOf(picture, { map_origin: { x: 30, y: 12 }, map_size: { x: 20, y: 10 }, pixels_per_grid: 70.4 }, { x: 30, y: 12 });
    expect(await imported(file)).toEqual({ map: LINED_UP, ...ON_THEIR_SQUARES, warnings: [] });
  });

  it('reads the size of a photo stored on its side as it is shown', async () => {
    const photo = await plain(704, 1408).jpeg().withMetadata({ orientation: 6 }).toBuffer();
    const file = fileOf(photo, { map_size: { x: 20, y: 10 }, pixels_per_grid: 70.4 });
    expect(await imported(file)).toEqual({ map: LINED_UP, ...ON_THEIR_SQUARES, warnings: [] });
  });

  it('gives the part of a square before the first whole one a column of its own', async () => {
    // The picture's corner stands 30.25 squares across the larger map.
    const picture = await plain(1400, 700).png().toBuffer();
    const file = fileOf(picture, { map_origin: { x: 30.25, y: 12 }, map_size: { x: 20, y: 10 }, pixels_per_grid: 70 }, { x: 30, y: 12 });
    expect(await imported(file)).toEqual({
      map: { ...LINED_UP, width: 21, imageCellSize: 70, imageOffsetX: 52.5 }, ...ON_THEIR_SQUARES, warnings: [],
    });
  });
});

describe('a file whose square size cannot be used', () => {
  it.each([
    ['is not given', undefined, NO_SQUARE_SIZE_WARNING],
    ['is for a picture twice as large', 140.8, SQUARE_SIZE_DOES_NOT_FIT_WARNING],
    ['was rounded to a whole number', 70, SQUARE_SIZE_DOES_NOT_FIT_WARNING],
  ])('makes a stretched map where it %s, and says so', async (_what, pixels_per_grid, warning) => {
    const picture = await plain(1408, 704).png().toBuffer();
    const file = fileOf(picture, { map_origin: { x: 0, y: 0 }, map_size: { x: 20, y: 10 }, pixels_per_grid });
    expect(await imported(file)).toEqual({ map: STRETCHED, ...ON_THEIR_SQUARES, warnings: [warning] });
  });

  // 500 and a third squares: rounded, the map holds 500, as it always has.
  it('makes a stretched map where the lined-up one would be larger than a map can be', async () => {
    const file = fileOf(await plain(5003, 100).png().toBuffer(), { map_size: { x: 500.3, y: 10 }, pixels_per_grid: 10 });
    expect(await imported(file)).toMatchObject({ map: { ...STRETCHED, width: 500 }, warnings: [LINED_UP_TOO_LARGE_WARNING] });
  });
});

it('a picture over the limits is refused whatever size the file gives it, and leaves nothing', async () => {
  /** The rows and files there are. The upload itself is gone once it is answered. */
  const kept = async () => ({
    maps: await prisma.map.count({ where: { campaignId } }),
    assets: await prisma.asset.count({ where: { uploadedById: gmId } }),
    files: fs.readdirSync(UPLOAD_DIR, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => entry.name).sort(),
  });
  const before = await kept();
  expect(before.files.length).toBeGreaterThan(0);
  const file = fileOf(await plain(16400, 10).png().toBuffer(), { map_size: { x: 200, y: 1 }, pixels_per_grid: 82 });
  const res = await importFile(file).field('confirm', 'true');
  expect(res.status).toBe(400);
  expect((res.body as { message: string }).message).toContain('16,384');
  expect(await kept()).toEqual(before);
});
