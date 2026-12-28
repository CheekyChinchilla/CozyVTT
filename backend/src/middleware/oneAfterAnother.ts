import type { Response } from 'express';
import { notSignedInMessage, sessionIsSignedIn, storedSession } from '../services/signedIn';
import { createTurnQueue, TURN_KEPT } from '../utils/turnQueue';
import { authenticateApiKey } from './apiKeys';
import { withinSignInLimitOr401 } from './auth';
import type { AuthenticatedRequest } from './rbac';

/** A member's requests in line, by their id and whether they read or change, so that a change of theirs is not kept waiting by a map they are loading. */
const requests = createTurnQueue();

/** How many requests of one member and kind may wait. A page has a few at most. */
export const WAITING_AT_MOST = 20;

const TOO_MANY = {
  read: 'You have too many requests waiting already. Try again in a moment.',
  change: 'You have too many changes waiting already. This one was not made: try again in a moment.',
};

/**
 * Whether whoever sent a request that has waited may still send one, asked of
 * what was asked as it came: their sign-in may have ended meanwhile, or their
 * key been taken away. Answers it otherwise.
 */
async function isStillSignedIn(req: AuthenticatedRequest, res: Response): Promise<boolean> {
  if (req.apiKey) {
    let isGood = false;
    await authenticateApiKey(req, res, () => { isGood = true; });
    return isGood;
  }
  const stored = await storedSession(req.sessionStore, req.sessionID);
  if (!sessionIsSignedIn(stored) || stored.userId !== req.session.userId) {
    res.status(401).json({ error: 'Unauthorized', message: notSignedInMessage(stored) });
    return false;
  }
  return withinSignInLimitOr401(req, res);
}

type Handler = (req: AuthenticatedRequest, res: Response) => Promise<unknown>;

/**
 * A route's handler, run for each member's requests one after another: one
 * that reads waits for the one before that reads, and one that changes for the
 * one before that changes.
 *
 * For routes whose answer is worked out from a whole map and may wait for
 * the work of other tables (givingWay in utils/inSteps.ts): each keeps the map
 * it read until then, some megabytes of a large one, so whoever sends three
 * hundred at once would fill the server's memory with them. Past
 * WAITING_AT_MOST they are refused.
 *
 * It stands last on the route, behind its guards. What those found may be
 * another by the time a request has waited: its sign-in is asked for again
 * here, and the handler reads the member's role itself.
 */
export function oneAfterAnother(handler: Handler): (req: AuthenticatedRequest, res: Response) => Promise<void> {
  return async function inTheirTurn(req, res) {
    const isRead = req.method === 'GET' || req.method === 'HEAD';
    const line = `${isRead ? 'read' : req.method} ${req.session.userId}`;
    if (requests.waitingFor(line) >= WAITING_AT_MOST) {
      res.status(429).json({ error: 'Too Many Requests', message: isRead ? TOO_MANY.read : TOO_MANY.change });
      return;
    }
    const waits = requests.isTaken(line);
    const release = await requests.turnFor(line);
    const overdue = setTimeout(release, TURN_KEPT.atMostMs);
    try {
      // Nobody is there to read it. A change was asked for all the same.
      if (isRead && res.destroyed) return;
      if (waits && !(await isStillSignedIn(req, res))) return;
      await handler(req, res);
    } finally {
      clearTimeout(overdue);
      // An answer is megabytes too, kept until they have taken it or gone.
      if (res.writableEnded && !res.destroyed) res.once('close', release);
      else release();
    }
  };
}
