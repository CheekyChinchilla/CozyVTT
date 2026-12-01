/**
 * Turning API keys off for the instance, and that no key saves the settings — End-to-End Tests
 *
 * The switch is one settings row for the whole instance, and the other API key
 * suites use keys at the same time in the shared schema, so this runs on a
 * schema of its own, as does what a key may change of those settings.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import request from 'supertest';
import type express from 'express';
import { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '../../config/prismaClient';
import { createIsolatedSchema, type IsolatedSchema } from '../../__tests__/helpers/isolatedSchema';

jest.setTimeout(60000);

const PASSWORD = 'KeySwitch1!Cozy';
const sharedUrl = process.env.DATABASE_URL;

let schema: IsolatedSchema;
let db: PrismaClient;
let app: express.Express;
let admin: ReturnType<typeof request.agent>;
let key = '';

beforeAll(async () => {
  schema = createIsolatedSchema('api_keys_switch_test');
  process.env.DATABASE_URL = schema.url;
  db = createPrismaClient(schema.url);

  const { hashPassword } = require('../../services/auth') as typeof import('../../services/auth');
  const { createTestApp } = require('../../__tests__/helpers/test-app') as typeof import('../../__tests__/helpers/test-app');
  app = createTestApp();
  const user = await db.user.create({
    data: { email: 'key-switch@test.invalid', displayName: 'Key Switch Admin', passwordHash: await hashPassword(PASSWORD), platformRole: 'ADMIN' },
  });
  admin = request.agent(app);
  expect((await admin.post('/api/auth/login').send({ email: user.email, password: PASSWORD })).status).toBe(200);
  // A new instance starts with API keys turned off.
  expect((await admin.get('/api/admin/settings')).body.settings.apiKeysEnabled).toBe(false);
  expect((await admin.post('/api/api-keys').send({ name: 'Too soon', currentPassword: PASSWORD })).status).toBe(403);
  expect((await admin.put('/api/admin/settings').send({ apiKeysEnabled: true })).status).toBe(200);
  const made = await admin.post('/api/api-keys').send({ name: 'Switch', permissions: { campaigns: 'read' }, currentPassword: PASSWORD });
  expect(made.status).toBe(201);
  key = made.body.key;
});

afterAll(async () => {
  await db.$disconnect();
  const appDb = (global as unknown as { prisma?: PrismaClient }).prisma;
  if (appDb) await appDb.$disconnect();
  schema.drop();
  process.env.DATABASE_URL = sharedUrl;
});

it('refuses every key and every key route while off, tells the pages, and lets keys work again once on', async () => {
  expect((await request(app).get('/api/campaigns').set('X-API-Key', key)).status).toBe(200);
  expect((await admin.put('/api/admin/settings').send({ apiKeysEnabled: false })).status).toBe(200);

  const refused = await request(app).get('/api/campaigns').set('X-API-Key', key);
  expect(refused.status).toBe(403);
  expect(refused.body.message).toBe('API keys are turned off on this server');
  expect((await admin.get('/api/api-keys/permissions')).status).toBe(403);
  expect((await admin.post('/api/api-keys').send({ name: 'x', currentPassword: PASSWORD })).status).toBe(403);
  // Listing one's own keys still answers, to find one to revoke.
  expect((await admin.get('/api/api-keys')).status).toBe(200);
  expect((await admin.get('/api/auth/me')).body.user.apiKeysAllowed).toBe(false);
  expect((await admin.get('/api/admin/settings')).body.settings.apiKeysEnabled).toBe(false);

  expect((await admin.put('/api/admin/settings').send({ apiKeysEnabled: true })).status).toBe(200);
  expect((await request(app).get('/api/campaigns').set('X-API-Key', key)).status).toBe(200);
  expect((await admin.get('/api/auth/me')).body.user.apiKeysAllowed).toBe(true);
});

it('still lets an administrator find and revoke a key while keys are off, and the owner revoke their own', async () => {
  const leaked = await admin.post('/api/api-keys').send({ name: 'Leaked', currentPassword: PASSWORD });
  const own = await admin.post('/api/api-keys').send({ name: 'Own', currentPassword: PASSWORD });
  expect((await admin.put('/api/admin/settings').send({ apiKeysEnabled: false })).status).toBe(200);
  try {
    const all = await admin.get('/api/api-keys?all=true');
    expect(all.status).toBe(200);
    expect(all.body.apiKeys.map((k: { name: string }) => k.name)).toEqual(expect.arrayContaining(['Leaked', 'Own']));
    expect((await admin.delete(`/api/api-keys/${leaked.body.apiKey.id}`)).status).toBe(204);
    expect((await admin.delete(`/api/api-keys/${own.body.apiKey.id}`)).status).toBe(204);
    expect((await admin.post('/api/api-keys/x/regenerate')).status).toBe(403);
  } finally {
    await admin.put('/api/admin/settings').send({ apiKeysEnabled: true });
  }
  expect(await db.apiKey.count({ where: { name: { in: ['Leaked', 'Own'] } } })).toBe(0);
});

it('writes turning keys off to the activity log', async () => {
  await admin.put('/api/admin/settings').send({ apiKeysEnabled: false });
  const line = await db.systemLog.findFirst({ where: { message: { contains: 'apiKeysEnabled' } }, orderBy: { createdAt: 'desc' } });
  expect(line?.message).toBe('Updated system settings: apiKeysEnabled');
  await admin.put('/api/admin/settings').send({ apiKeysEnabled: true });
});

it('refuses a key saving the settings at all, the switch and the sign-in settings among them', async () => {
  const made = await admin.post('/api/api-keys').send({ name: 'Settings', permissions: { 'admin-settings': 'read' }, currentPassword: PASSWORD });
  expect(made.status).toBe(201);
  const withKey = { 'X-API-Key': made.body.key as string };
  expect((await request(app).get('/api/admin/settings').set(withKey)).status).toBe(200);
  const before = await db.systemSettings.findFirstOrThrow({ orderBy: { id: 'asc' } });
  for (const change of [{ apiKeysEnabled: false }, { allowRegistration: !before.allowRegistration }, { instanceName: 'Keyed Tavern' }]) {
    const res = await request(app).put('/api/admin/settings').set(withKey).send(change);
    expect([Object.keys(change)[0], res.status, res.body.message]).toEqual([Object.keys(change)[0], 403, 'API keys cannot be used for this endpoint']);
  }
  const after = await db.systemSettings.findFirstOrThrow({ orderBy: { id: 'asc' } });
  expect([after.apiKeysEnabled, after.allowRegistration, after.instanceName]).toEqual([before.apiKeysEnabled, before.allowRegistration, before.instanceName]);
});
