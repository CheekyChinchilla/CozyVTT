/**
 * A sign-in that a restore overtakes leaves nobody signed in to the restored
 * database, which everyone signs in to again. Storing its session waits for
 * the session table while that is replaced, and goes on in the restored one,
 * where the account may be with the same password. So the session is ended and
 * its sender told what every request is while a backup is restored, with
 * nothing counted against them. One who registered has an account by then, and
 * is told that they may.
 *
 * The restore is this process's own knowledge of one, which begins and ends as
 * the session is stored; no database is replaced. The sign-in through a
 * provider and the setup wizard's are in openidSignIn.e2e.test.ts and
 * setupWizard.e2e.test.ts, each on a database of its own.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import express from 'express';
import request from 'supertest';
import { generateSecret, generateSync } from 'otplib';
import { createApp } from '../../app';
import { sessionConfig, sessionPool } from '../../config/session';
import { prisma, createTestUser, cleanupUsers, testEmail, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { restored } from '../../__tests__/helpers/restored';
import { accountLoginLimiter, mfaAccountLimiter } from '../../middleware/authLimiters';
import { RESTORING_MESSAGE } from '../../services/restoreState';
import * as systemSettings from '../../services/systemSettings';
import { backgroundWork } from '../../utils/backgroundWork';
import { generateBackupCodes, hashBackupCodes } from '../../utils/backupCodes';
import { credentialLimiter, mfaLoginLimiter } from '../auth';

jest.setTimeout(30_000);

const app = express();
app.use(createApp({ session: sessionConfig, generalApiLimiter: false, setupGate: false }));
const created: string[] = [];
const LIMITERS = [credentialLimiter, accountLoginLimiter, mfaLoginLimiter, mfaAccountLimiter];
const RESTORING = { status: 503, body: { error: 'Service Unavailable', message: RESTORING_MESSAGE } };
/** What a registration is told whose account was made by then. */
const MAY_BE_MADE = { status: 500, body: { error: 'Internal Server Error', message: 'Failed to create the account. It may have been made all the same, so try to sign in before you register again.' } };

let counted: jest.SpyInstance[] = [];
beforeEach(() => { counted = LIMITERS.map((limiter) => jest.spyOn(limiter, 'recordFailure')); });
afterEach(() => { jest.restoreAllMocks(); });
afterAll(async () => {
  await prisma.$executeRaw`DELETE FROM session WHERE COALESCE(sess->>'userId', sess->>'mfaPendingUserId') = ANY(${created})`;
  await cleanupUsers(created);
  await prisma.$disconnect();
  await sessionPool.end();
});

function sessionStore(): NonNullable<typeof sessionConfig.store> {
  if (!sessionConfig.store) throw new Error('The server names no session store');
  return sessionConfig.store;
}
const store = sessionStore();
const set = store.set.bind(store);

/** Have a restore replace the database as the next session is stored, which goes on in the restored one. */
const replacedWhileStored = () => jest.spyOn(store, 'set').mockImplementationOnce((sid, sess, done) => { void restored().then(() => { set(sid, sess, done); }); });
/** Have the next session fail to be stored. */
const cannotBeStored = () => jest.spyOn(store, 'set').mockImplementationOnce((_sid, _sess, done) => { done?.(new Error('The session table is full')); });
/** Have one begin as it is stored, and fail once `answered`: the database is the one there was. */
function failsOnceAnswered(): { answered: () => void; ended: () => Promise<void> } {
  let answered = () => {};
  const answer = new Promise<void>((resolve) => { answered = resolve; });
  let ended = Promise.resolve();
  jest.spyOn(store, 'set').mockImplementationOnce((sid, sess, done) => {
    ended = restored(() => { set(sid, sess, done); return answer; }, true);
  });
  return { answered, ended: () => ended };
}

