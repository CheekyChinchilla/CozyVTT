/**
 * An import writes long lists in batches.
 *
 * The creatures and token templates of an archive were each written in one
 * statement, so a list as long as its 10 MB file allows (some 65,000 minimal
 * creatures) took the heap to about a gigabyte and stopped the server. They
 * are written 25 rows at a time, and fewer where they are large.
 */

jest.mock('../../config/database', () => ({ prisma: {} }));

import { inBatches, WRITE_BATCH } from '../campaignImporter';
import { bytesHeld } from '../../utils/bytesHeld';

it('writes 25 rows at a time, then the rest, and counts what it wrote', async () => {
  const written: number[] = [];
  const items = Array.from({ length: 61 }, (_, i) => i);
  const count = await inBatches(items, (n) => (n % 10 === 9 ? null : { n }), async (rows) => { written.push(rows.length); });
  // Every tenth item is left out by its preparation.
  expect(count).toBe(61 - 6);
  expect(written).toEqual([25, 25, 5]);
});

it('writes nothing for an empty list', async () => {
  const write = jest.fn();
  expect(await inBatches([], () => ({}), write)).toBe(0);
  expect(write).not.toHaveBeenCalled();
});

it('writes fewer at a time where they are large, and one that is too large by itself', async () => {
  const written: string[][] = [];
  const long = 'x'.repeat(100_000);
  const longest = 'x'.repeat(WRITE_BATCH.bytes);
  const items = [...Array.from({ length: 12 }, () => long), longest, 'y'];
  expect(await inBatches(items, (text) => text, async (rows) => { written.push(rows); })).toBe(14);
  expect(written.map((rows) => rows.length)).toEqual([4, 4, 4, 1, 1]);
  for (const rows of written) if (rows.length > 1) expect(bytesHeld(rows)).toBeLessThan(WRITE_BATCH.bytes + 1_000);
});

it('gives each its place in the list, and takes each out of it', async () => {
  const items = Array.from({ length: 1001 }, (_, n) => ({ n }));
  const places: number[] = [];
  await inBatches(items, ({ n }, index) => (n === 3 ? null : { n, index }), async (rows) => { places.push(...rows.map(({ n, index }) => n - index)); });
  expect(places).toEqual(Array.from({ length: 1000 }, () => 0));
  expect(items).toEqual([]);
});
