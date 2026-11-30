/**
 * An installed package whose stored definition this server cannot read (one
 * a later version of CozyVTT wrote, or a row edited by hand) is never a dead
 * end: an update and a restore go ahead with nothing to compare against,
 * each value the new version has no place for moving to the sheet's values
 * no longer on the sheet under its stored key; and a removal converts what
 * is on it by the sheets and stat blocks alone, every value of a character
 * in a campaign to the GM's note. A value is the GM's unless the stored
 * definition proves its part open: written in a format this server knows,
 * with the part found and not marked for the GM. Two kinds of row are
 * tried: one of a later format, which proves nothing open, and one of this
 * format that the reader refuses for a key it does not know.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomBytes } from 'crypto';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { installPackage, packageOf, uninstallPackage } from '../../__tests__/helpers/installedPackage';
import { withGmOnlyParts } from '../../__tests__/helpers/gmOnlyPackage';
import { bytesOf, exampleCopy } from '../../validators/systemPackage/__fixtures__/refused/cases';
import { ADMIN_MFA_POLICY_MESSAGE, resetAdminMfaPolicyCache } from '../../services/adminMfaPolicy';
import { toJson } from '../../utils/prisma-json';

jest.setTimeout(120_000);

const app = createTestApp();
const DAY = 24 * 60 * 60 * 1000;
const ROOT = '/api/admin/game-systems';

type Sheet = Record<string, unknown>;

const users: string[] = [];
const campaigns: string[] = [];
const systems: string[] = [];
let admin: ReturnType<typeof request.agent>;
let owner: ReturnType<typeof request.agent>;
let gmId = '';
let ownerId = '';

const send = (method: 'post' | 'put', url: string, bytes: Buffer): request.Test =>
  admin[method](url).attach('file', bytes, { filename: 'package.json', contentType: 'application/json' });

/** How the stored definition cannot be read: a later format, or this format with a key the reader does not know. */
type Unreadable = 'laterFormat' | 'unknownKey';

/** The definition stored so the reader refuses it, its parts and marks as before. */
function unreadableDefinition(id: string, how: Unreadable): Sheet {
  const definition = JSON.parse(JSON.stringify(packageOf(id, withGmOnlyParts).definition)) as Sheet;
  return how === 'laterFormat' ? { ...definition, cozyVttPackage: 99 } : { ...definition, surprise: true };
}

/** The example with its GM-only parts, version 2.0.0, its motto taken away. */
function nextVersion(id: string): Buffer {
  const pkg = exampleCopy();
  pkg.id = id;
  withGmOnlyParts(pkg);
  pkg.version = '2.0.0';
  const identity = ((pkg.sheet as { sections: { fields?: { id: string }[] }[] }).sections[0].fields) ?? [];
  identity.splice(identity.findIndex((field) => field.id === 'motto'), 1);
  return bytesOf(pkg);
}

/** A package with GM-only parts whose stored definition is then made unreadable, with a campaign, a character in it, one in no campaign, and a creature. */
async function scene(how: Unreadable) {
  const id = `unread-${randomBytes(6).toString('hex')}`;
  systems.push(id);
  await installPackage(id, { change: withGmOnlyParts });
  const campaign = await createTestCampaign(gmId, { gameSystem: id, name: 'Unread table' });
  campaigns.push(campaign.id);
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gmId, campaignId: campaign.id, role: 'GM', characterIds: [] },
      { userId: ownerId, campaignId: campaign.id, role: 'PLAYER', characterIds: [] },
    ],
  });
  const sheet = (name: string): Sheet => ({
    name, motto: 'Read the water first', grit: 40, gm_notes: 'Owes the harbour master', mystery: 'a key no version names',
    tools: [{ id: 'row-1', tool: 'Skeleton key', condition: 'fine', edge: 3 }],
  });
  const inCampaign = await prisma.character.create({ data: { userId: ownerId, campaignId: campaign.id, name: 'Maren', gameSystem: id, data: toJson(sheet('Maren')) } });
  const lone = await prisma.character.create({ data: { userId: ownerId, name: 'Ilse', gameSystem: id, data: toJson(sheet('Ilse')) } });
  const creature = await prisma.creatureTemplate.create({
    data: { name: 'Gull', gameSystem: id, campaignId: campaign.id, statBlock: toJson({ gameSystem: id, values: { grit: 60 }, ac: 0, speed: '', hpMax: 11, notes: 'Lurks.' }) },
  });
  await prisma.installedGameSystem.update({ where: { id }, data: { definition: toJson(unreadableDefinition(id, how)) } });
  return { id, campaignId: campaign.id, inCampaignId: inCampaign.id, loneId: lone.id, creatureId: creature.id };
}

