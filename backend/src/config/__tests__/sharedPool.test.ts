/**
 * How the connections to the database are shared out between people.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { asWorkOf } from '../../utils/whoseWork';
import { createPrismaClient, databaseConnectionSettings } from '../prismaClient';
import { connectionShares, SharedPool } from '../sharedPool';

const settings = databaseConnectionSettings(process.env.DATABASE_URL ?? '').pool;
const WAIT_MS = 150;
let pool: SharedPool;

beforeEach(() => { pool = new SharedPool({ ...settings, max: 4 }, WAIT_MS); });
afterEach(() => pool.end());

/** A connection taken as `person`'s work, or nobody's. */
const take = (person?: string) => (person === undefined ? pool.connect() : asWorkOf(person, () => pool.connect()));

it.each([[10, 5, 8], [5, 3, 4], [4, 2, 3], [3, 2, 2], [2, 1, 1], [1, 1, 1]])(
  'of %i connections, gives one person %i and all people %i',
  (max, ofOwner, inAll) => { expect(connectionShares(max)).toEqual({ ofOwner, inAll }); },
);

it('gives one person half of the connections, everybody together all but one, and what is nobody\'s the rest', async () => {
  const taken = [await take('one'), await take('one')];
  await expect(take('one')).rejects.toThrow(/timeout exceeded/);
  taken.push(await take('two'));
  await expect(take('two')).rejects.toThrow(/timeout exceeded/);
  taken.push(await take());
  for (const client of taken) client.release();
});

it('gives a connection back to its person\'s next, which waited for it', async () => {
  const [first, second] = [await take('one'), await take('one')];
  const next = take('one');
  first.release();
  const third = await next;
  third.release();
  second.release();
  const both = [await take('one'), await take('one')];
  for (const client of both) client.release();
});

it('counts a query of the pool itself until it is answered, and one that fails', async () => {
  const slow = asWorkOf('one', () => [pool.query('SELECT pg_sleep(0.5)'), pool.query('SELECT pg_sleep(0.5)')]);
  await expect(asWorkOf('one', () => pool.query('SELECT 1'))).rejects.toThrow(/timeout exceeded/);
  await Promise.all(slow);
  for (let i = 0; i < 4; i += 1) await expect(asWorkOf('one', () => pool.query('SELECT nothing_of_the_kind'))).rejects.toThrow(/nothing_of_the_kind/);
  expect((await asWorkOf('one', () => pool.query('SELECT 1 AS is_well'))).rows).toEqual([{ is_well: 1 }]);
});

it('gives back the place of a connection that could not be made', async () => {
  const nowhere = new SharedPool({ connectionString: 'postgresql://nobody:none@127.0.0.1:1/none', max: 2 }, WAIT_MS);
  // One place for a person: a place kept by a failure would make the next wait and fail for that.
  for (let i = 0; i < 3; i += 1) await expect(asWorkOf('one', () => nowhere.connect())).rejects.toThrow(/ECONNREFUSED/);
  await nowhere.end();
});

it('lets a client that has disconnected be used again', async () => {
  const client = createPrismaClient();
  const asks = () => asWorkOf('one', () => client.$queryRaw`SELECT 1 AS "isWell"`);
  expect(await asks()).toEqual([{ isWell: 1 }]);
  await client.$disconnect();
  expect(await asks()).toEqual([{ isWell: 1 }]);
  await client.$disconnect();
});
