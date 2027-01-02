// ============================================
// The pictures a campaign's shared documents show
//
// A GM writes a handout in Markdown and embeds a picture by its address
// (`![The letter](/api/assets/maps/<id>)`), as the user guide shows. Sharing
// the handout with the campaign is the GM's choice to show that picture to
// its members, so the map-picture rule lets such a picture through for them
// (mapPictureHidden). This says which pictures the shared documents name.
//
// "Shared with the campaign" is what the campaign's document list shows and
// its members may read: a document linked to it (CampaignDocument), and one
// written or uploaded in it (a CAMPAIGN document of that campaign). Of those,
// only the ones whose text the campaign's GM controls now count, since
// showing the picture is the GM's choice: a document the GM uploaded or
// wrote, written in the campaign or linked to it from their own library or
// the global one. A document a former GM wrote while they held the seat
// (which they can still rewrite as a member), one any other member got
// there, a global one someone else uploaded and the GM linked, and a
// document of another campaign linked to it (whose GM, later someone else,
// could rewrite it), count for nothing. The members of the campaign are exactly
// those the document is shared with.
//
// A picture counts when the document's text holds its address,
// `/api/assets/<kind>/<id>`, with no letter, digit, hyphen or underscore
// after the id, its folder in any case as the reader takes it, after
// numeric and the few named character references an address can be spelt
// with are read. A mention counts as an embed: whoever is granted the
// picture can read its address in the same text. Only plain text and
// Markdown documents hold addresses; a PDF names nothing.
//
// What a document names is read from its text when it is uploaded, written
// or saved, and kept (DocumentPicture) in the change that stores the
// document or its new text, so a request reads the database and never a
// file: its work does not grow with the files of a campaign. Only the first
// MAX_SCANNED_BYTES of a text are read, and at most MAX_IDS_PER_DOCUMENT
// addresses kept from it, each naming an asset that exists. A document not
// read (Asset.picturesReadAt null), as one stored before this was kept, is
// read by the requests that ask, DOCUMENTS_READ_PER_REQUEST at a time, until
// none is left: a player's request, the documents of the campaigns it asks
// about; the list of an asset's uses, any. A read that fails leaves the
// document unread, to be read again DOCUMENT_READ_RETRY_MS later.
//
// Someone else may have the document's row, or that of a picture it names,
// for as long as the deletion of a campaign takes. No request here waits in
// the database for them (keepNames): it asks a few times (ROWS_ASKED_FOR)
// and leaves the document unread, for a later one. Where its answer is about a
// delete, it reads once more what stayed unread of the documents it picked and
// of those others were reading or saving, and what they name counts
// (NamedUnkept): the picture would be gone before anyone read them again. A
// document that is stored or saved waits with all of it, so one that was
// answered has every name kept (keepEveryName).
//
// What is kept of a document not read may be what its text named before a
// save (savingText). It keeps a picture from being deleted, since the text
// may still be the one before, and it shows a player a picture only while
// the text there names it too (picturesInSharedDocuments).
//
// The check that keeps an uploader who does not run a campaign from
// deleting a picture others there use cannot wait for that: it reads the
// campaign's other members' unread documents at once, up to
// MAX_UNREAD_DOCUMENTS_READ_FOR_REMOVAL, and refuses while any is left
// (readUnreadDocumentsBy, services/assetRemoval.ts).
// ============================================

import fs from 'fs/promises';
import path from 'path';
import { Prisma } from '@prisma/client';
import { prisma } from '../config/database';
import logger from '../utils/logger';
import { storedFilePath } from '../utils/storedPath';
import { within } from '../utils/within';
import { inBatches } from '../utils/writeBatches';
import { refuseWhereARestoreOvertook, RowHeld } from './changeThatWaits';

/** How much of a document is read for addresses: far more than any handout, so a picture's address past it does not count. */
export const MAX_SCANNED_BYTES = 1024 * 1024;
/** The most addresses kept from one document; a picture named after them does not count. */
export const MAX_IDS_PER_DOCUMENT = 200;
/** How many documents not read yet one request reads, until none is left. */
export const DOCUMENTS_READ_PER_REQUEST = 5;
/** How long a document whose file could not be read waits before it is read again. */
export const DOCUMENT_READ_RETRY_MS = 10 * 60 * 1000;
/**
 * How often one look at the documents not read yet (readSomeUnreadDocuments,
 * readUnreadDocumentsBy) asks for the rows it needs while someone else has
 * them, in all, and how long it waits in between, on no connection: enough
 * for a row someone is changing, as a rename does, and no wait to speak of
 * for one that is held for longer. A request that looks twice, as a delete
 * may, waits that long for each.
 */
