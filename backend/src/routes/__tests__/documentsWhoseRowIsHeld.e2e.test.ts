/**
 * What becomes of a request that keeps what a document names while someone
 * else has the document's row, as the deletion of a campaign has every file
 * of it for as long as that takes.
 *
 * What a document names was written by itself, after the document was stored,
 * and that write waited for the row with no limit: a save was answered only
 * once the row was free, and the delete of any file, which reads five
 * documents from before, kept five connections at once until then. While it
 * waited, players could still open a picture the new text no longer showed.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';

const UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cozyvtt-held-documents-'));
process.env.UPLOAD_DIR = UPLOAD_DIR;

import { randomUUID } from 'crypto';
import type { AssetType, Prisma } from '@prisma/client';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { takeFiles, takeRows, takeUnreadDocuments, waitingFor, type RowsTaken } from '../../__tests__/helpers/lockWaits';
import { soon } from '../../__tests__/helpers/soon';
import { prisma as appPrisma } from '../../config/database';
import { changesWaiting, WAITING_TRANSACTION } from '../../services/changeThatWaits';
import { NOT_MADE } from '../../utils/refused';
import { FILE_SAVE_LIMITS } from '../../services/fileSaves';
import { UNREAD_READ_AGAIN } from '../../services/sharedDocumentPictures';
import { getFilePath } from '../../utils/fileUtils';
import { DRAWN_MAP_TAG } from '../../validators/assetLimits';

jest.setTimeout(30_000);

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
/** What a change here may wait, for these tests. */
const LIMIT_MS = 1_500;
/** Longer than a request may take that waits that long once for each of its two changes. */
const ANSWERED_WITHIN_MS = 8_000;

type Agent = ReturnType<typeof request.agent>;
type Work = (tx: Prisma.TransactionClient) => Promise<unknown>;

const app = createTestApp();
let gm: Agent;
let player: Agent;
let gmId = '';
let playerId = '';
let campaignId = '';

async function signedIn(displayName: string): Promise<{ id: string; agent: Agent }> {
  const { id, email } = await createTestUser({ displayName });
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email, password: TEST_PASSWORD })).status).toBe(200);
  return { id, agent };
}

beforeAll(async () => {
  ({ id: gmId, agent: gm } = await signedIn('Keeper'));
  ({ id: playerId, agent: player } = await signedIn('Guest'));
  campaignId = (await createTestCampaign(gmId, { name: 'Held documents' })).id;
  await prisma.campaignMembership.createMany({
    data: [{ userId: gmId, campaignId, role: 'GM', characterIds: [] }, { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] }],
  });
});

/** The limit of a save, and of any other change. */
let limited: jest.ReplaceProperty<number>[];
beforeEach(() => {
  limited = [FILE_SAVE_LIMITS, WAITING_TRANSACTION].map((limits) => jest.replaceProperty(limits, 'timeout', LIMIT_MS));
});
const GAVE_UP = { status: 503, body: { error: 'Service Unavailable', message: NOT_MADE.tooLong } };

afterEach(() => {
  jest.restoreAllMocks();
});

afterAll(async () => {
  await prisma.asset.deleteMany({ where: { uploadedById: { in: [gmId, playerId] } } });
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId, playerId]);
  await prisma.$disconnect();
  fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
});

const showing = (...ids: string[]) => ids.map((id) => `![Seen](/api/assets/maps/${id})`).join('\n');

/** A file of the campaign's on disk, and its row. A document's says it was read, and what it names is kept. */
async function file(type: AssetType, names: string[] = [], uploadedById = gmId) {
  const folder = getFilePath(type, 'CAMPAIGN', campaignId);
  const name = `${randomUUID()}.${type === 'DOCUMENT' ? 'md' : 'png'}`;
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(`${folder}/${name}`, type === 'DOCUMENT' ? showing(...names) : PNG);
  return prisma.asset.create({
    data: {
      type, scope: 'CAMPAIGN', campaignId, uploadedById, filename: name, originalName: name, fileSize: 9, filePath: `${folder}/${name}`, name: 'Cellar',
      mimeType: type === 'DOCUMENT' ? 'text/markdown' : 'image/png', tags: type === 'MAP' ? [DRAWN_MAP_TAG] : [],
      picturesReadAt: type === 'DOCUMENT' ? new Date() : null,
      picturesNamed: { create: names.map((pictureId) => ({ pictureId })) },
    },
  });
}

