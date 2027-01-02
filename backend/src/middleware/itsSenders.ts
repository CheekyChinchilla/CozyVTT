import type { NextFunction, Request, Response } from 'express';
import { databaseOf } from '../services/restoreState';
import { asWorkOf } from '../utils/whoseWork';

/** Mounted once the sender is known: what the request has the server do is their work (utils/whoseWork.ts), or nobody's where nobody is signed in. */
export function countAsItsSenders(req: Request, _res: Response, next: NextFunction): void {
  asWorkOf(req.session?.userId, next, databaseOf(req));
}