export const ROWS_ASKED_FOR = { times: 5, everyMs: 50 };
/** How long a look may take to read what stayed unread (namedByUnread). */
export const UNREAD_READ_AGAIN = { withinMs: 10_000 };
/** The most documents not read yet that one delete's or move's check reads (readUnreadDocumentsBy); any left past it refuse the uploader. */
export const MAX_UNREAD_DOCUMENTS_READ_FOR_REMOVAL = 100;

const ADDRESS = /\/api\/assets\/(?:maps|tokens|avatars|audio|documents)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?![0-9A-Za-z_-])/gi;
const NAMED_REFERENCES: Record<string, string> = { sol: '/', hyphen: '-', dash: '-', period: '.', colon: ':', lowbar: '_' };

/** Character references read as Markdown reads them, for the ones an address can be spelt with. */
function readCharacterReferences(text: string): string {
  return text.replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([a-zA-Z]+));/g, (whole, dec: string | undefined, hex: string | undefined, name: string | undefined) => {
    const code = dec !== undefined ? Number(dec) : hex !== undefined ? parseInt(hex, 16) : null;
    if (code !== null) return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    return (name && NAMED_REFERENCES[name]) ?? whole;
  });
}

/** The asset ids a text names by their address, the first `limit` of them. */
export function assetIdsNamedIn(text: string, limit = MAX_IDS_PER_DOCUMENT): Set<string> {
  const ids = new Set<string>();
  for (const match of readCharacterReferences(text).matchAll(ADDRESS)) {
    ids.add(match[1]);
    if (ids.size >= limit) break;
  }
  return ids;
}

/** The asset ids a document's bytes name: its first MAX_SCANNED_BYTES, read as UTF-8. */
export function assetIdsNamedInBytes(bytes: Buffer): Set<string> {
  return assetIdsNamedIn(bytes.subarray(0, MAX_SCANNED_BYTES).toString('utf8'));
}

