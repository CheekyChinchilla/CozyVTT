/**
 * How a map's picture lies under its grid.
 *
 * A map from before the columns has its picture stretched across the whole
 * map, so it draws as it did. The migration that makes the columns only
 * adds: an instance upgrading onto years of maps loses and changes nothing.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import fs from 'fs';
import path from 'path';
import { prisma, createTestUser, createTestCampaign, cleanupUsers } from './helpers/db';

const MIGRATIONS = path.resolve(__dirname, '../../prisma/migrations');
const MIGRATION = fs.readdirSync(MIGRATIONS).find((name) => name.endsWith('_add_map_picture_placement'));

const userIds: string[] = [];

afterAll(async () => {
  await prisma.campaign.deleteMany({ where: { ownerId: { in: userIds } } });
  await cleanupUsers(userIds);
  await prisma.$disconnect();
});

describe('a map stored with none of the three', () => {
  it('has its picture stretched across it', async () => {
    const owner = await createTestUser({ displayName: 'Placement GM' });
    userIds.push(owner.id);
    const campaign = await createTestCampaign(owner.id, { name: 'Placement table' });
    const map = await prisma.map.create({
      data: { campaignId: campaign.id, name: 'Cave', imageUrl: '/api/assets/maps/none', baseLayerUrl: '/api/assets/maps/none', width: 10, height: 10, tokens: [], annotations: [] },
    });
    expect(map).toMatchObject({ imageCellSize: null, imageOffsetX: 0, imageOffsetY: 0 });
  });
});

describe('the add_map_picture_placement migration', () => {
  const sql = MIGRATION ? fs.readFileSync(path.join(MIGRATIONS, MIGRATION, 'migration.sql'), 'utf8') : '';
  const statements = sql.replace(/--.*$/gm, '');

  it('exists, right after the migration before it', () => {
    expect(MIGRATION).toBeDefined();
    const names = fs.readdirSync(MIGRATIONS).filter((name) => /^\d{14}_/.test(name)).sort();
    expect(names[names.indexOf(MIGRATION ?? '') - 1]).toBe('20261224223123_add_map_grid_type_and_distance');
  });

  it('only adds: it drops, renames, retypes and deletes nothing', () => {
    expect(statements).not.toMatch(/\bDROP\b|\bRENAME\b|\bALTER\s+COLUMN\b|\bTYPE\b|\bDELETE\b|\bTRUNCATE\b|\bUPDATE\b/i);
  });

  it('adds three columns to Map, each with a constant default or nullable, so no map needs a backfill', () => {
    const added = [...statements.matchAll(/ADD COLUMN\s+("\w+" [^,;]+)[,;]/g)].map((m) => m[1].trim()).sort();
    expect(added).toEqual([
      '"imageCellSize" DOUBLE PRECISION',
      '"imageOffsetX" DOUBLE PRECISION NOT NULL DEFAULT 0',
      '"imageOffsetY" DOUBLE PRECISION NOT NULL DEFAULT 0',
    ]);
    expect([...statements.matchAll(/ALTER TABLE ("\w+")/g)].map((m) => m[1])).toEqual(['"Map"']);
  });
});
