/**
 * Waiting until a request is held by a lock a test's own transaction holds.
 *
 * Test files run side by side against one database, so "a session is
 * waiting on a lock" somewhere in it says nothing about this test's
 * request: another file's wait answers the question early. These ask about
 * the sessions the test's own transaction is blocking.
 */

import type { Prisma, PrismaClient } from '@prisma/client';
import { withMapsLocked } from '../../utils/mapTokens';

type Reader = { $queryRaw: Prisma.TransactionClient['$queryRaw'] };

/** The database session a transaction runs on. */
export async function sessionOf(tx: Prisma.TransactionClient): Promise<number> {
  const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
  return pid;
}

/**
 * Until another session waits on a lock the session `pid` holds. `db` must
 * read on a connection of its own, never the transaction's. Throws when
 * nothing has waited after five seconds.
 */
export async function untilBlockedBy(db: Reader, pid: number, what: string): Promise<void> {
  for (let tries = 0; tries < 200; tries += 1) {
    const [{ waiting }] = await db.$queryRaw<{ waiting: number }[]>`
      SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE ${pid}::int = ANY(pg_blocking_pids(pid))`;
    if (waiting > 0) return;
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
    // `then` is what sends a supertest request.
    const answer = ask().then((given) => given);
    await untilBlockedBy(db, pid, 'what was asked');
    await meanwhile();
    letGo();
    return await answer;
  } finally {
    letGo();
    await holding;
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