/** The start of a file, at most MAX_SCANNED_BYTES of it. */
async function readStart(file: string): Promise<Buffer> {
  const handle = await fs.open(file, 'r');
  try {
    const buffer = Buffer.alloc(Math.min((await handle.stat()).size, MAX_SCANNED_BYTES));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

/** Documents whose failed read has been logged, each once in this process. */
const reportedUnreadable = new Set<string>();

/**
 * The asset ids a stored document's file names: none for a PDF, which names
 * nothing, and null for a file that could not be read, logged once for each
 * document, so the document is read again later rather than kept as naming
 * nothing. Until then it shows and grants nothing more than was kept of it.
 */
export async function assetIdsNamedInFile(documentId: string, storedPath: string): Promise<Set<string> | null> {
  const ext = path.extname(storedPath).toLowerCase();
  if (ext !== '.md' && ext !== '.txt') return new Set();
  try {
    return assetIdsNamedInBytes(await readStart(storedFilePath(storedPath)));
  } catch (error) {
    if (!reportedUnreadable.has(documentId)) {
      if (reportedUnreadable.size >= 1000) reportedUnreadable.clear();
      reportedUnreadable.add(documentId);
      logger.warn('A document could not be read for the pictures it shows; it will be read again later', { err: error, documentId });
    }
    return null;
  }
}

/**
 * Keep what a document names, in place of what it named before, in a
 * transaction that has the document's row. Only assets that exist are kept,
 * the document itself left out. It waits for nobody: where someone is
 * changing or deleting an asset the document names, or named before, the
 * rest is kept and it answers false. The document then stays as not read,
 * for a later request to read it whole.
 */
export async function keepNames(tx: Prisma.TransactionClient, documentId: string, named: ReadonlySet<string>): Promise<boolean> {
  const ids = [...named].filter((id) => id !== documentId);
  const pictures = ids.length === 0 ? [] : await tx.$queryRaw<{ id: string; free: boolean }[]>`
    WITH free AS (SELECT id FROM "Asset" WHERE id IN (${Prisma.join(ids)}) FOR KEY SHARE SKIP LOCKED)
    SELECT id, id IN (SELECT id FROM free) AS free FROM "Asset" WHERE id IN (${Prisma.join(ids)})`;
  // Each goes with the asset it names, so whoever is deleting that has it.
  const taken = await tx.$queryRaw<unknown[]>`
    WITH mine AS (SELECT "pictureId" FROM "DocumentPicture" WHERE "documentId" = ${documentId} AND "pictureId" <> ALL (${ids}) FOR UPDATE SKIP LOCKED),
      gone AS (DELETE FROM "DocumentPicture" WHERE "documentId" = ${documentId} AND "pictureId" IN (SELECT "pictureId" FROM mine) RETURNING "pictureId")
    SELECT "pictureId" FROM "DocumentPicture" WHERE "documentId" = ${documentId} AND "pictureId" <> ALL (${ids}) AND "pictureId" NOT IN (SELECT "pictureId" FROM gone)`;
  await inBatches(pictures.filter(({ free }) => free), ({ id }) => ({ documentId, pictureId: id }), (data) => tx.documentPicture.createMany({ data, skipDuplicates: true }));
  if (taken.length > 0 || pictures.some(({ free }) => !free)) return false;
  await tx.asset.updateMany({ where: { id: documentId }, data: { picturesReadAt: new Date() } });
  return true;
}

/** keepNames for a change that stores a document or its text, which is made with all of what that names or not yet (changeThatWaits). */
export async function keepEveryName(tx: Prisma.TransactionClient, documentId: string, named: ReadonlySet<string>): Promise<void> {
  if (!(await keepNames(tx, documentId, named))) throw new RowHeld();
}

/**
 * The saves of documents under way in this process. Each leaves its document
 * unread for a moment (savingText): no request keeps what it names then, and
 * one that `wasRead` before counts as read for the check of a removal, since
 * all its text names is still kept.
 *
 * One the disk never lets end counts for DOCUMENT_READ_RETRY_MS, long after
 * it gave up its turn (FILE_SAVE_LIMITS). Its text may still land in the place
 * of a later save's, so while it counts a later one keeps what it names and
 * leaves the document unread. A text that lands after that is marked by its
 * own save alone (textIsThere).
 */
const saves = new Set<{ readonly documentId: string; readonly until: number; wasRead: boolean }>();
/** Those that count now. */
function savesNow() {
  for (const save of saves) if (save.until <= Date.now()) saves.delete(save);
  return [...saves];
}

/** What a save of a document does about what the document names. Each is given a transaction that has its row. */
export interface NamesOfNewText {
  /**
   * Leave the document unread, and what is kept of it as it is. Stored
   * before the new text is in place, so that whatever becomes of the change
   * that puts it there, or of the server, players are shown nothing the text
   * there does not name, and nobody has to write that it is to be read.
   */
  leaveUnread(tx: Prisma.TransactionClient): Promise<void>;
  /** Keep what the new text names, and that it is read unless an earlier save may still put its text there. False where the document was read since it was left unread, by another process: from its text before, so it is to be left unread again. */
  keep(tx: Prisma.TransactionClient): Promise<boolean>;
  /** Leave the document unread where its new text is in place and what that names is not kept. */
  textIsThere(tx: Prisma.TransactionClient): Promise<void>;
}

/** Run `save`, which puts a text that names `named` in a document's place. */
export async function savingText<T>(documentId: string, named: ReadonlySet<string>, save: (names: NamesOfNewText) => Promise<T>): Promise<T> {
  const mine = { documentId, until: Date.now() + DOCUMENT_READ_RETRY_MS, wasRead: false };
  const isRead = async (tx: Prisma.TransactionClient): Promise<boolean> =>
    (await tx.asset.findUnique({ where: { id: documentId }, select: { picturesReadAt: true } }))?.picturesReadAt != null;
  const unread = (tx: Prisma.TransactionClient) => tx.asset.updateMany({ where: { id: documentId }, data: { picturesReadAt: null } });
  try {
    return await save({
      async leaveUnread(tx) {
        mine.wasRead ||= await isRead(tx);
        saves.add(mine);
        await unread(tx);
      },
      async keep(tx) {
        if (await isRead(tx)) return false;
        await keepEveryName(tx, documentId, named);
        if (savesNow().some((save) => save !== mine && save.documentId === documentId)) await unread(tx);
        return true;
      },
      async textIsThere(tx) {
        mine.wasRead = false;
        await unread(tx);
      },
    });
  } finally {
    saves.delete(mine);
  }
}

/** Documents this process is reading now, so requests that come together read different ones. */
const reading = new Set<string>();
/** Those, and the ones whose new text is being saved, which the save reads. */
const beingRead = (): string[] => [...reading, ...savesNow().map((save) => save.documentId)];
/**
 * Documents whose file could not be read, with when each may be tried
 * again, so a file that is missing is not read on every request. At most
 * this many wait; past that, one is tried again at the next request.
 */
const readAgainAt = new Map<string, number>();
const MAX_WAITING_TO_READ_AGAIN = 1000;

/**
 * Read up to DOCUMENTS_READ_PER_REQUEST documents not read yet for what they
 * name, newest first, and keep what each names: those `ownerId`
 * uploaded, then those shared with `campaignIds` (written in one or linked
 * to one), and with `othersToo` any other after them. A request that reads
 * only those campaigns' documents (the handout grant) asks for theirs; the
 * list of an asset's uses (assetUsageFor) asks for the caller's own first,
 * then any. Each request
 * that reads what documents name asks this first, so each document is read
 * once, by a request that needs it; once none is left, it is a query or two
 * that find none.
 *
 * With `othersToo` it answers what those documents name that are still not read
 * once it is done, of the ones it picked and the ones others were reading or
 * saving when it began. That is asked last, so whatever became of one meanwhile,
 * as where a save of it began or gave up, it is either kept or in the answer.
 */
export async function readSomeUnreadDocuments(of: {
  ownerId?: string;
  campaignIds: readonly string[];
  othersToo?: boolean;
  now?: number;
}): Promise<NamedUnkept> {
  const now = of.now ?? Date.now();
  for (const [id, at] of readAgainAt) if (at <= now) readAgainAt.delete(id);
  const others = beingRead();
  const busy = [...others, ...readAgainAt.keys()];
  const unread = (skip: readonly string[]): Prisma.AssetWhereInput => ({
    type: 'DOCUMENT', picturesReadAt: null, ...(skip.length > 0 ? { id: { notIn: [...skip] } } : {}),
  });
  const select = { id: true, filePath: true } as const;
  const orderBy: Prisma.AssetOrderByWithRelationInput[] = [{ createdAt: 'desc' }, { id: 'asc' }];
  const picked: Array<{ id: string; filePath: string }> = [];
  const more = async (where: Prisma.AssetWhereInput) => {
    if (picked.length >= DOCUMENTS_READ_PER_REQUEST) return;
    picked.push(...await prisma.asset.findMany({
      where: { AND: [unread([...busy, ...picked.map((doc) => doc.id)]), where] },
      select,
      orderBy,
      take: DOCUMENTS_READ_PER_REQUEST - picked.length,
    }));
  };
  if (of.ownerId) await more({ uploadedById: of.ownerId });
  const ids = [...new Set(of.campaignIds)];
  if (ids.length > 0) {
    await more({ scope: 'CAMPAIGN', campaignId: { in: ids } });
    if (picked.length < DOCUMENTS_READ_PER_REQUEST) {
      const linked = await prisma.campaignDocument.findMany({ where: { campaignId: { in: ids } }, select: { assetId: true } });
      if (linked.length > 0) await more({ id: { in: [...new Set(linked.map((link) => link.assetId))] } });
    }
  }
  if (of.othersToo) await more({});
  await readDocuments(picked, now, { left: ROWS_ASKED_FOR.times - 1 });
  return of.othersToo ? namedByUnread([...others, ...picked.map((doc) => doc.id)]) : new Map();
}

type StoredDocument = Readonly<{ id: string; filePath: string }>;
/** What documents that are not read yet name, by document: for the one answer they were read for, and kept by nobody. */
export type NamedUnkept = ReadonlyMap<string, ReadonlySet<string>>;

/**
 * What each of `ids` that is a document not read yet names, by the text in its
 * place now, DOCUMENTS_READ_PER_REQUEST files at a time. It needs no lock and
 * keeps nothing. It fails where the disk does not answer within
 * UNREAD_READ_AGAIN, as it may not while a save of one is stuck on it: a delete
 * must not go ahead as if they named nothing.
 */
async function namedByUnread(ids: readonly string[]): Promise<NamedUnkept> {
  const named = new Map<string, ReadonlySet<string>>();
  if (ids.length === 0) return named;
  const docs = await prisma.asset.findMany({ where: { id: { in: [...new Set(ids)] }, type: 'DOCUMENT', picturesReadAt: null }, select: { id: true, filePath: true } });
  const read = async (): Promise<void> => {
    for (let from = 0; from < docs.length; from += DOCUMENTS_READ_PER_REQUEST) {
      await Promise.all(docs.slice(from, from + DOCUMENTS_READ_PER_REQUEST).map(async (doc) => {
        named.set(doc.id, (await assetIdsNamedInFile(doc.id, doc.filePath)) ?? new Set());
      }));
    }
  };
  await within(UNREAD_READ_AGAIN.withinMs, 'Reading what documents show', read());
  return named;
}

/** What a document's file was read to name, and who had written its row last before that (keepWhatWasRead). */
type TextRead = Readonly<{ writtenBy: string; named: ReadonlySet<string> }>;

/**
 * Read each of `docs` and keep what it names, asking again for a row someone
 * else has as often as `asks` has left for this look (ROWS_ASKED_FOR). One
 * whose file could not be read waits DOCUMENT_READ_RETRY_MS before a request
 * that reads a few picks it again.
 */
async function readDocuments(docs: readonly StoredDocument[], now: number, asks: { left: number }): Promise<void> {
  const texts = new Map<string, TextRead>();
  for (const doc of docs) reading.add(doc.id);
  try {
    let left = await readOnce(docs, now, texts);
    for (; left.length > 0 && asks.left > 0; asks.left -= 1) {
      await new Promise((resolve) => { setTimeout(resolve, ROWS_ASKED_FOR.everyMs); });
      left = await readOnce(left, now, texts);
    }
  } finally {
    for (const doc of docs) reading.delete(doc.id);
  }
}

/**
 * Read each of `docs`, but the ones `texts` holds as they still are, and
 * answer those whose rows someone else has or has just changed. The files are
 * read all at once, and what they name is kept one after another, so a
 * request has one connection for it at most.
 */
async function readOnce(docs: readonly StoredDocument[], now: number, texts: Map<string, TextRead>): Promise<StoredDocument[]> {
  if (docs.length === 0) return [];
  // PostgreSQL's own mark of who wrote a row last, asked before the file is read.
  const rows = await prisma.$queryRaw<{ id: string; writtenBy: string }[]>`
    SELECT id, xmin::text AS "writtenBy" FROM "Asset" WHERE "picturesReadAt" IS NULL AND id IN (${Prisma.join(docs.map((doc) => doc.id))})`;
  // One being saved by now is the save's: its text may be about to change with no other mark of it.
  const saved = new Set(savesNow().map((save) => save.documentId));
  const writtenBy = new Map(rows.filter((row) => !saved.has(row.id)).map((row) => [row.id, row.writtenBy]));
  const again: StoredDocument[] = [];
  let line = Promise.resolve();
  await Promise.all(docs.map(async (doc) => {
    const row = writtenBy.get(doc.id);
    if (row === undefined) return;
    const before = texts.get(doc.id);
    const named = before?.writtenBy === row ? before.named : await assetIdsNamedInFile(doc.id, doc.filePath);
    if (named) {
      texts.set(doc.id, { writtenBy: row, named });
      line = line.then(async () => { if (!(await keepWhatWasRead(doc.id, row, named))) again.push(doc); });
      await line;
    } else if (readAgainAt.size < MAX_WAITING_TO_READ_AGAIN) readAgainAt.set(doc.id, now + DOCUMENT_READ_RETRY_MS);
  }));
  return again;
}

/**
 * Keep what the file of a document not read yet names, where its row is as
 * `writtenBy` left it: a save since has a newer text, whether or not what that
 * names is kept yet. Answers false where it is not, or where someone has a
 * row this needs, which it does not wait for. Never throws: where it fails, as
 * where a restore overtook it, which it logs, the document is left to a later
 * request.
 */
async function keepWhatWasRead(documentId: string, writtenBy: string, named: ReadonlySet<string>): Promise<boolean> {
  try {
    // Asks nobody: it is the server's own note of what a file names.
    return await prisma.$transaction(async (tx) => {
      const mine = await tx.$queryRaw<unknown[]>`
        SELECT id FROM "Asset" WHERE id = ${documentId} AND "picturesReadAt" IS NULL AND xmin::text = ${writtenBy} FOR NO KEY UPDATE SKIP LOCKED`;
      const isKept = mine.length > 0 && await keepNames(tx, documentId, named);
      // The file may be the one from before the restore, which its backup's comes in place of.
      refuseWhereARestoreOvertook();
      return isKept;
    });
  } catch (error) {
    logger.warn('What a document shows could not be kept; it will be read again', { err: error, documentId });
    return true;
  }
}

/**
 * Read the documents `writerIds` uploaded that were stored before what
 * documents name was kept, DOCUMENTS_READ_PER_REQUEST at a time and at most
 * MAX_UNREAD_DOCUMENTS_READ_FOR_REMOVAL in all, newest first, for a check
 * that must decide now whether one of them shows an asset. One whose file
 * could not be read before is tried again, in its turn by age, so when the
 * newest cap's worth all have files that cannot be read, the older ones are
 * never reached. Answers whether any of theirs is still not read afterwards: one past
 * the cap, one another request is reading, one whose row, or that of a
 * picture it names, someone else kept (ROWS_ASKED_FOR), or one whose file
 * could not be read. Once none is left, it is two queries that find none.
 */
export async function readUnreadDocumentsBy(writerIds: readonly string[], now = Date.now()): Promise<'all-read' | 'some-unread'> {
  const writers = [...new Set(writerIds)];
  if (writers.length === 0) return 'all-read';
  const theirs: Prisma.AssetWhereInput = { type: 'DOCUMENT', picturesReadAt: null, uploadedById: { in: writers } };
  const tried = new Set<string>();
  const asks = { left: ROWS_ASKED_FOR.times - 1 };
  while (tried.size < MAX_UNREAD_DOCUMENTS_READ_FOR_REMOVAL) {
    const skip = [...tried, ...beingRead()];
    const batch = await prisma.asset.findMany({
      where: { AND: [theirs, skip.length > 0 ? { id: { notIn: skip } } : {}] },
      select: { id: true, filePath: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: Math.min(DOCUMENTS_READ_PER_REQUEST, MAX_UNREAD_DOCUMENTS_READ_FOR_REMOVAL - tried.size),
    });
    if (batch.length === 0) break;
    for (const doc of batch) tried.add(doc.id);
    await readDocuments(batch.filter((doc) => !reading.has(doc.id)), now, asks);
  }
  const readBefore = savesNow().filter((save) => save.wasRead).map((save) => save.documentId);
  const left = await prisma.asset.findFirst({ where: { AND: [theirs, { id: { notIn: readBefore } }] }, select: { id: true } });
  return left ? 'some-unread' : 'all-read';
}

/** What the handout grant reads of a document. */
interface SharedDocument {
  id: string;
  scope: string;
  campaignId: string | null;
  uploadedById: string | null;
}

/**
 * Whether a document counts for `campaignId` while `gms` hold its GM seat:
 * theirs, and written or uploaded in the campaign, or `linked` to it from
 * their own library or the global one. A document of another campaign
 * linked to it does not count, even one the GM wrote: that campaign's
 * later GM could rewrite it.
 */
function countsFor(doc: SharedDocument, campaignId: string, gms: ReadonlySet<string>, linked: boolean): boolean {
  if (!doc.uploadedById || !gms.has(doc.uploadedById)) return false;
  if (doc.scope === 'CAMPAIGN' && doc.campaignId === campaignId) return true;
  return linked && !(doc.scope === 'CAMPAIGN' && doc.campaignId !== null);
}

/**
 * For each of `campaignIds`, which of `candidates` (asset ids of that
 * campaign's library) the documents shared with it name; a picture counts
 * only for its own campaign.
 *
 * Each statement reads one table, by an index or whole, and the rest is
 * put together here: a statement joining the documents' pictures to the
 * documents was planned from statistics PostgreSQL gathers now and then,
 * and with ones taken while the tables were small it read every handout's
 * pictures for every candidate, minutes a call. What it reads grows with
 * the documents shared with the campaigns and the pictures they name, never
 * with anything else.
 *
 * Where a document is still not read once this has read what it could, as
 * one is while its new text is being saved, what is kept of it may be of the
 * text before, so its text is asked whether it names the picture too: of
 * DOCUMENTS_READ_PER_REQUEST such documents, and any other shows nothing.
 */
export async function picturesInSharedDocuments(
  campaignIds: string[],
  candidates: ReadonlySet<string>
): Promise<Map<string, Set<string>>> {
  const result = new Map<string, Set<string>>();
  if (campaignIds.length === 0 || candidates.size === 0) return result;
  const ids = [...new Set(campaignIds)];
  await readSomeUnreadDocuments({ campaignIds: ids });
  const seats = await prisma.campaignMembership.findMany({
    where: { campaignId: { in: ids }, role: 'GM' },
    select: { campaignId: true, userId: true },
  });
  const gmsOf = new Map<string, Set<string>>();
  for (const seat of seats) gmsOf.set(seat.campaignId, (gmsOf.get(seat.campaignId) ?? new Set<string>()).add(seat.userId));
  if (gmsOf.size === 0) return result;
  const gmIds = [...new Set(seats.map((seat) => seat.userId))];
  const select = { id: true, scope: true, campaignId: true, uploadedById: true, picturesReadAt: true, filePath: true } as const;
  // The newest first: of those not read yet, only the first few are read below.
  const orderBy: Prisma.AssetOrderByWithRelationInput[] = [{ createdAt: 'desc' }, { id: 'asc' }];

  // The documents that count for each campaign, by document.
  const [written, links] = await Promise.all([
    prisma.asset.findMany({
      where: { type: 'DOCUMENT', scope: 'CAMPAIGN', campaignId: { in: [...gmsOf.keys()] }, uploadedById: { in: gmIds } },
      select,
      orderBy,
    }),
    prisma.campaignDocument.findMany({ where: { campaignId: { in: [...gmsOf.keys()] } }, select: { campaignId: true, assetId: true } }),
  ]);
  const linkedDocs = links.length === 0 ? [] : await prisma.asset.findMany({
    where: { id: { in: [...new Set(links.map((link) => link.assetId))] }, type: 'DOCUMENT', uploadedById: { in: gmIds } },
    select,
    orderBy,
  });
  const counts = new Map<string, Set<string>>();
  const count = (docId: string, campaignId: string) => counts.set(docId, (counts.get(docId) ?? new Set<string>()).add(campaignId));
  for (const doc of written) {
    if (doc.campaignId && countsFor(doc, doc.campaignId, gmsOf.get(doc.campaignId) ?? new Set(), false)) count(doc.id, doc.campaignId);
  }
  const byId = new Map(linkedDocs.map((doc) => [doc.id, doc]));
  for (const link of links) {
    const doc = byId.get(link.assetId);
    if (doc && countsFor(doc, link.campaignId, gmsOf.get(link.campaignId) ?? new Set(), true)) count(doc.id, link.campaignId);
  }
  if (counts.size === 0) return result;

  // Which campaign each candidate is of, and which of them those documents name.
  const pictures = await prisma.asset.findMany({
    where: { id: { in: [...candidates] }, campaignId: { in: [...gmsOf.keys()] } },
    select: { id: true, campaignId: true },
  });
  if (pictures.length === 0) return result;
  const campaignOf = new Map(pictures.map((picture) => [picture.id, picture.campaignId]));
  const named = await prisma.documentPicture.findMany({
    where: { pictureId: { in: [...campaignOf.keys()] }, documentId: { in: [...counts.keys()] } },
    select: { documentId: true, pictureId: true },
  });
  const keptOf = new Set(named.map(({ documentId }) => documentId));
  const unread = new Map([...written, ...linkedDocs].filter((doc) => doc.picturesReadAt === null && keptOf.has(doc.id)).map((doc) => [doc.id, doc.filePath]));
  const inText = new Map(await Promise.all([...unread].slice(0, DOCUMENTS_READ_PER_REQUEST)
    .map(async ([id, filePath]) => [id, await assetIdsNamedInFile(id, filePath)] as const)));
  for (const { documentId, pictureId } of named) {
    const campaignId = campaignOf.get(pictureId);
    if (!campaignId || !counts.get(documentId)?.has(campaignId)) continue;
    if (unread.has(documentId) && !inText.get(documentId)?.has(pictureId)) continue;
    result.set(campaignId, (result.get(campaignId) ?? new Set<string>()).add(pictureId));
  }
  return result;
}
