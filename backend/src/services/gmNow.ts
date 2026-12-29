// ============================================
// Whether the one who asked for a GM's change is still the GM, asked once the
// change has what it waited for.
//
// A change can wait: for its campaign's row, for a session step ahead of it,
// for the package its stat block is of. The route or the event asked the role
// as it arrived. Here it is asked again (roleNow, websocket/mapAccess.ts),
// inside the change's transaction, which the refusal undoes. So is whether
// they are signed in still, of one that has waited for more than a moment.
// ============================================

import type { Request } from 'express';
import type { Prisma } from '@prisma/client';
import { prisma } from '../config/database';
import { holdToSignIn, signInRefusalOf, type AskedIn, type SignInRefusal } from '../middleware/oneAfterAnother';
import { GM_ROLE_NEEDED_MESSAGE, NOT_A_MEMBER_MESSAGE, type AuthenticatedRequest } from '../middleware/rbac';
import { within } from '../utils/within';
import { createTurnQueue } from '../utils/turnQueue';
import { refusalFor, roleNow, type MapMember } from '../websocket/mapAccess';
import { CAMPAIGN_DELETION_TIMEOUT_MS } from './campaignDeletion';

/**
 * Who sent a request, by the role it came in with (middleware/rbac.ts), for a
 * change that asks it again once it has waited, and whether they are signed in
 * still: where they are not, asking throws SentByNobodyNow (gmRefusal).
 */
export const senderOf = (req: AuthenticatedRequest): MapMember => ({
  campaignId: req.params.campaignId, userId: req.session.userId, role: req.campaignMembership?.role,
  isSignedIn: async (db, asked) => {
    await holdToSignIn(req, db, asked);
    return true;
  },
});

/** Thrown where the sender is not the GM any more, with the role they have: undefined where they have left the campaign. */
export class NotTheGmNow extends Error {
  constructor(readonly role: string | undefined) {
    super('The sender is no longer the GM of the campaign');
  }
}

export const NOT_THE_GM = { status: 403, error: 'Forbidden', message: GM_ROLE_NEEDED_MESSAGE } as const;
export const NOT_A_MEMBER = { status: 403, error: 'Forbidden', message: NOT_A_MEMBER_MESSAGE } as const;

/** What a route answers a sender who is not the GM any more: what campaignGM answers them (middleware/rbac.ts). */
export const gmRefusalFor = (role: string | undefined): typeof NOT_THE_GM | typeof NOT_A_MEMBER => (role === undefined ? NOT_A_MEMBER : NOT_THE_GM);

/** That answer, or that of a sender who is not signed in any more, for an error a route caught; null for any other error. */
export const gmRefusal = (error: unknown): ReturnType<typeof gmRefusalFor> | SignInRefusal | null => (
  error instanceof NotTheGmNow ? gmRefusalFor(error.role) : signInRefusalOf(error)
);

/** What an event answers, for an error its handler caught: `gmOnly`, or that they are in no campaign; null for any other error. */
export const gmEventRefusal = (error: unknown, gmOnly: string): string | null => (error instanceof NotTheGmNow ? refusalFor(error.role, gmOnly) : null);

/** Ask, in a transaction that has the lock it waited for, that `sender` is still the GM. Throws NotTheGmNow otherwise. */
export async function holdToGm(tx: Prisma.TransactionClient, sender: MapMember): Promise<void> {
  const role = await roleNow(tx, sender);
  if (role !== 'GM') throw new NotTheGmNow(role);
}

/** Ask the same only of whether `sender` is signed in, where the change may have waited since it was asked of them, or is not the GM's alone. */
export async function holdToSender(tx: Prisma.TransactionClient, { isSignedIn }: MapMember, asked: AskedIn = {}): Promise<void> {
  if (isSignedIn !== null && !(await isSignedIn(tx, asked))) throw new NotTheGmNow(undefined);
}

