/**
 * The migration that takes the characters of former members out of the
 * campaigns they still name.
 *
 * It has to leave each of them as the code leaves the characters of a member
 * who goes today (takeMemberOut), and take nobody else's: a player's, the
 * GM's, the owner's and a spectator's stay, since each has a membership, and
 * so does the character of someone who left one campaign and is in another. So
 * both are done here to the same people: the code to the rows of the test
 * database, and the migration to a copy of them, in a schema laid out by every
 * migration before it, whose membership was deleted and nothing else.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import fs from 'fs';
import path from 'path';
import { Client } from 'pg';
import { prisma as appPrisma } from '../config/database';
import { takeMemberOut } from '../services/campaignMembers';
import { ownerStillIn } from '../utils/characterCampaign';
import { toJson } from '../utils/prisma-json';
import { prisma, cleanupCampaigns, cleanupUsers, createTestCampaign, createTestUser } from './helpers/db';

jest.setTimeout(120_000);

const MIGRATIONS = path.resolve(__dirname, '../../prisma/migrations');
const ALL = fs.readdirSync(MIGRATIONS, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
const MIGRATION = ALL.find((name) => name.endsWith('_clear_campaign_of_former_members_characters')) ?? '';
const SCHEMA = 'former_members_characters_migration_test';
const sqlOf = (name: string) => fs.readFileSync(path.join(MIGRATIONS, name, 'migration.sql'), 'utf8');

const WHO = ['owner', 'gm', 'player', 'spectator', 'left', 'removed', 'never'] as const;
type Who = typeof WHO[number];
let users: Record<Who, string>;
let campaignId: string;
/** Another campaign, which `left` is still in with a character of its own. */
let elsewhereId: string;
let characterIds: string[] = [];
let client: Client;

type Row = { id: string; campaignId: string | null } & Record<string, unknown>;

/** Runs SQL with unqualified names inside the copy. */
async function inCopy<T extends Record<string, unknown>>(sql: string): Promise<T[]> {
  await client.query(`SET search_path TO "${SCHEMA}"`);
  try {
    return (await client.query<T>(sql)).rows;
  } finally {
    await client.query('RESET search_path');
  }
}

const migrate = () => inCopy(sqlOf(MIGRATION));
/** Every row of a table of the copy, whole. */
const rowsOf = async (table: string): Promise<Row[]> => (await inCopy<{ row: Row }>(`SELECT to_jsonb(t) AS row FROM "${table}" t ORDER BY id`)).map(({ row }) => row);
const everything = async () => ({
  Character: await rowsOf('Character'), CampaignMembership: await rowsOf('CampaignMembership'), Campaign: await rowsOf('Campaign'), Map: await rowsOf('Map'), User: await rowsOf('User'),
});
type Copy = Awaited<ReturnType<typeof everything>>;
let before: Copy;

/** The rows of the test database `where` picks, put in the copy as they are. */
async function copied(table: string, where: string, ids: string[]): Promise<void> {
  await client.query(
    `INSERT INTO "${SCHEMA}"."${table}" SELECT copy.* FROM public."${table}" t, jsonb_populate_record(NULL::"${SCHEMA}"."${table}", to_jsonb(t)) copy WHERE t.${where} = ANY($1)`,
    [ids],
  );
}

const named = (rows: Row[]) => Object.fromEntries(rows.map(({ name, campaignId: campaign }) => [String(name), campaign]));

