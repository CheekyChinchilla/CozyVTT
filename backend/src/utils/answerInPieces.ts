// ============================================
// An answer written a piece at a time
//
// For an answer that may be many megabytes: each piece is written once the one
// before it is on its way, so that no more than one is in the server's memory,
// however slowly it is read.
// ============================================

import type { Response } from 'express';

/** Write a piece of the answer, waiting for the connection to drain when it is full. */
export function writeChunk(res: Response, chunk: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (res.destroyed) {
      reject(new Error('The client went away'));
      return;
    }
    if (res.write(chunk)) {
      resolve();
      return;
    }
    const finish = (error?: Error) => {
      res.off('drain', onDrain);
      res.off('close', onClose);
      if (error) reject(error);
      else resolve();
    };
    const onDrain = () => finish();
    const onClose = () => finish(new Error('The client went away'));
    res.once('drain', onDrain);
    res.once('close', onClose);
  });
}

/**
 * Answer with an object that has one long list, `{ ...before, [name]: [...], ...after }`.
 * `pieces` gives the list as text, some of its items each time as
 * JSON.stringify writes them, with commas between.
 *
 * The status line goes out with the first of them, so what fails before that
 * is thrown with nothing answered. What fails after it is thrown too, with
 * `res.headersSent`: all that is left is to cut the connection off.
 */
export async function answerWithList(
  res: Response,
  name: string,
  pieces: AsyncIterable<string>,
  { before = {}, after = {} }: { before?: Record<string, unknown>; after?: Record<string, unknown> } = {},
): Promise<void> {
  const fields = (of: Record<string, unknown>): string[] => Object.entries(of).map(([key, value]) => `${JSON.stringify(key)}:${JSON.stringify(value)}`);
  const opening = `{${[...fields(before), `${JSON.stringify(name)}:[`].join(',')}`;
  const start = () => {
    res.status(200);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
  };
  let isBegun = false;
  for await (const piece of pieces) {
    if (piece === '') continue;
    if (!isBegun) start();
    await writeChunk(res, `${isBegun ? ',' : opening}${piece}`);
    isBegun = true;
  }
  if (!isBegun) start();
  res.end(`${isBegun ? '' : opening}${[']', ...fields(after)].join(',')}}`);
}
