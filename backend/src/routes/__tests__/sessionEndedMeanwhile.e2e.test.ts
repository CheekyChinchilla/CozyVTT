/**
 * A sign-in that was ended stays ended, whatever was being done with it. A
 * request that changes its session has it written again as it is answered,
 * under the same id, and a sign-in writes its own a second time then. The
 * store changes a session that is there and makes none in the place of one
 * that was ended (config/session.ts). Each request that writes one is here,
 * with the sign-in ended while it is under way, and that a sign-in nobody
 * ended is kept, with what was changed of it. A change that waited for more
 * than a moment is refused where its sign-in has ended, and leaves it ended
 * like one that is made.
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
import { rememberMeMaxAge, sessionMaxAge } from '../../config/sessionDurations';
import * as adminMfaPolicy from '../../services/adminMfaPolicy';
import { destroyUserLoginSessions } from '../../services/sessionStore';
import { SIGN_IN_ASKED } from '../../services/signedIn';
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

const signingIn = (agent: request.Agent, email: string, rememberMe = false) => agent.post('/api/auth/login').send({ email, password: TEST_PASSWORD, rememberMe });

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

interface Kept { sess: { mustChangePassword?: boolean; platformRole?: string; signedInAt?: number }; left: number }
/** The account's sessions as they are stored, with how many milliseconds each has left. */
const sessionsOf = (id: string) => prisma.$queryRaw<Kept[]>`
  SELECT sess, (EXTRACT(EPOCH FROM expire - LOCALTIMESTAMP) * 1000)::float8 AS "left" FROM session WHERE sess->>'userId' = ${id}`;

const row = (id: string): Parameters<typeof askedWhileHeld>[1]['lock'] => (tx) => tx.$queryRaw`SELECT id FROM "User" WHERE id = ${id} FOR UPDATE`;

/** After how long the sign-in is asked for again, so that what waited is made however slow the machine is, or refused however fast. */
const MADE = { againAfterMs: 60_000, answered: 200 };
const REFUSED = { againAfterMs: 0, answered: 401 };

/** Ask for something of the account's that waits for its row, and end its sign-ins meanwhile: they are not there again once it is answered. */
async function expectEnded({ agent, id }: SignedIn, ask: () => request.Test, { againAfterMs, answered } = MADE): Promise<void> {
  jest.replaceProperty(SIGN_IN_ASKED, 'againAfterMs', againAfterMs);
  const { status } = await askedWhileHeld(prisma, { lock: row(id), ask, meanwhile: () => destroyUserLoginSessions(id) });
  expect(status).toBe(answered);
  expect(await sessionsOf(id)).toEqual([]);
  expect((await agent.get('/api/campaigns')).status).toBe(401);
}

const WAYS_IN: [how: string, signIn: () => Promise<SignedIn>][] = [['with a password', withPassword], ['with a two-factor code', withCode], ['by registering', byRegistering]];

describe.each(WAYS_IN)('a sign-in made %s', (_how, signIn) => {
  it('stays ended where that came before it was answered', async () => {
    // Its session is stored by then, and found to stand.
    const deadline = adminMfaPolicy.adminMfaDeadline;
    let ended = 0;
    jest.spyOn(adminMfaPolicy, 'adminMfaDeadline').mockImplementation(async (user) => {
      ended += await destroyUserLoginSessions(user.id);
      return deadline(user);
    });
    const { agent, id } = await signIn();
    expect(ended).toBe(1);
    expect(await sessionsOf(id)).toEqual([]);
    expect((await agent.get('/api/campaigns')).status).toBe(401);
  });

  it('stays ended where its first request was under way', async () => {
    const signedIn = await signIn();
    await expectEnded(signedIn, () => signedIn.agent.put(`/api/users/${signedIn.id}`).send({ displayName: 'Farrier' }));
  });

  it('keeps whether its password must be changed', async () => {
    const { id } = await signIn();
    expect((await sessionsOf(id)).map(({ sess }) => sess.mustChangePassword)).toEqual([false]);
  });
});

