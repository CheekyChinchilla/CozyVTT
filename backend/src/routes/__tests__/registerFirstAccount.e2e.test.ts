/**
 * The first account registered on an empty instance is signed in and
 * answered as a sign-in answers it, so its page knows at once whether it may
 * change its email address and make API keys. It is an administrator, so it
 * may change its address, and may make keys once the instance allows them.
 * The instance has no users at the start, so this runs on a schema of its own.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import request from 'supertest';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '../../config/prismaClient';
import { createIsolatedSchema, type IsolatedSchema } from '../../__tests__/helpers/isolatedSchema';

jest.setTimeout(60000);

const sharedUrl = process.env.DATABASE_URL;
let schema: IsolatedSchema;
let db: PrismaClient;

beforeAll(() => {
  schema = createIsolatedSchema('register_first_account_test');
  process.env.DATABASE_URL = schema.url;
  db = createPrismaClient(schema.url);
});

afterAll(async () => {
  await db.$disconnect();
  const appDb = (global as unknown as { prisma?: PrismaClient }).prisma;
  if (appDb) await appDb.$disconnect();
  schema.drop();
  process.env.DATABASE_URL = sharedUrl;
});

it('answers the first account as sign-in does, with email changes and API keys allowed', async () => {
  expect(await db.user.count()).toBe(0);
  await db.systemSettings.create({ data: { setupCompleted: true, apiKeysEnabled: true } });
  const { createTestApp } = require('../../__tests__/helpers/test-app') as typeof import('../../__tests__/helpers/test-app');
  const agent = request.agent(createTestApp());

  const res = await agent.post('/api/auth/register').send({ email: 'heron@test.invalid', password: 'FirstAccount1!Cozy', displayName: 'Heron' });

  expect(res.status).toBe(201);
  expect(res.body.user).toMatchObject({
    platformRole: 'ADMIN', emailChangeAllowed: true, apiKeysAllowed: true, hasPassword: true, mfaBackupCodesRemaining: null,
  });
  expect(res.body.user).not.toHaveProperty('passwordHash');
  // What the page loads next says the same.
  const me = await agent.get('/api/auth/me');
  expect(me.body.user).toMatchObject({ emailChangeAllowed: true, apiKeysAllowed: true });
});
