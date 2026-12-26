/**
 * Who may delete a campaign is asked again once its deletion has its row.
 *
 * The deletion waits for whoever holds the campaign, for as long as two
 * minutes. An administrator who lost the role in that time, or an owner whose
 * campaign had become someone else's, still deleted it with its files, and a
 * second delete that waited for the first was answered 500.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import fs from 'fs';
import type { Prisma } from '@prisma/client';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { askedWhileHeld } from '../../__tests__/helpers/lockWaits';
import { getFilePath } from '../../utils/fileUtils';

jest.setTimeout(30_000);

const app = createTestApp();
type Agent = ReturnType<typeof request.agent>;
type Person = { id: string; agent: Agent };
let owner: Person;
let admin: Person;
let other: Person;
let campaignId: string;

beforeAll(async () => {
  const signedIn = async (displayName: string, role: 'USER' | 'ADMIN' = 'USER'): Promise<Person> => {
    const user = await createTestUser({ displayName, role });
    const agent = request.agent(app);
    expect((await agent.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
    return { id: user.id, agent };
  };
  [owner, admin, other] = [await signedIn('Owner'), await signedIn('Admin', 'ADMIN'), await signedIn('Other')];
});

beforeEach(async () => {
  await prisma.user.update({ where: { id: admin.id }, data: { platformRole: 'ADMIN' } });
  campaignId = (await createTestCampaign(owner.id, { name: 'Judged again' })).id;
  await prisma.campaignMembership.create({ data: { userId: owner.id, campaignId, role: 'GM', characterIds: [] } });
});

afterEach(async () => {
  const mine = { uploadedById: { in: [owner.id, admin.id, other.id] } };
  for (const { filePath } of await prisma.asset.findMany({ where: mine })) fs.rmSync(filePath, { force: true });
  await prisma.asset.deleteMany({ where: mine });
  await cleanupCampaigns([campaignId]);
});

afterAll(async () => {
  await cleanupUsers([owner.id, admin.id, other.id]);
  await prisma.$disconnect();
});

/** A map picture of the campaign that nothing uses, uploaded by `person`. */
async function picture(person: Person) {
  const folder = getFilePath('MAP', 'CAMPAIGN', campaignId);
  const name = `${randomUUID()}.png`;
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(`${folder}/${name}`, 'as it was');
  return prisma.asset.create({
    data: { type: 'MAP', scope: 'CAMPAIGN', campaignId, uploadedById: person.id, filename: name, originalName: name, mimeType: 'image/png', fileSize: 9, filePath: `${folder}/${name}`, name: 'Cellar' },
  });
}

const held = (tx: Prisma.TransactionClient) => tx.$queryRaw`SELECT id FROM "Campaign" WHERE id = ${campaignId} FOR UPDATE`;
const remove = ({ agent }: Person, deleteFiles?: string[]) => agent.delete(`/api/campaigns/${campaignId}`).send(deleteFiles ? { deleteFiles } : {}).timeout(12_000);
const answered = ({ status, body }: request.Response) => ({ status, body: body as unknown });
const FORBIDDEN = { status: 403, body: { error: 'Forbidden', message: 'Only the campaign owner or admin can delete this campaign' } };

const nothing = async () => undefined;

type Change = (tx: Prisma.TransactionClient) => Promise<unknown>;
const LOST: [what: string, who: () => Person, lock: Change, meanwhile: () => Promise<unknown>][] = [
  ['an administrator who is one no more', () => admin, held, () => prisma.user.update({ where: { id: admin.id }, data: { platformRole: 'USER' } })],
  // The owner is a column of the row that is held, so it changes with the lock.
  ['an owner whose campaign is someone else’s by then', () => owner, (tx) => tx.campaign.update({ where: { id: campaignId }, data: { ownerId: other.id } }), nothing],
];

it.each(LOST)('is refused to %s, and nothing goes', async (_what, who, lock, meanwhile) => {
  const its = await picture(owner);
  const asked = await askedWhileHeld(prisma, { lock, ask: () => remove(who(), [its.id]), meanwhile });
  expect(answered(asked)).toEqual(FORBIDDEN);
  expect(await prisma.campaign.count({ where: { id: campaignId } })).toBe(1);
  expect(await prisma.asset.findUnique({ where: { id: its.id } })).toMatchObject({ scope: 'CAMPAIGN', campaignId });
  expect(fs.existsSync(its.filePath)).toBe(true);
});

it.each<[string, () => Person]>([['its owner', () => owner], ['an administrator', () => admin]])('deletes it for %s, however long it waited, with the files asked for', async (_what, who) => {
  const its = await picture(owner);
  const asked = await askedWhileHeld(prisma, { lock: held, ask: () => remove(who(), [its.id]), meanwhile: nothing });
  expect(answered(asked)).toEqual({ status: 200, body: { message: 'Campaign deleted successfully', deletedFiles: 1 } });
  expect(await prisma.campaign.count({ where: { id: campaignId } })).toBe(0);
  expect(fs.existsSync(its.filePath)).toBe(false);
});

it('gives others’ files back to them, where its owner was an administrator as it was sent and is not by then', async () => {
  await prisma.campaign.update({ where: { id: campaignId }, data: { ownerId: admin.id } });
  const its = await picture(other);
  const asked = await askedWhileHeld(prisma, {
    lock: held, ask: () => remove(admin, [its.id]), meanwhile: () => prisma.user.update({ where: { id: admin.id }, data: { platformRole: 'USER' } }),
  });
  expect(answered(asked)).toEqual({ status: 200, body: { message: 'Campaign deleted successfully', deletedFiles: 0 } });
  expect(await prisma.asset.findUnique({ where: { id: its.id } })).toMatchObject({ scope: 'USER', campaignId: null, uploadedById: other.id });
  expect(fs.existsSync(its.filePath)).toBe(true);
});

it('gives others’ files back to them, where its owner was its GM as it was sent and is not by then', async () => {
  const its = await picture(other);
  const seat = { userId_campaignId: { userId: owner.id, campaignId } };
  const asked = await askedWhileHeld(prisma, {
    lock: held, ask: () => remove(owner, [its.id]), meanwhile: () => prisma.campaignMembership.update({ where: seat, data: { role: 'PLAYER' } }),
  });
  expect(answered(asked)).toEqual({ status: 200, body: { message: 'Campaign deleted successfully', deletedFiles: 0 } });
  expect(await prisma.asset.findUnique({ where: { id: its.id } })).toMatchObject({ scope: 'USER', campaignId: null, uploadedById: other.id });
  expect(fs.existsSync(its.filePath)).toBe(true);
});

it('answers a second delete that waited for the first that there is no such campaign', async () => {
  const asked = await askedWhileHeld(prisma, {
    lock: (tx) => tx.campaign.delete({ where: { id: campaignId } }), ask: () => remove(owner), meanwhile: nothing,
  });
  expect(answered(asked)).toEqual({ status: 404, body: { error: 'Not Found', message: 'Campaign not found' } });
});