/** Map pictures of the campaign's, which no map shows the player. */
const pictures = (count: number): Promise<string[]> => Promise.all(Array.from({ length: count }, async () => (await file('MAP')).id));

const seenByPlayer = async (id: string): Promise<boolean> => (await player.get(`/api/assets/maps/${id}`)).status === 200;
const pause = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });
const readAt = async (id: string) => (await prisma.asset.findUniqueOrThrow({ where: { id }, select: { picturesReadAt: true } })).picturesReadAt;
/** Until a document has been read, by whichever request does: another test file's may have it just now. */
async function read(id: string): Promise<void> {
  for (let tries = 0; tries < 100 && (await readAt(id)) === null; tries += 1) {
    await player.get('/api/assets').query({ campaignId });
    await pause(20);
  }
}
const save = (id: string, content: string, by = gm) => by.put(`/api/assets/documents/${id}/content`).send({ content }).then((res) => res);
const take = (ids: string[]) => takeFiles(prisma, ids);

const STILL_WAITING = 'still waiting';
const answeredInTime = <T>(answer: Promise<T>): Promise<T | typeof STILL_WAITING> =>
  Promise.race([answer, pause(ANSWERED_WITHIN_MS).then(() => STILL_WAITING as typeof STILL_WAITING)]);

/** The app's transactions as they are, but for what `instead` does about one of them, by its number. */
function transactions(instead: (nth: number, run: () => Promise<unknown>, work: Work, rerun: (work: Work) => Promise<unknown>) => Promise<unknown>) {
  const real = appPrisma.$transaction.bind(appPrisma) as (work: Work, options?: object) => Promise<unknown>;
  let nth = 0;
  jest.spyOn(appPrisma, '$transaction').mockImplementation(((work: Work, options?: object) => {
    nth += 1;
    return instead(nth, () => real(work, options), work, (other) => real(other, options));
  }) as never);
}

/**
 * A save whose document someone takes between its two changes, and keeps. The
 * first change takes `lateMs` to begin, and finds a document that is
 * `neverRead` for what it names, as one stored before that was kept.
 */
function saveHeldUp(id: string, content: string, { lateMs = 0, neverRead = false, by = gm } = {}): { saving: Promise<request.Response>; taken: () => Promise<number>; letGo: () => Promise<void> } {
  let hold: RowsTaken | undefined;
  let has!: (pid: Promise<number>) => void;
  const taken = new Promise<number>((resolve) => { has = resolve; });
  transactions(async (nth, run, work, rerun) => {
    if (nth === 2) await taken;
    if (nth !== 1) return run();
    await pause(lateMs);
    return rerun(async (tx) => {
      if (neverRead) {
        await tx.documentPicture.deleteMany({ where: { documentId: id } });
        await tx.asset.update({ where: { id }, data: { picturesReadAt: null } });
      }
      await work(tx);
      // In line behind the first change, so nobody else has the row in between.
      hold = take([id]);
      has(hold.taken());
      await hold.asked();
    });
  });
  return { saving: save(id, content, by), taken: () => taken, letGo: async () => { await hold?.letGo(); } };
}

