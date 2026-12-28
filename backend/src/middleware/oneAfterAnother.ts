import type { Response } from 'express';
import { notSignedInMessage, sessionIsSignedIn, storedSession } from '../services/signedIn';
import { createTurnQueue, TURN_KEPT, WAITING_AT_MOST } from '../utils/turnQueue';
import { keyMayStillUseRoute } from './apiKeys';
import { withinSignInLimitOr401 } from './auth';
import type { AuthenticatedRequest } from './rbac';

/** A member's requests in line, by their id and whether they read or change, so that a change of theirs is not kept waiting by a map they are loading. */
const requests = createTurnQueue();

/** What a member is answered who has too many waiting. */
export const TOO_MANY = {
  read: 'You have too many requests waiting already. Try again in a moment.',
  change: 'You have too many changes waiting already. This one was not made: try again in a moment.',
};

/**
 * Whether whoever sent a request that has waited may still send one, asked of
 * what was asked as it came: their sign-in may have ended meanwhile, or their
 * key been taken away or given less. Answers it otherwise.
 */
async function isStillSignedIn(req: AuthenticatedRequest, res: Response): Promise<boolean> {
  if (req.apiKey) return keyMayStillUseRoute(req, res);
  const stored = await storedSession(req.sessionStore, req.sessionID);
  if (!sessionIsSignedIn(stored) || stored.userId !== req.session.userId) {
    res.status(401).json({ error: 'Unauthorized', message: notSignedInMessage(stored) });
    return false;
  }
  return withinSignInLimitOr401(req, res);
}

/** For how long whoever sent a request is taken to be signed in once that was found, in milliseconds. */
export const SIGN_IN_ASKED = { againAfterMs: 1_000 };

/**
 * Whether the request's sender may have it answered still. What they are sent
 * may wait long for other tables' work: a handler asks this after that,
 * before it changes anything or answers. It has answered them where it says no.
 */
export type MayStill = () => Promise<boolean>;

type Handler = (req: AuthenticatedRequest, res: Response, mayStill: MayStill) => Promise<unknown>;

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
 * here, and by the handler after each long wait of its own (MayStill), and the
 * handler reads the member's role itself.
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
    let askedAt = performance.now();
    const ask = async () => {
      const isIn = await isStillSignedIn(req, res);
      askedAt = performance.now();
      return isIn;
    };
    const mayStill = async () => performance.now() - askedAt < SIGN_IN_ASKED.againAfterMs || await ask();
    const release = await requests.turnFor(line);
    // Counted until the answer is taken: whoever reads theirs slowly holds up their own next for so long and no longer.
    const overdue = setTimeout(release, TURN_KEPT.atMostMs);
    const isOver = () => { clearTimeout(overdue); release(); };
    try {
      // Nobody is there to read it. A change was asked for all the same.
      if (isRead && res.destroyed) return;
      if (waits && !(await ask())) return;
      await handler(req, res, mayStill);
    } finally {
      // An answer is megabytes too, kept until they have taken it or gone.
      if (res.writableEnded && !res.destroyed) res.once('close', isOver);
      else isOver();
    }
  };
}
