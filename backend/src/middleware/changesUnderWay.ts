import type { NextFunction, Request, Response } from 'express';
import { longestChange } from '../services/changeThatWaits';
import { NO_TURN, type Refusal } from '../utils/refused';
import { beginUnderWay, bytesOfBody, bytesTaken, UNDER_WAY } from '../utils/underWay';
import { TooManyWaiting, type PastLimit } from '../utils/waitingRoom';
import { bodyLengthOf } from './bodyParsers';
import { addressKey } from './failureLimiter';
import { TOO_MANY } from './oneAfterAnother';
import { sendRefusal } from './route';

/**
 * What a request was sent with counts as under way (utils/underWay.ts) from
 * when it has been read until it is answered, and one there is no room for is
 * refused, with nothing done: with 429 where its sender's own fill their room,
 * and with 503 where everybody's together fill the server's. While it arrives
 * it is counted apart (middleware/bodiesArriving.ts).
 *
 * In two steps, since who sent it is known only once the session has been
 * looked up, and a body is in memory while that lookup waits: as its address's
 * (countBodyRead), and as its sender's (countChangesUnderWay). A request with
 * no JSON is counted from the second on, if it may change something.
 */

/** What each request counts for, and what ends its count. */
const counted = new WeakMap<Request, { takes: number; end: () => void }>();

const isRead = (req: Request): boolean => ['GET', 'HEAD', 'OPTIONS'].includes(req.method);

/** What one is answered that there is no room for, by whose fill it. */
function refusalOf(req: Request, past: PastLimit): Refusal {
  if (!isRead(req)) return new TooManyWaiting(past).refusal;
  return past === 'yours' ? { status: 429, error: 'Too Many Requests', message: TOO_MANY.read } : NO_TURN;
}

/** Go on with the request counted as this one's, in place of whose it was before, or refuse it. */
function countAs(who: string, takes: number, req: Request, res: Response, next: NextFunction, room?: 'signedOut'): void {
  const before = counted.get(req);
  before?.end();
  const end = beginUnderWay(who, takes, room);
  if (typeof end === 'string') {
    // Nothing reads it now, and the request is kept until its answer has gone.
    req.body = undefined;
    sendRefusal(res, refusalOf(req, end));
    return;
  }
  counted.set(req, { takes, end });
  // As it is answered, and not as its connection closes: a change whose sender
  // hung up waits for its turn all the same. What goes on after the answer
  // keeps the request, so that lets go of the body.
  if (!before) res.once('prefinish', () => { counted.get(req)?.end(); req.body = undefined; });
  // One whose sender has gone may never be answered. What was begun for it has
  // been done or given up after the longest an ordinary change may take: only
  // a save over a file and a deletion can go on for longer.
  const endWhereGivenUp = () => { if (!res.writableEnded) setTimeout(end, longestChange()).unref(); };
  if (res.destroyed) endWhereGivenUp();
  else res.once('close', endWhereGivenUp);
  next();
}

const addressOf = (req: Request): string => `address ${addressKey(req)}`;

/** Mounted once the body is read, before anything waits. */
export function countBodyRead(req: Request, res: Response, next: NextFunction): void {
  if (bodyLengthOf(req) === 0) next();
  else countAs(addressOf(req), bytesOfBody(req.body, bodyLengthOf(req)), req, res, next);
}

/**
 * Mounted once the sender is known; one who is not signed in counts by their
 * address, apart from those there who are and from those being looked up. A
 * body of theirs whose length may come to more than they may have is let go of:
 * none of the few routes that answer them reads as much, and any other tells
 * them to sign in, as ever.
 */
export function countChangesUnderWay(req: Request, res: Response, next: NextFunction): void {
  const userId = req.session?.userId;
  const isLetGo = userId === undefined && bytesTaken(bodyLengthOf(req)) > UNDER_WAY.ofOneSignedOut;
  if (isLetGo) req.body = {};
  const takes = isLetGo ? UNDER_WAY.each : counted.get(req)?.takes ?? UNDER_WAY.each;
  if (isRead(req) && !counted.has(req)) next();
  else if (userId !== undefined) countAs(userId, takes, req, res, next);
  else countAs(`signed out ${addressOf(req)}`, takes, req, res, next, 'signedOut');
}
