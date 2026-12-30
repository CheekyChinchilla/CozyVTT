/**
 * Waiting until a request is held by a lock a test's own transaction holds.
 *
 * Test files run side by side against one database, so "a session is
 * waiting on a lock" somewhere in it says nothing about this test's
 * request: another file's wait answers the question early. These ask about
 * the sessions the test's own transaction is blocking.
 */

import type { Prisma, PrismaClient } from '@prisma/client';
import { changesWaiting } from '../../services/changeThatWaits';
import { withMapsLocked } from '../../utils/mapTokens';

type Reader = { $queryRaw: Prisma.TransactionClient['$queryRaw'] };

/** The database session a transaction runs on. */
export async function sessionOf(tx: Prisma.TransactionClient): Promise<number> {
  const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
  return pid;
}

/**
 * The statement of every session that waits on a lock the session `pid`
 * holds. `db` must read on a connection of its own, never the transaction's.
 *
 * Another test file's session is among them where it wants the same row. A
 * document whose pictures were not read yet is such a row: the delete of any
 * file reads the newest of them, whoever's they are, and writes that it did
 * (readSomeUnreadDocuments, services/sharedDocumentPictures.ts). A test that
 * holds a document's row stores it as read (`picturesReadAt`).
 */
export async function waitingFor(db: Reader, pid: number): Promise<string[]> {
  const sessions = await db.$queryRaw<{ query: string }[]>`SELECT query FROM pg_stat_activity WHERE ${pid}::int = ANY(pg_blocking_pids(pid))`;
  return sessions.map(({ query }) => query);
}

/**
 * Until another session waits on a lock the session `pid` holds (waitingFor),
 * or a change of this test file's own server has met a row someone has and
 * waits for it on no connection (changesWaiting). Which row a change waits
 * for is not known, so a test that has others waiting says how many had met
 * one before `what` was asked (`others`). Throws when nothing has waited after
 * five seconds.
 */
export async function untilBlockedBy(db: Reader, pid: number, what: string, others = 0): Promise<void> {
  for (let tries = 0; tries < 200; tries += 1) {
    if (changesWaiting() > others || (await waitingFor(db, pid)).length > 0) return;
    await new Promise((resolve) => { setTimeout(resolve, 25); });
  }
  throw new Error(`${what} never waited on the lock this test holds`);
}

/** Ask for something while the rows `lock` takes are held, make a change once what was asked waits for them, and let them go: what it came to. */
export async function askedWhileHeld<T>(
  db: PrismaClient,
  { lock, ask, meanwhile }: { lock: (tx: Prisma.TransactionClient) => Promise<unknown>; ask: () => PromiseLike<T>; meanwhile: () => Promise<unknown> },
): Promise<T> {
  let letGo!: () => void;
  const free = new Promise<void>((resolve) => { letGo = resolve; });
  let held!: (session: number) => void;
  const session = new Promise<number>((resolve) => { held = resolve; });
  const holding = db.$transaction(async (tx) => {
    await lock(tx);
    held(await sessionOf(tx));
    await free;
  }, { timeout: 15_000 });
  try {
    const pid = await session;
    const others = changesWaiting();
    // `then` is what sends a supertest request.
    const answer = ask().then((given) => given);
    await untilBlockedBy(db, pid, 'what was asked', others);
    await meanwhile();
    letGo();
    return await answer;
  } finally {
    letGo();
    await holding;
  }
}

/** Rows a test takes as soon as nobody has them, and keeps until `letGo`. */
export interface RowsTaken {
  /** The session that takes them, once it has them or waits in line for them: whoever has them by then lets them go to it. */
  asked(): Promise<number>;
  /** That session, once it has them. */
  taken(): Promise<number>;
  letGo(): Promise<void>;
}

/** Take the rows of files, as a change of them does, and keep them. */
export const takeFiles = (db: PrismaClient, ids: string[]): RowsTaken =>
  takeRows(db, (tx) => tx.asset.updateMany({ where: { id: { in: ids } }, data: { description: 'Held' } }));

/** Take the rows `lock` takes, and keep them. */
export function takeRows(db: PrismaClient, lock: (tx: Prisma.TransactionClient) => Promise<unknown>): RowsTaken {
  let free!: () => void;
  const freed = new Promise<void>((resolve) => { free = resolve; });
  let started!: (pid: number) => void;
  const session = new Promise<number>((resolve) => { started = resolve; });
  let has = false;
  const holding = db.$transaction(async (tx) => {
    started(await sessionOf(tx));
    await lock(tx);
    has = true;
    await freed;
  }, { timeout: 25_000 });
  const inLine = async (pid: number): Promise<boolean> =>
    (await db.$queryRaw<{ waits: boolean }[]>`SELECT cardinality(pg_blocking_pids(${pid}::int)) > 0 AS waits`)[0].waits;
  const once = async (so: (pid: number) => boolean | Promise<boolean>): Promise<number> => {
    const pid = await session;
    while (!(await so(pid))) await new Promise((resolve) => { setTimeout(resolve, 10); });
    return pid;
  };
  return {
    asked: () => once((pid) => has || inLine(pid)),
    taken: () => once(() => has),
    letGo: () => { free(); return holding; },
  };
}

/**
 * Take the rows of documents that nobody has read for what they name, as they
 * were stored before that was kept. Another test file's request may read one
 * before it is taken, so they are made unread until none has been; while they
 * are taken none can say it did.
 */
export async function takeUnreadDocuments(db: PrismaClient, ids: string[]): Promise<RowsTaken> {
  for (;;) {
    await db.asset.updateMany({ where: { id: { in: ids } }, data: { picturesReadAt: null } });
    await db.documentPicture.deleteMany({ where: { documentId: { in: ids } } });
    const hold = takeFiles(db, ids);
    await hold.taken();
    if ((await db.asset.count({ where: { id: { in: ids }, picturesReadAt: null } })) === ids.length) return hold;
    await hold.letGo();
  }
}

/** Hold the turn of a map until `letGo`. */
export async function mapHeld(mapId: string): Promise<{ letGo: () => Promise<void> }> {
  let free!: () => void;
  const freed = new Promise<void>((resolve) => { free = resolve; });
  let holding!: Promise<void>;
  await new Promise<void>((resolve) => { holding = withMapsLocked([mapId], () => { resolve(); return freed; }); });
  return { letGo: () => { free(); return holding; } };
}
