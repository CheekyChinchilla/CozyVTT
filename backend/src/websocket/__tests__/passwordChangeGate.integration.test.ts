/**
 * An account that must replace an admin-issued password cannot open a live
 * table connection until it has, as the REST gate refuses it everything else.
 *
 * The socket is turned away at the handshake: told "Unauthorized" and
 * disconnected, before it can send `authenticate` for any campaign.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns } from '../../__tests__/helpers/db';
import { createWsTestServer, type WsTestServer } from '../../__tests__/helpers/websocket-test-server';

jest.setTimeout(30000);

let server: WsTestServer;
const users: string[] = [];
const campaigns: string[] = [];

beforeAll(async () => {
  server = await createWsTestServer();
});

afterAll(async () => {
  await server.close();
  await cleanupCampaigns(campaigns);
  await cleanupUsers(users);
  await prisma.$disconnect();
});

it('refuses the connection while the password change is pending', async () => {
  const user = await createTestUser({ displayName: 'Must change' });
  users.push(user.id);
  await prisma.user.update({ where: { id: user.id }, data: { mustChangePassword: true } });
  const campaign = await createTestCampaign(user.id);
  campaigns.push(campaign.id);
  await prisma.campaignMembership.create({ data: { userId: user.id, campaignId: campaign.id, role: 'GM', characterIds: [] } });

  const cookie = await server.loginAs(user.id);

  expect(await server.attempt(cookie)).toEqual({ isIn: false, hasOpened: false, message: 'Unauthorized' });
});

it('accepts it once the password has been changed', async () => {
  const user = await createTestUser({ displayName: 'Changed it' });
  users.push(user.id);
  await prisma.user.update({ where: { id: user.id }, data: { mustChangePassword: true } });
  const cookie = await server.loginAs(user.id);
  expect((await server.attempt(cookie)).isIn).toBe(false);

  await prisma.user.update({ where: { id: user.id }, data: { mustChangePassword: false } });

  expect(await server.attempt(cookie)).toEqual({ isIn: true, hasOpened: true });
});
