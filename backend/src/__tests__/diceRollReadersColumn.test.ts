/**
 * Who may read a GM's roll for a creature not every player was sent.
 *
 * A roll from before the column has none, and is told from one that nobody
 * but the GM was told of, whose list is empty. The migration that makes the
 * column only adds.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import fs from 'fs';
import path from 'path';
import { prisma, createTestUser, createTestCampaign, cleanupUsers } from './helpers/db';

const MIGRATIONS = path.resolve(__dirname, '../../prisma/migrations');
const MIGRATION = fs.readdirSync(MIGRATIONS).find((name) => name.endsWith('_add_dice_roll_readers'));

const userIds: string[] = [];

afterAll(async () => {
  await prisma.campaign.deleteMany({ where: { ownerId: { in: userIds } } });
  await cleanupUsers(userIds);
  await prisma.$disconnect();
});

it('a roll stored without readers is told from one with an empty list of them', async () => {
  const owner = await createTestUser({ displayName: 'Readers GM' });
  userIds.push(owner.id);
  const { id: campaignId } = await createTestCampaign(owner.id, { name: 'Readers table' });
  const roll = { campaignId, userId: owner.id, expression: '1d20', result: 9, breakdown: {} };
  await prisma.diceRoll.create({ data: { ...roll, purpose: 'without' } });
  await prisma.diceRoll.create({ data: { ...roll, purpose: 'nobody', readerIds: [] } });
  await prisma.diceRoll.create({ data: { ...roll, purpose: 'one', readerIds: [owner.id] } });

  const of = async (where: object) => (await prisma.diceRoll.findMany({ where: { campaignId, ...where }, orderBy: { purpose: 'asc' } })).map((r) => r.purpose);
  expect(await of({ readerIds: { equals: null } })).toEqual(['without']);
  expect(await of({ readerIds: { isEmpty: true } })).toEqual(['nobody']);
  expect(await of({ readerIds: { has: owner.id } })).toEqual(['one']);
});

describe('the add_dice_roll_readers migration', () => {
  const sql = MIGRATION ? fs.readFileSync(path.join(MIGRATIONS, MIGRATION, 'migration.sql'), 'utf8') : '';
  const statements = sql.replace(/--.*$/gm, '');

  it('only adds: it drops, renames, retypes and deletes nothing', () => {
    expect(MIGRATION).toBeDefined();
    expect(statements).not.toMatch(/\bDROP\b|\bRENAME\b|\bALTER\s+COLUMN\b|\bTYPE\b|\bDELETE\b|\bTRUNCATE\b|\bUPDATE\b/i);
  });

  it('adds one column to DiceRoll, nullable and with no default, so every roll there is keeps none', () => {
    const added = [...statements.matchAll(/ADD COLUMN\s+("\w+" [^,;]+)[,;]/g)].map((m) => m[1].trim());
    expect(added).toEqual(['"readerIds" TEXT[]']);
    expect([...statements.matchAll(/ALTER TABLE ("\w+")/g)].map((m) => m[1])).toEqual(['"DiceRoll"']);
  });
});
