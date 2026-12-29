import type { NextFunction, Request, Response } from 'express';
import type { Prisma } from '@prisma/client';
import { prisma } from '../config/database';
import { NOT_MADE } from '../services/changeThatWaits';
import { isAdminNow } from '../services/permissions';
import { NOT_AN_ADMIN_MESSAGE } from '../services/platformAdmins';
import { sessionHasAgedOut, sessionIsSignedIn, SIGN_IN_ASKED, storedSession } from '../services/signedIn';
import { createTurnQueue, TurnNotInTime, TURN_KEPT, WAITED_AT_MOST_MS, WAITING_AT_MOST } from '../utils/turnQueue';
import { within } from '../utils/within';
import { keyMayStillUseRoute, keyRefusalNow, noticeKeyChanges, type KeyRefusal } from './apiKeys';
import { notSignedIn, sendRefusal, signInTooOld, withinSignInLimitOr401, type Refusal } from './auth';
import { GM_ROLE_NEEDED_MESSAGE, NOT_A_MEMBER_MESSAGE, type AuthenticatedRequest } from './rbac';

/** A member's requests in line, by their id and whether they read or change, so that a change of theirs is not kept waiting by a map they are loading. */
const requests = createTurnQueue();

/** What a member is answered who has too many waiting. */
export const TOO_MANY = {
  read: 'You have too many requests waiting already. Try again in a moment.',
  change: NOT_MADE.yours,
};

/** What a request is answered whose turn did not come in the time it could wait: a change was not made. */
export const NO_TURN = {
  status: 503,
  error: 'Service Unavailable',
  message: 'The server is busy with other requests, so nothing was done. Try again in a moment.',
} as const;

/** Answer a request whose turn did not come, or its place, with nothing done. */
export function answerNoTurn(res: Response): void {
  const { status, ...answer } = NO_TURN;
  res.status(status).json(answer);
}

/**
 * How long a request waits before its work is begun, in milliseconds, all its
 * waits together: for its sender's requests before it, for a place to read a
 * map in and for the map's turn. Each of those has the same limit alone, and
 * three in a row would outlast whoever waits for the answer.
 */
export const REQUEST_WAITS = { inAllMs: WAITED_AT_MOST_MS };

/** When each request that may wait was asked, by `performance.now()`. */
const askedAt = new WeakMap<Request, number>();

/** How much longer a request can wait, in milliseconds, from when this was first asked of it. */
export function waitLeft(req: Request): number {
  const since = askedAt.get(req) ?? performance.now();
  askedAt.set(req, since);
  return Math.max(0, REQUEST_WAITS.inAllMs - (performance.now() - since));
}

/** How long each request had waited when its handler began, in milliseconds. */
const waitedFirst = new WeakMap<Request, number>();

/** Called as a request's handler begins, once it has waited for its turn or its place. */
export function noteWaited(req: Request): void {
  waitedFirst.set(req, REQUEST_WAITS.inAllMs - waitLeft(req));
}

/** Until when a change of a request may wait that has `timeout` ms for that: what the request waited for before its handler began is part of them. */
export const waitsUntil = (req: Request, timeout: number): number => Date.now() + timeout - (waitedFirst.get(req) ?? 0);

/**
 * Whether whoever sent a request that has waited may still send one, asked of
 * what was asked as it came: their sign-in may have ended meanwhile, or their
 * key been taken away or given less. Answers it otherwise.
 */
async function isStillSignedIn(req: AuthenticatedRequest, res: Response): Promise<boolean> {
  if (req.apiKey) return keyMayStillUseRoute(req, res);
  const stored = await storedSession(req.sessionStore, req.sessionID);
  if (!sessionIsSignedIn(stored) || stored.userId !== req.session.userId) {
    sendRefusal(res, notSignedIn(stored));
    return false;
  }
  return withinSignInLimitOr401(req, res);
}

/** When each request's sender was last found to be signed in: by `performance.now()`. */
const foundAt = new WeakMap<Request, number>();

/** Whether that is so long ago that it is asked again. */
const isToBeAskedAgain = (req: Request): boolean => performance.now() - (foundAt.get(req) ?? -Infinity) >= SIGN_IN_ASKED.againAfterMs;

/** Mounted where a request's sign-in is looked up: from then on is how long ago its sender was found to be signed in. */
export function noteSignInRead(req: Request, _res: Response, next: NextFunction): void {
  foundAt.set(req, performance.now());
  next();
}

