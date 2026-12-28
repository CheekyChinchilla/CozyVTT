// ============================================
// Reading many rows of a large column, a few at a time
// ============================================

import { Prisma } from '@prisma/client';

/** How many rows are read at once, where what is asked of each is small beside its column. */
const ROWS_AT_ONCE = 5;

/**
 * How much text of a large column is read at once, in bytes of JSON. Rows are
 * read together up to this much, and one larger alone. The largest a request
 * can store is its body limit, 1 MB.
 */
const TEXT_AT_ONCE = 500_000;

/** The rows `read` gives for `ids`, a few of them at a time. */
export async function* fewAtATime<Row>(ids: readonly string[], read: (batch: string[]) => Promise<Row[]>): AsyncGenerator<Row> {
  for (let i = 0; i < ids.length; i += ROWS_AT_ONCE) yield* await read(ids.slice(i, i + ROWS_AT_ONCE));
}

/** A row by its id, and how many bytes its large column is as text. */
export interface SizedRow {
  id: string;
  size: number;
}

/** SQL for the size of a JSON column, as SizedRow has it. */
export const sizeOf = (column: Prisma.Sql): Prisma.Sql => Prisma.sql`COALESCE(octet_length(${column}::text), 0)`;

/** The rows `read` gives for `sized`, in the order of those, so many at a time as their sizes allow. One deleted since is left out. */
export async function* asSizesAllow<Row extends { id: string }>(sized: readonly SizedRow[], read: (batch: string[]) => Promise<Row[]>): AsyncGenerator<Row> {
  let from = 0;
  while (from < sized.length) {
    let to = from + 1;
    let text = sized[from].size;
    while (to < sized.length && text + sized[to].size <= TEXT_AT_ONCE) text += sized[to++].size;
    const batch = sized.slice(from, to).map(({ id }) => id);
    const rows = new Map((await read(batch)).map((row) => [row.id, row]));
    for (const id of batch) {
      const row = rows.get(id);
      if (row) yield row;
    }
    from = to;
  }
}
