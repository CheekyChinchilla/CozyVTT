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
import type { AssetType, Prisma } from '@prisma/client';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { sessionOf, untilBlockedBy, waitingFor } from '../../__tests__/helpers/lockWaits';
import { restored } from '../../__tests__/helpers/restored';
import { prisma as appPrisma } from '../../config/database';
import { WAITING_AT_ONCE } from '../../services/changeThatWaits';
import { NOT_MADE } from '../../utils/refused';
import { FILE_SAVE_LIMITS } from '../../services/fileSaves';
import * as permissions from '../../services/permissions';
import { RESTORING_MESSAGE } from '../../services/restoreState';
import { readSomeUnreadDocuments } from '../../services/sharedDocumentPictures';
import { getFilePath } from '../../utils/fileUtils';
import * as thumbnails from '../../utils/thumbnails';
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

afterEach(() => {
  jest.restoreAllMocks();
  fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
  fs.mkdirSync(UPLOAD_DIR);
});

afterAll(async () => {
  await prisma.asset.deleteMany({ where: { uploadedById: gmId } });
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId]);
  await prisma.$disconnect();
  fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
});

/** A file on disk and its row, a document's as read for its pictures, so no other test file's request writes it (waitingFor). */
async function file(type: AssetType) {
  const folder = getFilePath(type, 'CAMPAIGN', campaignId);
  const name = `${randomUUID()}.${type === 'DOCUMENT' ? 'md' : 'png'}`;
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(`${folder}/${name}`, 'as it was');
  return prisma.asset.create({
    data: {
      type, scope: 'CAMPAIGN', campaignId, uploadedById: gmId, filename: name, originalName: name, fileSize: 9, filePath: `${folder}/${name}`, name: 'Cellar',
      mimeType: type === 'DOCUMENT' ? 'text/markdown' : 'image/png', tags: type === 'MAP' ? [DRAWN_MAP_TAG] : [],
      picturesReadAt: type === 'DOCUMENT' ? new Date() : null,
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
/** Every file in its folder, which is emptied after each test. */
const beside = ({ filePath }: File) => fs.readdirSync(path.dirname(filePath));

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
    const limits = jest.replaceProperty(FILE_SAVE_LIMITS, 'timeout', 1_000);
    const disk = slowDisk(which, 1);
    const stuck = save(its);
    try {
      await until(() => disk.waits.writing === 1, 'the first write');
      // The save that is to be made is given what it always is.
      limits.restore();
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

it.each<[string, number, number, string]>([
  ['whose turn at the document does not come in time', 20, 503, NOT_MADE.tooLong],
  ['past the ones of its sender that wait already', 0, 429, NOT_MADE.yours],
])('a save %s is refused, and changes nothing', async (_which, each, status, message) => {
  const its = await file('DOCUMENT');
  const disk = slowDisk('writeFile', 1);
  const first = saveText(its, 'First.');
  try {
    await until(() => disk.waits.writing === 1, 'the first write');
    // The first has read how long it is given.
    const limits = [jest.replaceProperty(FILE_SAVE_LIMITS, 'timeout', 300), jest.replaceProperty(WAITING_AT_ONCE, 'each', each)];
    const second = await saveText(its, 'Second.');
    expect({ status: second.status, message: (second.body as { message: string }).message }).toEqual({ status, message });
    for (const limit of limits) limit.restore();
  } finally {
    disk.free();
  }
  expect((await first).status).toBe(200);
  expect(text(its)).toBe('First.');
});

it('a save of a picture is answered where the disk removes nothing either', async () => {
  const its = await file('MAP');
  jest.replaceProperty(FILE_SAVE_LIMITS, 'timeout', 1_000);
  jest.replaceProperty(FILE_SAVE_LIMITS, 'tidyMs', 300);
  const disk = slowDisk('copyFile');
  let free!: () => void;
  const freed = new Promise<void>((resolve) => { free = resolve; });
  const remove = fs.promises.unlink.bind(fs.promises);
  const unlink = jest.spyOn(fs.promises, 'unlink').mockImplementation(async (target) => { await freed; return remove(target); });
  try {
    const { status, body } = await agent.put(`/api/assets/${its.id}/picture`).attach('file', PNG, 'cellar.png').timeout(8_000);
    expect({ status, body: body as unknown }).toEqual({ status: 500, body: { error: 'Internal Server Error', message: 'Failed to save the picture. Try again in a moment.' } });
    expect(unlink).toHaveBeenCalled();
  } finally {
    free();
    disk.free();
  }
  // What it uploaded is removed all the same, once the disk answers.
  await until(() => leftBeside().length === 0 && beside(its).length === 1, 'the removal of what it uploaded');
  expect(text(its)).toBe('as it was');
});

it('a save of a picture whose thumbnail the disk never gives ends with its write', async () => {
  const its = await file('MAP');
  const limits = jest.replaceProperty(FILE_SAVE_LIMITS, 'timeout', 1_000);
  let free!: () => void;
  const freed = new Promise<void>((resolve) => { free = resolve; });
  const make = thumbnails.generateThumbnail;
  const making = jest.spyOn(thumbnails, 'generateThumbnail').mockImplementationOnce(async (...asked) => { await freed; return make(...asked); });
  const stuck = agent.put(`/api/assets/${its.id}/picture`).attach('file', PNG, 'cellar.png').timeout(8_000).then((res) => res);
  try {
    await until(() => making.mock.calls.length === 1, 'the first thumbnail');
    limits.restore();
    expect((await savePicture(its)).status).toBe(200);
    expect((await stuck).status).toBe(500);
  } finally {
    free();
  }
  await until(() => beside(its).length === 2, 'the removal of the late thumbnail');
});

describe.each(SAVES)('a save of %s whose change cannot be stored once its file is in place', (_what, type, _which, save) => {
  it('answers that it failed, and the row says what the file is', async () => {
    const its = await file(type);
    const shown = await file('MAP');
    const real = appPrisma.$transaction.bind(appPrisma) as (work: (tx: Prisma.TransactionClient) => Promise<unknown>, options?: object) => Promise<unknown>;
    let lost = false;
    jest.spyOn(appPrisma, '$transaction').mockImplementation(((work: (tx: Prisma.TransactionClient) => Promise<unknown>, options?: object) => real(async (tx) => {
      const made = await work(tx);
      if (lost || text(its) === 'as it was') return made;
      lost = true;
      throw new Error('Connection terminated unexpectedly');
    }, options)) as never);

    const words = `The letter: /api/assets/maps/${shown.id}`;
    const { status } = await (type === 'DOCUMENT' ? saveText(its, words) : save(its));
    expect(status).toBe(500);
    const onDisk = fs.readFileSync(its.filePath);
    expect(onDisk).toEqual(type === 'DOCUMENT' ? Buffer.from(words) : PNG);
    expect(await prisma.asset.findUniqueOrThrow({ where: { id: its.id } })).toMatchObject({ fileSize: onDisk.length });
    // The document is read again for the pictures it shows by whoever asks next, which another test file's request may have been.
    await readSomeUnreadDocuments({ ownerId: gmId, campaignIds: [] });
    expect(await prisma.documentPicture.findMany({ where: { documentId: its.id }, select: { pictureId: true } })).toEqual(type === 'DOCUMENT' ? [{ pictureId: shown.id }] : []);
  });
});

/** A restore that begins when `begins` is called, and has failed once `ends` has come back: the database is the one there was. */
function restoreThatFails() {
  let over!: () => void;
  const isOver = new Promise<void>((resolve) => { over = resolve; });
  let restore: Promise<void> | undefined;
  return {
    begins: () => { restore ??= restored(() => isOver, true); },
    ends: async () => { over(); await restore; return restore !== undefined; },
  };
}

describe.each(SAVES)('a save of %s that a restore overtakes, which then fails', (_what, type, _which, save) => {
  const rowOf = async (its: File) => {
    const { fileSize, thumbnailPath } = await prisma.asset.findUniqueOrThrow({ where: { id: its.id } });
    return { fileSize, thumbnailPath };
  };

  it('is made where its file is in place by then, and the row says what the file is', async () => {
    const its = await file(type);
    const restore = restoreThatFails();
    const rename = fs.promises.rename.bind(fs.promises);
    jest.spyOn(fs.promises, 'rename').mockImplementation(async (from, to) => {
      await rename(from, to);
      if (String(from).endsWith('.tmp')) restore.begins();
    });
    const { status } = await save(its);
    expect(await restore.ends()).toBe(true);

    const row = await rowOf(its);
    expect({ status, size: row.fileSize }).toEqual({ status: 200, size: fs.readFileSync(its.filePath).length });
    expect(text(its)).not.toBe('as it was');
    expect(row.thumbnailPath !== null && fs.existsSync(row.thumbnailPath)).toBe(type === 'MAP');
    expect(leftBeside()).toEqual([]);
  });

  it('is refused where its file is not in place yet, which stays as it was', async () => {
    const its = await file(type);
    const restore = restoreThatFails();
    const { isAdminNow } = permissions;
    let asked = 0;
    // Asked in each change of the file, a document's of which the second puts the new text in place.
    jest.spyOn(permissions, 'isAdminNow').mockImplementation(async (db, ...who) => {
      const answer = await isAdminNow(db, ...who);
      if (db !== appPrisma && (asked += 1) === (type === 'DOCUMENT' ? 2 : 1)) restore.begins();
      return answer;
    });
    const { status, body } = await save(its);
    expect(await restore.ends()).toBe(true);

    expect({ status, message: (body as { message: string }).message }).toEqual({ status: 503, message: RESTORING_MESSAGE });
    expect({ text: text(its), row: await rowOf(its) }).toEqual({ text: 'as it was', row: { fileSize: 9, thumbnailPath: null } });
    expect(leftBeside()).toEqual([]);
  });
});

it('a change of a file gives its connection back where the row is held for longer than any change waits', async () => {
  const its = await file('DOCUMENT');
  jest.replaceProperty(FILE_SAVE_LIMITS, 'timeout', 1_500);
  let letGo!: () => void;
  const free = new Promise<void>((resolve) => { letGo = resolve; });
  let held!: (pid: number) => void;
  const session = new Promise<number>((resolve) => { held = resolve; });
  const holding = prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Asset" WHERE id = ${its.id} FOR UPDATE`;
    held(await sessionOf(tx));
    await free;
  }, { timeout: 15_000 });
  try {
    const pid = await session;
    const saving = saveText(its);
    await untilBlockedBy(prisma, pid, 'the save');
    expect((await saving).status).toBe(503);
    expect(await waitingFor(prisma, pid)).toEqual([]);
  } finally {
    letGo();
    // Fails where the save outwaited it, and the row was no longer held at the end.
    await holding;
  }
});

// A save makes two changes: what the document shows no more, and then its new text.
it.each([1, 2])('a save whose change %i the database never answers gives the document up too, and writes nothing over the next one', async (stuckAt) => {
  const its = await file('DOCUMENT');
  const limits = [jest.replaceProperty(FILE_SAVE_LIMITS, 'timeout', 1_000), jest.replaceProperty(FILE_SAVE_LIMITS, 'maxWait', 200), jest.replaceProperty(FILE_SAVE_LIMITS, 'workMs', 300)];
  let free!: () => void;
  const freed = new Promise<void>((resolve) => { free = resolve; });
  const real = appPrisma.$transaction.bind(appPrisma) as (...args: unknown[]) => Promise<unknown>;
  let late: Promise<unknown> | undefined;
  let change = 0;
  jest.spyOn(appPrisma, '$transaction').mockImplementation(((...args: unknown[]) => {
    change += 1;
    if (change !== stuckAt) return real(...args);
    late = freed.then(() => real(...args));
    return late;
  }) as never);
  const shown = await file('MAP');
  const second = `Second, and longer: /api/assets/maps/${shown.id}`;

  const stuck = saveText(its, 'First.');
  await until(() => late !== undefined, 'the change that is never answered');
  for (const limit of limits) limit.restore();
  expect((await saveText(its, second)).status).toBe(200);
  expect((await stuck).status).toBe(500);
  free();
  // The first undoes nothing of the next save's text; the second is refused its place.
  expect(await Promise.resolve(late).then(() => 'made', () => 'refused')).toBe(stuckAt === 1 ? 'made' : 'refused');
  await until(() => leftBeside().length === 0, 'the removal of what was not wanted');
  expect(text(its)).toBe(second);
  expect((await prisma.asset.findUniqueOrThrow({ where: { id: its.id } })).fileSize).toBe(second.length);
  // The one given up in its first change does not begin its second, and the next one makes two.
  await until(() => change >= stuckAt + 2, 'the last change');
  expect(change).toBe(stuckAt + 2);
  const shows = async () => (await prisma.documentPicture.findMany({ where: { documentId: its.id }, select: { pictureId: true } })).map(({ pictureId }) => pictureId);
  for (let tries = 0; tries < 100 && (await shows()).length === 0; tries += 1) {
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    await readSomeUnreadDocuments({ ownerId: gmId, campaignIds: [] });
  }
  expect(await shows()).toEqual([shown.id]);
});
