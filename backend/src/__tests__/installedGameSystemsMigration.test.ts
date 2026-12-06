/**
 * The migration that makes the game systems rows of a table, and the script
 * that takes a database back.
 *
 * A database is built in a schema of its own as 1.7.0 left it, by every
 * migration before this one in order, and given rows holding each game
 * system and none in a campaign, a character, a character template and a
 * creature, with the rolls, messages and settings the migration's other
 * steps touch. The migration must keep every row and every value, add the
 * table with the three systems CozyVTT ships, make each of the four columns
 * text that refers to it, drop the GameSystem type, add and drop the indexes
 * it says, run again without changing anything, change nothing when it
 * fails, and stop before changing anything when a row names a system it does
 * not know. The reverse script must leave a database laid out as 1.7.0's,
 * holding the same rows, and refuse while a package is installed.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import fs from 'fs';
import path from 'path';
import { Client } from 'pg';
import { prisma as appPrisma } from '../config/database';
import { BUILT_IN_SYSTEM_IDS } from '../utils/rules/systemRules';

jest.setTimeout(120_000);

const PRISMA = path.resolve(__dirname, '../../prisma');
const MIGRATIONS = path.join(PRISMA, 'migrations');
const ALL = fs.readdirSync(MIGRATIONS, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
const MIGRATION = ALL.find((name) => name.endsWith('_add_installed_game_systems')) ?? '';
const REVERSE = path.join(PRISMA, 'reverse', 'add_installed_game_systems.sql');
const SCHEMA = 'installed_game_systems_migration_test';
const GUARD_SCHEMA = 'installed_game_systems_guard_test';

const sqlOf = (name: string) => fs.readFileSync(path.join(MIGRATIONS, name, 'migration.sql'), 'utf8');
const reverseSql = () => fs.readFileSync(REVERSE, 'utf8');

let client: Client;

/** Runs SQL with unqualified names inside one of the test's schemas. */
async function inSchema(sql: string, values?: unknown[], schema = SCHEMA): Promise<void> {
  await client.query(`SET search_path TO "${schema}"`);
  try {
    await (values ? client.query(sql, values) : client.query(sql));
  } finally {
    // A script that opened a transaction of its own and failed leaves it open.
    await client.query('ROLLBACK');
    await client.query('RESET search_path');
  }
}

async function rows<T extends Record<string, unknown>>(sql: string, schema = SCHEMA): Promise<T[]> {
  await client.query(`SET search_path TO "${schema}"`);
  try {
    return (await client.query<T>(sql)).rows;
  } finally {
    await client.query('RESET search_path');
  }
}

/** The tables the test fills. SystemLog and SystemSettings are compared on their own. */
const TABLES = [
  'User', 'PasswordResetToken', 'Campaign', 'CampaignInvitation', 'PersonalNote', 'DiceMacro', 'Character',
  'CharacterTemplate', 'CreatureTemplate', 'CreatureFavorite', 'Map', 'MapDrawing', 'MapExploration', 'Message', 'DiceRoll',
];

/** Every row of every table the test fills, as JSON, so a run can be compared with the last. */
async function everything(schema = SCHEMA): Promise<Record<string, unknown[]>> {
  const out: Record<string, unknown[]> = {};
  for (const table of TABLES) out[table] = (await rows(`SELECT to_jsonb(t) AS row FROM "${table}" t ORDER BY id`, schema)).map((r) => r.row);
  return out;
}

/**
 * How a schema is laid out: each column with its type, default and whether
 * it may be null, each index and constraint as PostgreSQL writes it, and
 * each enum type with its labels. The order of a table's columns is left
 * out: nothing reads a column by its place.
 */
