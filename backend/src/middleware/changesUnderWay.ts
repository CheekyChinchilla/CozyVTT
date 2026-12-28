import type { NextFunction, Request, Response } from 'express';
import { bytesHeld, bytesHeldByChange } from '../utils/bytesHeld';
import { beginUnderWay } from '../utils/underWay';
import { MAX_REQUEST_BODY_BYTES } from './bodyParsers';
import { TOO_MANY } from './oneAfterAnother';

/**
 * What a request was sent with counts as under way (utils/underWay.ts) from
 * before it is read until it is answered, and one there is no room for is
 * refused with 429, with nothing done.
 *
 * In three steps, since who sent it is known only once the session has been
 * looked up, and a body is in memory while that lookup waits: as its address's
 * by the length it is said to have (countBodyToCome), as its address's by what
 * it became (countBodyRead), and as its sender's (countChangesUnderWay). A
 * request with no body is counted from the third on, if it may change
 * something.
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

const addressOf = (req: Request): string => `address ${req.ip ?? 'unknown'}`;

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

/**
 * How many bytes the JSON parser may come to hold of this request: the length
 * it is said to have, or the most a body may have where none is said or it is
 * compressed. None for a body the parser leaves alone (an upload), and for one
 * past its limit, which it refuses and does not keep.
 */
function bytesToCome(req: Request): number {
  if (!req.is('application/json')) return 0;
  const isCompressed = (req.headers['content-encoding'] ?? 'identity').toLowerCase() !== 'identity';
  if (isCompressed || req.headers['transfer-encoding'] !== undefined) return MAX_REQUEST_BODY_BYTES;
  const length = Number(req.headers['content-length']);
  return length > MAX_REQUEST_BODY_BYTES ? 0 : length;
}

/** Mounted before the body is read. */
export function countBodyToCome(req: Request, res: Response, next: NextFunction): void {
  const bytes = bytesToCome(req);
  if (bytes === 0 || takesRoom(req, res, addressOf(req), bytes)) next();
}

/** Mounted once it is read, before anything waits. */
export function countBodyRead(req: Request, res: Response, next: NextFunction): void {
  if (!counted.has(req) || takesRoom(req, res, addressOf(req), bytesKept(req))) next();
}

/** Mounted once the sender is known; one who is not signed in goes on counting by their address. */
export function countChangesUnderWay(req: Request, res: Response, next: NextFunction): void {
  if (isRead(req) && !counted.has(req)) next();
  else if (takesRoom(req, res, req.session?.userId ?? addressOf(req), bytesKept(req))) next();
}
