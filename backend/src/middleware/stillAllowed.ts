import type { NextFunction, Request, Response } from 'express';
import type { Prisma } from '@prisma/client';
import { prisma } from '../config/database';
import { isAdminNow } from '../services/permissions';
import { NOT_AN_ADMIN } from '../services/platformAdmins';
import { sessionHasAgedOut, sessionIsSignedIn, SIGN_IN_ASKED, storedSession } from '../services/signedIn';
import { GM_ROLE_NEEDED, NOT_A_MEMBER, Refused, type Refusal } from '../utils/refused';
import { within } from '../utils/within';
import { countWrongKey, keyRefusalNow, noticeKeyChanges } from './apiKeys';
import { endAgedOut, notSignedIn, SIGN_IN_EXPIRED, signInTooOld } from './auth';
import type { AuthenticatedRequest } from './rbac';
import { sendRefusal } from './route';

/**
 * Whether whoever sent a request may still send it, once it has waited. Its
 * guards asked as it came; meanwhile their sign-in may have ended, their key
 * been taken away or given less, or their seat gone to someone else.
 * `refusalNow` asks, and says what the guards would answer. A change throws
 * that (holdToSignIn), and what makes an answer sends it (mayStillOf).
 */

/** When each request's sender was last found to be signed in: by `performance.now()`. */
const foundAt = new WeakMap<Request, number>();

/** Mounted where a request's sign-in is looked up: from then on is how long ago its sender was found to be signed in. */
export function noteSignInRead(req: Request, _res: Response, next: NextFunction): void {
  foundAt.set(req, performance.now());
  next();
}

/**
 * Whom a route's guards let through, which is asked again of a request that
 * has waited: a `member` of the campaign it names, its `gm`, or an `admin`.
 * `signedIn` is anyone who is, on a route whose handler asks the rest as it
 * reads what it answers with, after its last wait. A route says it beside its
 * guards, and is held to them (askedAfterTheWait.test.ts).
 */
export type Standing = 'signedIn' | 'member' | 'gm' | 'admin';

/** How a request's sender is asked for. */
export interface Asked {
  /** The connection it is asked on, but for a session, which has a store of its own. */
  db?: Prisma.TransactionClient;
  /** `db` is a transaction that reads the database as it was when it began, once it has what it waited for: a key changed since is not seen there by itself. */
  bySnapshot?: boolean;
  /** Ask for the sign-in however lately it was found. */
  isAfterAWait?: boolean;
}

/** What the guards of a route for `standing` would answer a request now, or null where they would let it through. */
export async function refusalNow(req: Request, standing: Standing = 'signedIn', { db = prisma, bySnapshot = false, isAfterAWait = false }: Asked = {}): Promise<Refusal | null> {
  if (isAfterAWait || performance.now() - (foundAt.get(req) ?? -Infinity) >= SIGN_IN_ASKED.againAfterMs) {
    if (bySnapshot) await noticeKeyChanges(req, db);
    const refused = await (req.apiKey ? keyRefusalNow(req, db) : sessionRefusalNow(req));
    if (refused) return refused;
    foundAt.set(req, performance.now());
  }
  if (standing === 'signedIn') return null;
  const userId = req.session.userId!;
  if (standing === 'admin') return (await isAdminNow(db, userId, req.session.platformRole === 'ADMIN')) ? null : NOT_AN_ADMIN;
  const membership = await db.campaignMembership.findUnique({ where: { userId_campaignId: { userId, campaignId: String(req.params.campaignId) } }, select: { role: true } });
  if (!membership) return NOT_A_MEMBER;
  return standing === 'gm' && membership.role !== 'GM' ? GM_ROLE_NEEDED : null;
}

async function sessionRefusalNow(req: Request): Promise<Refusal | null> {
  const stored = await storedSession(req.sessionStore, req.sessionID);
  if (!sessionIsSignedIn(stored) || stored.userId !== req.session.userId) return notSignedIn(stored);
  return sessionHasAgedOut(stored) ? signInTooOld() : null;
}

/**
 * Ask of a change that has what it waited for whether its sender may still
 * send it, and throw what they are answered where they may not. Asked in the
 * change's transaction, `db`: a change that wanted a second connection for it
 * while it held one could wait for others like itself. What it waited for is
 * held meanwhile, so an answer that does not come in time fails the change.
 */
export async function holdToSignIn(req: Request, db: Prisma.TransactionClient, asked: AskedIn = {}): Promise<void> {
  const refusal = await within(SIGN_IN_ASKED.atMostMs, 'Asking whether the sender of a change is signed in', refusalNow(req, 'signedIn', { db, ...asked }));
  if (refusal) throw new Refused(refusal);
}

/** Where a change's sender is asked for. */
export type AskedIn = Pick<Asked, 'bySnapshot'>;

/**
 * Whether the request's sender may have it answered still: they are signed in,
 * and its route's guards would let them through. What they are sent may wait
 * long for other tables' work: a handler asks this after that, before it
 * changes anything or answers, and where it answers with one part after
 * another, before each. Where it says no it has answered them, or cut off an
 * answer that was on its way, as one that failed part-way is.
 */
export interface MayStill {
  (): Promise<boolean>;
  /** The same for what is in the middle of making an answer: throws what they are answered, for the route's wrapper to send or cut the answer off (middleware/route.ts). */
  orStop(): Promise<void>;
  /** The same with nothing answered here: of a request whose change is made, which is answered as one that is whoever sent it. */
  unanswered(): Promise<boolean>;
}

/** What the handler of a route whose guards let `standing` through asks after a wait of its own (oneAfterAnother gives it to those it runs). `isAfterAWait` has the sign-in asked however lately it was. */
export function mayStillOf(req: AuthenticatedRequest, res: Response, standing: Standing): MayStill & ((isAfterAWait?: boolean) => Promise<boolean>) {
  /** What they are answered, as the guards do it: a sign-in that is too old ends with that, and a wrong key counts against its address. */
  const answer = async (isAfterAWait?: boolean): Promise<Refusal | null> => {
    const refused = await refusalNow(req, standing, { isAfterAWait });
    if (refused === null || res.headersSent) return refused;
    if (refused.code === SIGN_IN_EXPIRED) await new Promise<void>((resolve) => { endAgedOut(req, resolve); });
    return req.apiKey && refused.status === 401 ? countWrongKey(req, refused.message) : refused;
  };
  const mayStill = async (isAfterAWait?: boolean): Promise<boolean> => {
    const refused = await answer(isAfterAWait);
    if (refused === null) return true;
    if (res.headersSent) res.destroy();
    else sendRefusal(res, refused);
    return false;
  };
  return Object.assign(mayStill, {
    orStop: async () => {
      const refused = await answer();
      if (refused) throw new Refused(refused);
    },
    unanswered: async () => (await refusalNow(req, standing)) === null,
  });
}
