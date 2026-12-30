/**
 * A change its owner confirmed at the sign-in provider, asked for in one tab
 * while another signs the browser out: it is refused, and the browser is not
 * signed in again by the answer. A confirmation counts for one change, so the
 * request changes its session, which is stored again as it is answered.
 *
 * The sessions are kept where the server keeps them (config/session.ts), and
 * how people sign in is one row for the whole instance, so this runs on a
 * schema of its own.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import request from 'supertest';
import type express from 'express';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '../../config/prismaClient';
import { createIsolatedSchema, type IsolatedSchema } from '../../__tests__/helpers/isolatedSchema';
import { CLIENT_ID, CLIENT_SECRET, startOpenidProvider, type TestProvider } from '../../__tests__/helpers/openidProvider';

jest.setTimeout(60_000);

const sharedUrl = process.env.DATABASE_URL;
let schema: IsolatedSchema;
let db: PrismaClient;
let app: express.Express;
let provider: TestProvider;

beforeAll(async () => {
  schema = createIsolatedSchema('confirmed_then_signed_out_test');
  process.env.DATABASE_URL = schema.url;
  db = createPrismaClient(schema.url);
  provider = await startOpenidProvider();
  const { createApp } = require('../../app') as typeof import('../../app');
  const { sessionConfig } = require('../../config/session') as typeof import('../../config/session');
  app = createApp({ session: sessionConfig, generalApiLimiter: false, setupGate: false });
  await db.systemSettings.create({ data: { setupCompleted: true, requireAdminApproval: false } });
  const { saveSignInSettings } = require('../../services/signInSettings') as typeof import('../../services/signInSettings');
  const { askedBy } = require('../../__tests__/helpers/signedIn') as typeof import('../../__tests__/helpers/signedIn');
  const admin = await db.user.create({ data: { email: 'keeper@test.invalid', displayName: 'Keeper', passwordHash: null, platformRole: 'ADMIN' } });
  await saveSignInSettings(askedBy(admin.id), { openidEnabled: true, issuerUrl: provider.issuer, clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, autoRegister: true });
});

afterEach(() => jest.restoreAllMocks());

afterAll(async () => {
  await provider.close();
  await db.$disconnect();
  await (require('../../config/session') as typeof import('../../config/session')).sessionPool.end();
  await (global as unknown as { prisma?: PrismaClient }).prisma?.$disconnect();
  schema.drop();
  process.env.DATABASE_URL = sharedUrl;
});

/** Send the browser `agent` to the provider from `path` and back, and answer what the way back says. */
async function atProvider(agent: request.Agent, path: string) {
  const start = await agent.get(path);
  const { code, state } = provider.authorize(start.headers.location as string);
  const end = await agent.get('/api/auth/openid/callback').query({ code, state });
  return { to: end.headers.location as string, cookies: end.get('Set-Cookie') ?? [] };
}

it('is refused, and leaves the browser signed out', async () => {
  const agent = request.agent(app);
  provider.next = { person: { sub: 'wheatear', email: 'wheatear@test.invalid', email_verified: true } };
  const { cookies } = await atProvider(agent, '/api/auth/openid/login');
  const { id } = await db.user.findUniqueOrThrow({ where: { email: 'wheatear@test.invalid' } });
  provider.next = { person: { sub: 'wheatear', auth_time: Math.floor(Date.now() / 1000) } };
  expect((await atProvider(agent, '/api/auth/openid/confirm?next=/profile')).to).toBe('/profile');

  // Loaded here, as the app is: they read the database's address when they are.
  const { SIGN_IN_ASKED } = require('../../services/signedIn') as typeof import('../../services/signedIn');
  const { askedWhileHeld } = require('../../__tests__/helpers/lockWaits') as typeof import('../../__tests__/helpers/lockWaits');
  jest.replaceProperty(SIGN_IN_ASKED, 'againAfterMs', 0);
  const { status, body } = await askedWhileHeld(db, {
    lock: (tx) => tx.$queryRaw`SELECT id FROM "User" WHERE id = ${id} FOR UPDATE`,
    ask: () => agent.post('/api/auth/mfa/setup').send({}),
    meanwhile: async () => {
      expect((await request(app).post('/api/auth/logout').set('Cookie', cookies)).status).toBe(200);
      expect(await db.$queryRaw`SELECT sid FROM session WHERE sess->>'userId' = ${id}`).toEqual([]);
    },
  });

  expect({ status, error: (body as { error: string }).error }).toEqual({ status: 401, error: 'Unauthorized' });
  expect((await db.user.findUniqueOrThrow({ where: { id } })).mfaSecret).toBeNull();
  expect(await db.$queryRaw`SELECT sid FROM session WHERE sess->>'userId' = ${id}`).toEqual([]);
  expect((await agent.get('/api/auth/me')).status).toBe(401);
});