export { sendRefusal, type Refusal };

/** What a request is answered whose sender may not send it any more. */
export type SignInRefusal = Refusal<KeyRefusal['status']>;

/** Where a change's sender is asked for. */
export interface AskedIn {
  /** In a transaction that reads the database as it was when it began, once it has what it waited for: a key changed since is not seen there by itself. */
  bySnapshot?: boolean;
}

/**
 * Why whoever sent a request that has waited may not send it any more, or null
 * where they may: what isStillSignedIn asks, with nothing answered, for a
 * change that is refused with its route's other refusals and for a request
 * whose change is made already. A key is read on the connection of `db`.
 */
export async function signInRefusal(req: Request, db: Prisma.TransactionClient = prisma, { bySnapshot = false }: AskedIn = {}): Promise<SignInRefusal | null> {
  if (!isToBeAskedAgain(req)) return null;
  if (bySnapshot) await noticeKeyChanges(req, db);
  const refused = req.apiKey ? await keyRefusalNow(req, db) : await sessionRefusalNow(req);
  if (refused === null) foundAt.set(req, performance.now());
  return refused;
}

/** Thrown for a change whose sender may not send it any more once it has what it waited for, with what it is answered. It undoes the change. */
export class SentByNobodyNow extends Error {
  constructor(readonly refusal: SignInRefusal) { super('The sender of a change is not signed in any more'); }
}

/**
 * Ask of a change that has what it waited for whether its sender may still
 * send it, and throw SentByNobodyNow where they may not. Asked in the change's
 * transaction, `db`: a change that wanted a second connection for it while it
 * held one could wait for others like itself. What it waited for is held
 * meanwhile, so an answer that does not come in time fails the change.
 */
export async function holdToSignIn(req: Request, db: Prisma.TransactionClient, asked: AskedIn = {}): Promise<void> {
  const refusal = await within(SIGN_IN_ASKED.atMostMs, 'Asking whether the sender of a change is signed in', signInRefusal(req, db, asked));
  if (refusal) throw new SentByNobodyNow(refusal);
}

/** What a route answers for an error it caught, where that is a change's whose sender may not send it any more; null for any other. */
export const signInRefusalOf = (error: unknown): SignInRefusal | null => (error instanceof SentByNobodyNow ? error.refusal : null);

async function sessionRefusalNow(req: Request): Promise<SignInRefusal | null> {
  const stored = await storedSession(req.sessionStore, req.sessionID);
  if (!sessionIsSignedIn(stored) || stored.userId !== req.session.userId) return notSignedIn(stored);
  return sessionHasAgedOut(stored) ? signInTooOld() : null;
}

/**
 * Whom a route's guards let through, which is asked again of a request that
 * has waited: a `member` of the campaign it names, its `gm`, or an `admin`.
 * `signedIn` is anyone who is, on a route whose handler asks the rest as it
 * reads what it answers with, after its last wait. A route says it beside its
 * guards, and is held to them (askedAfterTheWait.test.ts).
 */
export type Standing = 'signedIn' | 'member' | 'gm' | 'admin';

const forbidden = (message: string): Refusal<403> => ({ status: 403, error: 'Forbidden', message });

/** Why those guards would not let the sender of a request through now, as they answer it, or null where they would. */
async function standingRefusal(req: AuthenticatedRequest, standing: Standing): Promise<Refusal | null> {
  const userId = req.session.userId!;
  if (standing === 'signedIn') return null;
  if (standing === 'admin') return (await isAdminNow(prisma, userId, req.session.platformRole === 'ADMIN')) ? null : forbidden(NOT_AN_ADMIN_MESSAGE);
  const membership = await prisma.campaignMembership.findUnique({ where: { userId_campaignId: { userId, campaignId: req.params.campaignId } }, select: { role: true } });
  if (!membership) return forbidden(NOT_A_MEMBER_MESSAGE);
  return standing === 'gm' && membership.role !== 'GM' ? forbidden(GM_ROLE_NEEDED_MESSAGE) : null;
}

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
  /** The same with nothing answered here: of a request whose change is made, which is answered as one that is whoever sent it, and of an answer that is cut off by whoever writes it. */
  unanswered(): Promise<boolean>;
}