async function layout(schema = SCHEMA): Promise<Record<string, string[]>> {
  const list = async (sql: string) => (await rows<{ line: string }>(sql, schema)).map((r) => r.line).sort();
  return {
    columns: await list(
      `SELECT format('%s.%s %s null=%s default=%s', table_name, column_name, udt_name, is_nullable, coalesce(column_default, '')) AS line
       FROM information_schema.columns WHERE table_schema = '${schema}'`
    ),
    indexes: await list(`SELECT indexdef AS line FROM pg_indexes WHERE schemaname = '${schema}'`),
    constraints: await list(
      `SELECT format('%s %s %s', c.conrelid::regclass, c.conname, pg_get_constraintdef(c.oid)) AS line
       FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace WHERE n.nspname = '${schema}'`
    ),
    enums: await list(
      `SELECT format('%s: %s', t.typname, string_agg(e.enumlabel, ', ' ORDER BY e.enumsortorder)) AS line
       FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid JOIN pg_namespace n ON n.oid = t.typnamespace
       WHERE n.nspname = '${schema}' GROUP BY t.typname`
    ),
  };
}

const indexNames = async (schema = SCHEMA) =>
  (await rows<{ indexname: string }>(`SELECT indexname FROM pg_indexes WHERE schemaname = '${schema}'`, schema)).map((r) => r.indexname);

const typeExists = async (schema = SCHEMA) =>
  (await rows<{ found: boolean }>(`SELECT to_regtype('"GameSystem"') IS NOT NULL AS found`, schema))[0].found;

const SHEET = { name: 'Brannoch', level: 3, kept: [1, 2, { deep: 'value' }], notes: 'A long rest at the mill.' };
const STAT_BLOCK = { ac: 13, hp: 11, abilities: { str: 16, dex: 14 }, gameSystem: 'FIFTH_EDITION' };

/** Each stored game system, and none. */
const SYSTEMS: Array<[string, string | null]> = [
  ['fifth', 'FIFTH_EDITION'], ['fantasy', 'FANTASY_D20'], ['horror', 'HORROR_D100'], ['none', null],
];

/** The rows a 1.7.0 database could hold. */
async function fill(schema = SCHEMA): Promise<void> {
  const q = (sql: string, values?: unknown[]) => inSchema(sql, values, schema);
  await q(`INSERT INTO "User" (id, email, "passwordHash", "displayName", "updatedAt") VALUES
    ('u1', 'u1@test.invalid', 'x', 'Tester', NOW()), ('u2', 'u2@test.invalid', 'x', 'Player', NOW())`);
  await q(`INSERT INTO "PasswordResetToken" (id, "userId", token, "expiresAt") VALUES ('reset-1', 'u2', 'token-1', NOW())`);

  for (const [key, system] of SYSTEMS) {
    await q(`INSERT INTO "Campaign" (id, name, "ownerId", "vibeSettings", "gameSystem", "updatedAt") VALUES ($1, $1, 'u1', '{"theme": "forest"}', $2, NOW())`, [`campaign-${key}`, system]);
    await q(`INSERT INTO "Character" (id, "userId", name, data, "gameSystem", "updatedAt") VALUES ($1, 'u1', $1, $3, $2, NOW())`, [`character-${key}`, system, JSON.stringify({ ...SHEET, of: key })]);
    await q(`INSERT INTO "CharacterTemplate" (id, name, data, "gameSystem", "updatedAt") VALUES ($1, $1, $3, $2, NOW())`, [`template-${key}`, system, JSON.stringify(SHEET)]);
    await q(`INSERT INTO "CreatureTemplate" (id, name, "statBlock", "gameSystem", "updatedAt") VALUES ($1, $1, $3, $2, NOW())`, [`creature-${key}`, system, JSON.stringify(STAT_BLOCK)]);
  }
  // A second row of each system, so no value is held by one row alone.
  await q(`INSERT INTO "Character" (id, "userId", "campaignId", name, data, "gameSystem", "updatedAt") VALUES
    ('character-fifth-2', 'u2', 'campaign-fifth', 'Second', '{}', 'FIFTH_EDITION', NOW()),
    ('character-horror-2', 'u2', 'campaign-horror', 'Third', '{"skills": {"Listen": 45}}', 'HORROR_D100', NOW())`);

  await q(`INSERT INTO "CampaignInvitation" (id, "campaignId", "userId") VALUES ('invite-1', 'campaign-fifth', 'u2')`);
  await q(`INSERT INTO "PersonalNote" (id, "userId", "campaignId", title, content, "updatedAt") VALUES ('note-1', 'u2', 'campaign-fifth', 'Clues', 'The mill.', NOW())`);
  await q(`INSERT INTO "DiceMacro" (id, "userId", "campaignId", name, expression, "updatedAt") VALUES ('macro-1', 'u2', 'campaign-fifth', 'Longsword', '1d20+5', NOW())`);
  await q(`INSERT INTO "CreatureFavorite" (id, "campaignId", "userId", "creatureId") VALUES ('favorite-1', 'campaign-fifth', 'u1', 'creature-fifth')`);
  await q(`INSERT INTO "Map" (id, "campaignId", name, "imageUrl", width, height, "baseLayerUrl", tokens, annotations, "updatedAt") VALUES
    ('map-1', 'campaign-fifth', 'Forest', '/a.png', 20, 20, '/a.png', '[]', '[]', NOW())`);
  await q(`INSERT INTO "MapDrawing" (id, "mapId", "authorId", kind, color, width, points) VALUES ('drawing-1', 'map-1', 'u2', 'pen', '#000000', 2, '[[1, 2]]')`);
  await q(`INSERT INTO "MapExploration" (id, "mapId", "userId", explored, "updatedAt") VALUES ('explored-1', 'map-1', 'u2', '[]', NOW())`);
  await q(`INSERT INTO "Message" (id, "campaignId", "userId", "recipientId", type, content) VALUES
    ('message-1', 'campaign-fifth', 'u2', NULL, 'PLAYER', 'Hello'), ('message-2', 'campaign-fifth', 'u1', 'u2', 'WHISPER', 'A secret')`);
  await q(`INSERT INTO "DiceRoll" (id, "campaignId", "userId", expression, result, breakdown, purpose) VALUES
    ('roll-1', 'campaign-fifth', 'u2', '1d20+5', 17, '{"rolls": [12], "modifier": 5}', 'Attack roll'),
    ('roll-2', 'campaign-horror', NULL, '1d100', 43, '{"rolls": [43]}', NULL)`);
  await q(`INSERT INTO "SystemSettings" (id, "instanceName", timezone, "updatedAt") VALUES ('settings', 'The Mill', 'Europe/Lisbon', NOW())`);
  await q(`INSERT INTO "SystemLog" (id, level, message) VALUES ('log-1', 'INFO', 'An earlier line')`);
}