describe('what a document showed before a save that is held up between its changes', () => {
  const USED_BY_OTHERS = { status: 403, body: { error: 'Forbidden', message: "Others in the campaign use this asset, so only the campaign's GM can delete it" } };

  it('is kept from its uploader and from a delete that asks first, during the save and after it gave up', async () => {
    const theirs = (await file('TOKEN', [], playerId)).id;
    const [own] = await pictures(1);
    const doc = await file('DOCUMENT', [theirs, own]);
    const held = saveHeldUp(doc.id, 'Nothing to see.');
    const refused = async () => {
      expect(await player.delete(`/api/assets/${theirs}`)).toMatchObject(USED_BY_OTHERS);
      for (const id of [theirs, own]) expect(await gm.delete(`/api/assets/${id}`)).toMatchObject({ status: 409, body: { code: 'ASSET_IN_USE', usage: [{ kind: 'document', name: 'Cellar' }] } });
    };
    try {
      await held.taken();
      await refused();
      expect(await answeredInTime(held.saving)).toMatchObject(GAVE_UP);
      expect(fs.readFileSync(doc.filePath, 'utf8')).toBe(showing(theirs, own));
      expect(await gm.delete(`/api/assets/${own}`)).toMatchObject({ status: 409 });
    } finally {
      await held.letGo();
      await held.saving;
    }
    await read(doc.id);
    await refused();
    expect([await seenByPlayer(own), fs.existsSync(doc.filePath)]).toEqual([true, true]);
  });

  it('is kept from a delete that asks first though nobody had read the document', async () => {
    const [shown] = await pictures(1);
    const doc = await file('DOCUMENT', [shown]);
    const held = saveHeldUp(doc.id, 'Nothing to see.', { neverRead: true });
    const refused = async () => expect(await gm.delete(`/api/assets/${shown}`))
      .toMatchObject({ status: 409, body: { code: 'ASSET_IN_USE', usage: [{ kind: 'document', name: 'Cellar', campaignId }] } });
    try {
      await held.taken();
      await refused();
      expect(await prisma.documentPicture.count({ where: { pictureId: shown } })).toBe(0);
      expect(await answeredInTime(held.saving)).toMatchObject(GAVE_UP);
      expect(fs.readFileSync(doc.filePath, 'utf8')).toBe(showing(shown));
      await refused();
    } finally {
      await held.letGo();
      await held.saving;
    }
  });

  it('is not deleted while the disk does not say what an unread document shows, and the delete is answered', async () => {
    jest.replaceProperty(UNREAD_READ_AGAIN, 'withinMs', 300);
    const [shown] = await pictures(1);
    const doc = await file('DOCUMENT', [shown]);
    const held = saveHeldUp(doc.id, 'Nothing to see.', { neverRead: true });
    try {
      await held.taken();
      const open = fs.promises.open.bind(fs.promises);
      jest.spyOn(fs.promises, 'open').mockImplementation((...asked) => (String(asked[0]) === doc.filePath ? new Promise(() => undefined) : open(...asked)));
      expect(await answeredInTime(gm.delete(`/api/assets/${shown}`).then((res) => res))).toMatchObject({ status: 500, body: { message: 'Failed to delete asset. Try again in a moment.' } });
      expect(await prisma.asset.count({ where: { id: shown } })).toBe(1);
    } finally {
      await held.letGo();
      await held.saving;
    }
  });

  it('is not offered for deletion with the campaign', async () => {
    const [own, unused] = await pictures(2);
    const doc = await file('DOCUMENT', [own]);
    const held = saveHeldUp(doc.id, 'Nothing to see.');
    try {
      await held.taken();
      const { files } = (await gm.get(`/api/campaigns/${campaignId}/deletion-files`)).body as { files: { id: string }[] };
      expect(files.map(({ id }) => id)).toContain(unused);
      expect(files.map(({ id }) => id)).not.toContain(own);
    } finally {
      await held.letGo();
      await held.saving;
    }
  });
});

