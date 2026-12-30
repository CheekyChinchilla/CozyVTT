import type { Request, Response } from 'express';
import { NO_TURN, NOT_MADE } from '../utils/refused';
import { createTurnQueue, TurnNotInTime, TURN_KEPT, WAITED_AT_MOST_MS, WAITING_AT_MOST } from '../utils/turnQueue';
import type { AuthenticatedRequest } from './rbac';
import { sendRefusal } from './route';
import { mayStillOf, type MayStill, type Standing } from './stillAllowed';

/** A member's requests in line, by their id and whether they read or change, so that a change of theirs is not kept waiting by a map they are loading. */
const requests = createTurnQueue();

/** What a member is answered who has too many waiting. */
export const TOO_MANY = {
  read: 'You have too many requests waiting already. Try again in a moment.',
  change: NOT_MADE.yours,
};

/** Answer a request whose turn did not come, or its place, with nothing done. */
export function answerNoTurn(res: Response): void {
  sendRefusal(res, NO_TURN);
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
