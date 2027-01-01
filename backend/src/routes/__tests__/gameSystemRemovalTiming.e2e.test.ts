/**
 * How long removing a game system package takes when a server has a lot on
 * it: 5,000 characters, each with values for the GM alone, in 20 campaigns;
 * 200 character templates; 500 creatures; and 50 maps of 100 tokens
 * labelled with the package. The removal converts all of it in one
 * transaction, which is given REPLACING_TRANSACTION's time; this holds it to half of
 * that on a developer's machine and to all of it in a slow run
 * (timeBudgetWithin), and writes the times it took to the test's output.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomBytes, randomUUID } from 'crypto';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { installPackage, uninstallPackage } from '../../__tests__/helpers/installedPackage';
import { withGmOnlyParts } from '../../__tests__/helpers/gmOnlyPackage';
import { ADMIN_MFA_POLICY_MESSAGE, resetAdminMfaPolicyCache } from '../../services/adminMfaPolicy';
import { REPLACING_TRANSACTION } from '../../services/installedGameSystems';
import { timeBudgetWithin } from '../../__tests__/helpers/timeBudget';
import { toJson } from '../../utils/prisma-json';

jest.setTimeout(300_000);

const app = createTestApp();
const DAY = 24 * 60 * 60 * 1000;
const CHARACTERS = 5000;
const CAMPAIGNS = 20;
const TEMPLATES = 200;
const CREATURES = 500;
const MAPS = 50;
const TOKENS_PER_MAP = 100;

const system = `timing-${randomBytes(6).toString('hex')}`;
const users: string[] = [];
const campaigns: string[] = [];
let admin: ReturnType<typeof request.agent>;

function sheet(index: number) {
  return {
    name: `Character ${index}`, calling: 'pilot', motto: `Motto ${index}`, veteran: index % 2 === 0, grit: 40, knack: 65, nerve: 55,
    strain: { current: 3 }, luck: 7, debts: `Owes ${index}\nand more`, stamina: { current: 6 },
    trades: { caulk: { value: 30, practised: true }, rig: { value: 45 } },
    cargo: [{ id: 'c1', text: 'Rope', checked: true }, { id: 'c2', text: 'Tar' }],
    story: `Story ${index}`,
    tools: [{ id: 'row-1', tool: 'Mallet', condition: 'worn', edge: 2 }],
    gm_notes: `GM note ${index}`,
    favour: { current: 2 },
  };
}

const creature = () => ({ gameSystem: system, values: { grit: 60, knack: 70, nerve: 40, knacks: [{ id: 'k1', knack_name: 'Climb', value: 70 }] }, ac: 0, speed: '', hpMax: 11, notes: 'Lurks.' });

beforeAll(async () => {
  await prisma.systemLog.updateMany({ where: { message: ADMIN_MFA_POLICY_MESSAGE }, data: { createdAt: new Date(Date.now() - 30 * DAY) } });
  if ((await prisma.systemLog.count({ where: { message: ADMIN_MFA_POLICY_MESSAGE } })) === 0) {
    await prisma.systemLog.create({ data: { level: 'INFO', message: ADMIN_MFA_POLICY_MESSAGE, createdAt: new Date(Date.now() - 30 * DAY) } });
  }
  resetAdminMfaPolicyCache();
  const adminUser = await createTestUser({ displayName: 'Timing admin', role: 'ADMIN' });
  const gm = await createTestUser({ displayName: 'Timing GM' });
  const player = await createTestUser({ displayName: 'Timing player' });
  users.push(adminUser.id, gm.id, player.id);
  admin = request.agent(app);
  expect((await admin.post('/api/auth/login').send({ email: adminUser.email, password: TEST_PASSWORD })).status).toBe(200);

  await installPackage(system, { change: withGmOnlyParts });
  for (let index = 0; index < CAMPAIGNS; index++) {
    const campaign = await createTestCampaign(gm.id, { gameSystem: system, name: `Timing table ${index}` });
    campaigns.push(campaign.id);
  }
  await prisma.campaignMembership.createMany({
    data: campaigns.flatMap((campaignId) => [
      { userId: gm.id, campaignId, role: 'GM' as const, characterIds: [] },
      { userId: player.id, campaignId, role: 'PLAYER' as const, characterIds: [] },
    ]),
  });
  for (let start = 0; start < CHARACTERS; start += 1000) {
    await prisma.character.createMany({
      data: Array.from({ length: 1000 }, (_, offset) => ({
        userId: player.id, campaignId: campaigns[(start + offset) % CAMPAIGNS], name: `Character ${start + offset}`, gameSystem: system, data: toJson(sheet(start + offset)),
      })),
    });
  }
  await prisma.characterTemplate.createMany({
    data: Array.from({ length: TEMPLATES }, (_, index) => ({ name: `Template ${index}`, gameSystem: system, data: toJson({ calling: 'pilot', grit: index }), createdById: gm.id })),
  });
  await prisma.creatureTemplate.createMany({
    data: Array.from({ length: CREATURES }, (_, index) => ({ name: `Creature ${index}`, gameSystem: system, campaignId: campaigns[index % CAMPAIGNS], statBlock: toJson(creature()) })),
  });
  for (let index = 0; index < MAPS; index++) {
    const tokens = Array.from({ length: TOKENS_PER_MAP }, () => ({
      id: randomUUID(), name: 'Gull', imageUrl: '', position: { x: 1, y: 1 }, size: { width: 1, height: 1 }, rotation: 0, layer: 'token',
      visible: true, locked: false, conditions: [], type: 'npc', statBlock: creature(),
    }));
    const map = await prisma.map.create({
      data: {
        campaignId: campaigns[index % CAMPAIGNS], name: `Map ${index}`, imageUrl: '/api/assets/maps/placeholder', baseLayerUrl: '/api/assets/maps/placeholder',
        width: 30, height: 30, gridSize: 50, annotations: toJson([]), wallSegments: toJson([]), tokens: toJson(tokens),
      },
    });
    if (index < CAMPAIGNS) await prisma.campaign.update({ where: { id: campaigns[index] }, data: { currentMapId: map.id } });
  }
});

afterAll(async () => {
  try {
    await prisma.campaign.updateMany({ where: { id: { in: campaigns } }, data: { currentMapId: null } });
    await prisma.map.deleteMany({ where: { campaignId: { in: campaigns } } });
    await prisma.character.deleteMany({ where: { userId: { in: users } } });
    await prisma.characterTemplate.deleteMany({ where: { createdById: { in: users } } });
    await prisma.creatureTemplate.deleteMany({ where: { campaignId: { in: campaigns } } });
    await uninstallPackage(system);
    await cleanupCampaigns(campaigns);
    await prisma.systemLog.deleteMany({ where: { userId: { in: users } } });
    await cleanupUsers(users);
  } finally {
    await prisma.$disconnect();
  }
});

describe('removing a package with 5,000 characters on it', () => {
  it('counts and converts everything well inside the time the removal is given', async () => {
    const counting = Date.now();
    const preview = await admin.get(`/api/admin/game-systems/${system}/removal`);
    const counted = Date.now() - counting;
    expect(preview.status).toBe(200);
    const counts = {
      campaigns: CAMPAIGNS, characters: CHARACTERS, characterTemplates: TEMPLATES, creatureTemplates: CREATURES, tokenTemplates: 0,
      tokens: MAPS * TOKENS_PER_MAP, gmOnlyToNotes: CHARACTERS * 3, gmOnlyDropped: 0, creatureValuesCut: 0, restToGmNotes: 0, restToFurtherSheets: 0, everyValueToGmNotes: 0,
      notesCreated: CHARACTERS, furtherCharactersCreated: 0, furtherTemplatesCreated: 0,
    };
    expect(preview.body).toEqual({ counts, inUse: true, unreadable: false });

    const removing = Date.now();
    const removed = await admin.delete(`/api/admin/game-systems/${system}`).send({ confirmId: system });
    const took = Date.now() - removing;
    expect(removed.status).toBe(200);
    expect(removed.body.counts).toEqual(counts);
    process.stdout.write(`Removal timing: counted in ${counted} ms, converted and removed in ${took} ms (limit ${REPLACING_TRANSACTION.timeout} ms)\n`);
    const budget = timeBudgetWithin(REPLACING_TRANSACTION.timeout / 2, REPLACING_TRANSACTION.timeout);
    expect(took).toBeLessThan(budget);
    expect(counted).toBeLessThan(budget);

    expect(await prisma.character.count({ where: { gameSystem: system } })).toBe(0);
    expect(await prisma.character.count({ where: { userId: { in: users }, gameSystem: null } })).toBe(CHARACTERS);
    expect(await prisma.personalNote.count({ where: { campaignId: { in: campaigns } } })).toBe(CHARACTERS);
    expect(await prisma.installedGameSystem.findUnique({ where: { id: system } })).toBeNull();
    const labelled = JSON.stringify([{ statBlock: { gameSystem: system } }]);
    const left = await prisma.$queryRaw<{ count: bigint }[]>`SELECT COUNT(*)::bigint AS count FROM "Map" WHERE "tokens" @> ${labelled}::jsonb`;
    expect(Number(left[0].count)).toBe(0);
  });
});
