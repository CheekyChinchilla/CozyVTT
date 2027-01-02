// ============================================
// Writing a long list to the database, a few rows at a time
// ============================================

import { bytesHeld } from './bytesHeld';

/**
 * The entries of a list, each taken out of it as it comes, so that what is
 * made of them takes the place of what they were made from. Held whole beside
 * it, the largest map of an archive would take twice its room.
 */
export function* takenFrom<Entry>(list: Entry[]): Generator<Entry> {
  const entries: Array<Entry | undefined> = list.splice(0);
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i] as Entry;
    entries[i] = undefined;
    yield entry;
  }
}

/**
 * The most rows written to the database in one statement, and the most they
 * may come to in memory, unless there is one: the database client copies them
 * several times over on their way, and keeps how it wrote each row of its last
 * 25 or so statements, 6 to 8 KB a row.
 */
export const WRITE_BATCH = { rows: 25, bytes: 1_000_000 };

/**
 * Prepare each item and write the rows in batches, returning how many were
 * written. Each item is taken out of `items` as it comes, so a list goes as
 * its rows are written.
 */
export async function inBatches<Item, Row>(
  items: Item[],
  prepare: (item: Item, index: number) => Row | null,
  write: (rows: Row[]) => Promise<unknown>
): Promise<number> {
  let written = 0;
  let index = 0;
  let batch: Row[] = [];
  let bytes = 0;
  const writeBatch = async (): Promise<void> => {
    const rows = batch;
    batch = [];
    bytes = 0;
    await write(rows);
    written += rows.length;
  };
  for (const item of takenFrom(items)) {
    const row = prepare(item, index);
    index += 1;
    if (row === null) continue;
    const more = bytesHeld(row);
    if (batch.length === WRITE_BATCH.rows || (batch.length > 0 && bytes + more > WRITE_BATCH.bytes)) await writeBatch();
    batch.push(row);
    bytes += more;
  }
  if (batch.length > 0) await writeBatch();
  return written;
}
