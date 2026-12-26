// ============================================
// A request judged again where it was judged by what was so before it waited
//
// A change can wait for the row it changes. Once it has the row it asks
// whether what it was judged by is still so, and throws JudgedByWhatWas where
// it is not, which undoes its transaction; the request is then answered from
// its start, as if it had come now.
// ============================================

import type { Response } from 'express';
import type { AuthenticatedRequest } from '../middleware/rbac';
import { JUDGED_AGAIN_AT_MOST } from '../websocket/mapAccess';

/** Thrown in a change's transaction, which it undoes, where the request was judged by a role, a campaign or a use that is not so any more. */
export class JudgedByWhatWas extends Error {}

/**
 * A handler that is run from its start again where its change was judged by
 * what was so before it waited. `gaveUp` answers one that was judged so each
 * of the JUDGED_AGAIN_AT_MOST times.
 */
export function judgedAsItIsNow<R extends AuthenticatedRequest>(answer: (req: R, res: Response) => Promise<Response | void>, gaveUp: (res: Response) => Response) {
  return async (req: R, res: Response): Promise<Response | void> => {
    for (let attempt = 0; attempt < JUDGED_AGAIN_AT_MOST; attempt += 1) {
      try {
        return await answer(req, res);
      } catch (error) {
        if (!(error instanceof JudgedByWhatWas)) throw error;
      }
    }
    return gaveUp(res);
  };
}
