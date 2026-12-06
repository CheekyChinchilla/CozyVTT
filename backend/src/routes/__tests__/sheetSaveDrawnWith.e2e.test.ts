/**
 * A character or character template save names the game system its sheet
 * was drawn on, and for a package the checksum of the definition it was
 * drawn with. A save drawn on a package an administrator has since removed,
 * converting the sheet to a Flexible one, or with a version an update has
 * since replaced, is refused with 409 GAME_SYSTEM_CHANGED, and nothing is
 * written: the page carries its changes over to the newest version, or says
 * to open the sheet again. A save naming a system the sheet was never on is
 * refused with 400, as a change of system.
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
type Sheet = Record<string, unknown>;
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
let campaignId: string;

async function signedIn(displayName: string, role?: 'ADMIN'): Promise<Member> {
  const user = await createTestUser({ displayName, ...(role ? { role } : {}) });
  users.push(user.id);
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
  return { id: user.id, agent };
}

/** The example under `id`, with `change` made to it, as a file's bytes. */
function fileOf(id: string, change: (pkg: Json) => void = () => {}): Buffer {
  const pkg = exampleCopy();
  pkg.id = id;
  change(pkg);
  return bytesOf(pkg);
}

const send = (method: 'post' | 'put', url: string, bytes: Buffer): request.Test =>
  admin.agent[method](url).attach('file', bytes, { filename: 'package.json', contentType: 'application/json' });

/** Version 2.0.0 of the example, without its motto. */
function withoutMotto(pkg: Json): void {
  pkg.version = '2.0.0';
  for (const section of (pkg.sheet as Json).sections as Json[]) {
    if (Array.isArray(section.fields)) section.fields = (section.fields as Json[]).filter((field) => field.id !== 'motto');
  }
}

/** Imports the example under a new id; answers the id and the checksum the server lists it by. */
async function imported(): Promise<{ id: string; checksum: string }> {
  const id = `drawn-${randomBytes(6).toString('hex')}`;
  systems.push(id);
  expect((await send('post', ROOT, fileOf(id))).status).toBe(201);
  return { id, checksum: await listedChecksum(id) };
}

/** The checksum GET /api/game-systems lists the package by, as a page holds it. */
async function listedChecksum(id: string): Promise<string> {
  const res = await owner.agent.get('/api/game-systems');
  const row = (res.body.systems as { id: string; checksum: string | null }[]).find((system) => system.id === id);
  if (row?.checksum == null) throw new Error(`${id} is not listed`);
  return row.checksum;
}

async function removed(id: string): Promise<void> {
  expect((await admin.agent.delete(`${ROOT}/${id}`).send({ confirmId: id })).status).toBe(200);
}

/** A sheet of the example with a value in its GM's notes. */
const OPEN: Sheet = { name: 'Maren Tolk', calling: 'pilot', grit: 40, story: 'Born on the tide flats' };
const WITH_GM_NOTES: Sheet = { ...OPEN, gm_notes: 'Owes the harbour master a favour' };

/** The owner's character in the campaign, as stored. */
async function characterOn(system: string, data: Sheet = WITH_GM_NOTES) {
  const character = await prisma.character.create({ data: { userId: owner.id, campaignId, name: 'Maren Tolk', gameSystem: system, data: toJson(data) } });
  await prisma.campaignMembership.update({ where: { userId_campaignId: { userId: owner.id, campaignId } }, data: { characterIds: { push: character.id } } });
  return character;
}

const templateOn = (system: string, data: Sheet = OPEN) =>
  prisma.characterTemplate.create({ data: { name: 'Harbour pilot', gameSystem: system, data: toJson(data), createdById: gm.id } });

const storedCharacter = (id: string) =>
  prisma.character.findUniqueOrThrow({ where: { id }, select: { gameSystem: true, data: true, updatedAt: true } });
const storedTemplate = (id: string) =>
  prisma.characterTemplate.findUniqueOrThrow({ where: { id }, select: { gameSystem: true, data: true, updatedAt: true } });

const answer = (res: request.Response) => ({ status: res.status, code: res.body.code });

beforeAll(async () => {
  // As adminGameSystems.e2e.test.ts: the two-factor policy started long ago, so an administrator made now is within it.
  await prisma.systemLog.updateMany({ where: { message: ADMIN_MFA_POLICY_MESSAGE }, data: { createdAt: new Date(Date.now() - 30 * DAY) } });
  if ((await prisma.systemLog.count({ where: { message: ADMIN_MFA_POLICY_MESSAGE } })) === 0) {
    await prisma.systemLog.create({ data: { level: 'INFO', message: ADMIN_MFA_POLICY_MESSAGE, createdAt: new Date(Date.now() - 30 * DAY) } });
  }
  resetAdminMfaPolicyCache();
  // One after another: sign-ins at once are refused as too many password checks.
  admin = await signedIn('Drawn admin', 'ADMIN');
  gm = await signedIn('Drawn GM');
  owner = await signedIn('Drawn owner');
  const campaign = await createTestCampaign(gm.id, { name: 'Drawn table' });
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
    await prisma.personalNote.deleteMany({ where: { campaignId: { in: campaigns } } });
    await prisma.character.deleteMany({ where: { userId: { in: users } } });
    await prisma.characterTemplate.deleteMany({ where: { createdById: { in: users } } });
    await prisma.installedGameSystem.deleteMany({ where: { id: { in: systems } } });
    await cleanupCampaigns(campaigns);
    await prisma.systemLog.deleteMany({ where: { userId: { in: users } } });
    await cleanupUsers(users);
  } finally {
    await prisma.$disconnect();
  }
});

