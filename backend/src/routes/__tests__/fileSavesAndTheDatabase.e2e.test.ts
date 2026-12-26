/**
 * What a save of a document or a drawn picture holds while the disk writes.
 *
 * The new file was written inside the transaction that holds the file's row,
 * so ten large pictures saved at once to a slow disk had every connection the
 * server has, and nobody was answered until one was written. And a write that
 * never ended, as on a network folder that is gone, kept every later save of
 * that file waiting until the server was started again.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';

const UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cozyvtt-file-saves-'));
process.env.UPLOAD_DIR = UPLOAD_DIR;

import { randomUUID } from 'crypto';
import type { AssetType } from '@prisma/client';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { prisma as appPrisma } from '../../config/database';
import { FILE_SAVE_LIMITS } from '../../services/fileSaves';
import { getFilePath } from '../../utils/fileUtils';
import { DRAWN_MAP_TAG } from '../../validators/assetLimits';

jest.setTimeout(30_000);

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
/** More than the connections the server has. */
const MANY = 12;

let agent: ReturnType<typeof request.agent>;
let gmId = '';
let campaignId = '';

beforeAll(async () => {
  const gm = await createTestUser({ displayName: 'Keeper' });
  gmId = gm.id;
  agent = request.agent(createTestApp());
  expect((await agent.post('/api/auth/login').send({ email: gm.email, password: TEST_PASSWORD })).status).toBe(200);
  campaignId = (await createTestCampaign(gmId, { name: 'File saves' })).id;
  await prisma.campaignMembership.create({ data: { userId: gmId, campaignId, role: 'GM', characterIds: [] } });
});

afterEach(() => { jest.restoreAllMocks(); });

afterAll(async () => {
  await prisma.asset.deleteMany({ where: { uploadedById: gmId } });
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId]);
  await prisma.$disconnect();
  fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
});

async function file(type: AssetType) {
  const folder = getFilePath(type, 'CAMPAIGN', campaignId);
  const name = `${randomUUID()}.${type === 'DOCUMENT' ? 'md' : 'png'}`;
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(`${folder}/${name}`, 'as it was');
  return prisma.asset.create({
    data: {
      type, scope: 'CAMPAIGN', campaignId, uploadedById: gmId, filename: name, originalName: name, fileSize: 9, filePath: `${folder}/${name}`, name: 'Cellar',
      mimeType: type === 'DOCUMENT' ? 'text/markdown' : 'image/png', tags: type === 'MAP' ? [DRAWN_MAP_TAG] : [],
    },
  });
}
type File = Awaited<ReturnType<typeof file>>;

const saveText = ({ id }: File, content = 'The bridge is out.') => agent.put(`/api/assets/documents/${id}/content`).send({ content }).then((res) => res);
const savePicture = ({ id }: File) => agent.put(`/api/assets/${id}/picture`).attach('file', PNG, 'cellar.png').then((res) => res);
const SAVES: [what: string, type: AssetType, writes: 'writeFile' | 'copyFile', save: (file: File) => Promise<request.Response>][] = [
  ['documents', 'DOCUMENT', 'writeFile', saveText],
  ['pictures', 'MAP', 'copyFile', savePicture],
];

const leftBeside = () => fs.readdirSync(UPLOAD_DIR, { recursive: true }).filter((name) => String(name).endsWith('.tmp'));
const text = ({ filePath }: File) => fs.readFileSync(filePath, 'utf8');

/** Until `free` is called, the first `times` files written beside another wait. `writing` is how many do. */
function slowDisk(which: 'writeFile' | 'copyFile', times = Infinity) {
  let free!: () => void;
  const freed = new Promise<void>((resolve) => { free = resolve; });
  const waits = { writing: 0 };
  const hold = async (target: unknown): Promise<void> => {
    if (!String(target).endsWith('.tmp') || waits.writing >= times) return;
    waits.writing += 1;
    await freed;
  };
  if (which === 'writeFile') {
    const real = fs.promises.writeFile.bind(fs.promises);
    jest.spyOn(fs.promises, 'writeFile').mockImplementation(async (target, data, options) => { await hold(target); return real(target, data, options); });
  } else {
    const real = fs.promises.copyFile.bind(fs.promises);
    jest.spyOn(fs.promises, 'copyFile').mockImplementation(async (source, target, mode) => { await hold(target); return real(source, target, mode); });
  }
  return { free, waits };
}

async function until(so: () => boolean, what: string): Promise<void> {
  for (let tries = 0; tries < 300; tries += 1) {
    if (so()) return;
    await new Promise((resolve) => { setTimeout(resolve, 20); });
  }
  throw new Error(`${what} never came`);
}

describe.each(SAVES)('many %s saved at once to a slow disk', (_what, type, which, save) => {
  it('leave the database to everyone else while they are written', async () => {
    const files = await Promise.all(Array.from({ length: MANY }, () => file(type)));
    const disk = slowDisk(which);
    const saves = files.map((its) => save(its));
    try {
      // A picture's thumbnail is written with it.
      await until(() => disk.waits.writing === (type === 'MAP' ? 2 : 1) * MANY, 'a write of every file');
      const transactions = jest.spyOn(appPrisma, '$transaction');
      expect((await agent.get(`/api/campaigns/${campaignId}`).timeout(3_000)).status).toBe(200);
      expect(transactions).not.toHaveBeenCalled();
    } finally {
      disk.free();
    }
    for (const saved of await Promise.all(saves)) expect(saved.status).toBe(200);
    expect(leftBeside()).toEqual([]);
  });
});

describe.each(SAVES)('a save of %s that the disk never finishes', (_what, type, which, save) => {
  it('gives the file up to the next save, and writes nothing over it later', async () => {
    const its = await file(type);
    jest.replaceProperty(FILE_SAVE_LIMITS, 'writeMs', 400);
    const disk = slowDisk(which, 1);
    const stuck = save(its);
    try {
      await until(() => disk.waits.writing === 1, 'the first write');
      expect((await save(its)).status).toBe(200);
      expect((await stuck).status).toBe(500);
    } finally {
      disk.free();
    }
    const saved = fs.readFileSync(its.filePath);
    await until(() => leftBeside().length === 0, 'the removal of what was written late');
    expect(fs.readFileSync(its.filePath)).toEqual(saved);
  });
});

it('a save the database never answers gives the document up too, and writes nothing over the next one', async () => {
  const its = await file('DOCUMENT');
  jest.replaceProperty(FILE_SAVE_LIMITS, 'writeMs', 200);
  jest.replaceProperty(FILE_SAVE_LIMITS, 'changeMs', 200);
  let free!: () => void;
  const freed = new Promise<void>((resolve) => { free = resolve; });
  const real = appPrisma.$transaction.bind(appPrisma) as (...args: unknown[]) => Promise<unknown>;
  let late: Promise<unknown> | undefined;
  jest.spyOn(appPrisma, '$transaction').mockImplementationOnce(((...args: unknown[]) => {
    late = freed.then(() => real(...args));
    return late;
  }) as never);

  const stuck = saveText(its, 'First.');
  await until(() => late !== undefined, 'the first change');
  jest.replaceProperty(FILE_SAVE_LIMITS, 'changeMs', 10_000);
  expect((await saveText(its, 'Second, and longer.')).status).toBe(200);
  expect((await stuck).status).toBe(500);
  free();
  await expect(late).rejects.toThrow();
  expect(text(its)).toBe('Second, and longer.');
  expect((await prisma.asset.findUniqueOrThrow({ where: { id: its.id } })).fileSize).toBe('Second, and longer.'.length);
  await until(() => leftBeside().length === 0, 'the removal of what was not wanted');
});