beforeAll(async () => {
  const base = process.env.DATABASE_URL;
  if (!base) throw new Error('This test needs DATABASE_URL');
  expect(MIGRATION).not.toBe('');
  const made = [];
  for (const who of WHO) made.push([who, (await createTestUser({ displayName: who })).id]);
  users = Object.fromEntries(made) as Record<Who, string>;
  campaignId = (await createTestCampaign(users.owner, { name: 'Harbour' })).id;
  elsewhereId = (await createTestCampaign(users.owner, { name: 'Lighthouse' })).id;
  await prisma.campaignMembership.create({ data: { campaignId: elsewhereId, userId: users.left, role: 'PLAYER', characterIds: [] } });
  await prisma.campaignMembership.createMany({
    data: ([['owner', 'PLAYER'], ['gm', 'GM'], ['player', 'PLAYER'], ['spectator', 'SPECTATOR'], ['left', 'PLAYER'], ['removed', 'PLAYER']] as const)
      .map(([who, role]) => ({ campaignId, userId: users[who], role, characterIds: [] })),
  });
  const characters = await Promise.all([
    ...WHO.map((who) => prisma.character.create({ data: { userId: users[who], name: who, campaignId, data: { notes: `of ${who}` } } })),
    prisma.character.create({ data: { userId: users.player, name: 'in none', data: {} } }),
    prisma.character.create({ data: { userId: users.left, name: 'left, in none', data: {} } }),
    prisma.character.create({ data: { userId: users.left, name: 'left, elsewhere', campaignId: elsewhereId, data: {} } }),
  ]);
  characterIds = characters.map(({ id }) => id);
  const token = { id: 'token', characterId: characters[WHO.indexOf('left')].id, controlledBy: users.left, name: 'Left', position: { x: 1, y: 1 } };
  for (const name of ['shown', 'prepared']) {
    await prisma.map.create({ data: { campaignId, name, imageUrl: '', baseLayerUrl: '', width: 10, height: 10, gridSize: 50, tokens: toJson([token]), annotations: [] } });
  }

  client = new Client({ connectionString: base });
  await client.connect();
  await client.query(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
  await client.query(`CREATE SCHEMA "${SCHEMA}"`);
  for (const name of ALL.slice(0, ALL.indexOf(MIGRATION))) await inCopy(sqlOf(name));
  await copied('User', 'id', Object.values(users));
  await copied('Campaign', 'id', [campaignId, elsewhereId]);
  await copied('CampaignMembership', '"campaignId"', [campaignId, elsewhereId]);
  await copied('Character', 'id', characterIds);
  await copied('Map', '"campaignId"', [campaignId]);
  // Gone from the campaign with nothing else of theirs changed.
  await client.query(`DELETE FROM "${SCHEMA}"."CampaignMembership" WHERE "campaignId" = $1 AND "userId" = ANY($2)`, [campaignId, [users.left, users.removed]]);
  before = await everything();
});

afterAll(async () => {
  await client.query(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
  await client.end();
  await cleanupCampaigns([campaignId, elsewhereId]);
  await cleanupUsers(Object.values(users));
  await prisma.$disconnect();
  await appPrisma.$disconnect();
});

it('changes nothing where it fails', async () => {
  const planted = sqlOf(MIGRATION).replace(/END \$\$;\s*$/, "RAISE EXCEPTION 'planted';\nEND $$$$;\n");
  expect(planted).toContain("RAISE EXCEPTION 'planted';\nEND $$;");
  await expect(inCopy(planted)).rejects.toThrow('planted');
  expect(await everything()).toEqual(before);
});

it('takes out the characters of those who are not members, and changes nothing else', async () => {
  await migrate();
  const after = await everything();
  expect(named(after.Character)).toEqual({
    owner: campaignId, gm: campaignId, player: campaignId, spectator: campaignId, left: null, removed: null, never: null, 'in none': null, 'left, in none': null, 'left, elsewhere': elsewhereId,
  });
  // The tokens of a character that was taken out are on both maps still, and every other column is as it was.
  expect(after).toEqual({ ...before, Character: before.Character.map((row) => (['left', 'removed', 'never'].includes(String(row.name)) ? { ...row, campaignId: null } : row)) });

  await migrate();
  expect(await everything()).toEqual(after);
});

it('leaves each character as the code leaves it when its owner goes, and as the code asks whose it is', async () => {
  expect(await takeMemberOut(campaignId, users.left, 'left')).toBeNull();
  expect(await takeMemberOut(campaignId, users.removed, 'removed')).toBeNull();
  const byCode = await client.query<{ row: Row }>('SELECT to_jsonb(t) AS row FROM public."Character" t WHERE id = ANY($1) ORDER BY id', [characterIds]);
  // Neither when a row was last written, nor someone who was never a member, whom the code has no way to take out.
  const compared = (rows: Row[]) => rows.filter(({ name }) => name !== 'never').map(({ updatedAt: _updatedAt, ...row }) => row);
  const byMigration = await rowsOf('Character');
  expect(compared(byMigration)).toEqual(compared(byCode.rows.map(({ row }) => row)));

  for (const { id, userId } of before.Character as (Row & { userId: string })[]) {
    const { campaignId: kept } = byMigration.find((row) => row.id === id) as Row;
    const had = before.Character.find((row) => row.id === id)?.campaignId ?? null;
    expect({ id, kept: kept !== null }).toEqual({ id, kept: had !== null && (await ownerStillIn(userId, had)) });
  }
});
