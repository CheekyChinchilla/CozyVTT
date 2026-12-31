/**
 * A change that meets a row someone has for a moment is made once they are
 * done, and is not undone and begun again for it.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns } from '../../__tests__/helpers/db';
import { soon } from '../../__tests__/helpers/soon';
import { changesWaiting, changeThatWaits } from '../changeThatWaits';

let gmId: string;
let campaignId: string;

beforeAll(async () => {
  gmId = (await createTestUser({ displayName: 'GM' })).id;
  campaignId = (await createTestCampaign(gmId, { name: 'Held for a moment' })).id;
});

afterAll(async () => {
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId]);
  await prisma.$disconnect();
});

const nobodyHasIt = async () => (await prisma.$queryRaw<unknown[]>`SELECT id FROM "Campaign" WHERE id = ${campaignId} FOR UPDATE SKIP LOCKED`).length === 1;

it('is begun once where an ordinary change of somebody else’s takes a tenth of a second to be saved', async () => {
  // The database keeps the time, so that a busy test process does not lengthen it.
  const saving = prisma.$transaction([
    prisma.$queryRaw`SELECT id FROM "Campaign" WHERE id = ${campaignId} FOR UPDATE`,
    prisma.$queryRaw`SELECT 1 AS slept FROM pg_sleep(0.1)`,
  ]);
  await soon(async () => !(await nobodyHasIt()));

  let begun = 0;
  await changeThatWaits(gmId, async (tx) => {
    begun += 1;
    await tx.campaign.update({ where: { id: campaignId }, data: { description: 'Changed' } });
  });
  await saving;

  expect(begun).toBe(1);
  expect(changesWaiting()).toBe(0);
  expect((await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } })).description).toBe('Changed');
});
