// ============================================
// A request judged again where it was judged by what was so before it waited
//
// A change can wait for the row it changes. Once it has the row it asks
// whether what it was judged by is still so, and throws JudgedByWhatWas where
// it is not, which undoes its transaction; the request is then answered from
// its start, as if it had come now.
// ============================================

import type { Response } from 'express';
import { waitsUntil } from '../middleware/oneAfterAnother';
import type { AuthenticatedRequest } from '../middleware/rbac';
import { parseJsonExactly } from '../utils/jsonExact';
import { JUDGED_AGAIN_AT_MOST } from '../websocket/mapAccess';
import { WAITING_TRANSACTION } from './changeThatWaits';

/** Thrown in a change's transaction, which it undoes, where the request was judged by a role, a campaign or a use that is not so any more. */
export class JudgedByWhatWas extends Error {}

/**
 * A handler that is run from its start again where its change was judged by
 * what was so before it waited. All its changes have one limit between them,
 * however often it is judged: `answer` is given when that is (`until`), and
 * makes them by then. `gaveUp` answers one that was judged so each of the
 * JUDGED_AGAIN_AT_MOST times, or until its time was over.
 *
 * The request lets go of its body as a change of it begins
 * (utils/keptMeanwhile.ts), and is given it again each time it is judged. The
 * body is kept as text meanwhile, which takes about as much as was sent.
 */
export function judgedAsItIsNow<R extends AuthenticatedRequest>(
  answer: (req: R, res: Response, until: number) => Promise<Response | void>,
  gaveUp: (res: Response) => Response,
  limits: { readonly timeout: number } = WAITING_TRANSACTION,
) {
  return async (req: R, res: Response): Promise<Response | void> => {
    const until = waitsUntil(req, limits.timeout);
    const sent = JSON.stringify(req.body);
    for (let attempt = 0; attempt === 0 || (attempt < JUDGED_AGAIN_AT_MOST && Date.now() < until); attempt += 1) {
      if (attempt > 0 && sent !== undefined) req.body = parseJsonExactly(sent);
      try {
        return await answer(req, res, until);
      } catch (error) {
        if (!(error instanceof JudgedByWhatWas)) throw error;
      }
    }
    return gaveUp(res);
  };
}