/**
 * How long a change here may wait for a connection, and run. These were
 * single statements once, which waited as long as they had to, so a change
 * is given longer than anything it may wait for is held: the deletion of a
 * campaign holds its rows the longest.
 */
export const WAITING_TRANSACTION = { maxWait: 10_000, timeout: CAMPAIGN_DELETION_TIMEOUT_MS + 30_000 };

/**
 * How long a change of a campaign's row may keep the campaign's turn, so that
 * a query that never comes back holds up one campaign for a while and not for
 * all the time WAITING_TRANSACTION leaves for the wait.
 *
 * `workMs`: once it has the row; the wait for it is not counted. The change is
 * a few statements, but one that deletes a map waits there for an update of a
 * game system, which holds the maps it changes for up to 40 seconds
 * (REPLACING_TRANSACTION). `endMs`: beyond what its transaction is given, for
 * the transaction to be undone and say so.
 */
export const CAMPAIGN_TURN_LIMITS = { workMs: 60_000, endMs: 5_000 };

/** Changes of the campaign's row waiting their turn in this process, by campaign (see utils/turnQueue.ts). */
const campaignTurns = createTurnQueue();

/** How many changes of a campaign's row are waiting their turn, not counting the one under way. A test reads it to know a change has arrived. */
export const campaignChangesWaitingFor = (campaignId: string): number => campaignTurns.waitingFor(campaignId);

/**
 * Make a change of the campaign's row as its GM, once whoever holds the row
 * has let it go. Throws NotTheGmNow, having changed nothing.
 *
 * A change waits its turn in this process first, holding no connection: the
 * live table's events come here many a second, and each waiting inside its
 * transaction could take the whole pool from every other table. So `change`
 * makes no other change of the campaign's row this way; it would wait for its
 * own turn. One that takes longer than CAMPAIGN_TURN_LIMITS fails.
 */
export async function changeCampaignAsGm<T>(sender: MapMember, change: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  const release = await campaignTurns.turnFor(sender.campaignId);
  const { maxWait, timeout } = WAITING_TRANSACTION;
  const { workMs, endMs } = CAMPAIGN_TURN_LIMITS;
  let hasRow!: () => void;
  const rowHeld = new Promise<void>((resolve) => { hasRow = resolve; });
  const making = prisma.$transaction(async (tx) => {
    // The client gives up on a transaction that has run out of time, but the
    // database goes on waiting for the row in it, on a connection nobody else can use.
    await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '${timeout}ms'`);
    // The lock an update of the row takes: a new row that names the campaign does not wait for it.
    await tx.$queryRaw`SELECT id FROM "Campaign" WHERE id = ${sender.campaignId} FOR NO KEY UPDATE`;
    hasRow();
    await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = '${workMs}ms'`);
    // Failing in here, a change that takes too long is undone.
    return within(workMs, 'Making a change of a campaign', holdToGm(tx, sender).then(() => change(tx)));
  }, WAITING_TRANSACTION);
  try {
    await within(maxWait + timeout + endMs, 'Waiting for a campaign', Promise.race([rowHeld, making]));
    return await within(workMs + endMs, 'Changing a campaign', making);
  } finally {
    release();
  }
}

/**
 * Store, change or remove something of the campaign's as its GM. The write
 * waits by itself, a new row that names the campaign for whoever holds the
 * campaign's, and the role is asked once it is written. Throws NotTheGmNow,
 * having changed nothing.
 */
export function writeAsGm<T>(sender: MapMember, write: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    const written = await write(tx);
    await holdToGm(tx, sender);
    return written;
  }, WAITING_TRANSACTION);
}

/**
 * Store, change or remove something of its sender's own: a note, a macro,
 * their profile. The write waits by itself, as writeAsGm's does, and whether
 * they are signed in still is asked once it is written. Throws
 * SentByNobodyNow, having changed nothing.
 */
export function writeAsSender<T>(req: Request, write: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    const written = await write(tx);
    await holdToSignIn(req, tx);
    return written;
  }, WAITING_TRANSACTION);
}