/** Thrown by what is in the middle of making an answer when its sender may not have it any more: MayStill has answered them, or cut it off. */
export class NotTheirsNow extends Error {
  constructor() { super('The sender of a request may not have its answer any more'); }
}

/** Ask before a part of an answer is read, with `mayStill` or what it asks with nothing answered. Throws NotTheirsNow where it says no. */
export async function orStop(ask: () => Promise<boolean>): Promise<void> {
  if (!(await ask())) throw new NotTheirsNow();
}

/** What the handler of a route whose guards let `standing` through asks after a wait of its own (oneAfterAnother gives it to those it runs). `isAfterAWait` has the sign-in asked however lately it was. */
export function mayStillOf(req: AuthenticatedRequest, res: Response, standing: Standing): MayStill & ((isAfterAWait?: boolean) => Promise<boolean>) {
  const mayStill = async (isAfterAWait = false): Promise<boolean> => {
    if (res.headersSent) {
      if (await mayStill.unanswered()) return true;
      res.destroy();
      return false;
    }
    if (isAfterAWait || isToBeAskedAgain(req)) {
      if (!(await isStillSignedIn(req, res))) return false;
      foundAt.set(req, performance.now());
    }
    const refused = await standingRefusal(req, standing);
    if (refused) sendRefusal(res, refused);
    return refused === null;
  };
  mayStill.unanswered = async () => (await signInRefusal(req)) === null && (await standingRefusal(req, standing)) === null;
  return mayStill;
}

type Handler = (req: AuthenticatedRequest, res: Response, mayStill: MayStill) => Promise<unknown>;

/** A handler that is run after a wait, and what its route said its guards ask. */
export type InTurn = ((req: AuthenticatedRequest, res: Response) => Promise<void>) & { readonly standing: Standing };

/**
 * What the requests of a line ask for, so that a sheet somebody opens does not
 * wait for the map they are loading: `maps`, `sheets` for what has a whole
 * sheet in hand, `libraries` for the lists of creatures and templates, and
 * `campaigns` for those of campaigns.
 */
type Line = 'maps' | 'sheets' | 'libraries' | 'campaigns';

/**
 * A route's handler, run for each member's requests of one line one after
 * another: one that reads waits for the one before that reads, and one that
 * changes for the one before that changes.
 *
 * For routes whose answer is worked out from a whole map and may wait for
 * the work of other tables (givingWay in utils/inSteps.ts): each keeps the map
 * it read until then, some megabytes of a large one, so whoever sends three
 * hundred at once would fill the server's memory with them. Past
 * WAITING_AT_MOST they are refused.
 *
 * It stands last on the route, behind its guards. What those found may be
 * another by the time a request has waited: its sign-in and `standing` are
 * asked for again here, and by the handler after each long wait of its own
 * (MayStill). Of a `member` that is only whether they are one still. A handler
 * whose answer differs by role reads the role with what it answers.
 */
export function oneAfterAnother(standing: Standing, handler: Handler, of: Line = 'maps'): InTurn {
  const inTheirTurn = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const isRead = req.method === 'GET' || req.method === 'HEAD';
    const line = `${of} ${isRead ? 'read' : req.method} ${req.session.userId}`;
    if (requests.waitingFor(line) >= WAITING_AT_MOST) {
      res.status(429).json({ error: 'Too Many Requests', message: isRead ? TOO_MANY.read : TOO_MANY.change });
      return;
    }
    const waits = requests.isTaken(line);
    const mayStill = mayStillOf(req, res, standing);
    let release: () => void;
    try {
      release = await requests.turnFor(line, waitLeft(req));
    } catch (error) {
      if (!(error instanceof TurnNotInTime)) throw error;
      answerNoTurn(res);
      return;
    }
    // Counted until the answer is taken: whoever reads theirs slowly holds up their own next for so long and no longer.
    const overdue = setTimeout(release, TURN_KEPT.atMostMs);
    const isOver = () => { clearTimeout(overdue); release(); };
    try {
      // Nobody is there to read it. A change was asked for all the same.
      if (isRead && res.destroyed) return;
      if (waits && !(await mayStill(true))) return;
      noteWaited(req);
      await handler(req, res, mayStill);
    } finally {
      // An answer is megabytes too, kept until they have taken it or gone.
      if (res.writableEnded && !res.destroyed) res.once('close', isOver);
      else isOver();
    }
  };
  return Object.assign(inTheirTurn, { standing });
}
