/**
 * What the server has left for everyone else while many changes wait for a
 * row that someone has for long, as the deletion of a campaign has the
 * campaign's and its files'.
 *
 * Each such change waited in the database, on a connection of its own, and
 * the server has ten: ten deletes of the files of a campaign being deleted
 * left none, and nobody was answered until the deletion ended.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';

const UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cozyvtt-files-waited-for-'));
process.env.UPLOAD_DIR = UPLOAD_DIR;
process.env.ASSET_UPLOAD_RATE_LIMIT = '1000';

import { randomUUID } from 'crypto';
import type { AssetType, Prisma } from '@prisma/client';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { takeRows, waitingFor } from '../../__tests__/helpers/lockWaits';
import { WAITING_TRANSACTION } from '../../services/changeThatWaits';
import { getFilePath } from '../../utils/fileUtils';
import { DRAWN_MAP_TAG } from '../../validators/assetLimits';

jest.setTimeout(30_000);

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
/** As many as the connections the server has, and more than it has in a test. */
const MANY = 10;

let gm: ReturnType<typeof request.agent>;
let gmId = '';
let campaignId = '';

beforeAll(async () => {
  const { id, email } = await createTestUser({ displayName: 'Keeper' });
  gmId = id;
  gm = request.agent(createTestApp());
  expect((await gm.post('/api/auth/login').send({ email, password: TEST_PASSWORD })).status).toBe(200);
  campaignId = (await createTestCampaign(gmId, { name: 'Waited for' })).id;
  await prisma.campaignMembership.create({ data: { userId: gmId, campaignId, role: 'GM', characterIds: [] } });
});

afterEach(async () => {
  jest.restoreAllMocks();
  await prisma.asset.deleteMany({ where: { uploadedById: gmId } });
  fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
  fs.mkdirSync(UPLOAD_DIR);
});

afterAll(async () => {
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId]);
  await prisma.$disconnect();
  fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
});

type Send = (id: string) => PromiseLike<request.Response>;
type Rows = (ids: string[]) => (tx: Prisma.TransactionClient) => Promise<unknown>;
const theFiles: Rows = (ids) => (tx) => tx.asset.updateMany({ where: { id: { in: ids } }, data: { description: 'Held' } });
const theCampaign: Rows = () => (tx) => tx.$queryRaw`SELECT id FROM "Campaign" WHERE id = ${campaignId} FOR UPDATE`;

const CHANGES: [what: string, on: AssetType, mine: boolean, held: Rows, send: Send, failure: string][] = [
  ['the delete of a file', 'MAP', false, theFiles, (id) => gm.delete(`/api/assets/${id}?force=true`), 'Failed to delete asset'],
  ['the move of a file out of its campaign', 'MAP', false, theFiles, (id) => gm.patch(`/api/assets/${id}/scope`).send({ scope: 'USER' }), 'Failed to update asset scope'],
  ['the move of a file into a campaign', 'MAP', true, theCampaign, (id) => gm.patch(`/api/assets/${id}/scope`).send({ scope: 'CAMPAIGN', campaignId }), 'Failed to update asset scope'],
  ['the save of a document', 'DOCUMENT', false, theFiles, (id) => gm.put(`/api/assets/documents/${id}/content`).send({ content: 'The bridge is out.' }), 'Failed to save document'],
  ['the save of a picture', 'MAP', false, theFiles, (id) => gm.put(`/api/assets/${id}/picture`).attach('file', PNG, 'cellar.png'), 'Failed to save the picture'],
  ['a new document of a campaign', 'DOCUMENT', false, theCampaign, () => gm.post('/api/assets/documents').send({ name: 'Notice', format: 'md', content: 'The bridge is out.', scope: 'CAMPAIGN', campaignId }), 'Failed to create document'],
  ['an upload to a campaign', 'MAP', false, theCampaign, () => gm.post('/api/assets/upload').field({ type: 'MAP', scope: 'CAMPAIGN', campaignId }).attach('file', PNG, 'cellar.png'), 'Failed to save asset'],
];

/** A file on disk and its row, in the campaign or in its GM's own library. */
async function file(type: AssetType, mine: boolean): Promise<string> {
  const folder = getFilePath(type, mine ? 'GLOBAL' : 'CAMPAIGN', campaignId);
  const name = `${randomUUID()}.${type === 'DOCUMENT' ? 'md' : 'png'}`;
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(`${folder}/${name}`, 'as it was');
  return (await prisma.asset.create({
    data: {
      type, scope: mine ? 'USER' : 'CAMPAIGN', campaignId: mine ? null : campaignId, uploadedById: gmId, filename: name, originalName: name, fileSize: 9, filePath: `${folder}/${name}`,
      name: 'Cellar', mimeType: type === 'DOCUMENT' ? 'text/markdown' : 'image/png', tags: type === 'MAP' && !mine ? [DRAWN_MAP_TAG] : [], picturesReadAt: type === 'DOCUMENT' ? new Date() : null,
    },
  })).id;
}

const pause = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });
const stored = () => prisma.asset.findMany({ where: { uploadedById: gmId }, omit: { picturesReadAt: true }, orderBy: { id: 'asc' } });
const onDisk = () => fs.readdirSync(UPLOAD_DIR, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map(({ parentPath, name }) => path.join(parentPath, name)).sort();

describe.each(CHANGES)('%s whose row is held', (_what, on, mine, held, send, failure) => {
  it('leaves the database to everyone else while many wait, and is made once the row is free', async () => {
    const ids = await Promise.all(Array.from({ length: MANY }, () => file(on, mine)));
    const hold = takeRows(prisma, held(ids));
    await hold.taken();
    const sent = ids.map((id) => send(id).then((res) => res));
    try {
      await pause(500);
      expect((await gm.get(`/api/campaigns/${campaignId}`).timeout(3_000)).status).toBe(200);
    } finally {
      await hold.letGo();
      await Promise.all(sent);
    }
    for (const { status, body } of await Promise.all(sent)) expect({ made: status === 200 || status === 201, body: body as unknown }).toMatchObject({ made: true });
  });

  it('gives up as it always did, having changed nothing, once it has waited as long as it may', async () => {
    jest.replaceProperty(WAITING_TRANSACTION, 'timeout', 700);
    const id = await file(on, mine);
    const before = [await stored(), onDisk()];
    const hold = takeRows(prisma, held([id]));
    const pid = await hold.taken();
    try {
      const { status, body } = await send(id);
      expect({ status, body: body as unknown }).toEqual({ status: 500, body: { error: 'Internal Server Error', message: failure } });
      expect(await waitingFor(prisma, pid)).toEqual([]);
    } finally {
      await hold.letGo();
    }
    const [rows, files] = [await stored(), onDisk()];
    expect([rows.map((row) => ({ ...row, description: null })), files]).toEqual(before);
  });
});
