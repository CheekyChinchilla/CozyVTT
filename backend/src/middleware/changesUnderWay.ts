import type { NextFunction, Request, Response } from 'express';
import { bytesHeld, bytesHeldByChange } from '../utils/bytesHeld';
import { beginUnderWay, isTooLarge, UNKNOWN_UNDER_WAY } from '../utils/underWay';
import { TOO_LARGE_MESSAGE } from './errorHandler';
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

/**
 * What a request keeps once its body is read, worked out once: the body, its
 * checked copy, and its headers, which Node keeps as a list and as an object.
 */
const kept = new WeakMap<Request, number>();
function bytesKept(req: Request): number {
  const bytes = kept.get(req) ?? bytesHeldByChange(req.body) + 2 * bytesHeld(req.rawHeaders);
  kept.set(req, bytes);
  return bytes;
}

const addressOf = (req: Request): string => `address ${addressKey(req)}`;

/**
 * Count what the request keeps as this sender's, in place of whose it was
 * before, or refuse it. Until its handler answers it, and not until
 * its connection closes: whoever sends a change and hangs up has it wait for its
 * turn all the same.
 */
function takesRoom(req: Request, res: Response, who: string, isKnown: boolean): boolean {
  const before = counted.get(req);
  before?.();
  const bytes = bytesKept(req);
  const isOver = beginUnderWay(who, bytes, { isKnown });
  if (!isOver) {
    // Nothing reads it now, and the request is kept until its answer has gone.
    req.body = undefined;
    if (isTooLarge(bytes)) res.status(413).json({ error: 'Payload Too Large', message: TOO_LARGE_MESSAGE });
    else res.status(429).json({ error: 'Too Many Requests', message: isRead(req) ? TOO_MANY.read : TOO_MANY.change });
    return false;
  }
  counted.set(req, isOver);
  if (before) return true;
  const { end } = res;
  res.end = function endedUnderWay(this: Response, ...args: unknown[]) {
    counted.get(req)?.();
    return Reflect.apply(end, this, args) as Response;
  } as Response['end'];
  return true;
}

/** Mounted once the body is read, before anything waits. */
export function countBodyRead(req: Request, res: Response, next: NextFunction): void {
  if (!req.is('application/json') || takesRoom(req, res, addressOf(req), true)) next();
}

/**
 * Mounted once the sender is known; one who is not signed in goes on counting
 * by their address, among others who are not. A body of theirs that takes more
 * than any of them may have is let go of: none of the few routes that answer
 * them reads as much, and any other tells them to sign in, as ever.
 */
export function countChangesUnderWay(req: Request, res: Response, next: NextFunction): void {
  const userId = req.session?.userId;
  if (userId === undefined && counted.has(req) && bytesKept(req) > UNKNOWN_UNDER_WAY.ofOne) {
    req.body = {};
    kept.delete(req);
  }
  if (isRead(req) && !counted.has(req)) next();
  else if (takesRoom(req, res, userId ?? addressOf(req), userId !== undefined)) next();
}
