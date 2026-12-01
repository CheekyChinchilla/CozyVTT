/**
 * A campaign archive carrying a game system package, over HTTP.
 *
 * POST /api/campaigns/import: a GM's import of a campaign whose package this
 * server does not have is refused, and nothing of it is kept.
 *
 * POST /api/campaigns/import/game-system: a platform administrator sends a
 * campaign archive and is answered with the package file it carries, which
 * the Admin Panel's Game Systems tab then previews and installs through the
 * package routes. Anyone else is refused before the archive is read. Only
 * system-package.json is read, within the package format's own size and the
 * campaign import's archive limits.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import type { AddressInfo } from 'net';

const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), 'cozyvtt-import-game-system-'));
const UPLOAD_DIR = path.join(SCRATCH, 'uploads');
process.env.UPLOAD_DIR = UPLOAD_DIR;

import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, cleanupUsers, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { installPackage, packageOf, storePackageRow, uninstallPackage, type PackageFile } from '../../__tests__/helpers/installedPackage';
import { claimUnpackedSize, readZip, repeatedBytes, writeManyEntryZip, writeZip } from '../../__tests__/helpers/zipFixtures';
import { prepareCampaignExport } from '../../services/campaignExporter';
import { PACKAGE_MAX_BYTES } from '../../validators/game-systems/sheetLimits';

jest.setTimeout(120_000);

const app = createTestApp();
const ROUTE = '/api/campaigns/import/game-system';
const PACKAGE = 'pkg-archive-admin';
const IMPORT_TEMP = path.join(UPLOAD_DIR, 'temp', 'campaign-imports');
const NO_PACKAGE = 'This campaign archive carries no game system package. Only an archive exported from a campaign on an installed game system package has one.';

let adminId: string;
let gmId: string;
let gmEmail: string;
let admin: ReturnType<typeof request.agent>;
let gm: ReturnType<typeof request.agent>;
/** A campaign archive on PACKAGE, which this server then no longer has. */
let archive: string;

const tempFiles = () => (fs.existsSync(IMPORT_TEMP) ? fs.readdirSync(IMPORT_TEMP) : []);

async function signIn(email: string) {
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email, password: TEST_PASSWORD })).status).toBe(200);
  return agent;
}

/**
 * Sends the start of a large upload and waits for the answer without
 * sending the rest: an answer that comes is one given before the body was
 * read.
 */