beforeAll(async () => {
  await prisma.systemLog.updateMany({ where: { message: ADMIN_MFA_POLICY_MESSAGE }, data: { createdAt: new Date(Date.now() - 30 * DAY) } });
  if ((await prisma.systemLog.count({ where: { message: ADMIN_MFA_POLICY_MESSAGE } })) === 0) {
    await prisma.systemLog.create({ data: { level: 'INFO', message: ADMIN_MFA_POLICY_MESSAGE, createdAt: new Date(Date.now() - 30 * DAY) } });
  }
  resetAdminMfaPolicyCache();
  const adminUser = await createTestUser({ role: 'ADMIN', displayName: 'Unread admin' });
  const gm = await createTestUser({ displayName: 'Unread GM' });
  const ownerUser = await createTestUser({ displayName: 'Unread owner' });
  users.push(adminUser.id, gm.id, ownerUser.id);
  gmId = gm.id;
  ownerId = ownerUser.id;
  admin = request.agent(app);
  expect((await admin.post('/api/auth/login').send({ email: adminUser.email, password: TEST_PASSWORD })).status).toBe(200);
  owner = request.agent(app);
  expect((await owner.post('/api/auth/login').send({ email: ownerUser.email, password: TEST_PASSWORD })).status).toBe(200);
});

afterAll(async () => {
  try {
    await prisma.character.deleteMany({ where: { userId: { in: users } } });
    await prisma.creatureTemplate.deleteMany({ where: { campaignId: { in: campaigns } } });
    for (const id of systems) await uninstallPackage(id);
    await cleanupCampaigns(campaigns);
    await prisma.systemLog.deleteMany({ where: { userId: { in: users } } });
    await cleanupUsers(users);
  } finally {
    await prisma.$disconnect();
  }
});

/** A sheet as stored now. */
const sheetOf = async (id: string): Promise<Sheet> => (await prisma.character.findUniqueOrThrow({ where: { id } })).data as Sheet;

/** The record entry of `key` on a sheet. */
const keptOf = (sheet: Sheet, key: string): Sheet | undefined => (sheet.retired as Record<string, Sheet> | undefined)?.[key];

