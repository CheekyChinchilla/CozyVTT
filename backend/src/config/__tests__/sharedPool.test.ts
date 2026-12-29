/**
 * How the connections to the database are shared out between people.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { NoConnectionInTime, noConnectionInTime } from '../../utils/errors';
import { asWorkOf, connectionsAsked, type ConnectionsAsked } from '../../utils/whoseWork';
import { createPrismaClient, databaseConnectionSettings } from '../prismaClient';
import { connectionShares, onlyReads, SharedPool } from '../sharedPool';

const settings = databaseConnectionSettings(process.env.DATABASE_URL ?? '').pool;
const WAIT_MS = 150;
let pool: SharedPool;

beforeEach(() => { pool = new SharedPool({ ...settings, max: 4 }, WAIT_MS); });
afterEach(() => pool.end());

/** A connection taken as `person`'s work, or nobody's. */
const take = (person?: string) => (person === undefined ? pool.connect() : asWorkOf(person, () => pool.connect()));

it.each([
  [10, { ofOwner: 5, inAll: 8 }, { ofOwner: 3, inAll: 6, forOthers: 2 }],
  [5, { ofOwner: 3, inAll: 4 }, { ofOwner: 2, inAll: 3, forOthers: 1 }],
  [4, { ofOwner: 2, inAll: 3 }, { ofOwner: 2, inAll: 2, forOthers: 0 }],
  [3, { ofOwner: 2, inAll: 2 }, { ofOwner: 2, inAll: 2, forOthers: 0 }],
  [2, { ofOwner: 1, inAll: 1 }, { ofOwner: 1, inAll: 1, forOthers: 0 }],
  [1, { ofOwner: 1, inAll: 1 }, { ofOwner: 1, inAll: 1, forOthers: 0 }],
])('shares %i connections out', (max, all, changes) => { expect(connectionShares(max)).toEqual({ all, changes }); });

it('leaves some of the connections that people have to reading, and the rest to what is nobody\'s', async () => {
  // A connection asked for by itself is a transaction's, which may change something.
  const taken = [await take('one'), await take('one')];
  await expect(take('one')).rejects.toThrow(/timeout exceeded/);
  await expect(take('two')).rejects.toThrow(/timeout exceeded/);
  await expect(asWorkOf('two', () => pool.query('UPDATE "User" SET bio = bio WHERE false'))).rejects.toThrow(/timeout exceeded/);
  expect((await asWorkOf('two', () => pool.query('SELECT 1 AS is_read'))).rows).toEqual([{ is_read: 1 }]);
  taken.push(await take());
  for (const client of taken) client.release();
});

it.each<[sql: string, reads: boolean]>([
  ['SELECT "public"."User"."id" FROM "public"."User" WHERE "public"."User"."email" = $1 LIMIT $2 OFFSET $3', true],
  ['\n  select count(*) from "Map" where name = \'for update\'', false],
  ['SELECT id FROM "Campaign" WHERE id = $1 FOR UPDATE', false],
  ['SELECT id FROM "Map" WHERE id = $1\n  FOR NO KEY UPDATE', false],
  ['SELECT id FROM "ApiKey" FOR SHARE SKIP LOCKED', false],
  ['SELECT id FROM "Campaign" FOR KEY SHARE', false],
  ['SELECT pg_advisory_xact_lock($1)', false],
  ['WITH gone AS (DELETE FROM "Message" RETURNING id) SELECT count(*) FROM gone', false],
  ['UPDATE "User" SET bio = $1', false],
  ['INSERT INTO "Message" SELECT * FROM "Old"', false],
  ['BEGIN', false],
  ['', false],
])('takes %j for one that only reads: %s', (sql, reads) => { expect(onlyReads(sql)).toBe(reads); });

it('reads a row and what belongs to it with nothing that changes', async () => {
  const five = new URL(process.env.DATABASE_URL ?? '');
  five.searchParams.set('connection_limit', '5');
  const [client, took] = [createPrismaClient(five.toString()), jest.spyOn(SharedPool.prototype, 'connect')];
  try {
    const wholes = () => Promise.all([
      client.campaign.findMany({ take: 1, include: { owner: true, memberships: { include: { user: true } }, _count: { select: { maps: true } } } }),
      client.campaign.findUnique({ where: { id: 'none' }, include: { memberships: true, maps: true } }),
      client.message.groupBy({ by: ['campaignId'], _count: true, orderBy: { campaignId: 'asc' }, take: 1 }),
      client.user.count(),
    ]);
    // One person's changes have two of five at most, both in use for as long as this lasts.
    await asWorkOf('one', () => client.$transaction(async () => {
      await asWorkOf('one', () => client.$transaction(async () => { expect(await wholes()).toHaveLength(4); }));
    }));
    expect(took).toHaveBeenCalled();
  } finally {
    took.mockRestore();
    await client.$disconnect();
  }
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

/** What became of the connections that `work` asked for as somebody's, or nobody's yet. */
async function became(work: () => Promise<unknown>, person?: string): Promise<Pick<ConnectionsAsked, 'wereShort' | 'mayHaveChanged'> & { error: unknown }> {
  return asWorkOf(person, async () => {
    const error: unknown = await work().then(() => undefined, (reason: unknown) => reason);
    const asked = connectionsAsked();
    return { error, wereShort: asked?.wereShort ?? false, mayHaveChanged: asked?.mayHaveChanged ?? false };
  });
}

it.each([['somebody\'s', 'one'], ['nobody\'s', undefined]])('keeps with %s work what became of the connections it asked for', async (_whose, person) => {
  const reads = () => pool.query('SELECT 1');
  expect(await became(reads, person)).toEqual({ error: undefined, wereShort: false, mayHaveChanged: false });
  expect(await became(() => pool.query('SELECT 1 FOR UPDATE'), person)).toMatchObject({ wereShort: false, mayHaveChanged: true });
  // All four, by what the server does by itself.
  const taken = await Promise.all([take(), take(), take(), take()]);
  try {
    pool.options.connectionTimeoutMillis = WAIT_MS;
    const none = await became(reads, person);
    expect(none).toEqual({ error: expect.any(NoConnectionInTime) as unknown, wereShort: true, mayHaveChanged: false });
    expect(String(none.error)).toMatch(/timeout exceeded/);
  } finally {
    for (const client of taken) client.release();
  }
});

it('is told apart from a database that is not there, and through the database client too', async () => {
  const nowhere = new SharedPool({ connectionString: 'postgresql://nobody:none@127.0.0.1:1/none', max: 2 }, WAIT_MS);
  expect(await became(() => nowhere.connect(), 'one')).toMatchObject({ wereShort: false, mayHaveChanged: false });
  await nowhere.end();

  const one = new URL(process.env.DATABASE_URL ?? '');
  one.searchParams.set('connection_limit', '1');
  const client = createPrismaClient(one.toString());
  try {
    await client.$transaction(async () => {
      const { error, ...asked } = await became(() => client.$transaction(async () => undefined, { maxWait: 1_600 }), 'one');
      expect(noConnectionInTime(error)).toBe(true);
      expect(asked).toEqual({ wereShort: true, mayHaveChanged: false });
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
