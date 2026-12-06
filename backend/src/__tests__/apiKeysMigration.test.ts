/**
 * The migration that adds personal API keys is undone as a whole when it
 * fails, as `prisma migrate deploy` runs it on a self-hoster's instance.
 *
 * Prisma runs the migrations itself here, into a schema of their own: those
 * before it, then, once another program has made a table named "ApiKey",
 * this one, from a copy of the migrations folder. The migration must fail
 * with the database's own message, leave neither of its two columns behind
 * and keep the migration before it, and then, once that table is moved into a
 * schema of its own and Prisma's record of the failure is marked rolled back,
 * run from its beginning and finish. (Renaming the table is not enough: its
 * primary key keeps the name `ApiKey_pkey`, which the migration gives its
 * own.) Running the file through a client of our own would not show this:
 * PostgreSQL treats a script sent in one message as one transaction, which
 * Prisma does not do for every file.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Client } from 'pg';

jest.setTimeout(180_000);

const BACKEND = path.resolve(__dirname, '../..');
const MIGRATIONS = path.join(BACKEND, 'prisma', 'migrations');
const ALL = fs.readdirSync(MIGRATIONS, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
const MIGRATION = ALL.find((name) => name.endsWith('_add_api_keys')) ?? '';
const BEFORE = ALL.find((name) => name.endsWith('_add_installed_game_systems')) ?? '';
const SCHEMA = 'api_keys_migration_test';
const ASIDE = 'api_keys_migration_test_aside';

let client: Client;
let folder: string;

/** Copies a migration into the folder Prisma reads. */
function copy(name: string): void {
  fs.cpSync(path.join(MIGRATIONS, name), path.join(folder, 'migrations', name), { recursive: true });
}

/** Runs the Prisma command-line tool against the test's schema and the copied migrations. */
function prisma(...args: string[]): { status: number | null; output: string } {
  const url = new URL(process.env.DATABASE_URL ?? '');
  url.searchParams.set('schema', SCHEMA);
  const run = spawnSync(process.execPath, [require.resolve('prisma/build/index.js'), ...args, '--config', path.join(folder, 'prisma.config.ts')], {
    cwd: BACKEND,
    // Without these Prisma may ask the network for a newer release.
    env: { ...process.env, DATABASE_URL: url.href, CHECKPOINT_DISABLE: '1', PRISMA_HIDE_UPDATE_MESSAGE: '1' },
    encoding: 'utf8',
  });
  return { status: run.status, output: `${run.stdout}${run.stderr}` };
}

async function rows<T extends Record<string, unknown>>(sql: string): Promise<T[]> {
  return (await client.query<T>(sql)).rows;
}

/** The two columns the migration adds, as `Table.column`, where they exist. */
async function addedColumns(): Promise<string[]> {
  const found = await rows<{ line: string }>(
    `SELECT table_name || '.' || column_name AS line FROM information_schema.columns
     WHERE table_schema = '${SCHEMA}' AND column_name = 'apiKeysEnabled' ORDER BY 1`
  );
  return found.map((row) => row.line);
}

/** Each migration Prisma has recorded, with whether it finished or was rolled back. */
async function recorded(): Promise<Array<{ name: string; finished: boolean; rolledBack: boolean }>> {
  return rows(
    `SELECT migration_name AS name, finished_at IS NOT NULL AS finished, rolled_back_at IS NOT NULL AS "rolledBack"
     FROM "${SCHEMA}"."_prisma_migrations" WHERE migration_name IN ('${BEFORE}', '${MIGRATION}') ORDER BY started_at`
  );
}

beforeAll(async () => {
  if (!process.env.DATABASE_URL) throw new Error('This test needs DATABASE_URL');
  if (!MIGRATION || !BEFORE) throw new Error('The two 1.8.0 migrations were not found');
  client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  for (const schema of [SCHEMA, ASIDE]) await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await client.query(`CREATE SCHEMA "${SCHEMA}"`);

  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'api-keys-migration-'));
  fs.mkdirSync(path.join(folder, 'migrations'));
  fs.copyFileSync(path.join(MIGRATIONS, 'migration_lock.toml'), path.join(folder, 'migrations', 'migration_lock.toml'));
  fs.writeFileSync(path.join(folder, 'prisma.config.ts'), [
    'export default {',
    `  schema: ${JSON.stringify(path.join(BACKEND, 'prisma', 'schema.prisma'))},`,
    `  migrations: { path: ${JSON.stringify(path.join(folder, 'migrations'))} },`,
    '  datasource: { url: process.env.DATABASE_URL },',
    '};',
    '',
  ].join('\n'));
  for (const name of ALL.slice(0, ALL.indexOf(BEFORE) + 1)) copy(name);
  const before = prisma('migrate', 'deploy');
  if (before.status !== 0) throw new Error(`The migrations before this one did not apply:\n${before.output}`);

  // A table of the same name, made by another program, holding a row.
  await client.query(`CREATE TABLE "${SCHEMA}"."ApiKey" ("id" TEXT PRIMARY KEY, "note" TEXT)`);
  await client.query(`INSERT INTO "${SCHEMA}"."ApiKey" VALUES ('other-1', 'Kept by another program')`);
  copy(MIGRATION);
});