describe('an installed package of this format that the reader refuses', () => {
  it('is updated: a value of a part found open moves to the record open, any other as the GM\'s', async () => {
    const at = await scene('unknownKey');
    const preview = await send('post', `${ROOT}/preview`, nextVersion(at.id));
    expect(preview.body.summary.installed).toMatchObject({ changes: null, updateRefused: false, refusal: null, retiredValues: { characters: { moved: 2, back: 0 } } });

    const res = await send('put', `${ROOT}/${at.id}`, nextVersion(at.id));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ message: 'Game system updated', changes: null, characters: 2, retiredValues: { characters: { moved: 2, back: 0 } } });
    const data = await sheetOf(at.inCampaignId);
    expect(data).toMatchObject({ name: 'Maren', grit: 40, gm_notes: 'Owes the harbour master', tools: [expect.objectContaining({ tool: 'Skeleton key' })] });
    expect(keptOf(data, 'motto')).toEqual(expect.objectContaining({ label: 'motto', value: 'Read the water first', version: '1.0.0' }));
    expect(keptOf(data, 'motto')).not.toHaveProperty('gmOnly');
    // No part of the stored definition has this key, so nothing proves it open.
    expect(keptOf(data, 'mystery')).toEqual(expect.objectContaining({ label: 'mystery', value: 'a key no version names', gmOnly: true }));
    // The new version is held: the sheet opens again.
    expect((await admin.get(`/api/game-systems/${at.id}/definition`)).status).toBe(200);
  });

  it('is updated to a version that opens a part it marks for the GM: the values move to the record as the GM\'s, and the opened part starts empty', async () => {
    const at = await scene('unknownKey');
    const pkg = exampleCopy();
    pkg.id = at.id;
    pkg.version = '2.0.0';
    // The example as it ships: the tools table, the GM's in the stored one, is open.
    const res = await send('put', `${ROOT}/${at.id}`, bytesOf(pkg));
    expect(res.status).toBe(200);
    const data = await sheetOf(at.inCampaignId);
    expect(data).not.toHaveProperty('tools');
    expect(keptOf(data, 'tools')).toEqual(expect.objectContaining({ label: 'tools', gmOnly: true }));
    expect(data.gm_notes).toBe('Owes the harbour master');
    // What a player is sent holds none of it.
    const opened = await owner.get(`/api/characters/${at.inCampaignId}`);
    expect(opened.status).toBe(200);
    const sent = JSON.stringify(opened.body);
    expect(sent).not.toContain('Skeleton key');
  });

  it('is restored to a readable earlier version with sheets on it', async () => {
    const at = await scene('unknownKey');
    const earlier = packageOf(at.id, (pkg) => { withGmOnlyParts(pkg); pkg.version = '0.9.0'; }).definition;
    await prisma.installedGameSystem.update({ where: { id: at.id }, data: { previousDefinition: toJson(earlier) } });
    const res = await admin.post(`${ROOT}/${at.id}/restore`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ message: 'Game system restored', changes: null, characters: 2 });
  });

  it('is removed: every value of a character in a campaign to the GM\'s note; elsewhere only the values of parts found open stay', async () => {
    const at = await scene('unknownKey');
    const counts = {
      campaigns: 1, characters: 2, characterTemplates: 0, creatureTemplates: 1, tokenTemplates: 0, tokens: 0,
      gmOnlyToNotes: 0, gmOnlyDropped: 3, creatureValuesCut: 0, restToGmNotes: 0, restToFurtherSheets: 0, everyValueToGmNotes: 1,
      notesCreated: 1, furtherCharactersCreated: 0, furtherTemplatesCreated: 0,
    };
    expect((await admin.get(`${ROOT}/${at.id}/removal`)).body).toEqual({ counts, inUse: true, unreadable: true });
    const res = await admin.delete(`${ROOT}/${at.id}`).send({ confirmId: at.id });
    expect({ status: res.status, body: res.body }).toEqual({ status: 200, body: { message: 'Game system removed', counts } });

    const inCampaign = await prisma.character.findUniqueOrThrow({ where: { id: at.inCampaignId } });
    expect(inCampaign.gameSystem).toBeNull();
    expect((inCampaign.data as { sections: Sheet[] }).sections).toEqual([expect.objectContaining({ id: 'values-with-gm' })]);
    const notes = await prisma.personalNote.findMany({ where: { campaignId: at.campaignId } });
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ userId: gmId, title: expect.stringContaining('Maren (') });
    for (const value of ['motto: Read the water first', 'gm_notes: Owes the harbour master', 'mystery: a key no version names', 'Skeleton key']) expect(notes[0].content).toContain(value);

    const lone = JSON.stringify(await sheetOf(at.loneId));
    expect(lone).toContain('motto: Read the water first');
    for (const gone of ['harbour master', 'a key no version names', 'Skeleton key']) expect(lone).not.toContain(gone);

    const creature = await prisma.creatureTemplate.findUniqueOrThrow({ where: { id: at.creatureId } });
    expect(creature.gameSystem).toBeNull();
    expect(creature.statBlock).toMatchObject({ notes: 'Lurks.\n\ngrit: 60' });
    expect(creature.statBlock).not.toHaveProperty('values');
    expect(await prisma.installedGameSystem.findUnique({ where: { id: at.id } })).toBeNull();
  });
});

describe('an installed package of a format this server does not know', () => {
  it('is updated: no part is proven open, so every value leaving or under a part the new version opens moves to the record as the GM\'s', async () => {
    const at = await scene('laterFormat');
    const res = await send('put', `${ROOT}/${at.id}`, nextVersion(at.id));
    expect(res.status).toBe(200);
    const data = await sheetOf(at.inCampaignId);
    // Open in the new version, so neither stays where everyone would read it.
    for (const key of ['name', 'grit', 'motto', 'mystery']) {
      expect(data).not.toHaveProperty(key);
      expect(keptOf(data, key)).toEqual(expect.objectContaining({ label: key, gmOnly: true }));
    }
    // The GM's in the new version: stays, the GM's still.
    expect(data).toMatchObject({ gm_notes: 'Owes the harbour master', tools: [expect.objectContaining({ tool: 'Skeleton key' })] });
    const opened = await owner.get(`/api/characters/${at.loneId}`);
    expect(opened.status).toBe(200);
    const sent = JSON.stringify(opened.body);
    for (const value of ['Read the water first', 'harbour master', 'Skeleton key']) expect(sent).not.toContain(value);
  });

  it('is removed: elsewhere than in a campaign no value is proven open, so each is dropped and counted', async () => {
    const at = await scene('laterFormat');
    const res = await admin.delete(`${ROOT}/${at.id}`).send({ confirmId: at.id });
    expect(res.status).toBe(200);
    expect(res.body.counts).toMatchObject({ everyValueToGmNotes: 1, gmOnlyDropped: 6 });
    const lone = JSON.stringify(await sheetOf(at.loneId));
    for (const gone of ['Ilse', 'Read the water first', 'harbour master', 'a key no version names', 'Skeleton key']) expect(lone).not.toContain(gone);
  });
});
