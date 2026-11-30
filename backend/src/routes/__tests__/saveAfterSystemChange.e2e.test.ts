/**
 * A save of a character or a character template that was checked against
 * one game system and reaches its write after the row was moved to another,
 * as the removal of a game system package converts its sheets to Flexible
 * ones, is refused as a save of an older version is. The old sheet would
 * otherwise be written over the converted one, and the Flexible sheet's
 * layout takes a package's keys as keys of its own, so the converted
 * sections would be gone.
 *
 * The conversion is stood in for: a transaction takes the row's lock, as the
 * removal does, the save is sent and waits for it, and the row is converted
 * and the lock let go.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomBytes } from 'crypto';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { installPackage, uninstallPackage } from '../../__tests__/helpers/installedPackage';
import { withGmOnlyParts } from '../../__tests__/helpers/gmOnlyPackage';
import { prisma as appPrisma } from '../../config/database';
import { toJson } from '../../utils/prisma-json';

jest.setTimeout(60_000);

const app = createTestApp();
const system = `raced-${randomBytes(6).toString('hex')}`;
const users: string[] = [];
const campaigns: string[] = [];

type Agent = ReturnType<typeof request.agent>;
let gm: { id: string; agent: Agent };
let owner: { id: string; agent: Agent };
let campaignId: string;

const OPEN = { name: 'Maren Tolk', calling: 'pilot', grit: 40, story: 'Born on the tide flats' };
const CONVERTED = { sections: [{ id: 'story', title: 'Story so far', type: 'text', value: 'Born on the tide flats' }] };

async function signedIn(displayName: string): Promise<{ id: string; agent: Agent }> {
  const user = await createTestUser({ displayName });
  users.push(user.id);
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
  return { id: user.id, agent };
}

/** Until a query on `table` waits for a lock in this database, and a moment has passed. */
async function untilWaiting(table: string): Promise<void> {
  const started = Date.now();
  for (let tries = 0; tries < 200; tries++) {
    const waiting = await prisma.$queryRaw<{ count: bigint }[]>`
      SELECT COUNT(*)::bigint AS count FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE ${`%"${table}"%`}`;
    if (Number(waiting[0]?.count ?? 0) > 0 && Date.now() - started > 300) return;
    await new Promise((resolve) => { setTimeout(resolve, 50); });
  }
}

/**
 * Holds the row's lock, sends `save`, waits until it is waiting for the
 * lock, then moves the row off the package with a Flexible sheet, as the
 * removal does, and answers the save's answer.
 */
async function raced(table: 'Character' | 'CharacterTemplate', id: string, save: () => Promise<request.Response>): Promise<request.Response> {
  let saved: Promise<request.Response> | null = null;
  await appPrisma.$transaction(async (tx) => {
    if (table === 'Character') await tx.$queryRaw`SELECT id FROM "Character" WHERE id = ${id} FOR UPDATE`;
    else await tx.$queryRaw`SELECT id FROM "CharacterTemplate" WHERE id = ${id} FOR UPDATE`;
    saved = save();
    await untilWaiting(table);
    if (table === 'Character') await tx.character.update({ where: { id }, data: { gameSystem: null, data: toJson(CONVERTED) } });
    else await tx.characterTemplate.update({ where: { id }, data: { gameSystem: null, data: toJson(CONVERTED) } });
  }, { timeout: 30_000 });
  const res = await (saved as Promise<request.Response> | null);
  if (res === null) throw new Error('no save was sent');
  return res;
}

beforeAll(async () => {
  await installPackage(system, { change: withGmOnlyParts });
  gm = await signedIn('Raced GM');
  owner = await signedIn('Raced owner');
  const campaign = await createTestCampaign(gm.id, { gameSystem: system });
  campaignId = campaign.id;
  campaigns.push(campaignId);
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gm.id, campaignId, role: 'GM', characterIds: [] },
      { userId: owner.id, campaignId, role: 'PLAYER', characterIds: [] },
    ],
  });
});

afterAll(async () => {
  try {
    await prisma.character.deleteMany({ where: { userId: { in: users } } });
    await prisma.characterTemplate.deleteMany({ where: { createdById: { in: users } } });
    await uninstallPackage(system);
    await cleanupCampaigns(campaigns);
    await cleanupUsers(users);
  } finally {
    await prisma.$disconnect();
  }
});

describe('a save that reaches its write after the character left its game system', () => {
  it.each([
    ['by the owner, whose save keeps the GM\'s parts under the row\'s lock', () => owner, false],
    ['by the GM, whose save is written as sent', () => gm, false],
    ['with the version it was loaded at', () => gm, true],
  ])('%s is refused, and the converted sheet stays', async (_who, member, withVersion) => {
    const character = await prisma.character.create({ data: { userId: owner.id, campaignId, name: 'Maren Tolk', gameSystem: system, data: toJson(OPEN) } });
    await prisma.campaignMembership.update({ where: { userId_campaignId: { userId: owner.id, campaignId } }, data: { characterIds: { push: character.id } } });
    const body = { data: { ...OPEN, story: 'Written while it was converted' }, ...(withVersion ? { updatedAt: character.updatedAt.toISOString() } : {}) };
    const res = await raced('Character', character.id, () => member().agent.put(`/api/characters/${character.id}`).send(body).then((answer) => answer));
    expect({ status: res.status, code: res.body.code }).toEqual({ status: 409, code: 'CHARACTER_CHANGED' });
    const stored = await prisma.character.findUniqueOrThrow({ where: { id: character.id } });
    expect({ gameSystem: stored.gameSystem, data: stored.data }).toEqual({ gameSystem: null, data: CONVERTED });
  });

  it('a save that comes after is checked as the Flexible sheet it now is', async () => {
    const character = await prisma.character.create({ data: { userId: owner.id, name: 'Lone', gameSystem: null, data: toJson(CONVERTED) } });
    const res = await owner.agent.put(`/api/characters/${character.id}`).send({ data: { sections: [] } });
    expect(res.status).toBe(200);
  });
});

describe('a save of a template that reaches its write after the template left its game system', () => {
  it.each([['with no version', false], ['with the version it was loaded at', true]])('%s is refused, and the converted sheet stays', async (_how, withVersion) => {
    const template = await prisma.characterTemplate.create({ data: { name: 'Harbour pilot', gameSystem: system, data: toJson({ calling: 'pilot' }), createdById: gm.id } });
    const body = { data: { calling: 'chandler' }, ...(withVersion ? { updatedAt: template.updatedAt.toISOString() } : {}) };
    const res = await raced('CharacterTemplate', template.id, () => gm.agent.put(`/api/character-templates/${template.id}`).send(body).then((answer) => answer));
    expect({ status: res.status, code: res.body.code }).toEqual({ status: 409, code: 'TEMPLATE_CHANGED' });
    const stored = await prisma.characterTemplate.findUniqueOrThrow({ where: { id: template.id } });
    expect({ gameSystem: stored.gameSystem, data: stored.data }).toEqual({ gameSystem: null, data: CONVERTED });
  });
});
