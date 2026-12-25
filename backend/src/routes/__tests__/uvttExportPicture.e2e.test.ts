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

import { randomUUID } from 'crypto';
import request from 'supertest';
import sharp from 'sharp';
import { createTestApp } from '../../__tests__/helpers/test-app';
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

/** A map whose picture is these bytes. */
async function mapOf(picture: Buffer, ext: string, map: { width: number; height: number; gridSize?: number }) {
  const filename = `${randomUUID()}.${ext}`;
  const filePath = path.join(UPLOAD_DIR, filename);
  fs.writeFileSync(filePath, picture);
  const asset = await prisma.asset.create({
    data: { type: 'MAP', scope: 'USER', uploadedById: gmId, filename, originalName: filename, mimeType: `image/${ext}`, fileSize: picture.length, filePath, name: filename },
  });
  const imageUrl = `/api/assets/maps/${asset.id}`;
  return prisma.map.create({ data: { campaignId, name: 'Quay', imageUrl, baseLayerUrl: imageUrl, gridSize: 50, annotations: [], tokens: [], ...map } });
}

interface Resolution { map_origin: { x: number; y: number }; map_size: { x: number; y: number }; pixels_per_grid: number }

async function resolutionOf(mapId: string): Promise<Resolution> {
  const res = await gm.get(`/api/campaigns/${campaignId}/maps/${mapId}/export-uvtt`).buffer(true).parse((r, done) => {
    const chunks: Buffer[] = [];
    r.on('data', (c: Buffer) => chunks.push(c));
    r.on('end', () => done(null, Buffer.concat(chunks)));
  });
  expect(res.status).toBe(200);
  return (JSON.parse((res.body as Buffer).toString('utf8')) as { resolution: Resolution }).resolution;
}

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
});
