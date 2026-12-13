/**
 * Setting a package's number back after a roll (`"afterRoll": "reset"`) is
 * a save of the character through PUT /api/characters/:id, the one the
 * page makes from the sheet as it read it again, with that field back at
 * its starting value and the version it read. The server checks it as it
 * checks any save: the owner and the campaign's GM may make it, another
 * player, a spectator, the owner made a spectator and a stranger may not; one made from a
 * version changed since is refused; and a player's keeps the GM's notes.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomBytes } from 'crypto';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { bytesOf, exampleCopy } from '../../validators/systemPackage/__fixtures__/refused/cases';
import type { JsonValue } from '../../validators/systemPackage/canonical';
import { ADMIN_MFA_POLICY_MESSAGE, resetAdminMfaPolicyCache } from '../../services/adminMfaPolicy';
import { toJson } from '../../utils/prisma-json';

jest.setTimeout(120_000);

type Json = { [key: string]: JsonValue };
type Agent = ReturnType<typeof request.agent>;
type Member = { id: string; agent: Agent };

const app = createTestApp();
const DAY = 24 * 60 * 60 * 1000;
const ROOT = '/api/admin/game-systems';

const users: string[] = [];
const campaigns: string[] = [];
const systems: string[] = [];

let admin: Member;
let gm: Member;
let owner: Member;
let other: Member;
let watcher: Member;
let stranger: Member;
let campaignId: string;
let system: { id: string; checksum: string };

async function signedIn(displayName: string, role?: 'ADMIN'): Promise<Member> {
  const user = await createTestUser({ displayName, ...(role ? { role } : {}) });
  users.push(user.id);
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
  return { id: user.id, agent };
}

/** The example, whose Makings has an Extra dice that goes back after a roll. */
function withExtraDice(id: string): Buffer {
  const pkg = exampleCopy();
  pkg.id = id;
  const makings = ((pkg.sheet as Json).sections as Json[]).find((section) => section.id === 'makings');
  if (makings === undefined || !Array.isArray(makings.fields)) throw new Error('The example has changed');
  expect(makings.fields).toContainEqual(expect.objectContaining({ id: 'extra_dice', type: 'number', default: 0, afterRoll: 'reset' }));
  return bytesOf(pkg);
}

const SHEET = { name: 'Maren Tolk', calling: 'pilot', grit: 40, extra_dice: 2, story: 'Born on the tide flats', gm_notes: 'Owes the harbour master a favour' };
/** The sheet a player is sent: no GM's notes. */
const { gm_notes: _gmNotes, ...PLAYERS_SHEET } = SHEET;

async function characterOf(userId: string) {
  return prisma.character.create({ data: { userId, campaignId, name: 'Maren Tolk', gameSystem: system.id, data: toJson(SHEET) } });
}

const stored = (id: string) => prisma.character.findUniqueOrThrow({ where: { id }, select: { data: true, updatedAt: true } });

/** What the page sends to set Extra dice back: the sheet as it read it, that field at 0, and the version it read. */
async function resetBody(id: string, sheet: Record<string, unknown>) {
  const { updatedAt } = await stored(id);
  return { data: { ...sheet, extra_dice: 0 }, updatedAt: updatedAt.toISOString(), gameSystem: system.id, systemChecksum: system.checksum };
}

