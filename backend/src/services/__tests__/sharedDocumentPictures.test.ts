/**
 * What a campaign's shared documents show, kept so a request never reads a file.
 *
 * The asset list asks it for every player's every Asset Library open, so a
 * document must not be able to cost the backend its memory or its time.
 * What a document names is kept when it is written: only the start of its
 * text is read, a fixed number of addresses is kept from it, each naming an
 * asset that exists. A document stored before that is read a few at a time
 * by the requests, each once. Only a document whose text the campaign's GM
 * controls counts: a global one someone else uploaded does not, even linked
 * by the GM.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

jest.mock('../../config/prismaClient', () => jest.requireActual<{ notedClients: () => object }>('../../__tests__/helpers/rowsWritten').notedClients());

import fs from 'fs';
import fsPromises from 'fs/promises';
import os from 'os';
import path from 'path';
import { randomUUID } from 'crypto';
import { Client } from 'pg';
import type { Prisma } from '@prisma/client';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns } from '../../__tests__/helpers/db';
import { prisma as appPrisma } from '../../config/database';
import { eventCameWith } from '../../utils/keptMeanwhile';
import logger from '../../utils/logger';
import { DatabaseReplaced } from '../changeThatWaits';
import { WRITE_BATCH } from '../../utils/writeBatches';
import {
  assetIdsNamedIn,
  assetIdsNamedInBytes,
  picturesInSharedDocuments,
  readSomeUnreadDocuments,
  readUnreadDocumentsBy,
  savingText,
  MAX_SCANNED_BYTES,
  MAX_IDS_PER_DOCUMENT,
  DOCUMENTS_READ_PER_REQUEST,
  DOCUMENT_READ_RETRY_MS,
  ROWS_ASKED_FOR,
} from '../sharedDocumentPictures';
import { takeFiles, takeUnreadDocuments, type RowsTaken } from '../../__tests__/helpers/lockWaits';
import { restored } from '../../__tests__/helpers/restored';
import { noteAfresh, rowsWrittenTo } from '../../__tests__/helpers/rowsWritten';
import { timeBudget } from '../../__tests__/helpers/timeBudget';

jest.setTimeout(60000);

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cozyvtt-doc-pictures-'));
let gmId: string;
let otherId: string;
let campaignId: string;
let elsewhereId: string;
const docIds: string[] = [];

beforeAll(async () => {
  gmId = (await createTestUser({ displayName: 'Scan GM' })).id;
  otherId = (await createTestUser({ displayName: 'Scan Global Manager' })).id;
  campaignId = (await createTestCampaign(gmId, { name: 'Scan' })).id;
  elsewhereId = (await createTestCampaign(otherId, { name: 'Scan elsewhere' })).id;
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gmId, campaignId, role: 'GM', characterIds: [] },
      { userId: otherId, campaignId, role: 'PLAYER', characterIds: [] },
      { userId: otherId, campaignId: elsewhereId, role: 'GM', characterIds: [] },
    ],
  });
});

afterAll(async () => {
  await prisma.campaignDocument.deleteMany({ where: { campaignId } });
  await prisma.asset.deleteMany({ where: { OR: [{ id: { in: docIds } }, { campaignId: { in: [campaignId, elsewhereId] } }] } });
  await cleanupCampaigns([campaignId, elsewhereId]);
  await cleanupUsers([gmId, otherId]);
  await prisma.$disconnect();
  fs.rmSync(DIR, { recursive: true, force: true });
});

afterEach(() => {
  jest.restoreAllMocks();
});

const address = (id: string) => `/api/assets/maps/${id}`;

/** `count` map pictures in a campaign's library, as rows: what a document may name. */
async function pictures(count: number, inCampaign = campaignId): Promise<string[]> {
  const ids = Array.from({ length: count }, () => randomUUID());
  await prisma.asset.createMany({
    data: ids.map((id) => ({
      id, type: 'MAP' as const, scope: 'CAMPAIGN' as const, campaignId: inCampaign, uploadedById: gmId, filename: `${id}.png`,
      originalName: `${id}.png`, mimeType: 'image/png', fileSize: 1, filePath: path.join(DIR, `${id}.png`), name: id,
    })),
  });
  return ids;
}

/**
 * A Markdown document of a campaign's, written by `uploadedById` (the GM
 * unless said), stored as one from before what documents name was kept: a
 * row and a file, not read.
 */
async function campaignDocument(text: string | Buffer, options: { uploadedById?: string; inCampaign?: string } = {}): Promise<string> {
  const filename = `scan-${randomUUID()}.md`;
  const filePath = path.join(DIR, filename);
  fs.writeFileSync(filePath, text);
  const doc = await prisma.asset.create({
    data: {
      type: 'DOCUMENT', scope: 'CAMPAIGN', campaignId: options.inCampaign ?? campaignId, uploadedById: options.uploadedById ?? gmId,
      filename, originalName: filename, mimeType: 'text/markdown', fileSize: fs.statSync(filePath).size, filePath, name: filename,
    },
  });
  docIds.push(doc.id);
  return doc.id;
}

const readAt = async (documentId: string) =>
  (await prisma.asset.findUniqueOrThrow({ where: { id: documentId }, select: { picturesReadAt: true } })).picturesReadAt;