async function answerBeforeTheBody(cookie: string | null): Promise<{ status: number; body: unknown }> {
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const { port } = server.address() as AddressInfo;
  const boundary = '----CozyUnread';
  const head = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="big.cozyvtt"\r\nContent-Type: application/zip\r\n\r\n`);
  try {
    return await new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1', port, path: ROUTE, method: 'POST',
          headers: {
            ...(cookie ? { Cookie: cookie } : {}),
            'Content-Type': `multipart/form-data; boundary=${boundary}`,
            'Content-Length': head.length + 400 * 1024 * 1024,
          },
        },
        (answer) => {
          const chunks: Buffer[] = [];
          answer.on('data', (c: Buffer) => chunks.push(c));
          answer.on('end', () => {
            resolve({ status: answer.statusCode ?? 0, body: JSON.parse(Buffer.concat(chunks).toString()) as unknown });
            req.destroy();
          });
        }
      );
      req.on('error', (error) => { if (!req.destroyed) reject(error); });
      req.write(head);
    });
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function cookieOf(email: string): Promise<string> {
  const login = await request(app).post('/api/auth/login').send({ email, password: TEST_PASSWORD });
  return (login.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
}

beforeAll(async () => {
  const adminUser = await createTestUser({ displayName: 'Archive Admin', role: 'ADMIN' });
  const gmUser = await createTestUser({ displayName: 'Archive GM' });
  adminId = adminUser.id;
  gmId = gmUser.id;
  gmEmail = gmUser.email;
  admin = await signIn(adminUser.email);
  gm = await signIn(gmUser.email);

  await uninstallPackage(PACKAGE);
  await installPackage(PACKAGE);
  const source = await prisma.campaign.create({ data: { name: 'Salt Marsh', ownerId: gmId, gameSystem: PACKAGE, vibeSettings: {} } });
  await prisma.campaignMembership.create({ data: { userId: gmId, campaignId: source.id, role: 'GM', characterIds: [] } });
  archive = path.join(SCRATCH, 'salt-marsh.cozyvtt');
  const prepared = await prepareCampaignExport(source.id, { userId: gmId, isAdmin: false });
  await prepared.writeTo(fs.createWriteStream(archive));
  await uninstallPackage(PACKAGE);
});

afterAll(async () => {
  await prisma.campaign.deleteMany({ where: { ownerId: { in: [adminId, gmId] } } });
  await uninstallPackage(PACKAGE);
  await cleanupUsers([adminId, gmId]);
  await prisma.$disconnect();
  fs.rmSync(SCRATCH, { recursive: true, force: true });
});

describe('POST /api/campaigns/import of a campaign on a package this server does not have', () => {
  it('is refused, naming the package and its version, and nothing of it is kept', async () => {
    const before = await prisma.campaign.count({ where: { ownerId: gmId } });
    const res = await gm.post('/api/campaigns/import').attach('file', archive);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: 'Import Failed',
      message: `This campaign is for the game system package "${PACKAGE}", version 1.0.0, which is not installed on this server or is disabled, so nothing was imported. ` +
        'An administrator can install it from this archive in the Admin Panel\'s Game Systems tab, or enable it there.',
    });
    expect(await prisma.campaign.count({ where: { ownerId: gmId } })).toBe(before);
    expect(tempFiles()).toEqual([]);
  });
});

describe('POST /api/campaigns/import/system-check', () => {
  const CHECK = '/api/campaigns/import/system-check';
  /** What the window says before the import, of a campaign on a package this server does not have, for the archive's version. */
  const refusal = (version: string | null) => (version === null
    ? `Importing will be refused: this campaign is for the game system package "${PACKAGE}", which is not installed on this server or is disabled. An administrator can install or enable it in the Admin Panel's Game Systems tab.`
    : `Importing will be refused: this campaign is for the game system package "${PACKAGE}", version ${version}, which is not installed on this server or is disabled. An administrator can install it from this archive in the Admin Panel's Game Systems tab, or enable it there.`);

  afterEach(async () => { await uninstallPackage(PACKAGE); });

  it('says the import will be refused, for a package this server does not have, which the import then refuses in its own words', async () => {
    const res = await gm.post(CHECK).send({ gameSystem: PACKAGE, packageVersion: '1.0.0' });
    expect(res.status).toBe(200);
    expect(res.body.message).toBe(refusal('1.0.0'));
    const imported = await gm.post('/api/campaigns/import').attach('file', archive);
    expect(imported.body.message).toMatch(/^This campaign is for the game system package .*, so nothing was imported\. /);
  });

  it('names no version where the archive gives none', async () => {
    const res = await gm.post(CHECK).send({ gameSystem: PACKAGE });
    expect(res.body).toEqual({ message: refusal(null) });
  });

  it('gives the same message for a package that is installed and disabled, and none for one that is enabled', async () => {
    await installPackage(PACKAGE);
    expect((await gm.post(CHECK).send({ gameSystem: PACKAGE, packageVersion: '1.0.0' })).body).toEqual({ message: null });
    await installPackage(PACKAGE, { enabled: false });
    expect((await gm.post(CHECK).send({ gameSystem: PACKAGE, packageVersion: '1.0.0' })).body).toEqual({ message: refusal('1.0.0') });
  });

  it.each(['FIFTH_EDITION', 'NONE', 'not a package id'])('says nothing of %s, which no package can be', async (gameSystem) => {
    const res = await gm.post(CHECK).send({ gameSystem });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ message: null });
  });

  it.each([
    ['no game system', {}],
    ['a game system that is not text', { gameSystem: 5 }],
    ['a game system of more than 50 characters', { gameSystem: 'a'.repeat(51) }],
    ['a version that is not three numbers', { gameSystem: PACKAGE, packageVersion: '1.0' }],
    ['a version that is not text', { gameSystem: PACKAGE, packageVersion: 100 }],
  ])('refuses %s with 400', async (_what, body) => {
    expect((await gm.post(CHECK).send(body)).status).toBe(400);
  });

  it('refuses a visitor who is not signed in', async () => {
    expect((await request(app).post(CHECK).send({ gameSystem: PACKAGE })).status).toBe(401);
  });
});

describe('POST /api/campaigns/import while an administrator changes the package', () => {
  const CHANGED = {
    error: 'Conflict',
    code: 'GAME_SYSTEM_CHANGED',
    message: 'The campaign\'s game system was updated or disabled while the campaign was being imported, so nothing was imported. Try again.',
  };
  beforeEach(async () => { await installPackage(PACKAGE); });
  afterAll(async () => { await uninstallPackage(PACKAGE); });

  // The row is written as the administrator's change commits; the server has not loaded it yet.
  it.each([
    ['disabled', { enabled: false }],
    ['updated', { change: (pkg: PackageFile) => { pkg.description = 'A copy changed meanwhile.'; } }],
  ])('answers 409 when the package was %s meanwhile, and keeps nothing', async (_what, change) => {
    await storePackageRow(PACKAGE, change);
    const before = await prisma.campaign.count({ where: { ownerId: gmId } });
    const res = await gm.post('/api/campaigns/import').attach('file', archive);
    expect(res.status).toBe(409);
    expect(res.body).toEqual(CHANGED);
    expect(await prisma.campaign.count({ where: { ownerId: gmId } })).toBe(before);
    expect(tempFiles()).toEqual([]);
  });
});

