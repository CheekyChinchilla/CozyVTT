/**
 * An administrator still waiting for approval does not count as another
 * administrator.
 *
 * Such an account cannot sign in, and nobody would be left to approve it, so
 * the last approved administrator may neither give up the role nor delete
 * their own account while it is the only other one.
 *
 * "The other administrators" is a count over every account, which the shared
 * test database fills with admins from other files, so this runs on a schema
 * of its own (helpers/isolatedSchema).
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import request from 'supertest';
import type express from 'express';
import { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '../../config/prismaClient';
import { createIsolatedSchema, type IsolatedSchema } from '../../__tests__/helpers/isolatedSchema';

jest.setTimeout(60000);

const PASSWORD = 'LastApprovedAdmin1!Cozy';
const sharedUrl = process.env.DATABASE_URL;

let schema: IsolatedSchema;
let db: PrismaClient;
let app: express.Express;
// Imported once the app's client is set below: anything that imports
// config/database first would make the app use a client of its own.
let hashPassword: (password: string) => Promise<string>;

beforeAll(async () => {
  schema = createIsolatedSchema('last_approved_admin_test');
  process.env.DATABASE_URL = schema.url;
  db = createPrismaClient(schema.url);
  // The app's client, which config/database.ts takes from here when it is set.
  (global as unknown as { prisma?: unknown }).prisma = db;
  ({ hashPassword } = require('../../services/auth') as typeof import('../../services/auth'));
  const { createTestApp } = require('../../__tests__/helpers/test-app') as typeof import('../../__tests__/helpers/test-app');
  app = createTestApp();
});

afterAll(async () => {
  await db.$disconnect();
  schema.drop();
  process.env.DATABASE_URL = sharedUrl;
});

/** An approved administrator, signed in, and an administrator waiting for approval. */
async function approvedAndPending() {
  await db.user.deleteMany({});
  const passwordHash = await hashPassword(PASSWORD);
  const approved = await db.user.create({ data: { email: 'heron@approval.test', displayName: 'Heron', passwordHash, platformRole: 'ADMIN' } });
  await db.user.create({ data: { email: 'wren@approval.test', displayName: 'Wren', passwordHash, platformRole: 'ADMIN', isApproved: false } });
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: approved.email, password: PASSWORD })).status).toBe(200);
  return { approved, agent };
}

it('refuses the last approved administrator giving up the role', async () => {
  const { approved, agent } = await approvedAndPending();

  const res = await agent.put(`/api/users/${approved.id}`).send({ platformRole: 'USER' });

  expect(res.status).toBe(409);
  expect(res.body.message).toMatch(/promote another/i);
  expect((await db.user.findUniqueOrThrow({ where: { id: approved.id } })).platformRole).toBe('ADMIN');
});

it('refuses the last approved administrator deleting their own account', async () => {
  const { approved, agent } = await approvedAndPending();

  const res = await agent.delete('/api/auth/account').send({ password: PASSWORD });

  expect(res.status).toBe(409);
  expect(res.body.message).toMatch(/promote another/i);
  expect(await db.user.findUnique({ where: { id: approved.id } })).not.toBeNull();
});

it('lets them go once the other administrator is approved', async () => {
  const { approved, agent } = await approvedAndPending();
  await db.user.updateMany({ where: { isApproved: false }, data: { isApproved: true } });

  const res = await agent.put(`/api/users/${approved.id}`).send({ platformRole: 'USER' });

  expect(res.status).toBe(200);
  expect((await db.user.findUniqueOrThrow({ where: { id: approved.id } })).platformRole).toBe('USER');
});