const named = async (documentId: string) =>
  new Set((await prisma.documentPicture.findMany({ where: { documentId }, select: { pictureId: true } })).map((row) => row.pictureId));

const withRowOf = <T>(documentId: string, change: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> => appPrisma.$transaction(async (tx) => {
  await tx.$queryRaw`SELECT id FROM "Asset" WHERE id = ${documentId} FOR UPDATE`;
  return change(tx);
});

/** Keep that a document names `ids`, as a save of its text does, again where another test file's request read it in the middle. */
async function keep(documentId: string, ids: string[]): Promise<void> {
  const save = () => savingText(documentId, new Set(ids), async (names) => {
    await withRowOf(documentId, names.leaveUnread);
    return withRowOf(documentId, names.keep);
  });
  while (!(await save()));
}

/** Read every document of the campaign not read yet, as the requests would. */
async function readAll(): Promise<void> {
  const unread = () => prisma.asset.count({ where: { campaignId, type: 'DOCUMENT', picturesReadAt: null } });
  // Until none is left, or the rest wait to be read again after a failed read. Another test file's request may be reading one.
  for (let left = await unread(), idle = 0; left > 0 && idle < 3;) {
    await readSomeUnreadDocuments({ campaignIds: [campaignId] });
    const now = await unread();
    idle = now < left ? 0 : idle + 1;
    left = now;
  }
}

describe('assetIdsNamedIn', () => {
  const id = randomUUID();

  it('reads an address with nothing that could continue the id after it', () => {
    expect([...assetIdsNamedIn(`![x](${address(id)})`)]).toEqual([id]);
    expect([...assetIdsNamedIn(`${address(id)}/thumbnail and ${address(id)}?v=2`)]).toEqual([id]);
    expect(assetIdsNamedIn(`${address(id)}x`).size).toBe(0);
    expect(assetIdsNamedIn(`${address(id)}-1`).size).toBe(0);
  });

  it('reads the folder in any case and a full address, but not a bare id', () => {
    expect([...assetIdsNamedIn(`![x](/api/assets/Maps/${id})`)]).toEqual([id]);
    expect([...assetIdsNamedIn(`![x](https://vtt.example.com/api/assets/tokens/${id})`)]).toEqual([id]);
    expect(assetIdsNamedIn(`The picture is ${id}.`).size).toBe(0);
  });

  it('reads an address spelt with character references', () => {
    const spelt = `&sol;api&sol;assets/maps&#47;${id.replace(/-/g, '&#45;')}`;
    expect([...assetIdsNamedIn(`![x](${spelt})`)]).toEqual([id]);
  });

  it(`keeps at most ${MAX_IDS_PER_DOCUMENT} of a text's addresses`, () => {
    const many = Array.from({ length: 1000 }, () => address(randomUUID())).join('\n');
    expect(assetIdsNamedIn(many).size).toBe(MAX_IDS_PER_DOCUMENT);
  });

  it(`reads nothing of a text past its first ${MAX_SCANNED_BYTES} bytes`, () => {
    const early = randomUUID();
    const late = randomUUID();
    const text = `${address(early)}\n${'filler '.repeat(Math.ceil((MAX_SCANNED_BYTES * 2) / 7))}\n${address(late)}\n`;
    expect([...assetIdsNamedInBytes(Buffer.from(text))]).toEqual([early]);
  });
});

describe('what a document names, kept', () => {
  it('holds only assets that exist, and never the document itself', async () => {
    const [real] = await pictures(1);
    const docId = await campaignDocument('');
    await keep(docId, [real, randomUUID(), docId]);
    expect(await named(docId)).toEqual(new Set([real]));
    expect(await readAt(docId)).not.toBeNull();
  });

  it('is replaced whole by the next save of the document', async () => {
    const [first, second] = await pictures(2);
    const docId = await campaignDocument('');
    await keep(docId, [first]);
    await keep(docId, [second]);
    expect(await named(docId)).toEqual(new Set([second]));
  });

  it('is written some at a time', async () => {
    const [ids, documentId] = [await pictures(MAX_IDS_PER_DOCUMENT), await campaignDocument('')];
    noteAfresh();
    await keep(documentId, ids);
    expect(await named(documentId)).toEqual(new Set(ids));
    const written = rowsWrittenTo('DocumentPicture');
    expect(written.reduce((sum, rows) => sum + rows, 0)).toBe(ids.length);
    expect(Math.max(...written)).toBe(WRITE_BATCH.rows);
  });

  it('goes with the document, and with each asset it names', async () => {
    const [kept, deleted] = await pictures(2);
    const docId = await campaignDocument('');
    await keep(docId, [kept, deleted]);
    await prisma.asset.delete({ where: { id: deleted } });
    expect(await named(docId)).toEqual(new Set([kept]));
    await prisma.asset.delete({ where: { id: docId } });
    expect(await prisma.documentPicture.count({ where: { documentId: docId } })).toBe(0);
  });

  // A delete goes by what is kept, and a player is shown what the text there names of that, whichever text it is.
  it('is what the text before named until the new one is kept, and shows players nothing the text there does not name', async () => {
    const [goes, stays, comes] = await pictures(3);
    const words = [stays, comes].map(address).join('\n');
    const docId = await campaignDocument([goes, stays].map(address).join('\n'));
    const { filePath } = await prisma.asset.findUniqueOrThrow({ where: { id: docId }, select: { filePath: true } });
    await keep(docId, [goes, stays]);
    const shown = async () => (await picturesInSharedDocuments([campaignId], new Set([goes, stays, comes]))).get(campaignId);
    await savingText(docId, new Set([stays, comes]), async (names) => {
      let hold: RowsTaken | undefined;
      try {
        await appPrisma.$transaction(async (tx) => {
          await names.leaveUnread(tx);
          // In line behind it, so no other test file's request reads the document in between.
          hold = takeFiles(prisma, [docId]);
          await hold.asked();
        });
        expect([await readAt(docId), await named(docId), await shown()]).toEqual([null, new Set([goes, stays]), new Set([goes, stays])]);
        fs.writeFileSync(filePath, words);
        expect([await readAt(docId), await named(docId), await shown()]).toEqual([null, new Set([goes, stays]), new Set([stays])]);
      } finally {
        await hold?.letGo();
      }
      await appPrisma.$transaction(async (tx) => {
        await tx.asset.updateMany({ where: { id: docId }, data: { picturesReadAt: null } });
        await names.keep(tx);
      });
    });
    expect([await named(docId), await shown()]).toEqual([new Set([stays, comes]), new Set([stays, comes])]);
  });

  it('is asked for again where another server read the text before in between', async () => {
    const [before, after] = await pictures(2);
    const docId = await campaignDocument(address(before));
    const answers = await savingText(docId, new Set([after]), async (names) => {
      await appPrisma.$transaction(async (tx) => {
        await names.leaveUnread(tx);
        await tx.asset.update({ where: { id: docId }, data: { picturesReadAt: new Date() } });
      });
      return appPrisma.$transaction((tx) => names.keep(tx));
    });
    expect(answers).toBe(false);
    expect(await named(docId)).toEqual(new Set());
  });
});

describe('a document stored before what it names was kept', () => {
  it(`is read ${DOCUMENTS_READ_PER_REQUEST} at a time, the asked campaign's first, and not again once read`, async () => {
    // Whatever the campaign has not read yet first, so the ones made here are all there is.
    await readAll();
    const mine = await pictures(DOCUMENTS_READ_PER_REQUEST);
    const docs: string[] = [];
    for (const id of mine) docs.push(await campaignDocument(address(id)));
    // Newer, and of another campaign.
    for (let i = 0; i < 3; i += 1) await campaignDocument(address(randomUUID()), { uploadedById: otherId, inCampaign: elsewhereId });

    await readSomeUnreadDocuments({ campaignIds: [campaignId] });
    expect(await prisma.asset.count({ where: { id: { in: docs }, picturesReadAt: null } })).toBe(0);
    const found = await picturesInSharedDocuments([campaignId], new Set(mine));
    expect(found.get(campaignId)).toEqual(new Set(mine));

    const opened = jest.spyOn(fs.promises, 'open');
    await readSomeUnreadDocuments({ campaignIds: [campaignId] });
    const ours = new Set((await prisma.asset.findMany({ where: { campaignId, type: 'DOCUMENT' }, select: { filePath: true } })).map((d) => d.filePath));
    expect(opened.mock.calls.filter(([file]) => ours.has(String(file)))).toHaveLength(0);
  });

  it(`counts nothing past its first ${MAX_SCANNED_BYTES} bytes`, async () => {
    const [early, late] = await pictures(2);
    const text = `${address(early)}\n${'filler '.repeat(Math.ceil((MAX_SCANNED_BYTES * 2) / 7))}\n${address(late)}\n`;
    await campaignDocument(text);
    await readAll();
    const found = await picturesInSharedDocuments([campaignId], new Set([early, late]));
    expect([...(found.get(campaignId) ?? [])]).toEqual([early]);
  });

  it('keeps no more of a document full of addresses than its share', async () => {
    const ids = await pictures(MAX_IDS_PER_DOCUMENT + 50);
    const docId = await campaignDocument(ids.map(address).join('\n'));
    await readAll();
    expect(await named(docId)).toEqual(new Set(ids.slice(0, MAX_IDS_PER_DOCUMENT)));
  });

  it('says once that its file is gone, shows nothing, and is not marked read', async () => {
    const [picture] = await pictures(1);
    const docId = await campaignDocument(address(picture));
    const doc = await prisma.asset.findUniqueOrThrow({ where: { id: docId }, select: { filePath: true } });
    fs.rmSync(doc.filePath);
    const warned = jest.spyOn(logger, 'warn');
    await readAll();
    await picturesInSharedDocuments([campaignId], new Set([picture]));
    expect(warned.mock.calls.filter(([message]) => String(message).includes('could not be read'))).toHaveLength(1);
    expect(await named(docId)).toEqual(new Set());
    expect(await readAt(docId)).toBeNull();
  });

  // A file the server could not read once, such as uploads not yet mounted
  // after an upgrade, or too many files open, is read again later.
  it('is read again a while after a read that failed, and not before', async () => {
    const [picture] = await pictures(1);
    const docId = await campaignDocument(address(picture));
    const { filePath } = await prisma.asset.findUniqueOrThrow({ where: { id: docId }, select: { filePath: true } });
    await readAll();
    const unreadDoc = await campaignDocument(address(picture));
    const unreadPath = (await prisma.asset.findUniqueOrThrow({ where: { id: unreadDoc }, select: { filePath: true } })).filePath;
    expect(filePath).not.toBe(unreadPath);
    const realOpen = fsPromises.open.bind(fsPromises);
    let tries = 0;
    jest.spyOn(fsPromises, 'open').mockImplementation(async (file, ...rest) => {
      if (String(file) === unreadPath) {
        tries += 1;
        if (tries === 1) throw Object.assign(new Error('i/o error'), { code: 'EIO' });
      }
      return realOpen(file, ...rest);
    });
    jest.spyOn(logger, 'warn').mockImplementation(() => logger);

    await readSomeUnreadDocuments({ campaignIds: [campaignId] });
    expect(await readAt(unreadDoc)).toBeNull();
    await readSomeUnreadDocuments({ campaignIds: [campaignId] });
    expect(tries).toBe(1);

    await readSomeUnreadDocuments({ campaignIds: [campaignId], now: Date.now() + DOCUMENT_READ_RETRY_MS + 1 });
    expect(tries).toBe(2);
    expect(await readAt(unreadDoc)).not.toBeNull();
    expect(await named(unreadDoc)).toEqual(new Set([picture]));
  });

  it('is read again when what it names could not be kept', async () => {
    await readAll();
    const [picture] = await pictures(1);
    const docId = await campaignDocument(address(picture));
    jest.spyOn(appPrisma, '$transaction').mockRejectedValue(new Error('the database went away'));
    jest.spyOn(logger, 'warn').mockImplementation(() => logger);
    await readSomeUnreadDocuments({ campaignIds: [campaignId] });
    jest.restoreAllMocks();
    await readAll();
    expect([await named(docId), await readAt(docId)]).toEqual([new Set([picture]), expect.any(Date)]);
  });

  // The backup's files come after its database, so the text that was read may not be the one there then.
  it('is not marked read in a database that a restore brought back meanwhile, and is read again', async () => {
    await readAll();
    const [picture] = await pictures(1);
    const docId = await campaignDocument(address(picture));
    const real = appPrisma.$transaction.bind(appPrisma) as (work: (tx: Prisma.TransactionClient) => Promise<unknown>) => Promise<unknown>;
    const kept: unknown[] = [];
    jest.spyOn(appPrisma, '$transaction').mockImplementationOnce((async (work: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
      const keeping = real(async (tx) => { await restored(); return work(tx); });
      kept.push(await keeping.catch((error: unknown) => error));
      return keeping;
    }) as never);
    jest.spyOn(logger, 'warn').mockImplementation(() => logger);
    await eventCameWith([{}], () => readSomeUnreadDocuments({ campaignIds: [campaignId] }));
    expect(kept).toEqual([expect.any(DatabaseReplaced)]);

    await readAll();
    expect([await named(docId), await readAt(docId)]).toEqual([new Set([picture]), expect.any(Date)]);
  });

  /** Start to read a document, and stop once its file has been: `goOn` keeps what was read. */
  async function readUpToKeeping(docId: string): Promise<{ goOn: () => Promise<unknown> }> {
    const { filePath } = await prisma.asset.findUniqueOrThrow({ where: { id: docId }, select: { filePath: true } });
    const realOpen = fsPromises.open.bind(fsPromises);
    let free!: () => void;
    const freed = new Promise<void>((resolve) => { free = resolve; });
    let reached!: () => void;
    const stopped = new Promise<void>((resolve) => { reached = resolve; });
    jest.spyOn(fsPromises, 'open').mockImplementation(async (file, ...rest) => {
      const handle = await realOpen(file, ...rest);
      if (String(file) !== filePath) return handle;
      const close = handle.close.bind(handle);
      handle.close = async () => { reached(); await freed; return close(); };
      return handle;
    });
    const reading = readSomeUnreadDocuments({ campaignIds: [campaignId] });
    await Promise.race([stopped, reading]);
    return { goOn: () => { free(); return reading; } };
  }

  it('is left alone once saved meanwhile, as the save has the newer text', async () => {
    await readAll();
    const [older, newer] = await pictures(2);
    const docId = await campaignDocument(address(older));
    const { goOn } = await readUpToKeeping(docId);
    await keep(docId, [newer]);
    await goOn();
    expect(await named(docId)).toEqual(new Set([newer]));
  });

  it('is left alone once saved meanwhile, even where what the newer text names is not kept yet', async () => {
    await readAll();
    const [older, newer] = await pictures(2);
    const docId = await campaignDocument(address(older));
    const { filePath } = await prisma.asset.findUniqueOrThrow({ where: { id: docId }, select: { filePath: true } });
    const { goOn } = await readUpToKeeping(docId);
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Asset" WHERE id = ${newer} FOR UPDATE`;
      // As the change that put it there was lost.
      await savingText(docId, new Set([newer]), async (names) => {
        await withRowOf(docId, names.leaveUnread);
        fs.writeFileSync(filePath, address(newer));
        await withRowOf(docId, names.textIsThere);
      });
      expect([await named(docId), await readAt(docId)]).toEqual([new Set(), null]);
      await goOn();
      expect([await named(docId), await readAt(docId)]).toEqual([new Set(), null]);
    });
    await readAll();
    expect(await named(docId)).toEqual(new Set([newer]));
  });
});