describe('POST /api/campaigns/import/game-system', () => {
  it('refuses a visitor who is not signed in before reading the archive', async () => {
    expect(await answerBeforeTheBody(null)).toMatchObject({ status: 401 });
    expect(tempFiles()).toEqual([]);
  });

  it('refuses a signed-in user who is not a platform administrator before reading the archive', async () => {
    const answer = await answerBeforeTheBody(await cookieOf(gmEmail));
    expect(answer).toMatchObject({ status: 403 });
    expect(answer.body).not.toHaveProperty('packageFile');
    expect(tempFiles()).toEqual([]);
  });

  it('answers the package file an archive carries, which previews and installs as the package', async () => {
    const res = await admin.post(ROUTE).attach('file', archive);
    expect(res.status).toBe(200);
    expect(Object.keys(res.body)).toEqual(['packageFile']);
    const carried = (await readZip(archive)).find((entry) => entry.path === 'system-package.json');
    expect(res.body.packageFile).toBe(carried?.data.toString('utf8'));
    expect(tempFiles()).toEqual([]);

    const file = Buffer.from(res.body.packageFile as string, 'utf8');
    const preview = await admin.post('/api/admin/game-systems/preview').attach('file', file, 'system-package.json');
    expect(preview.status).toBe(200);
    expect(preview.body).toMatchObject({ ok: true, summary: { id: PACKAGE, version: '1.0.0', installed: null, checksum: packageOf(PACKAGE).checksum } });

    const installed = await admin.post('/api/admin/game-systems').attach('file', file, 'system-package.json');
    expect(installed.status).toBe(201);
    expect(installed.body.system).toMatchObject({ id: PACKAGE, version: '1.0.0', enabled: true });

    // The GM's import now goes through, on the package.
    const imported = await gm.post('/api/campaigns/import').attach('file', archive);
    expect(imported.status).toBe(201);
    expect((await prisma.campaign.findUniqueOrThrow({ where: { id: imported.body.campaignId } })).gameSystem).toBe(PACKAGE);
    await prisma.campaign.delete({ where: { id: imported.body.campaignId } });
    await uninstallPackage(PACKAGE);
  });

  it('says so of the archive of a campaign on a system CozyVTT ships, which carries no package', async () => {
    const plain = await prisma.campaign.create({ data: { name: 'Plain Keep', ownerId: gmId, gameSystem: 'FIFTH_EDITION', vibeSettings: {} } });
    const file = path.join(SCRATCH, 'no-package.cozyvtt');
    await (await prepareCampaignExport(plain.id, { userId: gmId, isAdmin: false })).writeTo(fs.createWriteStream(file));
    const paths = (await readZip(file)).map((entry) => entry.path);
    expect(paths).toContain('campaign.json');
    expect(paths).not.toContain('system-package.json');
    const res = await admin.post(ROUTE).attach('file', file);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Invalid Archive', message: NO_PACKAGE });
    expect(tempFiles()).toEqual([]);
  });

  it('refuses a package file larger than a package may be', async () => {
    const file = path.join(SCRATCH, 'large-package.cozyvtt');
    await writeZip(file, [{ name: 'system-package.json', data: Buffer.alloc(PACKAGE_MAX_BYTES + 1, 0x20) }]);
    const res = await admin.post(ROUTE).attach('file', file);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Invalid Archive', message: 'The game system package in this archive is larger than 1 MB, the most a package can be.' });
  });

  it('stops a package file that unpacks to far more than its directory claims at the package limit', async () => {
    const file = path.join(SCRATCH, 'bomb.cozyvtt');
    await writeZip(file, [{ name: 'system-package.json', data: () => repeatedBytes(200 * 1024 * 1024) }]);
    claimUnpackedSize(file, 'system-package.json', 100);
    expect(fs.statSync(file).size).toBeLessThan(1024 * 1024);
    const res = await admin.post(ROUTE).attach('file', file);
    expect(res.status).toBe(400);
    expect(res.body.message).toBe('The game system package in this archive is larger than 1 MB, the most a package can be.');
    expect(tempFiles()).toEqual([]);
  });

  it('refuses an archive listing more files than a campaign archive may hold, before reading any', async () => {
    const file = path.join(SCRATCH, 'many.cozyvtt');
    await writeManyEntryZip(file, 1001);
    const res = await admin.post(ROUTE).attach('file', file);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Invalid Archive', message: 'The archive lists 1,001 files, more than the 1,000 it may hold.' });
  });

  it('refuses a file that is not an archive, saying so', async () => {
    const res = await admin.post(ROUTE).attach('file', Buffer.from('{"id": "not-an-archive"}'), 'package.cozyvtt');
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Invalid Archive', message: 'The file is not a ZIP archive, or it is damaged.' });
  });

  // Last: it uses up the administrator's hour.
  it('counts towards the hourly limit of campaign archives opened', async () => {
    const statuses: number[] = [];
    let refusal: unknown = null;
    for (let i = 0; i < 21 && refusal === null; i++) {
      const res = await admin.post(ROUTE).attach('file', Buffer.from('not an archive'), 'x.cozyvtt');
      statuses.push(res.status);
      if (res.status === 429) refusal = res.body;
    }
    expect(refusal).toMatchObject({ error: 'Too Many Requests', message: expect.stringMatching(/^You have opened 20 campaign archives in the last hour/) });
    expect(statuses.filter((status) => status !== 429).every((status) => status === 400)).toBe(true);
  });
});