describe('a save of a document', () => {
  it('waits for nobody once its text is stored, and shows players what that names', async () => {
    const [before, after] = await pictures(2);
    const doc = await file('DOCUMENT', [before]);
    let hold: RowsTaken | undefined;
    const rename = fs.promises.rename.bind(fs.promises);
    jest.spyOn(fs.promises, 'rename').mockImplementationOnce(async (from, to) => {
      // In line behind the save, so it has the row as soon as the text is stored.
      hold = take([doc.id]);
      await hold.asked();
      return rename(from, to);
    });
    const saving = save(doc.id, showing(after));
    try {
      const answer = await answeredInTime(saving);
      expect(answer).toMatchObject({ status: 200 });
      const pid = await hold!.taken();
      expect(await waitingFor(prisma, pid)).toEqual([]);
      expect([await seenByPlayer(before), await seenByPlayer(after)]).toEqual([false, true]);
    } finally {
      await hold?.letGo();
      await saving;
    }
  });

  it('gives up where its row is taken before the text is stored, and shows players what the text before names', async () => {
    const [goes, stays, comes] = await pictures(3);
    const doc = await file('DOCUMENT', [goes, stays]);
    const held = saveHeldUp(doc.id, showing(stays, comes));
    try {
      const answer = await answeredInTime(held.saving);
      expect(answer).toMatchObject(GAVE_UP);
      expect(await waitingFor(prisma, await held.taken())).toEqual([]);
      expect(await readAt(doc.id)).toBeNull();
      expect(fs.readFileSync(doc.filePath, 'utf8')).toBe(showing(goes, stays));
      expect([await seenByPlayer(goes), await seenByPlayer(stays), await seenByPlayer(comes)]).toEqual([true, true, false]);
    } finally {
      await held.letGo();
      await held.saving;
    }
    // Its text is as it was, and is read again by whoever asks next.
    await read(doc.id);
    expect([await seenByPlayer(goes), await seenByPlayer(stays), await seenByPlayer(comes)]).toEqual([true, true, false]);
  });

  it('has one limit for both its changes, so it is never at its document after its turn', async () => {
    const limitMs = 3_000;
    limited[0].replaceValue(limitMs);
    const doc = await file('DOCUMENT');
    const started = Date.now();
    const held = saveHeldUp(doc.id, 'Nothing to see.', { lateMs: limitMs * 0.7 });
    try {
      expect(await answeredInTime(held.saving)).toMatchObject(GAVE_UP);
      expect(Date.now() - started).toBeLessThan(limitMs * 1.4);
    } finally {
      await held.letGo();
      await held.saving;
    }
  });

  it('starts again where another server read the text before in the middle of it', async () => {
    const [goes, comes] = await pictures(2);
    const doc = await file('DOCUMENT', [goes]);
    transactions(async (nth, run) => {
      if (nth === 2) {
        await prisma.asset.update({ where: { id: doc.id }, data: { picturesReadAt: new Date() } });
        await prisma.documentPicture.createMany({ data: { documentId: doc.id, pictureId: goes }, skipDuplicates: true });
      }
      return run();
    });
    // A server that stops as the text is put in place leaves the row so: read, it would show players the text before for good.
    const rename = fs.promises.rename.bind(fs.promises);
    const readAsItLands: (Date | null)[] = [];
    jest.spyOn(fs.promises, 'rename').mockImplementation(async (from, to) => {
      readAsItLands.push(await readAt(doc.id));
      return rename(from, to);
    });
    expect(await save(doc.id, showing(comes))).toMatchObject({ status: 200 });
    expect(readAsItLands).toEqual([null]);
    expect(fs.readFileSync(doc.filePath, 'utf8')).toBe(showing(comes));
    expect([await seenByPlayer(goes), await seenByPlayer(comes)]).toEqual([false, true]);
  });

  it('whose text is there and whose change was lost gives up on a row that is taken, and shows players nothing the text does not', async () => {
    const [goes, stays, comes] = await pictures(3);
    const doc = await file('DOCUMENT', [goes, stays]);
    const words = showing(stays, comes);
    let hold: RowsTaken | undefined;
    transactions((_nth, run, work, rerun) => {
      if (hold) return run();
      return rerun(async (tx) => {
        const made = await work(tx);
        if (fs.readFileSync(doc.filePath, 'utf8') !== words) return made;
        hold = take([doc.id]);
        await hold.asked();
        throw new Error('Connection terminated unexpectedly');
      });
    });
    const saving = save(doc.id, words);
    try {
      const answer = await answeredInTime(saving);
      expect(answer).toMatchObject({ status: 500, body: { error: 'Internal Server Error', message: 'Failed to save document. Try again in a moment.' } });
      expect(await waitingFor(prisma, await hold!.taken())).toEqual([]);
      expect(await readAt(doc.id)).toBeNull();
      expect([await seenByPlayer(goes), await seenByPlayer(stays), await seenByPlayer(comes)]).toEqual([false, true, false]);
    } finally {
      await hold?.letGo();
      await saving;
    }
    await read(doc.id);
    expect([await seenByPlayer(goes), await seenByPlayer(stays), await seenByPlayer(comes)]).toEqual([false, true, true]);
  });
});

