/**
 * An upload the server could not save to its disk is answered in words for the
 * person who sent it. The error of a full or unwritable disk names a folder of
 * the server, and was sent as it was by every route that takes a file to disk.
 * What is wrong with the upload itself is still said.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { Writable } from 'stream';
import request from 'supertest';

const UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cozyvtt-upload-not-saved-'));
process.env.UPLOAD_DIR = UPLOAD_DIR;

import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import logger from '../../utils/logger';

const app = createTestApp();
let adminId: string;
let campaignId: string;
let admin: ReturnType<typeof request.agent>;

beforeAll(async () => {
  const user = await createTestUser({ displayName: 'Upload Not Saved', role: 'ADMIN' });
  adminId = user.id;
  campaignId = (await createTestCampaign(adminId)).id;
  await prisma.campaignMembership.create({ data: { userId: adminId, campaignId, role: 'GM' } });
  admin = request.agent(app);
  expect((await admin.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
});

afterEach(() => { jest.restoreAllMocks(); });

afterAll(async () => {
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([adminId]);
  await prisma.$disconnect();
  fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
});

/** The disk refuses the next file written to it. */
function diskIsFull(): void {
  jest.spyOn(fs, 'createWriteStream').mockImplementationOnce((file) => {
    const refused = Object.assign(new Error(`ENOSPC: no space left on device, open '${String(file)}'`), { code: 'ENOSPC' });
    // What the upload is piped into: refused at its first bytes, as an opened file is.
    return new Writable({ write: (_chunk, _encoding, done) => { done(refused); } }) as fs.WriteStream;
  });
}

const ROUTES: Array<[string, () => string, string, string]> = [
  ['a file for the Asset Library', () => '/api/assets/upload', 'file', 'one.png'],
  ['a Universal VTT map', () => `/api/campaigns/${campaignId}/maps/import-uvtt`, 'file', 'one.uvtt'],
  ['a campaign archive', () => '/api/campaigns/import', 'file', 'one.cozyvtt'],
  ['a campaign archive to look into', () => '/api/campaigns/import/preview', 'file', 'one.cozyvtt'],
  ['a campaign archive for its game system', () => '/api/campaigns/import/game-system', 'file', 'one.cozyvtt'],
];

describe.each(ROUTES)('%s', (_what, url, field, name) => {
  it('that the disk refuses is answered without the server\'s folder', async () => {
    const logged = jest.spyOn(logger, 'error');
    diskIsFull();
    const res = await admin.post(url()).field('type', 'MAP').field('scope', 'GLOBAL').attach(field, Buffer.from('a file'), name);

    expect({ status: res.status, body: res.body as unknown }).toEqual({
      status: 400,
      body: { error: 'Upload Error', message: 'Failed to save the uploaded file. Try again in a moment.' },
    });
    expect(logged).toHaveBeenCalledWith('Uploaded file could not be saved', expect.objectContaining({ err: expect.objectContaining({ code: 'ENOSPC' }) }));
  });

  it('that cannot be read is still answered with what is wrong with it', async () => {
    const res = await admin.post(url())
      .set('Content-Type', 'multipart/form-data; boundary=x')
      .send(`--x\r\nContent-Disposition: form-data; name="${field}"; filename="${name}"\r\n\r\ncut off`);

    expect({ status: res.status, body: res.body as unknown }).toEqual({ status: 400, body: { error: 'Upload Error', message: 'Unexpected end of form' } });
  });
});
