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

/**
 * Someone else's change of the campaign that is saved 60 ms after another change
 * comes to wait for it, or in 15 seconds where none does. The database does all
 * of it in one statement, so however late this process is, it is no longer.
 */
const savedInAMoment = () => prisma.$executeRawUnsafe(`
  DO $$ BEGIN
    PERFORM id FROM "Campaign" WHERE id = '${campaignId}' FOR UPDATE;
    FOR tries IN 1..3000 LOOP
      EXIT WHEN EXISTS (SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid)));
      PERFORM pg_sleep(0.005);
    END LOOP;
    PERFORM pg_sleep(0.06);
  END $$`);

it('is begun once where an ordinary change of somebody else’s takes 60 milliseconds more to be saved', async () => {
  // `then` is what sends it.
  const saving = savedInAMoment().then(() => undefined);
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