describe('a document whose names cannot be kept now, as someone has a row they need', () => {
  /** Hold what `lock` takes while `during` runs, which must not wait for it: a transaction here fails after five seconds. */
  const held = (lock: (tx: Prisma.TransactionClient) => Promise<unknown>, during: () => Promise<void>) =>
    prisma.$transaction(async (tx) => { await lock(tx); await during(); });

  it('is left unread while the row is its own, and read once it is free', async () => {
    const [picture] = await pictures(1);
    const docId = await campaignDocument(address(picture));
    await held((tx) => tx.asset.updateMany({ where: { id: docId }, data: { description: 'Held', picturesReadAt: null } }), async () => {
      await readSomeUnreadDocuments({ campaignIds: [campaignId] });
      expect(await readUnreadDocumentsBy([gmId])).toBe('some-unread');
    });
    await readAll();
    expect(await named(docId)).toEqual(new Set([picture]));
  });

  it('is read all the same where the row is only being changed', async () => {
    await readAll();
    const [picture] = await pictures(1);
    const docId = await campaignDocument(address(picture));
    await prisma.asset.update({ where: { id: docId }, data: { picturesReadAt: new Date() } });
    let hold: RowsTaken | undefined;
    await prisma.$transaction(async (tx) => {
      await tx.asset.update({ where: { id: docId }, data: { picturesReadAt: null } });
      hold = takeFiles(prisma, [docId]);
      await hold.asked();
    });
    await hold?.taken();
    const reading = readSomeUnreadDocuments({ campaignIds: [campaignId] });
    await new Promise((resolve) => { setTimeout(resolve, ROWS_ASKED_FOR.everyMs); });
    await hold?.letGo();
    await reading;
    expect(await named(docId)).toEqual(new Set([picture]));
  });

  it('is left unread while the row is of a picture it names, and what else it names is kept', async () => {
    const [free, taken] = await pictures(2);
    await held((tx) => tx.$queryRaw`SELECT id FROM "Asset" WHERE id = ${taken} FOR UPDATE`, async () => {
      const docId = await campaignDocument([free, taken].map(address).join('\n'));
      await readSomeUnreadDocuments({ campaignIds: [campaignId] });
      expect(await readUnreadDocumentsBy([gmId])).toBe('some-unread');
      expect([await named(docId), await readAt(docId)]).toEqual([new Set([free]), null]);
    });
    await readAll();
    expect((await picturesInSharedDocuments([campaignId], new Set([free, taken]))).get(campaignId)).toEqual(new Set([free, taken]));
  });

  // Such as one left so by an earlier version, with what its text named before.
  it('is left unread while a picture it is kept as naming is deleted, and names it no more where the delete fails', async () => {
    const [before, now] = await pictures(2);
    const docId = await campaignDocument(address(before));
    await keep(docId, [before]);
    const { filePath } = await prisma.asset.findUniqueOrThrow({ where: { id: docId }, select: { filePath: true } });
    fs.writeFileSync(filePath, address(now));
    const undone = new Error('The delete is undone');
    await expect(held((tx) => tx.asset.delete({ where: { id: before } }), async () => {
      await prisma.asset.update({ where: { id: docId }, data: { picturesReadAt: null } });
      await readSomeUnreadDocuments({ campaignIds: [campaignId] });
      expect([await named(docId), await readAt(docId)]).toEqual([new Set([before, now]), null]);
      throw undone;
    })).rejects.toBe(undone);
    await readAll();
    expect(await named(docId)).toEqual(new Set([now]));
  });
});