/** A schema laid out as 1.7.0 left it. */
async function build(schema: string): Promise<void> {
  await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await client.query(`CREATE SCHEMA "${schema}"`);
  for (const name of ALL.slice(0, ALL.indexOf(MIGRATION))) await inSchema(sqlOf(name), undefined, schema);
}

/** A `DiceRoll` row as it reads once it has the two columns, both null. */
const withCheck = (row: unknown) => ({ ...(row as Record<string, unknown>), target: null, outcome: null });

const ADDED_INDEXES = [
  'InstalledGameSystem_pkey', 'InstalledGameSystem_importedById_idx', 'Campaign_gameSystem_idx',
  'Message_userId_idx', 'Message_recipientId_idx', 'DiceRoll_userId_idx', 'MapExploration_userId_idx', 'MapDrawing_authorId_idx',
  'CreatureFavorite_creatureId_idx', 'PersonalNote_campaignId_idx', 'DiceMacro_campaignId_idx', 'CampaignInvitation_campaignId_idx',
];
const DROPPED_INDEXES = ['User_email_idx', 'PasswordResetToken_token_idx'];

beforeAll(async () => {
  if (!process.env.DATABASE_URL) throw new Error('This test needs DATABASE_URL');
  if (!MIGRATION) throw new Error('No migration adds the installed game systems');
  client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  await build(SCHEMA);
  await fill();
});

