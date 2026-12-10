/**
 * Waiting until a request is held by a lock a test's own transaction holds.
 *
 * Test files run side by side against one database, so "a session is
 * waiting on a lock" somewhere in it says nothing about this test's
 * request: another file's wait answers the question early. These ask about
 * the sessions the test's own transaction is blocking.
 */

import type { Prisma } from '@prisma/client';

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
