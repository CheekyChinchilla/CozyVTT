/**
 * The picture inside a UVTT, and the checks every other upload gets.
 *
 * A UVTT carries its map image as base64 inside the JSON, so the import writes
 * that image to disk itself instead of going through the upload middleware.
 * That made it the one path where a file reached disk without its bytes being
 * checked, without the map size limit applying, and without a thumbnail, which
 * left these maps looking broken in the asset library next to every other one.
 *
 * Only a campaign's GM can reach it, so this was never wide open. It was
 * simply the one door with no lock on it.
 *
 * The picture is identified by the real `file-type`: a real PNG is
 * identified, and text is not identified at all.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { randomBytes } from 'crypto';
import request from 'supertest';
import sharp from 'sharp';

const UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cozyvtt-uvtt-image-'));
process.env.UPLOAD_DIR = UPLOAD_DIR;

import { createTestApp } from '../../__tests__/helpers/test-app';
import {
  prisma,
  createTestUser,
  createTestCampaign,
  cleanupUsers,
  cleanupCampaigns,
  TEST_PASSWORD,
} from '../../__tests__/helpers/db';

import { NO_TURN } from '../../middleware/oneAfterAnother';
import { inPlaceToRead, LONG_WORK_LIMITS, piecesWaiting } from '../../utils/longWork';

const app = createTestApp();

/** A real 1x1 PNG. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

type Point = { x: number; y: number };

/** A map file whose picture is whatever bytes you give it. */
function uvttWithImage(image: Buffer): Buffer {
  const wall: Point[] = [
    { x: 1, y: 1 },
    { x: 2, y: 1 },
  ];
  return Buffer.from(
    JSON.stringify({
      format: 0.3,
      resolution: {
        map_origin: { x: 0, y: 0 },
        map_size: { x: 10, y: 10 },
        pixels_per_grid: 140,
      },
      line_of_sight: [wall],
      portals: [],
      lights: [],
      image: image.toString('base64'),
    })
  );
}

let gmId: string;
let campaignId: string;
let gm: ReturnType<typeof request.agent>;

const importUvtt = (file: Buffer, name: string) =>
  gm
    .post(`/api/campaigns/${campaignId}/maps/import-uvtt`)
    .attach('file', file, `${name}.uvtt`)
    .field('name', name);

const mapCount = () => prisma.map.count({ where: { campaignId } });

beforeAll(async () => {
  const stamp = Date.now();
  const user = await createTestUser({
    email: `uvtt-image-${stamp}@test.cozyvtt.local`,
    displayName: 'UVTT Image GM',
  });
  gmId = user.id;
  campaignId = (await createTestCampaign(gmId, { name: `UVTT image ${stamp}` })).id;
  await prisma.campaignMembership.create({
    data: { userId: gmId, campaignId, role: 'GM', characterIds: [] },
  });
  gm = request.agent(app);
  const login = await gm.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD });
  expect(login.status).toBe(200);
});

afterAll(async () => {
  await prisma.asset.deleteMany({ where: { uploadedById: gmId } });
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId]);
  await prisma.$disconnect();
  fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
});

beforeEach(() => prisma.map.deleteMany({ where: { campaignId } }));

describe('a UVTT carrying a real picture', () => {
  it('imports, and records the type the bytes actually are', async () => {
    const res = await importUvtt(uvttWithImage(PNG), 'good');
    expect(res.status).toBe(201);
    const asset = await prisma.asset.findFirst({
      where: { campaignId, tags: { has: 'uvtt-import' } },
      orderBy: { createdAt: 'desc' },
    });
    expect(asset?.mimeType).toBe('image/png');
    expect(asset?.filename).toMatch(/\.png$/);
  });

  it('gets a thumbnail, like every other map', async () => {
    await importUvtt(uvttWithImage(PNG), 'thumbed');
    const asset = await prisma.asset.findFirst({
      where: { campaignId, tags: { has: 'uvtt-import' } },
      orderBy: { createdAt: 'desc' },
    });
    expect(asset?.thumbnailPath).toBeTruthy();
    expect(fs.existsSync(asset!.thumbnailPath!)).toBe(true);
  });
});

