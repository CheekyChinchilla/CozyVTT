import type { NextFunction, Request, Response } from 'express';
import { asWorkOf } from '../utils/whoseWork';

/** Mounted once the sender is known: what the request has the server do is their work (utils/whoseWork.ts). */
export function countAsItsSenders(req: Request, _res: Response, next: NextFunction): void {
  const userId = req.session?.userId;
  if (userId === undefined) next();
  else asWorkOf(userId, next);
}
