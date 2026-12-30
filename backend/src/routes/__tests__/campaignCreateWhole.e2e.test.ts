/**
 * A campaign is made with its GM or not at all.
 *
 * The campaign and its creator's membership were two writes. The server
 * stopping between them, or the second failing, left a campaign that nobody
 * could open, not even its owner.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import type { Prisma } from '@prisma/client';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { prisma as appPrisma } from '../../config/database';

let agent: ReturnType<typeof request.agent>;
let userId: string;

beforeAll(async () => {
  const user = await createTestUser({ displayName: 'Keeper' });
  userId = user.id;
  agent = request.agent(createTestApp());
  expect((await agent.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
});

const made = () => prisma.campaign.findMany({ where: { ownerId: userId }, include: { memberships: { select: { userId: true, role: true, characterIds: true } } } });

afterEach(async () => {
  jest.restoreAllMocks();
  await cleanupCampaigns((await made()).map(({ id }) => id));
});

afterAll(async () => {
  await cleanupUsers([userId]);
  await prisma.$disconnect();
});

const lost = () => Promise.reject(new Error('Connection terminated unexpectedly'));

it('leaves no campaign where its GM cannot be stored', async () => {
  jest.spyOn(appPrisma.campaignMembership, 'create').mockImplementation(lost as never);
  const real = appPrisma.$transaction.bind(appPrisma) as (work: (tx: Prisma.TransactionClient) => Promise<unknown>, options?: object) => Promise<unknown>;
  jest.spyOn(appPrisma, '$transaction').mockImplementation(((work: (tx: Prisma.TransactionClient) => Promise<unknown>, options?: object) => real(
    (tx) => work(new Proxy(tx, { get: (client, key) => (key === 'campaignMembership' ? { create: lost } : (Reflect.get(client, key) as unknown)) })), options,
  )) as never);

  const { status, body } = await agent.post('/api/campaigns').send({ name: 'Harbour' });
  expect({ status, body: body as unknown }).toEqual({ status: 500, body: { error: 'Internal Server Error', message: 'Failed to create campaign. It may have been made all the same, so look for it before you try again.' } });
  expect(await made()).toEqual([]);
});

it('answers with the campaign and its GM where the database stops once both are stored', async () => {
  jest.spyOn(appPrisma.campaign, 'findUnique').mockImplementation(lost as never);
  const { status, body } = await agent.post('/api/campaigns').send({ name: 'Harbour', description: 'By the sea.' });
  expect(status).toBe(201);
  const [stored] = await made();
  expect(stored.memberships).toEqual([{ userId, role: 'GM', characterIds: [] }]);
  expect(body).toMatchObject({
    message: 'Campaign created successfully',
    campaign: { id: stored.id, name: 'Harbour', description: 'By the sea.', ownerId: userId, memberships: [{ userId, role: 'GM', user: { displayName: 'Keeper' } }] },
  });
});
