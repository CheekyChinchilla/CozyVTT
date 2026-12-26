/**
 * How a DATABASE_URL written for Prisma reaches the pg driver.
 *
 * The live checks require PostgreSQL at DATABASE_URL.
 */

import { CONNECT_TIMEOUT_MS, createPrismaClient, databaseConnectionSettings, prismaErrorLevel } from '../prismaClient';

const BASE = 'postgresql://u:p@db.example:5432/cozy';

describe('databaseConnectionSettings', () => {
  it('passes an address with no Prisma parameters to pg as written, for the public schema', () => {
    const { pool, schema } = databaseConnectionSettings(`${BASE}?sslmode=require`);
    expect(pool.connectionString).toBe(`${BASE}?sslmode=require`);
    expect(schema).toBe('public');
    expect(pool.options).toBe('-c search_path="public"');
    expect(pool.max).toBeUndefined();
    expect(pool.connectionTimeoutMillis).toBe(CONNECT_TIMEOUT_MS);
    expect(CONNECT_TIMEOUT_MS).toBe(5000);
  });

  it('turns ?schema= into the queries\' schema and the connection\'s search_path, and drops it from the address', () => {
    const { pool, schema } = databaseConnectionSettings(`${BASE}?schema=first_admin_race_test&sslmode=require`);
    expect(schema).toBe('first_admin_race_test');
    expect(pool.options).toBe('-c search_path="first_admin_race_test"');
    expect(pool.connectionString).toBe(`${BASE}?sslmode=require`);
  });

  it('turns ?connection_limit= into the pool size, and drops the parameters only Prisma read', () => {
    const { pool } = databaseConnectionSettings(`${BASE}?connection_limit=5&pool_timeout=10&pgbouncer=true`);
    expect(pool.max).toBe(5);
    expect(pool.connectionString).toBe(BASE);
  });

  it.each([BASE, `${BASE}?connection_limit=5`, 'not an address'])('has the system ask after a silent database, and limits no query, for %s', (url) => {
    const { pool } = databaseConnectionSettings(url);
    expect(pool).toMatchObject({ keepAlive: true, keepAliveInitialDelayMillis: 30_000 });
    expect(pool.query_timeout).toBeUndefined();
    expect(pool.statement_timeout).toBeUndefined();
  });

  it('leaves the pool size to pg when the limit is not a positive whole number', () => {
    expect(databaseConnectionSettings(`${BASE}?connection_limit=0`).pool.max).toBeUndefined();
    expect(databaseConnectionSettings(`${BASE}?connection_limit=lots`).pool.max).toBeUndefined();
  });

  it('quotes a schema name for the search_path', () => {
    expect(databaseConnectionSettings(`${BASE}?schema=odd%22name`).pool.options).toBe('-c search_path="odd""name"');
    expect(databaseConnectionSettings(`${BASE}?schema=two%20words`).pool.options).toBe('-c search_path="two\\ words"');
  });
});

describe('createPrismaClient', () => {
  it('makes a client for an empty address, which refuses on its first query', async () => {
    const client = createPrismaClient('');
    await expect(client.$queryRaw`SELECT 1`).rejects.toThrow('DATABASE_URL is not set');
    await client.$disconnect();
  });

  it('gives the connection the search_path ?schema= names', async () => {
    const base = process.env.DATABASE_URL;
    if (!base) throw new Error('This test needs DATABASE_URL');
    const address = new URL(base);
    address.searchParams.set('schema', 'factory_search_path_test');
    const client = createPrismaClient(address.toString());
    try {
      const rows = await client.$queryRaw<{ search_path: string }[]>`SHOW search_path`;
      expect(rows[0].search_path).toBe('"factory_search_path_test"');
    } finally {
      await client.$disconnect();
    }
  });
});

// A transaction PostgreSQL refuses for overlapping another is run again
// (utils/serializable.ts), so Prisma's report of each refusal is not an error.
// So is a change that waited its moment for a row (services/changeThatWaits.ts).
describe('prismaErrorLevel', () => {
  it.each([
    ['a refusal of a raw statement', 'Invalid `prisma.$executeRaw()` invocation:\n\n\nRaw query failed. Code: `40001`. Message: `could not serialize access due to read/write dependencies among transactions`'],
    ['a deadlock in a raw statement', 'Raw query failed. Code: `40P01`. Message: `deadlock detected`'],
    ['a refusal of a query Prisma built (P2034)', 'Invalid `tx.user.update()` invocation in\n/app/src/routes/users.ts:94:26\n\nTransaction failed due to a write conflict or a deadlock. Please retry your transaction'],
    ['a raw statement that waited its moment for a lock', 'Raw query failed. Code: `55P03`. Message: `canceling statement due to lock timeout`'],
    ['a query Prisma built that did', 'Invalid `tx.asset.updateMany()` invocation in\n/app/src/routes/assets.ts:94:26\n\nDatabase error. Code: `55P03`. Message: `canceling statement due to lock timeout`'],
  ])('reads %s as debug', (_label, message) => {
    expect(prismaErrorLevel(message)).toBe('debug');
  });

  it.each([
    ['a unique constraint', 'Invalid `prisma.user.create()` invocation:\n\nUnique constraint failed on the fields: (`email`)'],
    ['a lost connection', "Can't reach database server at `database:5432`"],
    ['another raw query failure', 'Raw query failed. Code: `42P01`. Message: `relation "Nope" does not exist`'],
  ])('reads %s as an error', (_label, message) => {
    expect(prismaErrorLevel(message)).toBe('error');
  });
});
