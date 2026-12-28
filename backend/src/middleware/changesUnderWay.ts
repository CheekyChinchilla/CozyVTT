import type { NextFunction, Request, Response } from 'express';
import { bytesHeld, bytesHeldByChange } from '../utils/bytesHeld';
import { beginUnderWay } from '../utils/underWay';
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
 * Count the request as so many bytes of this sender's, in place of what it
 * counted for before, or refuse it. Until its handler answers it, and not until
 * its connection closes: whoever sends a change and hangs up has it wait for its
 * turn all the same.
 */
function takesRoom(req: Request, res: Response, who: string, bytes: number): boolean {
  const before = counted.get(req);
  before?.();
  const isOver = beginUnderWay(who, bytes);
  if (!isOver) {
    // Nothing reads it now, and the request is kept until its answer has gone.
    req.body = undefined;
    res.status(429).json({ error: 'Too Many Requests', message: isRead(req) ? TOO_MANY.read : TOO_MANY.change });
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
  if (!req.is('application/json') || takesRoom(req, res, addressOf(req), bytesKept(req))) next();
}

/** Mounted once the sender is known; one who is not signed in goes on counting by their address. */
export function countChangesUnderWay(req: Request, res: Response, next: NextFunction): void {
  if (isRead(req) && !counted.has(req)) next();
  else if (takesRoom(req, res, req.session?.userId ?? addressOf(req), bytesKept(req))) next();
}
