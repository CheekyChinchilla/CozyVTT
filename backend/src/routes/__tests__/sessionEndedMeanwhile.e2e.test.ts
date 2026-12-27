/**
 * A sign-in that was ended stays ended, whatever was being done with it. A
 * request that changes its session has it written again as it is answered,
 * under the same id, whether or not it is still there. The first request
 * after a sign-in did, where the sign-in had not kept whether its password must
 * be changed, so one that waited while the password was reset brought the
 * sign-in back. Every way of signing in keeps it now, and nothing is written.
 *
 * The sessions are kept where the server keeps them (config/session.ts). The
 * setup wizard's sign-in is in setupWizard.e2e.test.ts, which runs on a
 * database of its own.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import express from 'express';
import request from 'supertest';
import { generateSecret, generateSync } from 'otplib';
import { createApp } from '../../app';
import { sessionConfig, sessionPool } from '../../config/session';
import { prisma, createTestUser, cleanupUsers, testEmail, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { askedWhileHeld } from '../../__tests__/helpers/lockWaits';
import { destroyUserLoginSessions } from '../../services/sessionStore';
import * as systemSettings from '../../services/systemSettings';

jest.setTimeout(30_000);

const app = express();
app.use(createApp({ session: sessionConfig, generalApiLimiter: false, setupGate: false }));
const created: string[] = [];

afterEach(() => { jest.restoreAllMocks(); });
afterAll(async () => {
  await prisma.$executeRaw`DELETE FROM session WHERE sess->>'userId' = ANY(${created})`;
  await cleanupUsers(created);
  await prisma.$disconnect();
  await sessionPool.end();
});

interface SignedIn { agent: request.Agent; id: string }

async function withPassword(): Promise<SignedIn> {
  const { id, email } = await createTestUser({ displayName: 'Ferrier' });
  created.push(id);
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email, password: TEST_PASSWORD })).status).toBe(200);
  return { agent, id };
}

async function withCode(): Promise<SignedIn> {
  const secret = generateSecret();
  const { id, email } = await createTestUser({ displayName: 'Reeve' });
  created.push(id);
  await prisma.user.update({ where: { id }, data: { mfaEnabled: true, mfaSecret: secret } });
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email, password: TEST_PASSWORD })).body.mfaRequired).toBe(true);
  expect((await agent.post('/api/auth/mfa/verify-login').send({ token: generateSync({ secret }) })).status).toBe(200);
  return { agent, id };
}

async function byRegistering(): Promise<SignedIn> {
  const stored = systemSettings.getSystemSettings;
  jest.spyOn(systemSettings, 'getSystemSettings').mockImplementation(async () => ({ ...(await stored()), allowRegistration: true, requireAdminApproval: false }));
  const email = testEmail('newcomer');
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/register').send({ email, password: TEST_PASSWORD, displayName: 'Miller' })).status).toBe(201);
  const { id } = await prisma.user.findUniqueOrThrow({ where: { email } });
  created.push(id);
  return { agent, id };
}

const sessionsOf = (id: string) => prisma.$queryRaw<{ sess: { mustChangePassword?: boolean } }[]>`SELECT sess FROM session WHERE sess->>'userId' = ${id}`;

describe.each([['with a password', withPassword], ['with a two-factor code', withCode], ['by registering', byRegistering]])('a sign-in made %s', (_how, signIn) => {
  it('stays ended where its first request was under way', async () => {
    const { agent, id } = await signIn();
    const { status } = await askedWhileHeld(prisma, {
      lock: (tx) => tx.$queryRaw`SELECT id FROM "User" WHERE id = ${id} FOR UPDATE`,
      ask: () => agent.put(`/api/users/${id}`).send({ displayName: 'Farrier' }),
      meanwhile: () => destroyUserLoginSessions(id),
    });
    expect(status).toBe(200);
    expect(await sessionsOf(id)).toEqual([]);
    expect((await agent.get('/api/campaigns')).status).toBe(401);
  });

  it('keeps whether its password must be changed', async () => {
    const { id } = await signIn();
    expect((await sessionsOf(id)).map(({ sess }) => sess.mustChangePassword)).toEqual([false]);
  });
});