describe('several documents read by one request', () => {
  it('are kept one after another, each on the one connection', async () => {
    await readAll();
    for (let i = 0; i < DOCUMENTS_READ_PER_REQUEST; i += 1) await campaignDocument('');
    const real = appPrisma.$transaction.bind(appPrisma) as (...args: unknown[]) => Promise<unknown>;
    let now = 0;
    const atOnce: number[] = [];
    jest.spyOn(appPrisma, '$transaction').mockImplementation((async (...args: unknown[]) => {
      now += 1;
      atOnce.push(now);
      try {
        return await real(...args);
      } finally {
        now -= 1;
      }
    }) as never);
    await readSomeUnreadDocuments({ campaignIds: [campaignId] });
    // Another test file's request may have read some of them.
    expect(atOnce.length).toBeGreaterThan(0);
    expect(Math.max(...atOnce)).toBe(1);
  });
});

describe('a document whose new text is being saved', () => {
  // By the campaign's other member, whose documents all have their files.
  it('is not read by a request, and counts as read for a delete where its text before was', async () => {
    const [before, after] = await pictures(2);
    const docId = await campaignDocument(address(before), { uploadedById: otherId });
    const { filePath } = await prisma.asset.findUniqueOrThrow({ where: { id: docId }, select: { filePath: true } });
    const askedDuringASave = (picturesReadAt: Date | null) => savingText(docId, new Set([after]), async (names) => {
      let hold: RowsTaken | undefined;
      try {
        await appPrisma.$transaction(async (tx) => {
          await tx.asset.update({ where: { id: docId }, data: { picturesReadAt } });
          await names.leaveUnread(tx);
          // In line behind it, so no other test file's request reads the document in between.
          hold = takeFiles(prisma, [docId]);
          await hold.asked();
        });
        const opened = jest.spyOn(fsPromises, 'open');
        const answer = await readUnreadDocumentsBy([otherId]);
        await readSomeUnreadDocuments({ campaignIds: [campaignId] });
        expect(opened.mock.calls.filter(([file]) => String(file) === filePath)).toEqual([]);
        opened.mockRestore();
        return answer;
      } finally {
        await hold?.letGo();
      }
    });
    expect(await askedDuringASave(null)).toBe('some-unread');
    expect(await askedDuringASave(new Date())).toBe('all-read');
  });

  it('is not read by a request that picked it before the save began either', async () => {
    await readAll();
    const [before, after] = await pictures(2);
    const docId = await campaignDocument(address(before));
    const { filePath } = await prisma.asset.findUniqueOrThrow({ where: { id: docId }, select: { filePath: true } });
    await savingText(docId, new Set([after]), async (names) => {
      const real = appPrisma.$queryRaw.bind(appPrisma) as (...args: unknown[]) => Promise<unknown>;
      jest.spyOn(appPrisma, '$queryRaw').mockImplementationOnce((async (...args: unknown[]) => {
        await appPrisma.$transaction((tx) => names.leaveUnread(tx));
        return real(...args);
      }) as never);
      const opened = jest.spyOn(fsPromises, 'open');
      await readSomeUnreadDocuments({ campaignIds: [campaignId] });
      expect(opened.mock.calls.filter(([file]) => String(file) === filePath)).toEqual([]);
    });
  });
});

