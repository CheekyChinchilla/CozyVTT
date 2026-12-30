import type { Request, Response } from 'express';
import { noConnectionInTime } from '../utils/errors';
import { failedTo } from '../utils/failedTo';
import logger from '../utils/logger';
import { NO_TURN, Refused, type Refusal } from '../utils/refused';
import { connectionsAsked } from '../utils/whoseWork';
import type { AuthenticatedRequest } from './rbac';

/** After how many seconds a request may be sent again that had no connection to the database in time. */
const ASK_AGAIN_SECONDS = 5;

/** Answer a request that is refused. One refused for want of a connection to the database says when to ask again. */
export function sendRefusal(res: Response, { status, error, code, message, retryAfter }: Refusal): Response {
  const after = retryAfter ?? (status === 503 && connectionsAsked()?.wereShort ? ASK_AGAIN_SECONDS : undefined);
  if (after !== undefined) res.setHeader('Retry-After', String(after));
  return res.status(status).json({ error, code, message });
}

/**
 * Whether what failed with `error` had no connection to the database in time
 * (config/sharedPool.ts) and nothing was done for it yet: it can be sent again.
 * One that only reads has done nothing. A request whose session could not be
 * read is nobody's work yet, and is judged by the error alone.
 */
function isOnlyBusy(req: Request, error: unknown): boolean {
  const asked = connectionsAsked();
  if (!asked) return noConnectionInTime(error);
  return asked.wereShort && (req.method === 'GET' || req.method === 'HEAD' || !asked.mayHaveChanged);
}

/** Answer a request that failed for a reason of the server's own, once `error` is in the log. */
export function sendFailure(res: Response, error: unknown, message: string): Response {
  return sendRefusal(res, isOnlyBusy(res.req, error) ? { ...NO_TURN, retryAfter: ASK_AGAIN_SECONDS } : { status: 500, error: 'Internal Server Error', message });
}

type Handler<Req extends Request, More extends unknown[]> = (req: Req, res: Response, ...more: More) => Promise<unknown>;

/**
 * A handler that answers for whatever it fails with: a Refused with what it
 * says, and anything else, once logged, with 500 and that it failed to `what`
 * (failedTo). `next` is what to do then, where that is not to try again. An
 * answer that was on its way is cut off.
 */
export function route<Req extends Request = AuthenticatedRequest, More extends unknown[] = []>(what: string, handler: Handler<Req, More>): (req: Req, res: Response, ...more: More) => Promise<void>;
export function route<Req extends Request = AuthenticatedRequest, More extends unknown[] = []>(what: string, next: string, handler: Handler<Req, More>): (req: Req, res: Response, ...more: More) => Promise<void>;
export function route<Req extends Request, More extends unknown[]>(what: string, ...rest: [Handler<Req, More>] | [string, Handler<Req, More>]) {
  const [next, handler] = rest.length === 2 ? rest : [undefined, rest[0]];
  return async (req: Req, res: Response, ...more: More): Promise<void> => {
    try {
      await handler(req, res, ...more);
    } catch (error) {
      const isRefused = error instanceof Refused;
      if (!isRefused) logger.error(`Failed to ${what}`, { err: error });
      if (res.headersSent) res.destroy();
      else if (isRefused) sendRefusal(res, error.refusal);
      else sendFailure(res, error, failedTo(what, next));
    }
  };
}
