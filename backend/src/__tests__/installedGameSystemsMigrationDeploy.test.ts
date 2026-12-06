/**
 * The migration that makes the game systems rows of a table is undone as a
 * whole when it fails, as `prisma migrate deploy` runs it on a self-hoster's
 * instance.
 *
 * Prisma runs the migrations itself here, into a schema of their own: 1.7.0's,
 * then, on a database holding rows, this one, from a copy of the migrations
 * folder. Another program's view on a game system column stops it at its
 * fourth step, after it has made its table; another program's column of the
 * old type stops it at its last. Each time it must fail with the database's
 * own message and its name, and leave every table, column, index, type and
 * row as 1.7.0 had them. With the cause removed and the failure marked rolled
 * back, it runs from its beginning and finishes; a database that recorded an
 * earlier copy of the file has nothing left to apply. Running the file through
 * a client of our own would not show this: PostgreSQL treats a script sent in
 * one message as one transaction, which Prisma does not do for every file.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Client } from 'pg';

jest.setTimeout(240_000);

const BACKEND = path.resolve(__dirname, '../..');
const MIGRATIONS = path.join(BACKEND, 'prisma', 'migrations');
const ALL = fs.readdirSync(MIGRATIONS, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
const MIGRATION = ALL.find((name) => name.endsWith('_add_installed_game_systems')) ?? '';
const SCHEMA = 'installed_game_systems_deploy_test';

type Run = { status: number | null; output: string };

let client: Client;
let folder: string;

/** Copies a migration into the folder Prisma reads. */
function copy(name: string): void {
  fs.cpSync(path.join(MIGRATIONS, name), path.join(folder, 'migrations', name), { recursive: true });
}

