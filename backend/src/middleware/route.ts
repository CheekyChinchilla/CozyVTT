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
export function sendRefusal(res: Response, { status, error, code, message, details, retryAfter }: Refusal): Response {
  const after = retryAfter ?? (status === 503 && connectionsAsked()?.wereShort ? ASK_AGAIN_SECONDS : undefined);
  if (after !== undefined) res.setHeader('Retry-After', String(after));
  return res.status(status).json({ error, code, message, ...details });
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
export function sendFailure(res: Response, error: unknown, message: string, title = 'Internal Server Error'): Response {
  return sendRefusal(res, isOnlyBusy(res.req, error) ? { ...NO_TURN, retryAfter: ASK_AGAIN_SECONDS } : { status: 500, error: title, message });
}

/** What the one who asked is told of a failure: what to do then, where that is not to try again, or all of it, under a title of its own. */
type Told = string | { error: string; message: string };

type Handler<Req extends Request, More extends unknown[]> = (req: Req, res: Response, ...more: More) => Promise<unknown>;

/**
 * A handler that answers for whatever it fails with: a Refused with what it
 * says, and anything else, once logged, with 500 and that it failed to `what`
 * (failedTo), or as it is `told`. An answer that was on its way is cut off.
 */
export function route<Req extends Request = AuthenticatedRequest, More extends unknown[] = []>(what: string, handler: Handler<Req, More>): (req: NoInfer<Req>, res: Response, ...more: More) => Promise<void>;
export function route<Req extends Request = AuthenticatedRequest, More extends unknown[] = []>(what: string, told: Told, handler: Handler<Req, More>): (req: NoInfer<Req>, res: Response, ...more: More) => Promise<void>;
export function route<Req extends Request, More extends unknown[]>(what: string, ...rest: [Handler<Req, More>] | [Told, Handler<Req, More>]) {
  const [told, handler] = rest.length === 2 ? rest : [undefined, rest[0]];
  const answer = async (req: Req, res: Response, ...more: More): Promise<void> => {
    try {
      await handler(req, res, ...more);
    } catch (error) {
      const isRefused = error instanceof Refused;
      // Where what was being sent failed, the answer was ended with that error.
      if (res.headersSent && res.destroyed && !res.errored) logger.info('An answer ended part-way: the client went away', { failedTo: what });
      else if (!isRefused) logger.error(`Failed to ${what}`, { err: error });
      else if (res.headersSent) logger.info('An answer was cut off: whoever asked may not have it any more', { failedTo: what });
      if (res.writableEnded) return;
      if (res.headersSent) res.destroy();
      else if (isRefused) sendRefusal(res, error.refusal);
      else if (typeof told === 'object') sendFailure(res, error, told.message, told.error);
      else sendFailure(res, error, failedTo(what, told));
    }
  };
  // A guard keeps the name it is known by in the list of what each route asks.
  return Object.defineProperty(answer, 'name', { value: handler.name });
}