afterAll(async () => {
  await client.query(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
  await client.query(`DROP SCHEMA IF EXISTS "${GUARD_SCHEMA}" CASCADE`);
  await client.end();
  await appPrisma.$disconnect();
});

describe('a row naming a game system that is none of the three', () => {
  beforeAll(async () => {
    await build(GUARD_SCHEMA);
    await fill(GUARD_SCHEMA);
    // A label added to the type by hand, and rows given it.
    await inSchema(`ALTER TYPE "GameSystem" ADD VALUE 'HOMEMADE'`, undefined, GUARD_SCHEMA);
    await inSchema(`UPDATE "Character" SET "gameSystem" = 'HOMEMADE' WHERE id IN ('character-fifth', 'character-none')`, undefined, GUARD_SCHEMA);
    await inSchema(`UPDATE "CreatureTemplate" SET "gameSystem" = 'HOMEMADE' WHERE id = 'creature-horror'`, undefined, GUARD_SCHEMA);
  });

  it('stops the migration with a message that counts them by table, and leaves the database as it was', async () => {
    const before = { rows: await everything(GUARD_SCHEMA), layout: await layout(GUARD_SCHEMA) };
    await expect(inSchema(sqlOf(MIGRATION), undefined, GUARD_SCHEMA)).rejects.toThrow(
      'Rows name a game system CozyVTT does not know. Character: 2. CreatureTemplate: 1. Nothing was changed.'
    );
    expect({ rows: await everything(GUARD_SCHEMA), layout: await layout(GUARD_SCHEMA) }).toEqual(before);
    expect(await rows(`SELECT timezone FROM "SystemSettings"`, GUARD_SCHEMA)).toEqual([{ timezone: 'Europe/Lisbon' }]);
  });
});

describe('a migration that fails part-way', () => {
  it('leaves every row and the layout as they were', async () => {
    const before = { rows: await everything(), layout: await layout(), log: await rows(`SELECT id FROM "SystemLog"`) };
    await expect(inSchema(`${sqlOf(MIGRATION)}\nSELECT 1 / 0;`)).rejects.toThrow(/division by zero/);
    expect({ rows: await everything(), layout: await layout(), log: await rows(`SELECT id FROM "SystemLog"`) }).toEqual(before);
    expect(await typeExists()).toBe(true);
  });
});

describe('the migration', () => {
  let before: Record<string, unknown[]>;
  let layoutBefore: Record<string, string[]>;

  beforeAll(async () => {
    before = await everything();
    layoutBefore = await layout();
    await inSchema(sqlOf(MIGRATION));
  });

  it('keeps every row of every table with every value, a roll gaining an empty target and outcome', async () => {
    expect(await everything()).toEqual({ ...before, DiceRoll: before.DiceRoll.map(withCheck) });
  });

  it.each(['Campaign', 'Character', 'CharacterTemplate', 'CreatureTemplate'])('keeps the game system of each %s, and none where there was none', async (table) => {
    const prefix = { Campaign: 'campaign', Character: 'character', CharacterTemplate: 'template', CreatureTemplate: 'creature' }[table];
    const kept = await rows<{ id: string; gameSystem: string | null }>(`SELECT id, "gameSystem" FROM "${table}" WHERE id NOT LIKE '%-2'`);
    expect(Object.fromEntries(kept.map((row) => [row.id, row.gameSystem]))).toEqual(
      Object.fromEntries(SYSTEMS.map(([key, system]) => [`${prefix}-${key}`, system]))
    );
  });

  it('keeps a character\'s sheet as it was', async () => {
    const [row] = await rows<{ data: unknown }>(`SELECT data FROM "Character" WHERE id = 'character-horror'`);
    expect(row.data).toEqual({ ...SHEET, of: 'horror' });
  });

  it('holds a row for each system CozyVTT ships, marked built in, and no other', async () => {
    const systems = await rows(`SELECT id, "builtIn", enabled, name, version, definition, checksum, "previousDefinition", "importedById" FROM "InstalledGameSystem" ORDER BY "createdAt", id`);
    expect(systems.map((row) => row.id).sort()).toEqual([...BUILT_IN_SYSTEM_IDS].sort());
    for (const row of systems) {
      expect(row).toEqual({ id: row.id, builtIn: true, enabled: true, name: null, version: null, definition: null, checksum: null, previousDefinition: null, importedById: null });
    }
  });

  it('makes each of the four columns text that refers to the table, refusing a delete', async () => {
    const columns = await rows(`SELECT table_name, udt_name, is_nullable FROM information_schema.columns WHERE table_schema = '${SCHEMA}' AND column_name = 'gameSystem'`);
    expect([...columns].sort((a, b) => (String(a.table_name) < String(b.table_name) ? -1 : 1))).toEqual(['Campaign', 'Character', 'CharacterTemplate', 'CreatureTemplate'].map((table_name) => ({ table_name, udt_name: 'text', is_nullable: 'YES' })));
    const keys = await rows(
      `SELECT c.conname, pg_get_constraintdef(c.oid) AS def FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace
       WHERE n.nspname = '${SCHEMA}' AND c.contype = 'f' AND c.conname LIKE '%_gameSystem_fkey'`
    );
    expect(Object.fromEntries(keys.map((key) => [key.conname, key.def]))).toEqual(Object.fromEntries(
      ['Campaign', 'Character', 'CharacterTemplate', 'CreatureTemplate'].map((table) => [
        `${table}_gameSystem_fkey`,
        'FOREIGN KEY ("gameSystem") REFERENCES "InstalledGameSystem"(id) ON UPDATE CASCADE ON DELETE RESTRICT',
      ])
    ));
  });

  it('refuses a game system that has no row, and the delete of one a row names', async () => {
    await expect(inSchema(`UPDATE "Character" SET "gameSystem" = 'HOMEMADE' WHERE id = 'character-none'`)).rejects.toThrow(/Character_gameSystem_fkey/);
    await expect(inSchema(`DELETE FROM "InstalledGameSystem" WHERE id = 'HORROR_D100'`)).rejects.toThrow(/violates/);
  });

  it('drops the GameSystem type', async () => {
    expect(await typeExists()).toBe(false);
  });

  it('keeps the index on each game system column, adds the new indexes and drops the two that repeated a unique one', async () => {
    const names = await indexNames();
    expect(names).toEqual(expect.arrayContaining(['Character_gameSystem_idx', 'CharacterTemplate_gameSystem_idx', 'CreatureTemplate_gameSystem_idx']));
    expect(names).toEqual(expect.arrayContaining(ADDED_INDEXES));
    for (const dropped of DROPPED_INDEXES) expect(names).not.toContain(dropped);
    expect(names).toEqual(expect.arrayContaining(['User_email_key', 'PasswordResetToken_token_key']));
    const beforeNames = layoutBefore.indexes.map((def) => /INDEX "?(\w+)"? ON/.exec(def)?.[1] ?? def);
    expect([...names].sort()).toEqual([...beforeNames.filter((name) => !DROPPED_INDEXES.includes(name)), ...ADDED_INDEXES].sort());
  });

  it('gives a roll a target and an outcome, both empty', async () => {
    const columns = await rows(`SELECT column_name, udt_name, is_nullable, column_default FROM information_schema.columns WHERE table_schema = '${SCHEMA}' AND table_name = 'DiceRoll' AND column_name IN ('target', 'outcome') ORDER BY column_name`);
    expect(columns).toEqual([
      { column_name: 'outcome', udt_name: 'text', is_nullable: 'YES', column_default: null },
      { column_name: 'target', udt_name: 'int4', is_nullable: 'YES', column_default: null },
    ]);
  });

  it('removes the timezone setting, keeps the rest of the settings, and writes the value it held to the system log', async () => {
    const [settings] = await rows<{ row: Record<string, unknown> }>(`SELECT to_jsonb(s) AS row FROM "SystemSettings" s`);
    expect(settings.row).not.toHaveProperty('timezone');
    expect(settings.row).toMatchObject({ id: 'settings', instanceName: 'The Mill' });
    const log = await rows(`SELECT level::text, message, context FROM "SystemLog" ORDER BY "createdAt", id`);
    expect(log).toEqual([
      { level: 'INFO', message: 'An earlier line', context: null },
      { level: 'INFO', message: 'The instance timezone setting was removed; nothing read it.', context: { timezone: 'Europe/Lisbon' } },
    ]);
  });

  it('changes nothing when it runs again', async () => {
    const after = { rows: await everything(), layout: await layout(), systems: await rows(`SELECT * FROM "InstalledGameSystem" ORDER BY id`), log: await rows(`SELECT * FROM "SystemLog" ORDER BY id`) };
    await inSchema(sqlOf(MIGRATION));
    expect({ rows: await everything(), layout: await layout(), systems: await rows(`SELECT * FROM "InstalledGameSystem" ORDER BY id`), log: await rows(`SELECT * FROM "SystemLog" ORDER BY id`) }).toEqual(after);
  });

  // The first step knows the rows of the table as well as the three, so a
  // package installed since and what names it do not stop a second run.
  it('runs again, changing nothing, on a database that holds a package and a character of it', async () => {
    await inSchema(`INSERT INTO "InstalledGameSystem" (id, name, version, definition, "updatedAt") VALUES ('river-tales', 'River Tales', '1.0.0', '{}', NOW())`);
    await inSchema(`INSERT INTO "Character" (id, "userId", name, data, "gameSystem", "updatedAt") VALUES ('character-package', 'u1', 'Ferry hand', '{"oars": 2}', 'river-tales', NOW())`);
    const held = async () => ({ rows: await everything(), layout: await layout(), systems: await rows(`SELECT * FROM "InstalledGameSystem" ORDER BY id`) });
    const before = await held();

    await inSchema(sqlOf(MIGRATION));

    expect(await held()).toEqual(before);
    expect(await rows(`SELECT "gameSystem" FROM "Character" WHERE id = 'character-package'`)).toEqual([{ gameSystem: 'river-tales' }]);
    await inSchema(`DELETE FROM "Character" WHERE id = 'character-package'`);
    await inSchema(`DELETE FROM "InstalledGameSystem" WHERE id = 'river-tales'`);
  });

  describe('and the script that takes it back', () => {
    it('refuses while a package is installed, and changes nothing', async () => {
      await inSchema(`INSERT INTO "InstalledGameSystem" (id, name, version, definition, "updatedAt") VALUES ('river-tales', 'River Tales', '1.0.0', '{}', NOW())`);
      const held = { rows: await everything(), layout: await layout() };
      await expect(inSchema(reverseSql())).rejects.toThrow('A game system package is still installed. Remove each one from the Admin Panel first. Nothing was changed.');
      expect({ rows: await everything(), layout: await layout() }).toEqual(held);
      await inSchema(`DELETE FROM "InstalledGameSystem" WHERE id = 'river-tales'`);
    });

    it('leaves the database laid out as it was before the migration, with every row, and the migration no longer recorded', async () => {
      // A roll judged since the upgrade, and Prisma's record of the migrations run.
      await inSchema(`UPDATE "DiceRoll" SET target = 45, outcome = 'success' WHERE id = 'roll-2'`);
      await inSchema(`CREATE TABLE "_prisma_migrations" (migration_name TEXT NOT NULL)`);
      await inSchema(`INSERT INTO "_prisma_migrations" VALUES ($1), ($2)`, [ALL[ALL.indexOf(MIGRATION) - 1], MIGRATION]);

      await inSchema(reverseSql());

      expect(await rows(`SELECT migration_name FROM "_prisma_migrations"`)).toEqual([{ migration_name: ALL[ALL.indexOf(MIGRATION) - 1] }]);
      await inSchema(`DROP TABLE "_prisma_migrations"`);
      expect(await layout()).toEqual(layoutBefore);
      expect(await everything()).toEqual(before);
      expect(await rows(`SELECT timezone FROM "SystemSettings"`)).toEqual([{ timezone: 'UTC' }]);
    });

    // The settings now hold the default timezone, which is not worth a line.
    it('and the migration writes no line to the system log for a timezone of UTC', async () => {
      const removed = `SELECT count(*)::int AS n FROM "SystemLog" WHERE message LIKE 'The instance timezone setting was removed%'`;
      expect(await rows(removed)).toEqual([{ n: 1 }]);
      await inSchema(sqlOf(MIGRATION));
      expect(await rows(removed)).toEqual([{ n: 1 }]);
      expect((await rows<{ row: Record<string, unknown> }>(`SELECT to_jsonb(s) AS row FROM "SystemSettings" s`))[0].row).not.toHaveProperty('timezone');
    });

    it('and leaves the database as its first run did', async () => {
      expect(await everything()).toEqual({ ...before, DiceRoll: before.DiceRoll.map(withCheck) });
      expect(await typeExists()).toBe(false);
      expect((await rows(`SELECT id FROM "InstalledGameSystem"`)).map((row) => row.id).sort()).toEqual([...BUILT_IN_SYSTEM_IDS].sort());
    });
  });
});

/** The ids of the built-in rows a migration file inserts. */
function inserted(sql: string): string[] {
  return [...sql.matchAll(/INSERT INTO "InstalledGameSystem" \("id", "builtIn", "updatedAt"\) VALUES([^;]*);/g)]
    .flatMap((insert) => [...insert[1].matchAll(/\('(\w+)', true, CURRENT_TIMESTAMP\)/g)].map((m) => m[1]));
}

describe('the migration\'s file', () => {
  const sql = sqlOf(MIGRATION);

  // A system added later gets its row from a migration of its own, so the
  // rows are counted over this migration and every one after it.
  it('inserts, with the migrations after it, a row for each system the rules file lists, and no other', () => {
    expect(inserted(sql)).toHaveLength(3);
    expect(ALL.slice(ALL.indexOf(MIGRATION)).flatMap((name) => inserted(sqlOf(name)))).toEqual([...BUILT_IN_SYSTEM_IDS]);
  });

  it('knows, in its first step, the systems it inserts', () => {
    const known = /known text\[\] := ARRAY\[([^\]]*)\]/.exec(sql)?.[1] ?? '';
    expect([...known.matchAll(/'(\w+)'/g)].map((m) => m[1])).toEqual(inserted(sql));
  });

  it('changes each column\'s type in place, never by dropping the column', () => {
    expect(sql).not.toMatch(/DROP COLUMN "gameSystem"/);
    for (const table of ['Campaign', 'Character', 'CharacterTemplate', 'CreatureTemplate']) {
      expect(sql).toContain(`ALTER TABLE "${table}" ALTER COLUMN "gameSystem" TYPE TEXT USING ("gameSystem"::text);`);
    }
  });

  it('deletes no row, and drops only the two indexes, the timezone column and the type', () => {
    const statements = sql.split('\n').filter((line) => !line.trim().startsWith('--')).join('\n');
    expect(statements).not.toMatch(/\bDELETE\s+FROM\b|\bTRUNCATE\b|\bUPDATE\s+"/i);
    expect(statements.match(/\bDROP (?!CONSTRAINT IF EXISTS)[^;]*;/g)).toEqual([
      'DROP INDEX IF EXISTS "User_email_idx";',
      'DROP INDEX IF EXISTS "PasswordResetToken_token_idx";',
      'DROP COLUMN "timezone";',
      'DROP TYPE IF EXISTS "GameSystem";',
    ]);
  });

  it('holds no transaction statement of its own, so it runs as one', () => {
    // A DO block's BEGIN opens its body, not a transaction.
    expect(sql).not.toMatch(/^\s*(BEGIN\s*(TRANSACTION|WORK)?\s*;|COMMIT\b|ROLLBACK\b|START\s+TRANSACTION\b|END\s*;)/im);
  });
});

describe('the reverse script', () => {
  it('names the migration it removes from Prisma\'s record', () => {
    expect(reverseSql()).toContain(`DELETE FROM "_prisma_migrations" WHERE "migration_name" = '${MIGRATION}';`);
  });

  it('names the systems the migration inserts wherever it lists the systems', () => {
    const lists = [...reverseSql().matchAll(/\((?:'\w+'(?:, )?)+\)/g)].map((m) => [...m[0].matchAll(/'(\w+)'/g)].map((v) => v[1]));
    expect(lists).toHaveLength(5);
    for (const list of lists) expect(list).toEqual(inserted(sqlOf(MIGRATION)));
  });
});
