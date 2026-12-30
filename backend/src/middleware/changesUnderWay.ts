import type { NextFunction, Request, Response } from 'express';
import { beginUnderWay, bytesTaken, UNDER_WAY } from '../utils/underWay';
import { bodyLengthOf } from './bodyParsers';
import { addressKey } from './failureLimiter';
import { TOO_MANY } from './oneAfterAnother';

/**
 * What a request was sent with counts as under way (utils/underWay.ts) from
 * when it has been read until it is answered, and one there is no room for is
 * refused with 429, with nothing done. While it arrives it is counted apart
 * (middleware/bodiesArriving.ts).
 *
 * In two steps, since who sent it is known only once the session has been
 * looked up, and a body is in memory while that lookup waits: as its address's
 * (countBodyRead), and as its sender's (countChangesUnderWay). A request with
 * no JSON is counted from the second on, if it may change something.
 */

/** What ends each request's count. */
const counted = new WeakMap<Request, () => void>();

const isRead = (req: Request): boolean => ['GET', 'HEAD', 'OPTIONS'].includes(req.method);

/** Go on with the request counted as this one's, in place of whose it was before, or refuse it. */
function countAs(who: string, sent: number, req: Request, res: Response, next: NextFunction): void {
  const before = counted.get(req);
  before?.();
  const end = beginUnderWay(who, sent);
  if (!end) {
    // Nothing reads it now, and the request is kept until its answer has gone.
    req.body = undefined;
    res.status(429).json({ error: 'Too Many Requests', message: isRead(req) ? TOO_MANY.read : TOO_MANY.change });
    return;
  }
  counted.set(req, end);
  // As it is answered, and not as its connection closes: a change whose sender
  // hung up waits for its turn all the same. What goes on after the answer
  // keeps the request, so that lets go of the body.
  if (!before) res.once('prefinish', () => { counted.get(req)?.(); req.body = undefined; });
  next();
}

const addressOf = (req: Request): string => `address ${addressKey(req)}`;

/** Mounted once the body is read, before anything waits. */
export function countBodyRead(req: Request, res: Response, next: NextFunction): void {
  if (bodyLengthOf(req) === 0) next();
  else countAs(addressOf(req), bodyLengthOf(req), req, res, next);
}

/**
 * Mounted once the sender is known; one who is not signed in goes on counting
 * by their address. A body of theirs that takes more than a little is let go
 * of: none of the few routes that answer them reads as much, and any other
 * tells them to sign in, as ever.
 */
export function countChangesUnderWay(req: Request, res: Response, next: NextFunction): void {
  const userId = req.session?.userId;
  const isLetGo = userId === undefined && bytesTaken(bodyLengthOf(req)) > UNDER_WAY.little;
  if (isLetGo) req.body = {};
  if (isRead(req) && !counted.has(req)) next();
  else countAs(userId ?? addressOf(req), isLetGo ? 0 : bodyLengthOf(req), req, res, next);
}