describe('what documents that stay unread name, for the answer to a delete', () => {
  /** What a look for a delete answers, with `at` run as it asks for the rows of the documents it picked, by the number of the time. */
  async function looked(at: (nth: number) => Promise<void> = () => Promise.resolve()) {
    const real = appPrisma.$queryRaw.bind(appPrisma) as (...args: unknown[]) => Promise<unknown>;
    let nth = 0;
    const asked = jest.spyOn(appPrisma, '$queryRaw').mockImplementation((async (...args: unknown[]) => {
      nth += 1;
      await at(nth);
      return real(...args);
    }) as never);
    const answer = await readSomeUnreadDocuments({ ownerId: gmId, campaignIds: [], othersToo: true });
    asked.mockRestore();
    return answer;
  }

  it('counts one whose save began after it was picked', async () => {
    await readAll();
    const [before, after] = await pictures(2);
    const docId = await campaignDocument(address(before));
    let hold = await takeUnreadDocuments(prisma, [docId]);
    try {
      await savingText(docId, new Set([after]), async (names) => {
        const answer = await looked(async (nth) => {
          // Refused the first time, as someone has the document.
          if (nth !== 2) return;
          let next: RowsTaken | undefined;
          const leaving = appPrisma.$transaction(async (tx) => {
            await names.leaveUnread(tx);
            next = takeFiles(prisma, [docId]);
            await next.asked();
          });
          await hold.letGo();
          await leaving;
          if (next) hold = next;
        });
        expect(answer.get(docId)).toEqual(new Set([before]));
      });
    } finally {
      await hold.letGo();
    }
  });

  it('counts one whose save gave up while it looked', async () => {
    await readAll();
    const [before, after] = await pictures(2);
    const [docId, another] = [await campaignDocument(address(before)), await campaignDocument('')];
    const holds: RowsTaken[] = [];
    let giveUp!: () => void;
    const givenUp = new Promise<void>((resolve) => { giveUp = resolve; });
    let left!: () => void;
    const isLeft = new Promise<void>((resolve) => { left = resolve; });
    const saving = savingText(docId, new Set([after]), async (names) => {
      await appPrisma.$transaction(async (tx) => {
        await tx.asset.update({ where: { id: docId }, data: { picturesReadAt: null } });
        await names.leaveUnread(tx);
        holds.push(takeFiles(prisma, [docId]));
        await holds[0].asked();
      });
      left();
      await givenUp;
    });
    try {
      await isLeft;
      // So the look has one of its own to read, and is still at it when the save ends.
      holds.push(await takeUnreadDocuments(prisma, [another]));
      const answer = await looked(async () => { giveUp(); await saving; });
      expect(answer.get(docId)).toEqual(new Set([before]));
    } finally {
      giveUp();
      await saving;
      await Promise.all(holds.map((hold) => hold.letGo()));
    }
  });

  it('counts every one that other requests are reading', async () => {
    await readAll();
    const [shown] = await pictures(1);
    const ids: string[] = [];
    for (let i = 0; i <= DOCUMENTS_READ_PER_REQUEST; i += 1) ids.push(await campaignDocument(address(shown)));
    const hold = await takeUnreadDocuments(prisma, ids);
    try {
      const real = appPrisma.$queryRaw.bind(appPrisma) as (...args: unknown[]) => Promise<unknown>;
      let goOn!: () => void;
      const on = new Promise<void>((resolve) => { goOn = resolve; });
      const others: Promise<unknown>[] = [];
      for (let i = 0; i < 2; i += 1) {
        await new Promise<void>((picked) => {
          jest.spyOn(appPrisma, '$queryRaw').mockImplementationOnce((async (...args: unknown[]) => { picked(); await on; return real(...args); }) as never);
          others.push(readSomeUnreadDocuments({ campaignIds: [campaignId] }));
        });
      }
      const answer = await readSomeUnreadDocuments({ ownerId: gmId, campaignIds: [], othersToo: true });
      goOn();
      await Promise.all(others);
      expect(ids.map((id) => answer.get(id))).toEqual(ids.map(() => new Set([shown])));
    } finally {
      await hold.letGo();
    }
  });
});

