/**
 * How the connections to the database are shared out between people.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { noConnectionInTime } from '../../utils/errors';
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

it.each([
  [10, { ofOwner: 5, inAll: 8 }],
  [5, { ofOwner: 3, inAll: 4 }],
  [4, { ofOwner: 2, inAll: 3 }],
  [3, { ofOwner: 2, inAll: 2 }],
  [2, { ofOwner: 1, inAll: 1 }],
  [1, { ofOwner: 1, inAll: 1 }],
])('shares %i connections out', (max, shares) => { expect(connectionShares(max)).toEqual(shares); });

it('leaves some of the connections to others than one person, and the rest to what is nobody\'s', async () => {
  const taken = [await take('one'), await take('one')];
  await expect(take('one')).rejects.toThrow(/timeout exceeded/);
  taken.push(await take('two'));
  await expect(asWorkOf('two', () => pool.query('SELECT 1'))).rejects.toThrow(/timeout exceeded/);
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

it('is told apart from a database that is not there, and through the database client too', async () => {
  const failed = (work: () => Promise<unknown>) => asWorkOf('one', work).then(() => undefined, (reason: unknown) => noConnectionInTime(reason));
  const taken = [await take('one'), await take('one')];
  expect(await failed(() => pool.query('SELECT 1'))).toBe(true);
  for (const client of taken) client.release();
  const nowhere = new SharedPool({ connectionString: 'postgresql://nobody:none@127.0.0.1:1/none', max: 2 }, WAIT_MS);
  expect(await failed(() => nowhere.connect())).toBe(false);
  await nowhere.end();

  const one = new URL(process.env.DATABASE_URL ?? '');
  one.searchParams.set('connection_limit', '1');
  const client = createPrismaClient(one.toString());
  try {
    await client.$transaction(async () => {
      expect(await failed(() => client.$transaction(async () => undefined, { maxWait: 1_600 }))).toBe(true);
    }, { timeout: 10_000 });
  } finally {
    await client.$disconnect();
  }
});

it('lets a client that has disconnected be used again', async () => {
  const client = createPrismaClient();
  const asks = () => asWorkOf('one', () => client.$queryRaw`SELECT 1 AS "isWell"`);
  expect(await asks()).toEqual([{ isWell: 1 }]);
  await client.$disconnect();
  expect(await asks()).toEqual([{ isWell: 1 }]);
  await client.$disconnect();
});
