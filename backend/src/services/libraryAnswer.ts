import type { Response } from 'express';
import type { Prisma } from '@prisma/client';
import { answerNoTurn, waitLeft } from '../middleware/oneAfterAnother';
import type { AuthenticatedRequest } from '../middleware/rbac';
import { answerWithList } from '../utils/answerInPieces';
import logger from '../utils/logger';
import { isForWantOfPlace } from '../utils/longWork';
import { asTextAsSizesAllow, wholeRowsSized } from '../utils/rowsAtOnce';
import { WAITED_AT_MOST_MS } from '../utils/turnQueue';

/** What a list of creatures or templates is answered with: the rows of `table` that `ids` name, in that order, whole. */
interface Library<Row> {
  table: Prisma.Sql;
  ids: readonly string[];
  read: (batch: string[]) => Promise<Row[]>;
  /** The field of the answer the rows are in, and those before and after it. */
  name: string;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
}

/**
 * Answer with a list of creatures or templates. Each has a stat block, and
 * a page of a hundred may come to many megabytes, so they are read and written
 * some at a time (asTextAsSizesAllow). What fails before anything has been
 * written is thrown; what fails after it cuts the connection off, which the
 * page reports as a failed request.
 */
export async function answerWithLibrary<Row extends { id: string }>(req: AuthenticatedRequest, res: Response, { table, ids, read, name, before, after }: Library<Row>): Promise<void> {
  try {
    const sized = await wholeRowsSized(table, ids);
    const waitMs = () => (res.headersSent ? WAITED_AT_MOST_MS : waitLeft(req));
    await answerWithList(res, name, asTextAsSizesAllow(req.session.userId!, sized, read, waitMs), { before, after });
  } catch (error) {
    if (!res.headersSent) {
      if (!isForWantOfPlace(error)) throw error;
      answerNoTurn(res);
      return;
    }
    if (res.destroyed) logger.info('A list ended part-way: the client went away', { list: name });
    else logger.error('A list ended part-way', { list: name, err: error });
    res.destroy();
  }
}
