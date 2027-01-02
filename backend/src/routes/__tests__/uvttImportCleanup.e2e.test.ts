/**
 * A Universal VTT import that fails to save leaves nothing behind.
 *
 * The import writes the map picture and its thumbnail to disk, then the
 * asset row, then the map. When the asset row could not be written, the two
 * files stayed on disk with nothing naming them; when the map could not be
 * written, the asset row (and its files) stayed with no map using it. Each
 * is now removed when the step after it fails, as the upload route removes
 * its own file.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';

const UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cozyvtt-uvtt-cleanup-'));
process.env.UPLOAD_DIR = UPLOAD_DIR;

import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma as appPrisma } from '../../config/database';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { restored } from '../../__tests__/helpers/restored';
import { RESTORING_MESSAGE } from '../../services/restoreState';

const app = createTestApp();

/** A real 1x1 PNG. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

const UVTT = Buffer.from(
  JSON.stringify({
    format: 0.3,
    resolution: { map_origin: { x: 0, y: 0 }, map_size: { x: 10, y: 10 }, pixels_per_grid: 140 },
    line_of_sight: [[{ x: 1, y: 1 }, { x: 2, y: 1 }]],
    portals: [],
    lights: [],
    image: PNG.toString('base64'),
  })
);

let gmId: string;
let campaignId: string;
let gm: request.Agent;

beforeAll(async () => {
  const user = await createTestUser({ displayName: 'UVTT cleanup GM' });
  gmId = user.id;
  campaignId = (await createTestCampaign(gmId)).id;
  await prisma.campaignMembership.create({ data: { userId: gmId, campaignId, role: 'GM', characterIds: [] } });
  gm = request.agent(app);
  expect((await gm.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
});

afterEach(() => jest.restoreAllMocks());

afterAll(async () => {
  await prisma.systemLog.deleteMany({ where: { userId: gmId } });
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId]);
  await prisma.$disconnect();
  fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
});

/** Every file under the uploads folder but the importer's temporary ones. */
function storedFiles(): string[] {
  const found: string[] = [];
  const walk = (dir: string) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else found.push(full);
    }
  };
  walk(path.join(UPLOAD_DIR, 'maps'));
  return found;
}

const importUvtt = () =>
  gm.post(`/api/campaigns/${campaignId}/maps/import-uvtt`).field('name', 'Cleanup Map').attach('file', UVTT, 'cleanup.uvtt');

/** The import writes its asset in one transaction and its map in the next: fail the `nth`. */
function failTheWrite(nth: 1 | 2): void {
  const real = appPrisma.$transaction.bind(appPrisma) as (...args: unknown[]) => Promise<unknown>;
  const writes = jest.spyOn(appPrisma, '$transaction');
  if (nth === 2) writes.mockImplementationOnce(((...args: unknown[]) => real(...args)) as never);
  writes.mockRejectedValueOnce(new Error('database unavailable'));
}

describe('POST /api/campaigns/:campaignId/maps/import-uvtt when saving fails', () => {
  it('removes the picture and thumbnail when the asset row cannot be written', async () => {
    failTheWrite(1);

    const res = await importUvtt();

    expect(res.status).toBe(500);
    expect(storedFiles()).toEqual([]);
  });

  it('removes the asset, row and files, when the map cannot be written', async () => {
    failTheWrite(2);
    const written = jest.spyOn(appPrisma, '$transaction');

    const res = await importUvtt();

    // The asset, the map, and the removal of the asset.
    expect(written).toHaveBeenCalledTimes(3);
    expect(res.status).toBe(500);
    expect(await prisma.asset.count({ where: { campaignId } })).toBe(0);
    expect(storedFiles()).toEqual([]);
  });

  it('says so where the picture stays, for want of a way to remove it', async () => {
    failTheWrite(2);
    jest.spyOn(appPrisma, '$transaction').mockRejectedValueOnce(new Error('database unavailable'));

    const { status, body } = await importUvtt();

    expect([status, body]).toEqual([500, {
      error: 'Internal Server Error',
      message: 'Failed to import UVTT file. Its picture could not be removed again: it is still among the campaign\'s assets, as "Cleanup Map", and you can delete it in the Asset Library.',
    }]);
    expect(await prisma.asset.findMany({ where: { campaignId }, select: { name: true } })).toEqual([{ name: 'Cleanup Map' }]);
    expect(storedFiles()).toHaveLength(2);
    const logged = await prisma.systemLog.findMany({ where: { userId: gmId, level: 'WARNING' }, select: { message: true } });
    expect(logged).toEqual([{ message: 'The import of the map "Cleanup Map" failed, and its picture could not be removed again' }]);

    await prisma.asset.deleteMany({ where: { campaignId } });
    for (const file of storedFiles()) fs.rmSync(file);
  });

  it('says that the instance is being restored where a restore replaced the database the picture is in, and names no picture', async () => {
    const warnings = () => prisma.systemLog.count({ where: { userId: gmId, level: 'WARNING' } });
    const before = await warnings();
    const real = appPrisma.$transaction.bind(appPrisma) as (...args: unknown[]) => Promise<unknown>;
    jest.spyOn(appPrisma, '$transaction')
      .mockImplementationOnce(((...args: unknown[]) => real(...args)) as never)
      .mockImplementationOnce((async () => { await restored(); throw new Error('the connection has gone'); }) as never);

    const { status, body } = await importUvtt();

    expect([status, body]).toEqual([503, { error: 'Service Unavailable', message: RESTORING_MESSAGE }]);
    expect(await warnings()).toBe(before);

    await prisma.asset.deleteMany({ where: { campaignId } });
    for (const file of storedFiles()) fs.rmSync(file);
  });

  it('keeps the picture, thumbnail and asset of an import that works', async () => {
    const res = await importUvtt();

    expect(res.status).toBe(201);
    expect(await prisma.asset.count({ where: { campaignId } })).toBe(1);
    expect(storedFiles()).toHaveLength(2);
  });
});
