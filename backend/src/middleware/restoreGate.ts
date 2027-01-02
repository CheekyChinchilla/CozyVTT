import type { Request, Response, NextFunction } from 'express';
import { cameToThisDatabase, databaseBeingReplaced, databaseOf, databaseReplacedSince, RESTORING_MESSAGE } from '../services/restoreState';
import logger from '../utils/logger';
import { deleteFile } from '../utils/fileUtils';

const refuse = (res: Response): void => {
  res.status(503).set('Retry-After', '60').json({ error: 'Service Unavailable', message: RESTORING_MESSAGE });
};

/**
 * While a restore replaces the database, every API request is refused with
 * 503 before it touches the database (services/restoreState.ts). Mounted
 * ahead of the session middleware, whose session lookup would otherwise wait
 * behind the load.
 */
export function refuseWhileDatabaseIsReplaced(req: Request, res: Response, next: NextFunction): void {
  if (databaseBeingReplaced()) {
    refuse(res);
    return;
  }
  cameToThisDatabase(req);
  next();
}

/**
 * The same for a request let through before the load that was still sending a
 * file as it began: mounted after the file is read, on every route that
 * changes something with it. The file is removed again.
 */
export function refuseWhereDatabaseWasReplaced(req: Request, res: Response, next: NextFunction): void {
  if (!databaseReplacedSince(databaseOf(req))) {
    next();
    return;
  }
  const file = req.file?.path;
  // No noteDone: it is the file the request sent.
  void Promise.resolve(file ? deleteFile(file) : undefined)
    .catch((err: unknown) => { logger.error('Could not remove an upload refused during a restore', { err }); })
    .then(() => { refuse(res); });
}
