// ============================================
// Reading many rows of a large column, a few at a time
// ============================================

import { Prisma } from '@prisma/client';
import { prisma } from '../config/database';
import { inPlaceToRead } from './longWork';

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

/** The rows of `table` that `ids` name, in that order, each with the size of all of it as text. */
export const wholeRowsSized = (table: Prisma.Sql, ids: readonly string[]): Promise<SizedRow[]> => prisma.$queryRaw<SizedRow[]>`
  SELECT t.id, octet_length(t::text) AS size
  FROM unnest(${ids}::text[]) WITH ORDINALITY AS asked(id, place) JOIN ${table} AS t ON t.id = asked.id
  ORDER BY asked.place`;

/** The ids of `sized`, in their order, so many together as their sizes allow. */
function* batchesAsSizesAllow(sized: readonly SizedRow[]): Generator<string[]> {
  let from = 0;
  while (from < sized.length) {
    let to = from + 1;
    let text = sized[from].size;
    while (to < sized.length && text + sized[to].size <= TEXT_AT_ONCE) text += sized[to++].size;
    yield sized.slice(from, to).map(({ id }) => id);
    from = to;
  }
}

/** What `read` gives for a batch, in the order of the batch, without those deleted since. */
async function inOrder<Row extends { id: string }>(batch: string[], read: (batch: string[]) => Promise<Row[]>): Promise<Row[]> {
  const rows = new Map((await read(batch)).map((row) => [row.id, row]));
  return batch.flatMap((id) => rows.get(id) ?? []);
}

/** The rows `read` gives for `sized`, in the order of those, so many at a time as their sizes allow. One deleted since is left out. */
export async function* asSizesAllow<Row extends { id: string }>(sized: readonly SizedRow[], read: (batch: string[]) => Promise<Row[]>): AsyncGenerator<Row> {
  for (const batch of batchesAsSizesAllow(sized)) yield* await inOrder(batch, read);
}

/**
 * The same rows as the pieces of a list (answerWithList). Each batch is read
 * and made text in one of the places for large rows, asked for by `owner` and
 * waited for `waitMs()`, and nothing but its text is kept while the reader takes it.
 */
export async function* asTextAsSizesAllow<Row extends { id: string }>(
  owner: string, sized: readonly SizedRow[], read: (batch: string[]) => Promise<Row[]>, waitMs?: () => number,
): AsyncGenerator<string> {
  for (const batch of batchesAsSizesAllow(sized)) {
    yield await inPlaceToRead(owner, async () => (await inOrder(batch, read)).map((row) => JSON.stringify(row)).join(','), waitMs?.());
  }
}

/**
 * How many sheets of a game system are asked their size at a time. The database
 * writes each out as text for it, eight milliseconds for one of the largest, so
 * a change that is out of time stops within a second (services/walkPace.ts).
 */
const SHEETS_SIZED_AT_ONCE = 100;

const SHEET_TABLES = { Character: Prisma.sql`"Character"`, CharacterTemplate: Prisma.sql`"CharacterTemplate"` };

/**
 * Every sheet of `table` on `system` by id, as `read` gives it, for a change
 * that goes over them all in its transaction. Each is locked before it is
 * read where `isLocked`, and they are read together only as their sizes allow.
 *
 * Their ids are read first, and the sizes of some at a time as their turn
 * comes, so one that has grown meanwhile counts for what it is by then. One
 * deleted or taken off the system meanwhile is left out. None is put on it
 * meanwhile: whoever changes a system has its row, which a new sheet on it
 * waits for, and a preview reads the database as of its start.
 *
 * A removal asked for without `convert` only counts them (countRemoval), with
 * no sheet locked and each query reading the database as it is by then. There
 * one that grows between its sizing and its read is read together with others,
 * a hundred of them at most.
 */
export async function* sheetsOnSystem<Row extends { id: string }>(
  db: Prisma.TransactionClient, table: keyof typeof SHEET_TABLES, system: string, isLocked: boolean, read: (batch: string[]) => Promise<Row[]>,
): AsyncGenerator<Row> {
  const onSystem = await db.$queryRaw<{ id: string }[]>`SELECT id FROM ${SHEET_TABLES[table]} WHERE "gameSystem" = ${system} ORDER BY id`;
  for (let i = 0; i < onSystem.length; i += SHEETS_SIZED_AT_ONCE) {
    const ids = onSystem.slice(i, i + SHEETS_SIZED_AT_ONCE).map(({ id }) => id);
    // By their ids: asked for the first so many after the last, the database may size all that are left to find them.
    const sized = await db.$queryRaw<SizedRow[]>`
      SELECT id, ${sizeOf(Prisma.sql`"data"`)} AS size FROM ${SHEET_TABLES[table]}
      WHERE id = ANY(${ids}::text[]) AND "gameSystem" = ${system}
      ORDER BY id ${isLocked ? Prisma.sql`FOR UPDATE` : Prisma.empty}`;
    yield* asSizesAllow(sized, read);
  }
}