describe('a document whose save never ends, as where its disk does not answer', () => {
  it('is read again by the requests after a while', async () => {
    const [before, after] = await pictures(2);
    const docId = await campaignDocument(address(before));
    let end!: () => void;
    const ended = new Promise<void>((resolve) => { end = resolve; });
    let left!: () => void;
    const isLeft = new Promise<void>((resolve) => { left = resolve; });
    const saving = savingText(docId, new Set([after]), async (names) => {
      await appPrisma.$transaction((tx) => names.leaveUnread(tx));
      left();
      await ended;
    });
    await isLeft;
    try {
      jest.spyOn(Date, 'now').mockReturnValue(Date.now() + DOCUMENT_READ_RETRY_MS + 1_000);
      for (let tries = 0; tries < 20 && (await readAt(docId)) === null; tries += 1) await readSomeUnreadDocuments({ campaignIds: [campaignId] });
      jest.restoreAllMocks();
      expect([await named(docId), await readAt(docId)]).toEqual([new Set([before]), expect.any(Date)]);
    } finally {
      end();
      await saving;
    }
  });
});

describe('a campaign with many handouts', () => {
  // 300 handouts naming 200 pictures each: past the old cache's hold, every
  // list read every file again, about 7.5 seconds a request.
  it('is answered from what was kept, with no file read, however many there are', async () => {
    const candidates = await pictures(200);
    // Written as a save keeps them, in bulk: each read, each
    // naming every one of the pictures.
    const handouts = Array.from({ length: 300 }, (_, i) => ({ id: randomUUID(), filePath: path.join(DIR, `many-${i}-${randomUUID()}.md`) }));
    await prisma.asset.createMany({
      data: handouts.map(({ id, filePath }) => ({
        id, type: 'DOCUMENT' as const, scope: 'CAMPAIGN' as const, campaignId, uploadedById: gmId, filename: path.basename(filePath),
        originalName: path.basename(filePath), mimeType: 'text/markdown', fileSize: 1, filePath, name: id, picturesReadAt: new Date(),
      })),
    });
    docIds.push(...handouts.map((h) => h.id));
    const links = handouts.flatMap(({ id }) => candidates.map((pictureId) => ({ documentId: id, pictureId })));
    for (let i = 0; i < links.length; i += 10_000) await prisma.documentPicture.createMany({ data: links.slice(i, i + 10_000) });
    const ours = new Set(handouts.map((h) => h.filePath));

    const opened = jest.spyOn(fs.promises, 'open');
    const timings: number[] = [];
    for (let call = 0; call < 3; call += 1) {
      const start = performance.now();
      const found = await picturesInSharedDocuments([campaignId], new Set(candidates));
      timings.push(performance.now() - start);
      expect(found.get(campaignId)?.size).toBe(candidates.length);
    }
    if (process.env.PRINT_TIMINGS) console.table(timings.map((ms) => ({ ms: Math.round(ms) })));
    expect(opened.mock.calls.filter(([file]) => ours.has(String(file)))).toHaveLength(0);
    expect(Math.max(...timings)).toBeLessThan(timeBudget(500));
  });
});