describe('a save drawn on a package that was removed since', () => {
  it('by the GM, with the version the conversion left, is refused, and the GM\'s text is not put on the Flexible sheet', async () => {
    const { id } = await imported();
    const character = await characterOn(id);
    await removed(id);
    const converted = await storedCharacter(character.id);
    const res = await gm.agent.put(`/api/characters/${character.id}`).send({
      data: { ...WITH_GM_NOTES, gm_notes: 'Written on the old page after the removal' },
      gameSystem: id,
      updatedAt: converted.updatedAt.toISOString(),
    });
    expect(answer(res)).toEqual({ status: 409, code: 'GAME_SYSTEM_CHANGED' });
    expect(await storedCharacter(character.id)).toEqual(converted);
  });

  it('with no version is refused, and the converted sections stay', async () => {
    const { id } = await imported();
    const character = await characterOn(id);
    await removed(id);
    const converted = await storedCharacter(character.id);
    const res = await owner.agent.put(`/api/characters/${character.id}`).send({ data: { ...OPEN, story: 'Written on the old page' }, gameSystem: id });
    expect(answer(res)).toEqual({ status: 409, code: 'GAME_SYSTEM_CHANGED' });
    expect(await storedCharacter(character.id)).toEqual(converted);
  });

  it('of a template, with or without its version, is refused, and the converted template stays', async () => {
    const { id } = await imported();
    const template = await templateOn(id);
    await removed(id);
    const converted = await storedTemplate(template.id);
    for (const version of [{}, { updatedAt: converted.updatedAt.toISOString() }]) {
      const res = await gm.agent.put(`/api/character-templates/${template.id}`).send({ data: { ...OPEN, calling: 'chandler' }, gameSystem: id, ...version });
      expect(answer(res)).toEqual({ status: 409, code: 'GAME_SYSTEM_CHANGED' });
    }
    expect(await storedTemplate(template.id)).toEqual(converted);
  });

  it('naming a system the sheet was never on is refused as a change of system', async () => {
    const { id } = await imported();
    const character = await characterOn(id);
    const template = await templateOn(id);
    await removed(id);
    const before = [await storedCharacter(character.id), await storedTemplate(template.id)];
    for (const named of ['FANTASY_D20', 'drawn-never-installed']) {
      const toCharacter = await owner.agent.put(`/api/characters/${character.id}`).send({ data: { sections: [] }, gameSystem: named });
      expect({ named, status: toCharacter.status, message: toCharacter.body.message }).toEqual({
        named, status: 400, message: 'Cannot change game system after character creation. Create a new character instead.',
      });
      const toTemplate = await gm.agent.put(`/api/character-templates/${template.id}`).send({ data: { sections: [] }, gameSystem: named });
      expect({ named, status: toTemplate.status, message: toTemplate.body.message }).toEqual({
        named, status: 400, message: 'Cannot change the game system of a template. Create a new template instead.',
      });
    }
    expect([await storedCharacter(character.id), await storedTemplate(template.id)]).toEqual(before);
  });
});

describe('a save drawn with a version of its package that an update replaced since', () => {
  it('of a character, though the character is the version loaded, is refused, and nothing typed is lost unseen', async () => {
    const { id, checksum: drawnWith } = await imported();
    const character = await characterOn(id, OPEN);
    expect((await send('put', `${ROOT}/${id}`, fileOf(id, withoutMotto))).status).toBe(200);
    const loaded = await storedCharacter(character.id);
    const body = { data: { ...OPEN, motto: 'Typed on the page drawn with the old version' }, gameSystem: id, updatedAt: loaded.updatedAt.toISOString() };

    const res = await owner.agent.put(`/api/characters/${character.id}`).send({ ...body, systemChecksum: drawnWith });
    expect(answer(res)).toEqual({ status: 409, code: 'GAME_SYSTEM_CHANGED' });
    expect(await storedCharacter(character.id)).toEqual(loaded);

    const now = await listedChecksum(id);
    expect(now).not.toBe(drawnWith);
    const saved = await owner.agent.put(`/api/characters/${character.id}`).send({ ...body, data: { ...OPEN, story: 'Saved from the new version' }, systemChecksum: now });
    expect(saved.status).toBe(200);
  });

  it('of a template is refused the same way', async () => {
    const { id, checksum: drawnWith } = await imported();
    const template = await templateOn(id);
    expect((await send('put', `${ROOT}/${id}`, fileOf(id, withoutMotto))).status).toBe(200);
    const loaded = await storedTemplate(template.id);
    const res = await gm.agent.put(`/api/character-templates/${template.id}`).send({
      data: { ...OPEN, motto: 'Typed on the old page' }, gameSystem: id, systemChecksum: drawnWith, updatedAt: loaded.updatedAt.toISOString(),
    });
    expect(answer(res)).toEqual({ status: 409, code: 'GAME_SYSTEM_CHANGED' });
    expect(await storedTemplate(template.id)).toEqual(loaded);
  });
});