const sessionsOf = (id: string) => prisma.$queryRaw<unknown[]>`SELECT sid FROM session WHERE COALESCE(sess->>'userId', sess->>'mfaPendingUserId') = ${id}`;
const seen = ({ status, body, headers }: request.Response) => ({ status, body: body as unknown, cookie: headers['set-cookie'] as unknown });
/** Refused as every request is during a restore, or as `told`, with no session left or given, and nothing counted against anyone. */
async function expectRefused(answer: request.Response, id: string, told: typeof RESTORING = RESTORING): Promise<void> {
  expect(seen(answer)).toEqual({ ...told, cookie: undefined });
  expect(await sessionsOf(id)).toEqual([]);
  for (const count of counted) expect(count).not.toHaveBeenCalled();
}

async function account(): Promise<{ id: string; email: string }> {
  const user = await createTestUser({ displayName: 'Ferrier' });
  created.push(user.id);
  return user;
}
const CODES = generateBackupCodes(2);
let hashed: string[] = [];
beforeAll(async () => { hashed = await hashBackupCodes(CODES); });
/** An account with two-factor sign-in on, and two backup codes. */
async function guarded(): Promise<{ id: string; email: string; secret: string }> {
  const user = await account();
  const secret = generateSecret();
  await prisma.user.update({ where: { id: user.id }, data: { mfaEnabled: true, mfaSecret: secret, mfaBackupCodes: hashed } });
  return { ...user, secret };
}
const login = (agent: request.Agent, email: string) => agent.post('/api/auth/login').send({ email, password: TEST_PASSWORD });
/** Someone whose password was right, and whose code is asked for. */
async function atTheCode(email: string): Promise<request.Agent> {
  const agent = request.agent(app);
  expect((await login(agent, email)).body.mfaRequired).toBe(true);
  return agent;
}
const codesOf = async (id: string) => (await prisma.user.findUniqueOrThrow({ where: { id }, select: { mfaBackupCodes: true } })).mfaBackupCodes;

it('leaves nobody signed in with a password', async () => {
  const { id, email } = await account();
  const agent = request.agent(app);
  replacedWhileStored();
  await expectRefused(await login(agent, email), id);
  expect((await agent.get('/api/campaigns')).status).toBe(401);
  expect((await login(agent, email)).status).toBe(200);
});

it('is no wrong password where the restore began once the session was stored, and the restored account has another', async () => {
  const { id, email } = await account();
  jest.spyOn(store, 'set').mockImplementationOnce((sid, sess, done) => {
    set(sid, sess, (error?: unknown) => {
      void prisma.user.update({ where: { id }, data: { passwordHash: null } }).then(() => {
        done?.(error);
        // Before the account is read, which waits for the database.
        setImmediate(() => { void restored(); });
      });
    });
  });
  await expectRefused(await login(request.agent(app), email), id);
});

/** Register an account whose first sign-in is overtaken as it is stored, and see that nobody is signed in and what is said. Its email address. */
async function registerOvertaken(): Promise<string> {
  const stored = systemSettings.getSystemSettings;
  jest.spyOn(systemSettings, 'getSystemSettings').mockImplementation(async () => ({ ...(await stored()), allowRegistration: true, requireAdminApproval: false }));
  const email = testEmail('newcomer');
  const answer = await request(app).post('/api/auth/register').send({ email, password: TEST_PASSWORD, displayName: 'Miller' });
  const { id } = await prisma.user.findUniqueOrThrow({ where: { email } });
  created.push(id);
  await expectRefused(answer, id, MAY_BE_MADE);
  return email;
}

it('leaves nobody signed in by registering, and says that the account may be made', async () => {
  replacedWhileStored();
  await registerOvertaken();
});

it('lets one who registered sign in, as they were told, once the restore that overtook them has failed', async () => {
  const restore = failsOnceAnswered();
  const email = await registerOvertaken();
  restore.answered();
  await restore.ended();
  expect((await login(request.agent(app), email)).status).toBe(200);
});

