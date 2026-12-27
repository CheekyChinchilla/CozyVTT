import type { NextFunction, Response } from 'express';
import type { AuthenticatedRequest } from './rbac';
import { createTurnQueue } from '../utils/turnQueue';

/** A member's requests in line, by their id and the method, so that a change of theirs is not kept waiting by a map they are loading. */
const requests = createTurnQueue();

/**
 * Has each member's requests to the routes it is on, of one method, wait for
 * the one before to be answered.
 *
 * For routes whose answer is worked out from a whole map and may wait for
 * the work of other tables (givingWay in utils/inSteps.ts): each keeps the map
 * it read until then, some megabytes of a large one, so whoever sends three
 * hundred at once would fill the server's memory with them. Placed before
 * anything is read, their role included, which may change as they wait.
 */
export async function oneAfterAnother(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
  const { userId } = req.session;
  if (userId === undefined) {
    next();
    return;
  }
  const release = await requests.turnFor(`${req.method} ${userId}`);
  // Once it is answered, or its sender has gone, which they may have by now.
  if (res.destroyed) release();
  else res.once('close', release);
  next();
}
