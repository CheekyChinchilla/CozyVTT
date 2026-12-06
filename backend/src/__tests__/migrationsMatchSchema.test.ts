/**
 * The migrations, run in order on an empty database, lay it out as
 * prisma/schema.prisma describes.
 *
 * A migration written by hand can leave out an index or a column the schema
 * has, and the local test database would not show it: `prisma db push` lays
 * that one out from the schema alone. Prisma compares the two here, in a
 * scratch database it fills from the migrations and this test drops.
 *
 * Requires PostgreSQL at DATABASE_URL, and a role that may create a database.
 */

import { spawnSync } from 'child_process';
import path from 'path';
import { Client } from 'pg';

jest.setTimeout(180_000);

const BACKEND = path.resolve(__dirname, '../..');

describe('the migrations and the schema', () => {
  const url = new URL(process.env.DATABASE_URL ?? 'postgresql://localhost/none');
  const scratch = `${url.pathname.slice(1)}_migrations_shadow`;
  let client: Client;

  beforeAll(async () => {
    if (!process.env.DATABASE_URL) throw new Error('This test needs DATABASE_URL');
    client = new Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    await client.query(`DROP DATABASE IF EXISTS "${scratch}"`);
    await client.query(`CREATE DATABASE "${scratch}"`);
  });

  afterAll(async () => {
    await client.query(`DROP DATABASE IF EXISTS "${scratch}"`);
    await client.end();
  });

  it('agree: Prisma finds no difference between them', () => {
    const shadow = new URL(url.href);
    shadow.pathname = `/${scratch}`;
    const run = spawnSync(
      process.execPath,
      [require.resolve('prisma/build/index.js'), 'migrate', 'diff', '--from-migrations', 'prisma/migrations', '--to-schema', 'prisma/schema.prisma', '--exit-code'],
      // Without these Prisma may ask the network for a newer release and print
      // a notice after its answer, which is no part of the comparison.
      {
        cwd: BACKEND,
        env: { ...process.env, SHADOW_DATABASE_URL: shadow.href, CHECKPOINT_DISABLE: '1', PRISMA_HIDE_UPDATE_MESSAGE: '1' },
        encoding: 'utf8',
      }
    );
    // 0: no difference. 2: a difference, printed. 1: the command failed.
    expect({ status: run.status, output: `${run.stdout}${run.stderr}`.replace(/^Loaded Prisma config.*\n/m, '').trim() })
      .toEqual({ status: 0, output: 'No difference detected.' });
  });
});
