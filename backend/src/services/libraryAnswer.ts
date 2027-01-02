import type { Response } from 'express';
import type { Prisma } from '@prisma/client';
import { waitLeft } from '../middleware/oneAfterAnother';
import type { AuthenticatedRequest } from '../middleware/rbac';
import type { MayStill } from '../middleware/stillAllowed';
import { answerWithList } from '../utils/answerInPieces';
import { isForWantOfPlace } from '../utils/longWork';
import { NO_TURN, Refused } from '../utils/refused';
import { asTextAsSizesAllow, wholeRowsSized, type SizedRow } from '../utils/rowsAtOnce';
import { WAITED_AT_MOST_MS } from '../utils/turnQueue';

/** What a list is answered with: a row for each that `sized` names, in that order. */
interface RowsInBatches<Row> {
  sized: AsyncIterable<SizedRow[]> | Iterable<SizedRow[]>;
  read: (batch: string[]) => Promise<Row[]>;
  /** The field of the answer the rows are in, and those before and after it. */
  name: string;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
}

/**
 * Answer with a list that may come to many megabytes, whose rows are read and
 * written some at a time (asTextAsSizesAllow). What fails is thrown, and once
 * some of it is written the route's wrapper cuts the connection off, which the
 * page reports as a failed request. Whether its reader may have it still is
 * asked before each batch, once there is a place to read it in.
 */
export async function answerWithRows<Row extends { id: string }>(req: AuthenticatedRequest, res: Response, mayStill: MayStill, { sized, read, name, before, after }: RowsInBatches<Row>): Promise<void> {
  const waitMs = () => (res.headersSent ? WAITED_AT_MOST_MS : waitLeft(req));
  const readIfTheirs = async (batch: string[]) => {
    await mayStill.orStop();
    return read(batch);
  };
  const pieces = async function* () {
    for await (const some of sized) yield* asTextAsSizesAllow(req.session.userId!, some, readIfTheirs, waitMs);
  };
  try {
    await answerWithList(res, name, pieces(), { before, after });
  } catch (error) {
    throw isForWantOfPlace(error) ? new Refused(NO_TURN) : error;
  }
}

/** What a list of creatures or templates is answered with: the rows of `table` that `ids` name, in that order, whole. */
interface Library<Row> extends Omit<RowsInBatches<Row>, 'sized'> {
  table: Prisma.Sql;
  ids: readonly string[];
}

/** Answer with a list of creatures or templates. Each has a stat block, and a page of a hundred may come to many megabytes. */
export async function answerWithLibrary<Row extends { id: string }>(req: AuthenticatedRequest, res: Response, mayStill: MayStill, { table, ids, ...rows }: Library<Row>): Promise<void> {
  await answerWithRows(req, res, mayStill, { sized: [await wholeRowsSized(table, ids)], ...rows });
}