it('a save given up whose text lands on that of a later one shows players nothing it does not name, though the server cannot say so', async () => {
  const [late, both, newer] = await pictures(3);
  const doc = await file('DOCUMENT', []);
  // Given up a second after it was asked for.
  limited[0].replaceValue(500);
  const limits = [jest.replaceProperty(FILE_SAVE_LIMITS, 'maxWait', 100), jest.replaceProperty(FILE_SAVE_LIMITS, 'workMs', 150)];
  const words = showing(late, both);
  let land!: () => void;
  const landing = new Promise<void>((resolve) => { land = resolve; });
  let landed: Promise<void> | undefined;
  const renaming = jest.spyOn(fs.promises, 'rename').mockImplementationOnce((_from, to) => {
    // The disk was asked for it before it was asked to remove what was not put in place.
    landed = landing.then(() => fs.writeFileSync(String(to), words));
    return landed;
  });
  expect(await save(doc.id, words)).toMatchObject({ status: 500 });
  // The next is given what it always is: the first has the row until its own change is given up.
  for (const limit of [...limits, ...limited]) limit.restore();
  expect(await save(doc.id, showing(both, newer))).toMatchObject({ status: 200 });
  expect(renaming).toHaveBeenCalledTimes(2);
  const seen = async () => [await seenByPlayer(late), await seenByPlayer(both), await seenByPlayer(newer)];
  expect(await seen()).toEqual([false, true, true]);

  // The database is away by then.
  transactions(() => Promise.reject(new Error('Connection terminated unexpectedly')));
  land();
  await landed;
  expect(fs.readFileSync(doc.filePath, 'utf8')).toBe(words);
  expect(await seen()).toEqual([false, true, false]);
  jest.restoreAllMocks();
  await read(doc.id);
  expect(await seen()).toEqual([true, true, false]);
});

it('a save of a picture whose change was lost gives up on a row that is taken', async () => {
  const picture = await file('MAP');
  const old = fs.statSync(picture.filePath).ino;
  let hold: RowsTaken | undefined;
  transactions((_nth, run, work, rerun) => {
    if (hold) return run();
    return rerun(async (tx) => {
      await work(tx);
      expect(fs.statSync(picture.filePath).ino).not.toBe(old);
      hold = take([picture.id]);
      await hold.asked();
      throw new Error('Connection terminated unexpectedly');
    });
  });
  const saving = gm.put(`/api/assets/${picture.id}/picture`).attach('file', PNG, 'cellar.png').then((res) => res);
  try {
    const answer = await answeredInTime(saving);
    expect(answer).toMatchObject({ status: 500, body: { error: 'Internal Server Error', message: 'Failed to save the picture. Try again in a moment.' } });
    expect(await waitingFor(prisma, await hold!.taken())).toEqual([]);
  } finally {
    await hold?.letGo();
    await saving;
  }
});

const NEW: [how: string, send: (words: string) => Promise<request.Response>][] = [
  ['written', (content) => gm.post('/api/assets/documents').send({ name: 'Handout', format: 'md', content, scope: 'CAMPAIGN', campaignId }).then((res) => res)],
  ['uploaded', (words) => gm.post('/api/assets/upload').field({ type: 'DOCUMENT', scope: 'CAMPAIGN', campaignId })
    .attach('file', Buffer.from(words), { filename: 'handout.md', contentType: 'text/markdown' }).then((res) => res)],
];

/** The names kept of the newest document of the campaign. */
const namesOfNewest = async () => (await prisma.asset.findMany({
  where: { campaignId, type: 'DOCUMENT' }, orderBy: { createdAt: 'desc' }, take: 1, select: { picturesNamed: { select: { pictureId: true } } },
}))[0].picturesNamed.map(({ pictureId }) => pictureId);