describe('a campaign whose handouts were written after the tables were last analysed', () => {
  // PostgreSQL plans from statistics it gathers now and then. Taken while
  // the tables were small and left so while the handouts were written, as
  // when the documents from before are read after an upgrade, they once led
  // the planner to read every handout's pictures for every candidate:
  // seconds a call here, minutes on larger tables.
  it('is answered as quickly', async () => {
    const run = (sql: string) => prisma.$executeRawUnsafe(sql);
    try {
      await run('ALTER TABLE "DocumentPicture" SET (autovacuum_enabled = false)');
      await run('ALTER TABLE "Asset" SET (autovacuum_enabled = false)');
      await run('ANALYZE "Asset"');
      await run('ANALYZE "DocumentPicture"');
      const candidates = await pictures(200);
      const handouts = Array.from({ length: 300 }, () => randomUUID());
      await prisma.asset.createMany({
        data: handouts.map((id) => ({
          id, type: 'DOCUMENT' as const, scope: 'CAMPAIGN' as const, campaignId, uploadedById: gmId, filename: `${id}.md`,
          originalName: `${id}.md`, mimeType: 'text/markdown', fileSize: 1, filePath: path.join(DIR, `${id}.md`), name: id, picturesReadAt: new Date(),
        })),
      });
      docIds.push(...handouts);
      const links = handouts.flatMap((documentId) => candidates.map((pictureId) => ({ documentId, pictureId })));
      for (let i = 0; i < links.length; i += 10_000) await prisma.documentPicture.createMany({ data: links.slice(i, i + 10_000) });

      // Every statement the call sends, as the database driver is handed it.
      const sent: string[] = [];
      const realQuery = Client.prototype.query;
      jest.spyOn(Client.prototype, 'query').mockImplementation(function (this: Client, ...args: unknown[]) {
        const [first] = args;
        const text = typeof first === 'string' ? first : first && typeof first === 'object' && 'text' in first ? String(first.text) : '';
        sent.push(text);
        return (realQuery as (...a: unknown[]) => unknown).apply(this, args);
      } as never);
      const start = performance.now();
      const found = await picturesInSharedDocuments([campaignId], new Set(candidates));
      const ms = performance.now() - start;

      expect(found.get(campaignId)?.size).toBe(candidates.length);
      expect(ms).toBeLessThan(timeBudget(1000));
      // The plan cannot go wrong where there is nothing to plan: each
      // statement reads one table, by an index or whole.
      const reads = sent.filter((sql) => /^\s*SELECT/i.test(sql));
      expect(reads.length).toBeGreaterThan(0);
      for (const sql of reads) expect(sql).not.toMatch(/\bJOIN\b|EXISTS\s*\(/i);
    } finally {
      await run('ALTER TABLE "DocumentPicture" RESET (autovacuum_enabled)');
      await run('ALTER TABLE "Asset" RESET (autovacuum_enabled)');
      await run('ANALYZE "Asset"');
      await run('ANALYZE "DocumentPicture"');
    }
  });
});

describe('a document of another campaign the GM runs', () => {
  // That campaign's later GM could rewrite it, and add the address of any
  // picture of this campaign they were once shown.
  it('counts for nothing in this one, even linked to it by the GM', async () => {
    const otherCampaign = (await createTestCampaign(gmId, { name: 'Scan other table' })).id;
    try {
      await prisma.campaignMembership.create({ data: { userId: gmId, campaignId: otherCampaign, role: 'GM', characterIds: [] } });
      const [picture] = await pictures(1);
      const docId = await campaignDocument(address(picture), { inCampaign: otherCampaign });
      await prisma.campaignDocument.create({ data: { campaignId, assetId: docId, linkedById: gmId } });
      await keep(docId, [picture]);
      const found = await picturesInSharedDocuments([campaignId], new Set([picture]));
      expect(found.get(campaignId)?.has(picture) ?? false).toBe(false);
    } finally {
      await prisma.campaignDocument.deleteMany({ where: { campaignId } });
      await prisma.asset.deleteMany({ where: { campaignId: otherCampaign } });
      await cleanupCampaigns([otherCampaign]);
    }
  });

  it("still counts the GM's own document linked to it", async () => {
    const [picture] = await pictures(1);
    const filename = `own-${randomUUID()}.md`;
    const filePath = path.join(DIR, filename);
    fs.writeFileSync(filePath, address(picture));
    const doc = await prisma.asset.create({
      data: {
        type: 'DOCUMENT', scope: 'USER', campaignId: null, uploadedById: gmId, filename, originalName: filename,
        mimeType: 'text/markdown', fileSize: 60, filePath, name: filename,
      },
    });
    docIds.push(doc.id);
    await prisma.campaignDocument.create({ data: { campaignId, assetId: doc.id, linkedById: gmId } });
    await keep(doc.id, [picture]);
    const found = await picturesInSharedDocuments([campaignId], new Set([picture]));
    expect(found.get(campaignId)?.has(picture)).toBe(true);
  });
});

describe("a document from before that no campaign's handouts hold", () => {
  it("is read by a delete's check, which asks for any, and not by a player's request", async () => {
    const [picture] = await pictures(1);
    const filename = `unshared-${randomUUID()}.md`;
    const filePath = path.join(DIR, filename);
    fs.writeFileSync(filePath, address(picture));
    const doc = await prisma.asset.create({
      data: {
        type: 'DOCUMENT', scope: 'USER', campaignId: null, uploadedById: gmId, filename, originalName: filename,
        mimeType: 'text/markdown', fileSize: 60, filePath, name: filename,
      },
    });
    docIds.push(doc.id);
    const unread = async () => (await prisma.asset.findUniqueOrThrow({ where: { id: doc.id }, select: { picturesReadAt: true } })).picturesReadAt === null;

    await readAll();
    expect(await unread()).toBe(true);
    // Newest first; other suites' documents from before may come ahead of it.
    for (let i = 0; i < 100 && (await unread()); i += 1) await readSomeUnreadDocuments({ campaignIds: [campaignId], othersToo: true });
    expect(await unread()).toBe(false);
    expect(await named(doc.id)).toEqual(new Set([picture]));
  });
});

describe('a global document someone else uploaded', () => {
  it('counts for nothing, even linked by the GM', async () => {
    const [picture] = await pictures(1);
    const filename = `global-${randomUUID()}.md`;
    const filePath = path.join(DIR, filename);
    fs.writeFileSync(filePath, address(picture));
    const doc = await prisma.asset.create({
      data: {
        type: 'DOCUMENT', scope: 'GLOBAL', campaignId: null, uploadedById: otherId, filename, originalName: filename,
        mimeType: 'text/markdown', fileSize: 60, filePath, name: filename,
      },
    });
    docIds.push(doc.id);
    await prisma.campaignDocument.create({ data: { campaignId, assetId: doc.id, linkedById: gmId } });
    await keep(doc.id, [picture]);
    const found = await picturesInSharedDocuments([campaignId], new Set([picture]));
    expect(found.get(campaignId)?.has(picture) ?? false).toBe(false);
  });
});