it('leaves nobody at the code step', async () => {
  const { id, email } = await guarded();
  const agent = request.agent(app);
  replacedWhileStored();
  await expectRefused(await login(agent, email), id);
  expect((await agent.post('/api/auth/mfa/verify-login').send({ backupCode: CODES[0] })).status).toBe(401);
  expect(await codesOf(id)).toEqual(hashed);
});

it.each([
  ['an authenticator\'s', (secret: string) => ({ token: generateSync({ secret }) })],
  ['a backup', () => ({ backupCode: CODES[0] })],
])('leaves nobody signed in with %s code', async (_whose, code) => {
  const { id, email, secret } = await guarded();
  const agent = await atTheCode(email);
  replacedWhileStored();
  await expectRefused(await agent.post('/api/auth/mfa/verify-login').send(code(secret)), id);
});

describe('one made with an authenticator\'s code', () => {
  /** Send `code` for the account `email`, with its password proved anew. `first` is done just before the code is sent. */
  async function use(email: string, code: string, first: () => unknown = () => undefined): Promise<number> {
    const agent = await atTheCode(email);
    first();
    return (await agent.post('/api/auth/mfa/verify-login').send({ token: code })).status;
  }

  it('can be made again with the same code, once', async () => {
    const { email, secret } = await guarded();
    const code = generateSync({ secret });
    expect(await use(email, code, replacedWhileStored)).toBe(503);
    expect(await use(email, code)).toBe(200);
    expect(await use(email, code)).toBe(401);
  });

  it('cannot where the sign-in failed any other way', async () => {
    const { email, secret } = await guarded();
    const code = generateSync({ secret });
    expect(await use(email, code, cannotBeStored)).toBe(500);
    expect(await use(email, code)).toBe(401);
  });
});

describe('one made with a backup code', () => {
  const use = (agent: request.Agent) => agent.post('/api/auth/mfa/verify-login').send({ backupCode: CODES[0] });

  it('has the code back where the restore failed, and it signs in once', async () => {
    const { id, email } = await guarded();
    const agent = await atTheCode(email);
    const restore = failsOnceAnswered();
    const answer = await use(agent);
    await expectRefused(answer, id);
    expect(await codesOf(id)).toEqual([hashed[1]]);
    restore.answered();
    await restore.ended();
    await backgroundWork.finished();
    expect((await codesOf(id)).sort()).toEqual([...hashed].sort());
    expect((await use(await atTheCode(email))).status).toBe(200);
    expect((await use(await atTheCode(email))).status).toBe(401);
  });

  it.each([
    ['the codes were made anew meanwhile', { mfaBackupCodes: ['$another'] }],
    ['two-factor sign-in was turned off meanwhile', { mfaEnabled: false, mfaSecret: null, mfaBackupCodes: [] }],
    ['it was set up anew meanwhile', { mfaSecret: 'JBSWY3DPEHPK3PXP' }],
  ])('does not have it back where %s', async (_what, data) => {
    const { id, email } = await guarded();
    const agent = await atTheCode(email);
    const restore = failsOnceAnswered();
    await expectRefused(await use(agent), id);
    const { mfaBackupCodes } = await prisma.user.update({ where: { id }, data });
    restore.answered();
    await restore.ended();
    await backgroundWork.finished();
    expect(await codesOf(id)).toEqual(mfaBackupCodes);
  });

  it('changes nothing in the database the restore put there', async () => {
    const { id, email } = await guarded();
    const agent = await atTheCode(email);
    replacedWhileStored();
    await expectRefused(await use(agent), id);
    await backgroundWork.finished();
    expect(await codesOf(id)).toEqual([hashed[1]]);
  });

  it('does not have it back where the sign-in failed any other way', async () => {
    const { id, email } = await guarded();
    const agent = await atTheCode(email);
    cannotBeStored();
    expect((await use(agent)).status).toBe(500);
    await backgroundWork.finished();
    expect(await codesOf(id)).toEqual([hashed[1]]);
  });
});