describe.each<[how: string, send: (words: string) => Promise<request.Response>]>([
  ...NEW,
  ['saved', async (words) => save((await file('DOCUMENT')).id, words)],
])('a document that is %s and names a picture someone else has', (how, send) => {
  const deleting = (id: string) => takeRows(prisma, (tx) => tx.$queryRaw`SELECT id FROM "Asset" WHERE id = ${id} FOR UPDATE`);

  it('is answered once all it names is kept', async () => {
    for (const limit of limited) limit.restore();
    const [free, taken] = await pictures(2);
    const hold = deleting(taken);
    await hold.taken();
    let answered = false;
    const sending = send(showing(free, taken)).then((res) => { answered = true; return res; });
    try {
      await soon(() => answered || changesWaiting() > 0);
      expect(answered).toBe(false);
    } finally {
      await hold.letGo();
    }
    expect([200, 201]).toContain((await sending).status);
    expect((await namesOfNewest()).sort()).toEqual([free, taken].sort());
  });

  it('is not stored where they keep it', async () => {
    const [free, taken] = await pictures(2);
    const hold = deleting(taken);
    await hold.taken();
    try {
      const before = await prisma.asset.count({ where: { campaignId, type: 'DOCUMENT' } });
      let answer: Awaited<ReturnType<typeof answeredInTime<request.Response>>>;
      let asked = 0;
      // A save whose document another process reads meanwhile is judged again, and answers 409 where its time runs out just then.
      // Another test file may be that process: the delete of any file reads the newest unread documents, whoever's they are.
      do {
        answer = await answeredInTime(send(showing(free, taken)));
        asked += 1;
      } while (how === 'saved' && asked < 3 && answer !== STILL_WAITING && answer.status === 409);
      expect(answer).toMatchObject(GAVE_UP);
      expect(await prisma.documentPicture.count({ where: { pictureId: { in: [free, taken] } } })).toBe(0);
      expect(await prisma.asset.count({ where: { campaignId, type: 'DOCUMENT' } })).toBe(how === 'saved' ? before + asked : before);
    } finally {
      await hold.letGo();
    }
  });
});

describe.each(NEW)('a document that is %s', (_how, send) => {
  it('is stored with what it names, and waits for nobody who takes its row after that', async () => {
    const [shown] = await pictures(1);
    let hold: RowsTaken | undefined;
    transactions(async (nth, run) => {
      const made = await run();
      if (nth === 1) {
        const [{ id }] = await prisma.asset.findMany({ where: { campaignId, type: 'DOCUMENT' }, orderBy: { createdAt: 'desc' }, take: 1, select: { id: true } });
        hold = take([id]);
        await hold.taken();
      }
      return made;
    });
    const sending = send(showing(shown));
    try {
      const answer = await answeredInTime(sending);
      expect(answer).toMatchObject({ status: 201 });
      expect(await seenByPlayer(shown)).toBe(true);
    } finally {
      await hold?.letGo();
      await sending;
    }
  });
});

const unreadAndHeld = (ids: string[]) => takeUnreadDocuments(prisma, ids);

