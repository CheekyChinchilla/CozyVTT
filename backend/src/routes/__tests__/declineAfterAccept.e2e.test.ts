/**
 * An invitation is answered once. One declined while it was being accepted,
 * in another tab or by a second press, ended as declined with its person in
 * the campaign; one the GM withdrew meanwhile was answered with a failure of
 * the server.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import type { Prisma } from '@prisma/client';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns } from '../../__tests__/helpers/db';
import { askedWhileHeld } from '../../__tests__/helpers/lockWaits';
import { signedIn } from '../../__tests__/helpers/signedIn';

const app = createTestApp();
let [keeper, invited]: { id: string; email: string }[] = [];
let campaignId: string;
let id: string;

beforeEach(async () => {
  [keeper, invited] = [await createTestUser({ displayName: 'Keeper' }), await createTestUser({ displayName: 'Invited' })];
  campaignId = (await createTestCampaign(keeper.id, { name: 'Invited to' })).id;
  ({ id } = await prisma.campaignInvitation.create({ data: { campaignId, userId: invited.id } }));
});

afterEach(async () => {
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([keeper.id, invited.id]);
});

afterAll(() => prisma.$disconnect());

it.each<[what: string, lock: (tx: Prisma.TransactionClient) => Promise<unknown>, left: string[]]>([
  ['accepted', (tx) => tx.campaignInvitation.update({ where: { id }, data: { status: 'ACCEPTED' } }), ['ACCEPTED']],
  ['withdrawn', (tx) => tx.campaignInvitation.delete({ where: { id } }), []],
])('declines nothing that was %s while it waited', async (_what, lock, left) => {
  const { agent } = await signedIn(app, invited.email);
  const { status, body } = await askedWhileHeld(prisma, { lock, ask: () => agent.post(`/api/invitations/${id}/decline`).send({}), meanwhile: async () => undefined });
  expect({ status, body: body as unknown }).toEqual({ status: 400, body: { message: 'Invitation already processed' } });
  expect((await prisma.campaignInvitation.findMany({ where: { id } })).map((one) => one.status)).toEqual(left);
});

it('declines one that stands', async () => {
  const { agent } = await signedIn(app, invited.email);
  expect((await agent.post(`/api/invitations/${id}/decline`).send({})).status).toBe(200);
  expect((await prisma.campaignInvitation.findUniqueOrThrow({ where: { id } })).status).toBe('DECLINED');
});
