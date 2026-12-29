import type { ErrorRequestHandler, NextFunction, Request, Response } from 'express';
import { noConnectionInTime } from '../utils/errors';
import { asWorkOf, connectionsAsked, type ConnectionsAsked } from '../utils/whoseWork';
import { NO_TURN } from './oneAfterAnother';

/** After how many seconds a request may be sent again that had no connection to the database in time. */
export const ASK_AGAIN_SECONDS = 5;

/** What became of the connections each answer's request asked for: since its sender is known, once that is so. */
const askedFor = new WeakMap<Response, ConnectionsAsked>();

function beginWork(person: string | undefined, res: Response, next: NextFunction): void {
  asWorkOf(person, () => {
    const asked = connectionsAsked();
    if (asked) askedFor.set(res, asked);
    next();
  });
}

/** Tell a request that had no connection to the database in time that nothing was done, and when to ask again. */
function answerBusy(res: Response, json: Response['json']): Response {
  const { status, ...answer } = NO_TURN;
  res.status(status).setHeader('Retry-After', String(ASK_AGAIN_SECONDS));
  return json(answer);
}

/**
 * Every route answers 500 for an error it does not know, and a request that
 * had no connection to the database in time (config/sharedPool.ts) is one: the
 * server was busy, and it can be sent again in a moment. So where that is why
 * and nothing was done yet, its 500 is answered as 503 here, with Retry-After.
 * One that may have done part of its work keeps the answer its route gives.
 * One that only reads has done nothing. Mounted once the session is read.
 */
export function answerWhereBusy(req: Request, res: Response, next: NextFunction): void {
  const json = res.json.bind(res);
  res.json = (body?: unknown) => {
    const asked = askedFor.get(res);
    if (!asked?.wereShort || res.headersSent) return json(body);
    const onlyReads = req.method === 'GET' || req.method === 'HEAD';
    if (res.statusCode === 500 && (onlyReads || !asked.mayHaveChanged)) return answerBusy(res, json);
    if (res.statusCode === 503 && !res.hasHeader('Retry-After')) res.setHeader('Retry-After', String(ASK_AGAIN_SECONDS));
    return json(body);
  };
  beginWork(undefined, res, next);
}

/** Mounted right after the session, for one that could not be read as there was no connection in time: no route has begun. */
export const answerWhereNoSessionInTime: ErrorRequestHandler = (error: unknown, _req, res, next) => {
  if (noConnectionInTime(error) && !res.headersSent) answerBusy(res, res.json.bind(res));
  else next(error);
};

/** Mounted once the sender is known: what the request has the server do is their work (utils/whoseWork.ts). */
export function countAsItsSenders(req: Request, res: Response, next: NextFunction): void {
  const userId = req.session?.userId;
  if (userId === undefined) next();
  else beginWork(userId, res, next);
}