/** Runs the Prisma command-line tool against the test's schema and the copied migrations. */
function prisma(...args: string[]): Run {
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

/** Runs SQL with unqualified names inside the test's schema. */
async function rows<T extends Record<string, unknown>>(sql: string, values?: unknown[]): Promise<T[]> {
  await client.query(`SET search_path TO "${SCHEMA}"`);
  try {
    return (await (values ? client.query<T>(sql, values) : client.query<T>(sql))).rows;
  } finally {
    await client.query('RESET search_path');
  }
}

/**
 * The whole schema apart from Prisma's record: every column with its type,
 * default and whether it may be null, every index, constraint and view, each
 * enum type with its labels, and every row of every table.
 */
async function everything(): Promise<Record<string, unknown>> {
  const list = async (sql: string) => (await rows<{ line: string }>(sql)).map((r) => r.line).sort();
  const tables = await list(
    `SELECT table_name AS line FROM information_schema.tables
     WHERE table_schema = '${SCHEMA}' AND table_type = 'BASE TABLE' AND table_name <> '_prisma_migrations'`
  );
  const held: Record<string, string[]> = {};
  for (const table of tables) held[table] = (await rows<{ row: string }>(`SELECT to_jsonb(t)::text AS row FROM "${table}" t`)).map((r) => r.row).sort();
  return {
    columns: await list(
      `SELECT format('%s.%s %s null=%s default=%s', table_name, column_name, udt_name, is_nullable, coalesce(column_default, '')) AS line
       FROM information_schema.columns WHERE table_schema = '${SCHEMA}' AND table_name <> '_prisma_migrations'`
    ),
    indexes: await list(`SELECT indexdef AS line FROM pg_indexes WHERE schemaname = '${SCHEMA}' AND tablename <> '_prisma_migrations'`),
    constraints: await list(
      `SELECT format('%s %s %s', c.conrelid::regclass, c.conname, pg_get_constraintdef(c.oid)) AS line
       FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace
       WHERE n.nspname = '${SCHEMA}' AND c.conrelid::regclass::text NOT LIKE '%_prisma_migrations'`
    ),
    views: await list(`SELECT viewname || ': ' || definition AS line FROM pg_views WHERE schemaname = '${SCHEMA}'`),
    enums: await list(
      `SELECT format('%s: %s', t.typname, string_agg(e.enumlabel, ', ' ORDER BY e.enumsortorder)) AS line
       FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid JOIN pg_namespace n ON n.oid = t.typnamespace
       WHERE n.nspname = '${SCHEMA}' GROUP BY t.typname`
    ),
    rows: held,
  };
}

/** Prisma's record of this migration: each attempt, with whether it finished or was rolled back. */
async function recorded(): Promise<Array<{ finished: boolean; rolledBack: boolean }>> {
  return rows(
    `SELECT finished_at IS NOT NULL AS finished, rolled_back_at IS NOT NULL AS "rolledBack"
     FROM "_prisma_migrations" WHERE migration_name = $1 ORDER BY started_at`,
    [MIGRATION]
  );
}

/** Rows a 1.7.0 database could hold in the tables the migration changes. */
async function fill(): Promise<void> {
  await rows(`INSERT INTO "User" (id, email, "passwordHash", "displayName", "updatedAt") VALUES
    ('u1', 'u1@test.invalid', 'x', 'Tester', NOW()), ('u2', 'u2@test.invalid', 'x', 'Player', NOW())`);
  for (const [key, system] of [['fifth', 'FIFTH_EDITION'], ['fantasy', 'FANTASY_D20'], ['horror', 'HORROR_D100'], ['none', null]]) {
    await rows(`INSERT INTO "Campaign" (id, name, "ownerId", "vibeSettings", "gameSystem", "updatedAt") VALUES ($1, $1, 'u1', '{}', $2, NOW())`, [`campaign-${key}`, system]);
    await rows(`INSERT INTO "Character" (id, "userId", name, data, "gameSystem", "updatedAt") VALUES ($1, 'u2', $1, '{"level": 3}', $2, NOW())`, [`character-${key}`, system]);
    await rows(`INSERT INTO "CharacterTemplate" (id, name, data, "gameSystem", "updatedAt") VALUES ($1, $1, '{}', $2, NOW())`, [`template-${key}`, system]);
    await rows(`INSERT INTO "CreatureTemplate" (id, name, "statBlock", "gameSystem", "updatedAt") VALUES ($1, $1, '{"hp": 11}', $2, NOW())`, [`creature-${key}`, system]);
  }
  await rows(`INSERT INTO "Message" (id, "campaignId", "userId", type, content) VALUES ('message-1', 'campaign-fifth', 'u2', 'PLAYER', 'Hello')`);
  await rows(`INSERT INTO "DiceRoll" (id, "campaignId", "userId", expression, result, breakdown) VALUES ('roll-1', 'campaign-horror', 'u2', '1d100', 43, '{"rolls": [43]}')`);
  await rows(`INSERT INTO "SystemSettings" (id, "instanceName", timezone, "updatedAt") VALUES ('settings', 'The Mill', 'Europe/Lisbon', NOW())`);
  await rows(`INSERT INTO "SystemLog" (id, level, message) VALUES ('log-1', 'INFO', 'An earlier line')`);
}

beforeAll(async () => {
  if (!process.env.DATABASE_URL) throw new Error('This test needs DATABASE_URL');
  if (!MIGRATION) throw new Error('No migration adds the installed game systems');
  client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  await client.query(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
  await client.query(`CREATE SCHEMA "${SCHEMA}"`);

  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'installed-game-systems-migration-'));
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
  for (const name of ALL.slice(0, ALL.indexOf(MIGRATION))) copy(name);
  const before = prisma('migrate', 'deploy');
  if (before.status !== 0) throw new Error(`1.7.0's migrations did not apply:\n${before.output}`);
  await fill();
  copy(MIGRATION);
});

