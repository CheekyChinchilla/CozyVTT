/**
 * How a map is laid out, and the unit and scale of its distances.
 *
 * A map from before the columns is a square map measured in feet, with no
 * decimal scale, so it draws, measures and takes tokens as it did. The
 * migration that makes the columns only adds: an instance upgrading onto
 * years of maps loses and changes nothing.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import fs from 'fs';
import path from 'path';
import { prisma, createTestUser, createTestCampaign, cleanupUsers } from './helpers/db';

const MIGRATIONS = path.resolve(__dirname, '../../prisma/migrations');
const MIGRATION = fs.readdirSync(MIGRATIONS).find((name) => name.endsWith('_add_map_grid_type_and_distance'));

const userIds: string[] = [];

afterAll(async () => {
  await prisma.campaign.deleteMany({ where: { ownerId: { in: userIds } } });
  await cleanupUsers(userIds);
  await prisma.$disconnect();
});

describe('a map stored with none of the three', () => {
  it('is a square map measured in feet, with no decimal scale', async () => {
    const owner = await createTestUser({ displayName: 'Grid type GM' });
    userIds.push(owner.id);
    const campaign = await createTestCampaign(owner.id, { name: 'Grid type table' });
    const map = await prisma.map.create({
      data: { campaignId: campaign.id, name: 'Cave', imageUrl: '/api/assets/maps/none', baseLayerUrl: '/api/assets/maps/none', width: 10, height: 10, tokens: [], annotations: [] },
    });
    expect(map).toMatchObject({ gridType: 'square', distanceUnit: 'ft', distancePerCell: null, feetPerSquare: 5 });
  });
});

describe('the add_map_grid_type_and_distance migration', () => {
  const sql = MIGRATION ? fs.readFileSync(path.join(MIGRATIONS, MIGRATION, 'migration.sql'), 'utf8') : '';
  const statements = sql.replace(/--.*$/gm, '');

  it('exists, right after the migration before it', () => {
    expect(MIGRATION).toBeDefined();
    const names = fs.readdirSync(MIGRATIONS).filter((name) => /^\d{14}_/.test(name)).sort();
    expect(names[names.indexOf(MIGRATION!) - 1]).toBe('20261203190000_add_openid_sign_in');
  });

  it('only adds: it drops, renames, retypes and deletes nothing', () => {
    expect(statements).not.toMatch(/\bDROP\b|\bRENAME\b|\bALTER\s+COLUMN\b|\bTYPE\b|\bDELETE\b|\bTRUNCATE\b|\bUPDATE\b/i);
  });

  it('adds three columns to Map, each with a constant default or nullable, so no map needs a backfill', () => {
    const added = [...statements.matchAll(/ADD COLUMN\s+("\w+" [^,;]+)[,;]/g)].map((m) => m[1].trim()).sort();
    expect(added).toEqual([
      '"distancePerCell" DOUBLE PRECISION',
      '"distanceUnit" TEXT NOT NULL DEFAULT \'ft\'',
      '"gridType" TEXT NOT NULL DEFAULT \'square\'',
    ]);
    expect([...statements.matchAll(/ALTER TABLE ("\w+")/g)].map((m) => m[1])).toEqual(['"Map"']);
  });
});
