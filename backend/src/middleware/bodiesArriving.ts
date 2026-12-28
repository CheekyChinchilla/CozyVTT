import type { Request } from 'express';
import { createArrivals } from '../utils/arrivals';
import { addressKey } from './failureLimiter';

/**
 * The JSON bodies that have not all come yet.
 *
 * What has come of one is in memory until the rest has, up to a minute
 * (BODY_ARRIVES), and nobody knows who sends it or has counted the request
 * against any limit yet. The bundled nginx takes most bodies whole and then
 * sends them on, and passes one through as it comes under
 * `/api/campaigns/import` and `/api/admin/backups/restore`.
 *
 * So all of them together have a limit of their own, apart from what is under
 * way of those the server knows (utils/underWay.ts), and are counted by what
 * has come, not by the length they are said to have. Past it, it is never the
 * newest that is refused: of the address with the most arriving, the one that
 * has been arriving longest is given up. An honest one is here for moments.
 */

/**
 * `atMostBytes`: of everybody's. `each`: what a request takes with nothing of
 * its body come, connection and all. `piece`: what each piece it comes in
 * takes besides its bytes: 200 of the heap and 400 outside it, measured with a
 * hundred thousand. `piecesAtMost`: how many one body may come in. The largest
 * is some eight hundred packets of a network.
 */
export const ARRIVING = { atMostBytes: 8_000_000, each: 16_000, piece: 600, piecesAtMost: 10_000 };

const bodies = createArrivals(ARRIVING);

/** What all of them take now, for the tests. */
export const bytesArriving = (): number => bodies.bytes();

/**
 * Count a request's body from now until `over` is called. `holding`: what is
 * kept of it that its pieces do not tell of. `giveUp` is called once, if it is
 * to be given up before that, and it counts no more from then on. To be called
 * where its reader begins to listen, or its first pieces are missed.
 */
export function bodyArrives(req: Request, holding: number, giveUp: () => void): { over: () => void } {
  const body = bodies.begin(addressKey(req), ARRIVING.each + holding, giveUp);
  const had = (piece: Buffer) => { body.had(piece.length); };
  req.on('data', had);
  return {
    over: () => {
      req.off('data', had);
      body.over();
    },
  };
}