afterAll(async () => {
  for (const schema of [SCHEMA, ASIDE]) await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await client.end();
  if (folder) fs.rmSync(folder, { recursive: true, force: true });
});

describe('the API keys migration, run by Prisma where a table named "ApiKey" is in its way', () => {
  let first: { status: number | null; output: string };

  beforeAll(() => {
    first = prisma('migrate', 'deploy');
  });

  it('fails, naming itself and the database\'s message', () => {
    expect(first.status).not.toBe(0);
    expect(first.output).toContain(`Migration name: ${MIGRATION}`);
    expect(first.output).toContain('Database error code: 42P07');
    expect(first.output).toContain('relation "ApiKey" already exists');
  });

  it('leaves neither of its two columns behind, and the other program\'s table as it was', async () => {
    expect(await addedColumns()).toEqual([]);
    expect(await rows(`SELECT * FROM "${SCHEMA}"."ApiKey"`)).toEqual([{ id: 'other-1', note: 'Kept by another program' }]);
  });

  it('keeps the migration before it', async () => {
    expect(await recorded()).toEqual([
      { name: BEFORE, finished: true, rolledBack: false },
      { name: MIGRATION, finished: false, rolledBack: false },
    ]);
    expect(await rows(`SELECT to_regclass('"${SCHEMA}"."InstalledGameSystem"') IS NOT NULL AS found`)).toEqual([{ found: true }]);
  });

  describe('then, with that table moved aside and the failure marked rolled back', () => {
    let resolve: { status: number | null; output: string };
    let again: { status: number | null; output: string };

    beforeAll(async () => {
      await client.query(`CREATE SCHEMA "${ASIDE}"`);
      await client.query(`ALTER TABLE "${SCHEMA}"."ApiKey" SET SCHEMA "${ASIDE}"`);
      resolve = prisma('migrate', 'resolve', '--rolled-back', MIGRATION);
      again = prisma('migrate', 'deploy');
    });

    it('runs from its beginning and finishes', async () => {
      expect(resolve).toMatchObject({ status: 0 });
      expect(again).toMatchObject({ status: 0 });
      expect(again.output).toContain(`Applying migration \`${MIGRATION}\``);
      expect((await recorded()).filter((row) => row.name === MIGRATION && row.finished)).toHaveLength(1);
    });

    it('adds both columns, false and never null, and the table with its indexes and key', async () => {
      expect(await addedColumns()).toEqual(['SystemSettings.apiKeysEnabled', 'User.apiKeysEnabled']);
      expect(await rows(
        `SELECT DISTINCT is_nullable, column_default FROM information_schema.columns
         WHERE table_schema = '${SCHEMA}' AND column_name = 'apiKeysEnabled'`
      )).toEqual([{ is_nullable: 'NO', column_default: 'false' }]);
      const indexes = await rows<{ indexname: string }>(`SELECT indexname FROM pg_indexes WHERE schemaname = '${SCHEMA}' AND tablename = 'ApiKey' ORDER BY 1`);
      expect(indexes.map((row) => row.indexname)).toEqual(['ApiKey_keyHash_key', 'ApiKey_pkey', 'ApiKey_userId_idx']);
      expect(await rows(
        `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'ApiKey_userId_fkey' AND connamespace = '${SCHEMA}'::regnamespace`
      )).toEqual([{ def: `FOREIGN KEY ("userId") REFERENCES ${SCHEMA}."User"(id) ON UPDATE CASCADE ON DELETE CASCADE` }]);
      expect(await rows(`SELECT note FROM "${ASIDE}"."ApiKey"`)).toEqual([{ note: 'Kept by another program' }]);
    });
  });
});