describe('a UVTT whose picture is most of it', () => {
  afterEach(() => jest.restoreAllMocks());

  it('is read a piece at a time, and its picture is stored byte for byte', async () => {
    // Noise, which does not get smaller for being a PNG: some 600 KB.
    const picture = await sharp(randomBytes(450 * 450 * 3), { raw: { width: 450, height: 450, channels: 3 } }).png().toBuffer();
    const file = uvttWithImage(picture);
    const readFile = jest.spyOn(fs.promises, 'readFile');
    const toString = Buffer.prototype.toString;
    let longest = 0;
    jest.spyOn(Buffer.prototype, 'toString').mockImplementation(function (this: Buffer, ...args) {
      const made = Reflect.apply(toString, this, args) as string;
      longest = Math.max(longest, made.length);
      return made;
    });

    const res = await importUvtt(file, 'large');

    const wholeFiles = readFile.mock.calls.map(([file]) => String(file)).filter((file) => file.startsWith(UPLOAD_DIR));
    jest.restoreAllMocks();
    expect(res.status).toBe(201);
    expect(wholeFiles).toEqual([]);
    expect(longest).toBeLessThanOrEqual(64 * 1024);
    const asset = await prisma.asset.findFirstOrThrow({ where: { campaignId }, orderBy: { createdAt: 'desc' } });
    expect(asset.fileSize).toBe(picture.length);
    expect(fs.readFileSync(asset.filePath).equals(picture)).toBe(true);
  });
});

describe('a UVTT while maps are being read', () => {
  const wait = LONG_WORK_LIMITS.waitMs;
  afterEach(() => { LONG_WORK_LIMITS.waitMs = wait; });

  /** Every place but one taken, until what is answered is called. */
  function takePlace(): () => void {
    let giveBack: () => void = () => undefined;
    void inPlaceToRead('somebody', () => new Promise<void>((resolve) => { giveBack = resolve; }));
    return () => giveBack();
  }

  it('is read once every place is free', async () => {
    const giveBack = takePlace();
    let isAnswered = false;
    const importing = importUvtt(uvttWithImage(PNG), 'waiting').then((res) => { isAnswered = true; return res; });
    while (piecesWaiting() === 0) await new Promise((resolve) => setTimeout(resolve, 10));
    expect(isAnswered).toBe(false);
    giveBack();
    expect((await importing).status).toBe(201);
    expect(piecesWaiting()).toBe(0);
  });

  it('is given up where they do not all come free, with nothing kept of it and every place given back', async () => {
    const giveBack = takePlace();
    LONG_WORK_LIMITS.waitMs = 100;
    const res = await importUvtt(uvttWithImage(PNG), 'given-up');
    expect([res.status, res.headers['retry-after'], res.body.message]).toEqual([503, '60', NO_TURN.message]);
    expect(await mapCount()).toBe(0);
    expect(fs.readdirSync(path.join(UPLOAD_DIR, 'temp', 'uvtt'))).toEqual([]);
    giveBack();
    expect((await importUvtt(uvttWithImage(PNG), 'again')).status).toBe(201);
  });
});

describe('a UVTT whose picture is not one', () => {
  it('is refused when the bytes are not an image at all', async () => {
    const notAnImage = Buffer.from('<html><script>alert(1)</script></html>');
    const res = await importUvtt(uvttWithImage(notAnImage), 'html');
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/image/i);
    expect(await mapCount()).toBe(0);
  });

  it('is refused when the base64 decodes to nothing usable', async () => {
    const res = await importUvtt(uvttWithImage(Buffer.from([0x00, 0x01, 0x02, 0x03])), 'junk');
    expect(res.status).toBe(400);
    expect(await mapCount()).toBe(0);
  });

  it('leaves nothing on disk or in the asset table when it refuses', async () => {
    const before = await prisma.asset.count({ where: { campaignId } });
    await importUvtt(uvttWithImage(Buffer.from('not an image')), 'nothing-left');
    expect(await prisma.asset.count({ where: { campaignId } })).toBe(before);
  });
});

describe('a UVTT import whose map name holds U+0000', () => {
  it('is refused, leaving no map, asset or uploaded file', async () => {
    const before = await prisma.asset.count({ where: { campaignId } });
    const uploads = path.join(UPLOAD_DIR, 'temp', 'uvtt');
    const res = await gm
      .post(`/api/campaigns/${campaignId}/maps/import-uvtt`)
      .attach('file', uvttWithImage(PNG), 'cellar.uvtt')
      .field('name', 'Cel\u0000lar');
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Validation Error', message: 'Text cannot contain the null character (U+0000).' });
    expect(await mapCount()).toBe(0);
    expect(await prisma.asset.count({ where: { campaignId } })).toBe(before);
    expect(fs.existsSync(uploads) ? fs.readdirSync(uploads) : []).toEqual([]);
  });
});

describe('a UVTT whose picture is too big for a map', () => {
  it('is refused at the map size limit, not the multipart one', async () => {
    // The MAP cap is 50 MB; multer allows 100 MB for the whole JSON, so a
    // picture between the two used to slip through on this route alone.
    const huge = Buffer.concat([PNG, Buffer.alloc(51 * 1024 * 1024)]);
    const res = await importUvtt(uvttWithImage(huge), 'huge');
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/too large|size/i);
    expect(await mapCount()).toBe(0);
  }, 30000);
});