afterAll(async () => {
  await client.query(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
  await client.end();
  if (folder) fs.rmSync(folder, { recursive: true, force: true });
});

describe('the installed game systems migration, run by Prisma', () => {
  describe('where another program\'s view uses a game system column, stopping its fourth step', () => {
    let before: Record<string, unknown>;
    let run: Run;

    beforeAll(async () => {
      await rows(`CREATE VIEW campaign_systems_report AS SELECT id, "gameSystem" FROM "Campaign"`);
      before = await everything();
      run = prisma('migrate', 'deploy');
    });

    it('fails, naming itself and the database\'s message', () => {
      expect(run.status).not.toBe(0);
      expect(run.output).toContain(`Migration name: ${MIGRATION}`);
      expect(run.output).toContain('cannot alter type of a column used by a view or rule');
    });

    it('leaves every table, column, index, type and row as 1.7.0 had them, its own table included', async () => {
      expect(await everything()).toEqual(before);
      expect(await rows(`SELECT to_regclass('"InstalledGameSystem"') IS NULL AS absent, to_regtype('"GameSystem"') IS NOT NULL AS "typeKept"`))
        .toEqual([{ absent: true, typeKept: true }]);
      expect(await recorded()).toEqual([{ finished: false, rolledBack: false }]);
    });
  });

  describe('then, with the view gone, the failure marked rolled back, and another program\'s column of the old type stopping its last step', () => {
    let before: Record<string, unknown>;
    let resolve: Run;
    let run: Run;

    beforeAll(async () => {
      await rows('DROP VIEW campaign_systems_report');
      await rows(`CREATE TABLE "OtherProgram" (id TEXT PRIMARY KEY, system "GameSystem")`);
      await rows(`INSERT INTO "OtherProgram" VALUES ('other-1', 'HORROR_D100')`);
      before = await everything();
      resolve = prisma('migrate', 'resolve', '--rolled-back', MIGRATION);
      run = prisma('migrate', 'deploy');
    });

    it('fails, naming itself and the database\'s message', () => {
      expect(resolve).toMatchObject({ status: 0 });
      expect(run.status).not.toBe(0);
      expect(run.output).toContain(`Migration name: ${MIGRATION}`);
      expect(run.output).toContain('cannot drop type "GameSystem" because other objects depend on it');
    });

    it('leaves every table, column, index, type and row as 1.7.0 had them, the timezone setting and the log included', async () => {
      expect(await everything()).toEqual(before);
      expect(await rows(`SELECT timezone FROM "SystemSettings"`)).toEqual([{ timezone: 'Europe/Lisbon' }]);
      expect(await rows(`SELECT id FROM "SystemLog"`)).toEqual([{ id: 'log-1' }]);
      expect(await recorded()).toEqual([{ finished: false, rolledBack: true }, { finished: false, rolledBack: false }]);
    });
  });

  describe('then, with that column gone and the failure marked rolled back', () => {
    let resolve: Run;
    let run: Run;

    beforeAll(async () => {
      await rows('DROP TABLE "OtherProgram"');
      resolve = prisma('migrate', 'resolve', '--rolled-back', MIGRATION);
      run = prisma('migrate', 'deploy');
    });

    it('runs from its beginning and finishes', async () => {
      expect(resolve).toMatchObject({ status: 0 });
      expect(run).toMatchObject({ status: 0 });
      expect(run.output).toContain(`Applying migration \`${MIGRATION}\``);
      expect((await recorded()).filter((row) => row.finished)).toHaveLength(1);
    });

    it('makes the table, the four columns text that refer to it, and drops the type and the timezone setting', async () => {
      expect((await rows<{ id: string }>(`SELECT id FROM "InstalledGameSystem" ORDER BY id`)).map((row) => row.id))
        .toEqual(['FANTASY_D20', 'FIFTH_EDITION', 'HORROR_D100']);
      expect(await rows(`SELECT DISTINCT udt_name FROM information_schema.columns WHERE table_schema = '${SCHEMA}' AND column_name = 'gameSystem'`))
        .toEqual([{ udt_name: 'text' }]);
      expect(await rows(`SELECT "gameSystem" FROM "Character" WHERE id = 'character-horror'`)).toEqual([{ gameSystem: 'HORROR_D100' }]);
      expect(await rows(`SELECT to_regtype('"GameSystem"') IS NULL AS gone`)).toEqual([{ gone: true }]);
      expect(await rows(`SELECT context FROM "SystemLog" WHERE id <> 'log-1'`)).toEqual([{ context: { timezone: 'Europe/Lisbon' } }]);
    });
  });

  // `migrate deploy` goes by each migration's name, so a database that ran
  // an earlier copy of this file (a development or test database) is left
  // as it is.
  it('has nothing to apply on a database that recorded an earlier copy of the file', async () => {
    await rows(`UPDATE "_prisma_migrations" SET checksum = repeat('0', 64) WHERE migration_name = $1 AND finished_at IS NOT NULL`, [MIGRATION]);
    const held = await everything();
    const run = prisma('migrate', 'deploy');
    expect(run).toMatchObject({ status: 0 });
    expect(run.output).toContain('No pending migrations to apply.');
    expect(await everything()).toEqual(held);
  });
});