describe.each([['made', MADE], ['refused', REFUSED]])('a sign-in ended while a request that writes it was under way, and is %s', (_answer, outcome) => {
  const rename = ({ agent, id }: SignedIn) => () => agent.put(`/api/users/${id}`).send({ displayName: 'Farrier' });

  it('stays ended where its owner had confirmed the change at the provider', async () => {
    const signedIn = await withPassword();
    await prisma.user.update({ where: { id: signedIn.id }, data: { passwordHash: null } });
    await prisma.$executeRaw`UPDATE session SET sess = (sess::jsonb || ${JSON.stringify({ identityConfirmedAt: Date.now() })}::jsonb)::json WHERE sess->>'userId' = ${signedIn.id}`;
    await expectEnded(signedIn, () => signedIn.agent.post('/api/auth/mfa/setup').send({}), outcome);
  });

  it('stays ended where its administrator had lost the role', async () => {
    const signedIn = await withPassword();
    await prisma.$executeRaw`UPDATE session SET sess = (sess::jsonb || '{"platformRole":"ADMIN"}'::jsonb)::json WHERE sess->>'userId' = ${signedIn.id}`;
    await expectEnded(signedIn, rename(signedIn), outcome);
  });

  it('stays ended where it changed the password it had to', async () => {
    const { id, email } = await createTestUser({ displayName: 'Cooper' });
    created.push(id);
    await prisma.user.update({ where: { id }, data: { mustChangePassword: true } });
    const agent = request.agent(app);
    expect((await signingIn(agent, email)).body.mustChangePassword).toBe(true);
    await expectEnded({ agent, id }, () => agent.post('/api/auth/change-password').send({ currentPassword: TEST_PASSWORD, newPassword: 'Another1!Password' }), outcome);
  });

  it('stays ended where an earlier version made it', async () => {
    const signedIn = await withPassword();
    await prisma.$executeRaw`UPDATE session SET sess = (sess::jsonb - 'signedInAt' - 'mustChangePassword')::json WHERE sess->>'userId' = ${signedIn.id}`;
    await expectEnded(signedIn, rename(signedIn), outcome);
  });
});

describe('a sign-in nobody ended', () => {
  const MINUTE = 60_000;
  /** Have the account's sessions end in five minutes, as they would after a long pause, and `sess` changed. */
  const almostOver = (id: string, without: string[] = []) => prisma.$executeRaw`
    UPDATE session SET expire = LOCALTIMESTAMP + interval '5 minutes', sess = (sess::jsonb - ${without}::text[])::json WHERE sess->>'userId' = ${id}`;

  it.each([['an hour', false, sessionMaxAge], ['30 days', true, rememberMeMaxAge]])('lasts %s from its last request, changed by it or not', async (_long, rememberMe, lasts) => {
    const { id, email } = await createTestUser({ displayName: 'Chandler' });
    created.push(id);
    const agent = request.agent(app);
    expect((await signingIn(agent, email, rememberMe)).status).toBe(200);
    for (const without of [[], ['signedInAt', 'mustChangePassword']]) {
      await almostOver(id, without);
      expect((await agent.get('/api/campaigns')).status).toBe(200);
      const [{ sess, left }, ...others] = await sessionsOf(id);
      expect(others).toEqual([]);
      expect(sess).toMatchObject({ signedInAt: expect.any(Number), mustChangePassword: false });
      expect(Math.abs(left - lasts)).toBeLessThan(MINUTE);
    }
  });

  it('is kept with what a request changed of it, until its owner signs out in any tab', async () => {
    const { id, email } = await createTestUser({ displayName: 'Tanner' });
    created.push(id);
    await prisma.user.update({ where: { id }, data: { mustChangePassword: true } });
    const agent = request.agent(app);
    const first = await signingIn(agent, email);
    const otherTab = () => request(app).get('/api/campaigns').set('Cookie', first.headers['set-cookie']);
    expect([(await agent.get('/api/campaigns')).status, (await otherTab()).status]).toEqual([403, 403]);
    expect((await agent.post('/api/auth/change-password').send({ currentPassword: TEST_PASSWORD, newPassword: 'Another1!Password' })).status).toBe(200);
    expect((await sessionsOf(id)).map(({ sess }) => sess.mustChangePassword)).toEqual([false]);
    expect((await Promise.all([agent.get('/api/campaigns'), otherTab(), otherTab()])).map(({ status }) => status)).toEqual([200, 200, 200]);
    expect((await agent.post('/api/auth/logout')).status).toBe(200);
    expect(await sessionsOf(id)).toEqual([]);
    expect((await otherTab()).status).toBe(401);
  });
});