beforeAll(async () => {
  // As adminGameSystems.e2e.test.ts: the two-factor policy started long ago, so an administrator made now is within it.
  await prisma.systemLog.updateMany({ where: { message: ADMIN_MFA_POLICY_MESSAGE }, data: { createdAt: new Date(Date.now() - 30 * DAY) } });
  if ((await prisma.systemLog.count({ where: { message: ADMIN_MFA_POLICY_MESSAGE } })) === 0) {
    await prisma.systemLog.create({ data: { level: 'INFO', message: ADMIN_MFA_POLICY_MESSAGE, createdAt: new Date(Date.now() - 30 * DAY) } });
  }
  resetAdminMfaPolicyCache();
  // One after another: sign-ins at once are refused as too many password checks.
  admin = await signedIn('Reset admin', 'ADMIN');
  gm = await signedIn('Reset GM');
  owner = await signedIn('Reset owner');
  other = await signedIn('Reset other player');
  watcher = await signedIn('Reset watcher');
  stranger = await signedIn('Reset stranger');
  const campaign = await createTestCampaign(gm.id, { name: 'Reset table' });
  campaignId = campaign.id;
  campaigns.push(campaignId);
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gm.id, campaignId, role: 'GM', characterIds: [] },
      { userId: owner.id, campaignId, role: 'PLAYER', characterIds: [] },
      { userId: other.id, campaignId, role: 'PLAYER', characterIds: [] },
      { userId: watcher.id, campaignId, role: 'SPECTATOR', characterIds: [] },
    ],
  });
  const id = `reset-${randomBytes(6).toString('hex')}`;
  systems.push(id);
  const imported = await admin.agent.post(ROOT).attach('file', withExtraDice(id), { filename: 'package.json', contentType: 'application/json' });
  expect(imported.status).toBe(201);
  const listed = (await owner.agent.get('/api/game-systems')).body.systems as { id: string; checksum: string | null }[];
  const checksum = listed.find((row) => row.id === id)?.checksum;
  if (checksum == null) throw new Error(`${id} is not listed`);
  system = { id, checksum };
});

afterAll(async () => {
  try {
    await prisma.character.deleteMany({ where: { userId: { in: users } } });
    await prisma.installedGameSystem.deleteMany({ where: { id: { in: systems } } });
    await cleanupCampaigns(campaigns);
    await prisma.systemLog.deleteMany({ where: { userId: { in: users } } });
    await cleanupUsers(users);
  } finally {
    await prisma.$disconnect();
  }
});

describe('the save that sets a number back after a roll', () => {
  it('is taken from the owner, and changes that field alone, the GM\'s notes kept', async () => {
    const character = await characterOf(owner.id);
    const res = await owner.agent.put(`/api/characters/${character.id}`).send(await resetBody(character.id, PLAYERS_SHEET));
    expect(res.status).toBe(200);
    expect((await stored(character.id)).data).toEqual({ ...SHEET, extra_dice: 0 });
  });

  it('is taken from the campaign\'s GM', async () => {
    const character = await characterOf(owner.id);
    const res = await gm.agent.put(`/api/characters/${character.id}`).send(await resetBody(character.id, SHEET));
    expect(res.status).toBe(200);
    expect((await stored(character.id)).data).toEqual({ ...SHEET, extra_dice: 0 });
  });

  it('is refused for another player, a spectator, a stranger and the owner made a spectator, and nothing is written', async () => {
    const character = await characterOf(owner.id);
    const before = await stored(character.id);
    const body = await resetBody(character.id, PLAYERS_SHEET);
    expect((await other.agent.put(`/api/characters/${character.id}`).send(body)).status).toBe(403);
    expect((await watcher.agent.put(`/api/characters/${character.id}`).send(body)).status).toBe(403);
    expect((await stranger.agent.put(`/api/characters/${character.id}`).send(body)).status).toBe(404);
    await prisma.campaignMembership.update({ where: { userId_campaignId: { userId: owner.id, campaignId } }, data: { role: 'SPECTATOR' } });
    try {
      const res = await owner.agent.put(`/api/characters/${character.id}`).send(body);
      expect({ status: res.status, message: res.body.message }).toEqual({ status: 403, message: 'Spectators cannot edit a character in this campaign' });
    } finally {
      await prisma.campaignMembership.update({ where: { userId_campaignId: { userId: owner.id, campaignId } }, data: { role: 'PLAYER' } });
    }
    expect(await stored(character.id)).toEqual(before);
  });

  it('is refused when the character changed since it was read, so a save made in between is kept', async () => {
    const character = await characterOf(owner.id);
    const body = await resetBody(character.id, PLAYERS_SHEET);
    const between = await gm.agent.put(`/api/characters/${character.id}`).send({ ...(await resetBody(character.id, SHEET)), data: { ...SHEET, story: 'Changed by the GM' } });
    expect(between.status).toBe(200);
    const res = await owner.agent.put(`/api/characters/${character.id}`).send(body);
    expect(res.status).toBe(409);
    expect((await stored(character.id)).data).toEqual({ ...SHEET, story: 'Changed by the GM' });
  });
});