describe('a picture that a document not read yet shows, while someone has the document', () => {
  it('is not deleted without a word: the document is named', async () => {
    const [shown] = await pictures(1);
    const hold = await unreadAndHeld([(await file('DOCUMENT', [shown])).id]);
    try {
      expect(await gm.delete(`/api/assets/${shown}`)).toMatchObject({ status: 409, body: { code: 'ASSET_IN_USE', usage: [{ kind: 'document', name: 'Cellar', campaignId }] } });
      // What a document names is asked for this one answer, and kept by nobody.
      expect(await prisma.documentPicture.count({ where: { pictureId: shown } })).toBe(0);
    } finally {
      await hold.letGo();
    }
  });

  it('is not deleted by a second request either, while the first reads the document', async () => {
    const [shown] = await pictures(1);
    const doc = await file('DOCUMENT', [shown]);
    const hold = await unreadAndHeld([doc.id]);
    const open = fs.promises.open.bind(fs.promises);
    let second: Promise<number> | undefined;
    jest.spyOn(fs.promises, 'open').mockImplementation(async (...asked) => {
      // Sent once the first has picked the document, and answered before the first is done with it.
      if (String(asked[0]) === doc.filePath && !second) {
        second = gm.delete(`/api/assets/${shown}`).then(({ status }) => status);
        await second;
      }
      return open(...asked);
    });
    try {
      const first = (await gm.delete(`/api/assets/${shown}`)).status;
      expect([first, await second]).toEqual([409, 409]);
    } finally {
      await hold.letGo();
    }
  });

  it('is not deleted without a word where the document is out of sight either', async () => {
    const art = (await file('TOKEN')).id;
    const note = await file('DOCUMENT', [art], playerId);
    // The newest there is, so the delete reads it whatever another test file leaves unread.
    await prisma.asset.update({ where: { id: note.id }, data: { scope: 'USER', campaignId: null, createdAt: new Date(Date.now() + 3_600_000) } });
    const hold = await unreadAndHeld([note.id]);
    try {
      expect(await gm.delete(`/api/assets/${art}`)).toMatchObject({ status: 409, body: { code: 'ASSET_IN_USE', usage: [{ kind: null, name: null }] } });
    } finally {
      await hold.letGo();
    }
  });

  it('is kept from a player who uploaded it', async () => {
    const theirs = (await file('TOKEN', [], playerId)).id;
    const hold = await unreadAndHeld([(await file('DOCUMENT', [theirs])).id]);
    try {
      expect(await player.delete(`/api/assets/${theirs}`)).toMatchObject({ status: 403, body: { message: expect.stringContaining('Some older documents have not yet been checked') } });
      expect(await player.patch(`/api/assets/${theirs}/scope`).send({ scope: 'USER' })).toMatchObject({ status: 403, body: { message: expect.stringContaining('Some older documents have not yet been checked') } });
    } finally {
      await hold.letGo();
    }
  });

  it.each<[how: string, held: (id: string, by: Agent) => Promise<{ letGo: () => Promise<void> }>]>([
    ['whose row someone has', (id) => unreadAndHeld([id])],
    ['whose save is held up', async (id, by) => {
      const held = saveHeldUp(id, 'Nothing to see.', { neverRead: true, by });
      await held.taken();
      return { letGo: async () => { await held.letGo(); await held.saving; } };
    }],
  ])('does not go with its campaign where the document is one of somebody else %s: it is not offered, and moves to its uploader', async (_how, heldBy) => {
    const { id: adminId, agent: admin } = await signedIn('Caretaker');
    await prisma.user.update({ where: { id: adminId }, data: { platformRole: 'ADMIN' } });
    const table = (await createTestCampaign(gmId, { name: 'Closing down' })).id;
    await prisma.campaignMembership.create({ data: { userId: gmId, campaignId: table, role: 'GM', characterIds: [] } });
    const [shown, unused] = await pictures(2);
    await prisma.asset.updateMany({ where: { id: { in: [shown, unused] } }, data: { campaignId: table } });
    const note = await file('DOCUMENT', [shown], adminId);
    await prisma.asset.update({ where: { id: note.id }, data: { scope: 'USER', campaignId: null } });
    // Signed in again, as an administrator.
    const { email } = await prisma.user.findUniqueOrThrow({ where: { id: adminId }, select: { email: true } });
    expect((await admin.post('/api/auth/login').send({ email, password: TEST_PASSWORD })).status).toBe(200);
    const hold = await heldBy(note.id, admin);
    try {
      expect((await admin.get(`/api/campaigns/${table}/deletion-files`)).body).toMatchObject({ files: [{ id: unused }], kept: 1 });
      expect(await admin.delete(`/api/campaigns/${table}`).send({ deleteFiles: [shown, unused] })).toMatchObject({ status: 200, body: { deletedFiles: 1 } });
      expect(await prisma.asset.findMany({ where: { id: { in: [shown, unused] } }, select: { id: true, scope: true } })).toEqual([{ id: shown, scope: 'USER' }]);
    } finally {
      await hold.letGo();
      await prisma.asset.deleteMany({ where: { uploadedById: adminId } });
      await cleanupCampaigns([table]);
      await cleanupUsers([adminId]);
    }
  });
});

describe('the delete of a file while five documents not read yet are held', () => {
  it('takes one connection at most for them, is answered, and leaves the rest to everyone else', async () => {
    const other = await file('MAP');
    const hold = await unreadAndHeld((await Promise.all(Array.from({ length: 5 }, () => file('DOCUMENT')))).map((doc) => doc.id));
    let [now, atOnce, made] = [0, 0, 0];
    transactions(async (_nth, run) => {
      [now, made] = [now + 1, made + 1];
      atOnce = Math.max(atOnce, now);
      try {
        return await run();
      } finally {
        now -= 1;
      }
    });
    const deleting = gm.delete(`/api/assets/${other.id}`).then((res) => res);
    try {
      await pause(300);
      const started = Date.now();
      const { status } = await gm.get(`/api/campaigns/${campaignId}`);
      expect({ status, soon: Date.now() - started < 3_000 }).toEqual({ status: 200, soon: true });
      expect(await answeredInTime(deleting)).toMatchObject({ status: 200 });
    } finally {
      await hold.letGo();
      await deleting;
    }
    expect(made).toBeGreaterThanOrEqual(5);
    expect(atOnce).toBe(1);
  });
});
