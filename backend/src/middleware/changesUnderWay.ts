import type { NextFunction, Request, Response } from 'express';
import { bytesHeld } from '../utils/bytesHeld';
import { beginUnderWay } from '../utils/underWay';
import { TOO_MANY } from './oneAfterAnother';

/**
 * Count a request that may change something as under way until it is
 * answered (utils/underWay.ts), or refuse it with 429 where its sender, or
 * everybody together, has too much under way already. Mounted once the sender
 * is known; one who is not signed in counts by their address.
 *
 * Until its handler answers it, and not until its connection closes: whoever
 * sends a change and hangs up has it wait for its turn all the same.
 */
export function countChangesUnderWay(req: Request, res: Response, next: NextFunction): void {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    next();
    return;
  }
  const isOver = beginUnderWay(req.session?.userId ?? `address ${req.ip ?? 'unknown'}`, bytesHeld(req.body));
  if (!isOver) {
    res.status(429).json({ error: 'Too Many Requests', message: TOO_MANY.change });
    return;
  }
  const { end } = res;
  res.end = function endedUnderWay(this: Response, ...args: unknown[]) {
    isOver();
    return Reflect.apply(end, this, args) as Response;
  } as Response['end'];
  next();
}
