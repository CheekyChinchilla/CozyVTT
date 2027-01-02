import type { Response } from 'express';
import { inPlaceToRead, isForWantOfPlace } from '../utils/longWork';
import { answerNoTurn, noteWaited, oneAfterAnother, waitLeft, type InTurn } from './oneAfterAnother';
import type { AuthenticatedRequest } from './rbac';
import type { Standing } from './stillAllowed';

/**
 * A route's handler that has a whole character sheet in hand, or reads those of
 * a campaign: it is run for each member one after another, and in one of the
 * places maps are read in (inPlaceToRead).
 *
 * A sheet may be as large as a request may be, a megabyte of text and several
 * once it is read, and a handler keeps it while it waits for the database. With
 * nothing to stop them, some hundred requests for one filled the server's
 * memory with it. A change that waits for a row keeps no place meanwhile
 * (changeThatWaits), and has that much less time for it as its request waited
 * here (waitsUntil).
 *
 * It stands last on the route, behind its guards, as oneAfterAnother does.
 */
export function withSheetInHand(standing: Standing, handler: (req: AuthenticatedRequest, res: Response) => Promise<unknown>): InTurn {
  return oneAfterAnother(standing, async (req, res, mayStill) => {
    try {
      await inPlaceToRead(req.session.userId!, async () => {
        // Nobody is there to read it. A change was asked for all the same.
        if (res.destroyed && req.method === 'GET') return;
        if (!(await mayStill())) return;
        noteWaited(req);
        await handler(req, res);
      }, waitLeft(req));
    } catch (error) {
      if (!isForWantOfPlace(error)) throw error;
      answerNoTurn(res);
    }
  }, 'sheets');
}
