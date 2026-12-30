import type { Prisma } from '@prisma/client';
import { prisma } from '../config/database';
import logger from '../utils/logger';

/**
 * Login-session helpers.
 *
 * Express login sessions live in the `session` table owned by
 * connect-pg-simple (see config/session.ts) — not in Prisma's `Session` model,
 * which tracks in-game campaign sessions. The same raw-SQL access pattern is
 * used by the admin activity endpoint's online-users list.
 *
 * What ends sessions here waits for a session's row with no limit of its own:
 * nothing keeps one for long. The session store writes one row at a time, and
 * the deletion of an account ends its sessions as the last thing it does.
 */

/**
 * End every login session belonging to a user, the sign-ins waiting at the
 * two-factor step included.
 *
 * Used when a password is replaced, two-factor sign-in turned on, off or reset,
 * a role changed, and an account deleted, each inside the change's own
 * transaction, through `db`, so that neither is done without the other: the
 * guards read the role from the session and nothing re-reads it, so without
 * this the person keeps whatever they had until they happen to sign out. A
 * demotion alone ends them once it is committed (routes/users.ts), and an
 * administrator's role is read again anyway (middleware/adminMfa.ts).
 *
 * A session that has passed the password step but not the code holds only
 * `mfaPendingUserId`. It goes too: the password it proved is the one being
 * replaced, so it must not be turned into a sign-in afterwards.
 *
 * This ends the sessions there are, and none of them is stored again by a
 * request that was under way (config/session.ts). One stored before the change
 * is committed is not seen here, nor sees the change: endSignInsMadeMeanwhile
 * ends it. One stored later finds what was changed and ends itself (signIn in
 * routes/auth.ts).
 *
 * `exceptSessionId` keeps one session alive, which is what a self-service
 * password change wants: the other devices are signed out and the person who
 * just changed it stays where they are.
 *
 * @returns number of sessions removed
 */
export async function destroyUserLoginSessions(
  userId: string,
  exceptSessionId?: string,
  db: Prisma.TransactionClient = prisma
): Promise<number> {
  // Not caught: a revocation that did not take must fail the request that
  // asked for it, so the person is told, instead of reporting success while
  // the old sessions keep their role until they expire.
  return exceptSessionId
    ? db.$executeRaw`
        DELETE FROM session
        WHERE (sess->>'userId' = ${userId} OR sess->>'mfaPendingUserId' = ${userId})
          AND sid <> ${exceptSessionId}
      `
    : db.$executeRaw`
        DELETE FROM session
        WHERE sess->>'userId' = ${userId} OR sess->>'mfaPendingUserId' = ${userId}
      `;
}

/**
 * End what signed in to an account while a change that ended its sign-ins was
 * made, once that is committed. The change stands whatever becomes of this.
 */
export async function endSignInsMadeMeanwhile(userId: string, exceptSessionId?: string): Promise<void> {
  await destroyUserLoginSessions(userId, exceptSessionId).catch((err: unknown) => {
    logger.error('A sign-in made while its account was changed may not have ended', { err, userId });
  });
}

/**
 * End a new session that has just been stored, where its account is gone: a
 * deletion ends the sessions there are, and one can be stored after that.
 * Asked once it is stored, so that a deletion either finds it or is seen here
 * (config/session.ts).
 */
export async function endSessionWithoutAccount(sessionId: string, userId: string): Promise<void> {
  await prisma.$executeRaw`DELETE FROM session WHERE sid = ${sessionId} AND NOT EXISTS (SELECT 1 FROM "User" WHERE id = ${userId})`;
}

/**
 * How many live sessions one account keeps. Every sign-in without a cookie
 * writes a row, and nothing capped them, so a script signing in 300 times a
 * minute grew the table by hundreds of thousands of rows a day, each living 30
 * days with remember me. Twenty is far more devices and browsers than a
 * person signs in from; a sign-in past it ends the account's oldest.
 */
export const MAX_SESSIONS_PER_USER = 20;

/**
 * Called at sign-in with the new session's id: removes the account's oldest
 * sessions (those expiring soonest, pending two-factor sign-ins included)
 * beyond the cap, keeping the new one.
 *
 * @returns number of sessions removed
 */
export async function capLoginSessions(userId: string, keepSessionId: string): Promise<number> {
  return prisma.$executeRaw`
    DELETE FROM session
    WHERE sid IN (
      SELECT sid FROM session
      WHERE (sess->>'userId' = ${userId} OR sess->>'mfaPendingUserId' = ${userId})
        AND sid <> ${keepSessionId}
      ORDER BY expire DESC
      OFFSET ${MAX_SESSIONS_PER_USER - 1}
    )
  `;
}
