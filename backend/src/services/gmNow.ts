// ============================================
// Whether the one who asked for a GM's change is still the GM, and for a
// member's still in the campaign, asked once the change has what it waited for.
//
// A change can wait: for its campaign's row, for a session step ahead of it,
// for the package its stat block is of. The route or the event asked the role
// as it arrived. Here it is asked again (roleNow, websocket/mapAccess.ts),
// inside the change's transaction, which the refusal undoes. So is whether
// they are signed in still, of one that has waited for more than a moment.
// ============================================

import type { Request } from 'express';
import type { Prisma } from '@prisma/client';
import { holdToSignIn, waitsUntil, type AskedIn } from '../middleware/oneAfterAnother';
import { GM_ROLE_NEEDED_MESSAGE, NOT_A_MEMBER_MESSAGE, type AuthenticatedRequest } from '../middleware/rbac';
import { createTurnQueue } from '../utils/turnQueue';
import { refusalFor, roleNow, type MapMember } from '../websocket/mapAccess';
import { changeInTurn, changeThatWaits, WAITING_TRANSACTION, type TimeToWait } from './changeThatWaits';
import type { Asker } from './platformAdmins';
import { Refusal, Refused } from '../utils/refused';

/**
 * Who sent a request, by the role it came in with (middleware/rbac.ts), for a
 * change that asks it again once it has waited, and whether they are signed in
 * still: where they are not, asking throws what they are answered.
 */
export const senderOf = (req: AuthenticatedRequest): MapMember => ({
  campaignId: req.params.campaignId, userId: req.session.userId, role: req.campaignMembership?.role,
  isSignedIn: async (db, asked) => {
    await holdToSignIn(req, db, asked);
    return true;
  },
});

/** Who sent a request, for a service whose change asks it again once it has what it waited for (services/platformAdmins.ts). */
export const whoSent = (req: Request): Asker => ({ id: req.session.userId!, stillSentBy: (tx, asked) => holdToSignIn(req, tx, asked) });

/** Thrown where the sender is not the GM any more, with the role they have: undefined where they have left the campaign. It is answered as campaignGM answers them (middleware/rbac.ts). */
export class NotTheGmNow extends Refused {
  constructor(readonly role: string | undefined) {
    super(role === undefined ? NOT_A_MEMBER : { status: 403, error: 'Forbidden', message: GM_ROLE_NEEDED_MESSAGE });
  }
}

export const NOT_A_MEMBER = { status: 403, error: 'Forbidden', message: NOT_A_MEMBER_MESSAGE } as const;

/** What a route answers for an error it caught, where that is a refusal; null for any other. */
export const refusalOf = (error: unknown): Refusal | null => (error instanceof Refused ? error.refusal : null);

/** What an event answers for an error its handler caught, where its sender is not the GM any more: `gmOnly`, or that they are in no campaign. Null for any other error. */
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
/** Changes of the campaign's row waiting their turn in this process, by campaign (see utils/turnQueue.ts). */
const campaignTurns = createTurnQueue();

/** How many changes of a campaign's row are waiting their turn, not counting the one under way. A test reads it to know a change has arrived. */
export const campaignChangesWaitingFor = (campaignId: string): number => campaignTurns.waitingFor(campaignId);

/**
 * Make a change of the campaign's row as its GM, once whoever holds the row
 * has let it go. Throws NotTheGmNow, having changed nothing.
 *
 * A change waits its turn in this process first (changeInTurn): the live
 * table's events come here many a second. Like any change that waits it is
 * begun again from its start where someone has a row it needs, and the
 * campaign's row is free meanwhile: the deletion of a map waits here for an
 * update of a game system, which can have the map for 40 seconds. `time` is
 * LIVE_CHANGE for an event of the live table.
 */
export function changeCampaignAsGm<T>(sender: MapMember, change: (tx: Prisma.TransactionClient) => Promise<T>, time?: typeof WAITING_TRANSACTION): Promise<T> {
  return changeInTurn(sender.userId, campaignTurns, sender.campaignId, async (tx) => {
    // The lock an update of the row takes: a new row that names the campaign does not wait for it.
    await tx.$queryRaw`SELECT id FROM "Campaign" WHERE id = ${sender.campaignId} FOR NO KEY UPDATE`;
    await holdToGm(tx, sender);
    return change(tx);
  }, time);
}

/**
 * Store, change or remove something of the campaign's as its GM. The write
 * waits for whoever has its row, and a new row that names the campaign for
 * whoever has the campaign's (changeThatWaits), and the role is asked once it
 * is written. Throws NotTheGmNow, having changed nothing.
 */
export function writeAsGm<T>(sender: MapMember, write: (tx: Prisma.TransactionClient) => Promise<T>, time?: TimeToWait): Promise<T> {
  return changeThatWaits(sender.userId, async (tx) => {
    const written = await write(tx);
    await holdToGm(tx, sender);
    return written;
  }, time);
}

/** Store, change or remove something of a member's own in the campaign, as writeAsGm does for its GM: whether they are still in it is asked once it is written. One who is not is refused, having changed nothing. */
export function writeAsMember<T>(sender: MapMember, write: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return changeThatWaits(sender.userId, async (tx) => {
    const written = await write(tx);
    if ((await roleNow(tx, sender)) === undefined) throw new Refused(NOT_A_MEMBER);
    return written;
  });
}

/**
 * Store, change or remove something of its sender's own: a note, a macro,
 * their profile. The write waits as writeAsGm's does, and whether they are
 * signed in still is asked once it is written. One who is not is refused,
 * having changed nothing.
 */
export function writeAsSender<T>(req: Request, write: (tx: Prisma.TransactionClient) => Promise<T>, time: TimeToWait = {}): Promise<T> {
  return changeThatWaits(req.session.userId, async (tx) => {
    const written = await write(tx);
    await holdToSignIn(req, tx, { bySnapshot: time.serializable });
    return written;
  }, { ...time, until: time.until ?? waitsUntil(req, time.timeout ?? WAITING_TRANSACTION.timeout) });
}
