/**
 * A sign-in made with a password that is replaced while it is being made comes
 * to nothing: it is answered and counted as a wrong password is, and leaves no
 * session. One that gave no two-factor code comes to nothing where two-factor
 * sign-in is turned on meanwhile, and any where an administrator changes the
 * account's role. A change of password ends the sign-ins there are, and those
 * made meanwhile once it has committed, and a sign-in looks at the password once its session is stored,
 * so whichever comes second finds the other. Both orders are here, for a
 * change by its owner and for a reset by link, with and without two-factor
 * sign-in.
 *
 * The sessions are kept where the server keeps them (config/session.ts), since
 * what ends them there is half of what is tested. The provider's sign-in, which
 * proves no password, is in openidSignIn.e2e.test.ts.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import express from 'express';
import request from 'supertest';
import { generateSecret, generateSync } from 'otplib';
import { createApp } from '../../app';
import { sessionConfig, sessionPool } from '../../config/session';
import { prisma, createTestUser, cleanupUsers, testEmail, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { accountLoginKey, accountLoginLimiter } from '../../middleware/authLimiters';
import { LIVE_CHANGE } from '../../services/changeThatWaits';
import { issueResetToken } from '../../services/passwordResetTokens';
import * as platformAdmins from '../../services/platformAdmins';
import * as sessionStore from '../../services/sessionStore';
import { hashBackupCodes } from '../../utils/backupCodes';
import * as session from '../../utils/session';
import { credentialLimiter } from '../auth';

jest.setTimeout(60000);

const app = express();
app.set('trust proxy', 1);
app.use(createApp({ session: sessionConfig, generalApiLimiter: false, setupGate: false }));

const NEW_PASSWORD = 'Another1!Password';
const BACKUP_CODE = 'ABCD-EFGH-JK';
const created: string[] = [];
let addresses = 0;
let wrongPassword: request.Response;

/** Someone at an address no other case has used, so that no case meets another's limit. */
function visitor(): { agent: request.Agent; address: string } {
  addresses += 1;
  const address = `10.83.0.${addresses}`;
  return { agent: request.agent(app).set('X-Forwarded-For', address), address };
}

beforeAll(async () => {
  wrongPassword = await visitor().agent.post('/api/auth/login').send({ email: testEmail('nobody'), password: TEST_PASSWORD });
  expect(wrongPassword.status).toBe(401);
});
afterEach(() => { jest.restoreAllMocks(); });
afterAll(async () => {
  await prisma.$executeRaw`DELETE FROM session WHERE sess->>'userId' = ANY(${created}) OR sess->>'mfaPendingUserId' = ANY(${created})`;
  await cleanupUsers(created);
  await prisma.$disconnect();
  await sessionPool.end();
});

interface Person { id: string; email: string; secret: string }

async function person(twoFactor: boolean, role: 'ADMIN' | 'USER' = 'USER'): Promise<Person> {
  const user = await createTestUser({ displayName: 'Changing', role });
  created.push(user.id);
  const secret = generateSecret();
  if (twoFactor) await prisma.user.update({ where: { id: user.id }, data: { mfaEnabled: true, mfaSecret: secret, mfaBackupCodes: await hashBackupCodes([BACKUP_CODE]) } });
  return { id: user.id, email: user.email, secret };
}

const signingIn = (agent: request.Agent, who: Person) => agent.post('/api/auth/login').send({ email: who.email, password: TEST_PASSWORD });
const sendingCode = (agent: request.Agent, who: Person) => agent.post('/api/auth/mfa/verify-login').send({ token: generateSync({ secret: who.secret }) });

/** Signs in, with a backup code where one is asked for, which is given back. */
async function signInWhole(agent: request.Agent, who: Person): Promise<void> {
  const { status, body } = await signingIn(agent, who);
  expect(status).toBe(200);
  if (!body.mfaRequired) return;
  const codes = await prisma.user.findUniqueOrThrow({ where: { id: who.id }, select: { mfaBackupCodes: true } });
  expect((await agent.post('/api/auth/mfa/verify-login').send({ backupCode: BACKUP_CODE })).status).toBe(200);
  await prisma.user.update({ where: { id: who.id }, data: codes });
}

/** How each way of replacing a password is made ready, and then carried out. */
const WAYS: Record<string, (who: Person) => Promise<() => Promise<number>>> = {
  'its owner changes it': async (who) => {
    const { agent } = visitor();
    await signInWhole(agent, who);
    return async () => (await agent.post('/api/auth/change-password').send({ currentPassword: TEST_PASSWORD, newPassword: NEW_PASSWORD })).status;
  },
  'it is reset by link': async (who) => {
    const token = await issueResetToken(who.id, 60 * 60 * 1000);
    return async () => (await visitor().agent.post('/api/auth/reset-password').send({ token, newPassword: NEW_PASSWORD })).status;
  },
};

/** Runs `change` once, when the next sign-in has proved its password and `at` that point of its session. */
function changedMeanwhile(at: 'before it is stored' | 'once it is stored', change: () => Promise<number>): { answered: () => number | undefined } {
  let answered: number | undefined;
  if (at === 'before it is stored') {
    const regenerate = session.regenerateSession;
    jest.spyOn(session, 'regenerateSession').mockImplementationOnce(async (req) => {
      answered = await change();
      return regenerate(req);
    });
  } else {
    const save = session.saveSession;
    jest.spyOn(session, 'saveSession').mockImplementationOnce(async (req) => {
      await save(req);
      answered = await change();
    });
  }
  return { answered: () => answered };
}

const sessionsOf = async (who: Person): Promise<number> =>
  prisma.$queryRaw<unknown[]>`SELECT sid FROM session WHERE sess->>'userId' = ${who.id} OR sess->>'mfaPendingUserId' = ${who.id}`.then((rows) => rows.length);

/** Refused as a wrong password is and counted as one, with nothing signed in after it but what `left` were. */
async function expectRefused(who: Person, { agent, address }: ReturnType<typeof visitor>, answer: request.Response, left: number): Promise<void> {
  expect([answer.status, answer.body]).toEqual([wrongPassword.status, wrongPassword.body]);
  expect(answer.headers['set-cookie']).toBeUndefined();
  expect((await agent.get('/api/campaigns')).status).toBe(401);
  expect(await sessionsOf(who)).toBe(left);
  expect(accountLoginLimiter.peek(accountLoginKey(who.email)).failures).toBe(1);
  expect(credentialLimiter.peek(address).failures).toBe(1);
}

describe.each(Object.keys(WAYS))('a sign-in made with a password as %s', (way) => {
  // The change is made from a sign-in of its owner's, which it leaves; a reset leaves none.
  const left = way === 'its owner changes it' ? 1 : 0;

  it.each(['before it is stored', 'once it is stored'] as const)('ends where the password goes %s', async (at) => {
    const who = await person(false);
    const change = await WAYS[way](who);
    const at_ = visitor();
    const made = changedMeanwhile(at, change);
    const answer = await signingIn(at_.agent, who);
    expect(made.answered()).toBe(200);
    await expectRefused(who, at_, answer, left);
    expect(Object.keys(answer.headers).sort()).toEqual(Object.keys(wrongPassword.headers).sort());
  });

  it('ends at its code where the password went before the first step was stored', async () => {
    const who = await person(true);
    const change = await WAYS[way](who);
    const at = visitor();
    const made = changedMeanwhile('before it is stored', change);
    expect((await signingIn(at.agent, who)).body.mfaRequired).toBe(true);
    expect(made.answered()).toBe(200);
    await expectRefused(who, at, await sendingCode(at.agent, who), left);
  });

  it.each(['before it is stored', 'once it is stored'] as const)('ends at its code where the password goes %s', async (when) => {
    const who = await person(true);
    const change = await WAYS[way](who);
    const at = visitor();
    expect((await signingIn(at.agent, who)).body.mfaRequired).toBe(true);
    const made = changedMeanwhile(when, change);
    const answer = await sendingCode(at.agent, who);
    expect(made.answered()).toBe(200);
    await expectRefused(who, at, answer, left);
  });

  it('is ended by the change where that comes after it', async () => {
    const who = await person(false);
    const change = await WAYS[way](who);
    const { agent } = visitor();
    expect((await signingIn(agent, who)).status).toBe(200);
    expect((await agent.get('/api/campaigns')).status).toBe(200);
    expect(await change()).toBe(200);
    expect((await agent.get('/api/campaigns')).status).toBe(401);
    expect(await sessionsOf(who)).toBe(left);
  });
});

/** Two-factor sign-in turned on by its owner, from a sign-in of theirs. */
const turningOn = async (who: Person): Promise<() => Promise<number>> => {
  const { agent } = visitor();
  await signInWhole(agent, who);
  const { status, body } = await agent.post('/api/auth/mfa/setup').send({ password: TEST_PASSWORD });
  expect(status).toBe(200);
  return async () => (await agent.post('/api/auth/mfa/verify').send({ token: generateSync({ secret: body.secret }) })).status;
};

const turningOff = async (who: Person): Promise<() => Promise<number>> => {
  const { agent } = visitor();
  await signInWhole(agent, who);
  return async () => (await agent.post('/api/auth/mfa/disable').send({ password: TEST_PASSWORD, token: generateSync({ secret: who.secret }) })).status;
};

const byAdministrator = (ask: (agent: request.Agent, who: Person) => request.Test) => async (who: Person): Promise<() => Promise<number>> => {
  const keeper = await createTestUser({ displayName: 'Keeper', role: 'ADMIN' });
  created.push(keeper.id);
  const { agent } = visitor();
  await signInWhole(agent, { ...keeper, secret: '' });
  return async () => (await ask(agent, who)).status;
};

const resetting = byAdministrator((agent, who) => agent.post(`/api/admin/users/${who.id}/reset-mfa`));

describe.each<[string, (who: Person) => Promise<() => Promise<number>>]>([
  ...Object.entries(WAYS),
  ['two-factor sign-in is turned on', turningOn],
  ['two-factor sign-in is turned off', turningOff],
  ['an administrator resets the two-factor sign-in', resetting],
  ['an administrator gives a temporary password', byAdministrator((agent, who) => agent.post(`/api/users/${who.id}/reset-password`))],
  ['an administrator changes the role', byAdministrator((agent, who) => agent.put(`/api/users/${who.id}`).send({ platformRole: 'ADMIN' }))],
])('an account whose other sign-ins end as %s', (_what, making) => {
  const isTurnedOff = making === turningOff || making === resetting;

  it('has none left once that is done, nor one that waits for its code', async () => {
    const who = await person(isTurnedOff);
    const change = await making(who);
    // Its owner's, where they make the change, which leaves that one.
    const own = await sessionsOf(who);
    const { agent } = visitor();
    await signInWhole(agent, who);
    if (isTurnedOff) expect((await signingIn(visitor().agent, who)).body.mfaRequired).toBe(true);
    expect(await sessionsOf(who)).toBe(own + (isTurnedOff ? 2 : 1));
    expect(await change()).toBe(200);
    expect((await agent.get('/api/campaigns')).status).toBe(401);
    expect(await sessionsOf(who)).toBe(own);
  });

  it('stays as it was where they cannot be ended', async () => {
    const who = await person(isTurnedOff);
    const change = await making(who);
    const { agent } = visitor();
    await signInWhole(agent, who);
    const before = await prisma.user.findUniqueOrThrow({ where: { id: who.id } });
    jest.spyOn(sessionStore, 'destroyUserLoginSessions').mockRejectedValueOnce(new Error('Connection lost'));
    expect(await change()).toBe(500);
    expect(await prisma.user.findUniqueOrThrow({ where: { id: who.id } })).toEqual(before);
    expect((await agent.get('/api/campaigns')).status).toBe(200);
  });

  // A sign-in with a code waits for the account, so none is made while its two-factor sign-in goes.
  if (isTurnedOff) return;
  it('has none left that was made while the change was', async () => {
    const who = await person(false);
    const change = await making(who);
    const { agent } = visitor();
    jest.replaceProperty(LIVE_CHANGE, 'timeout', 200);
    const end = sessionStore.destroyUserLoginSessions;
    jest.spyOn(sessionStore, 'destroyUserLoginSessions').mockImplementationOnce(async (...of) => {
      const ended = await end(...of);
      await signInWhole(agent, who);
      return ended;
    });
    expect(await change()).toBe(200);
    expect((await agent.get('/api/campaigns')).status).toBe(401);
  });
});

describe('a sign-in made without a code as two-factor sign-in is turned on', () => {
  it.each(['before it is stored', 'once it is stored'] as const)('ends where that is %s', async (when) => {
    const who = await person(false);
    const turnOn = await turningOn(who);
    const at = visitor();
    const made = changedMeanwhile(when, turnOn);
    const answer = await signingIn(at.agent, who);
    expect(made.answered()).toBe(200);
    // Its owner's own sign-in is left.
    await expectRefused(who, at, answer, 1);
    expect((await signingIn(visitor().agent, who)).body.mfaRequired).toBe(true);
  });
});

describe.each([['ADMIN', 'USER'], ['USER', 'ADMIN']] as const)('a sign-in made as an administrator turns the account from %s into %s', (role, next) => {
  it.each([['without', false], ['with', true]])('ends %s a code where that is before it is stored', async (_how, twoFactor) => {
    const who = await person(twoFactor, role);
    const change = await byAdministrator((agent, { id }) => agent.put(`/api/users/${id}`).send({ platformRole: next }))(who);
    const at = visitor();
    if (twoFactor) expect((await signingIn(at.agent, who)).body.mfaRequired).toBe(true);
    const made = changedMeanwhile('before it is stored', change);
    const answer = await (twoFactor ? sendingCode : signingIn)(at.agent, who);
    expect(made.answered()).toBe(200);
    await expectRefused(who, at, answer, 0);
  });
});

it('takes the administrator role away however often the account asks for something meanwhile', async () => {
  const who = await person(false, 'ADMIN');
  const { agent } = visitor();
  await signInWhole(agent, who);
  const change = await byAdministrator((admin, { id }) => admin.put(`/api/users/${id}`).send({ platformRole: 'USER' }))(who);
  // Each answered request writes its session. One is written while each attempt goes on.
  const { isOnlyAdmin } = platformAdmins;
  jest.spyOn(platformAdmins, 'isOnlyAdmin').mockImplementation(async (...of) => {
    await prisma.$executeRaw`UPDATE session SET expire = expire + interval '1 second' WHERE sess->>'userId' = ${who.id}`;
    return isOnlyAdmin(...of);
  });
  expect(await change()).toBe(200);
  expect((await prisma.user.findUniqueOrThrow({ where: { id: who.id } })).platformRole).toBe('USER');
  expect(await sessionsOf(who)).toBe(0);
  expect((await agent.get('/api/campaigns')).status).toBe(401);
});

it('is made, with and without a code, where the password stays', async () => {
  for (const twoFactor of [false, true]) {
    const who = await person(twoFactor);
    const { agent } = visitor();
    const first = await signingIn(agent, who);
    const last = twoFactor ? await sendingCode(agent, who) : first;
    expect(last.status).toBe(200);
    expect((await agent.get('/api/campaigns')).status).toBe(200);
  }
});

it('keeps no password hash in a session that waits for its code', async () => {
  const who = await person(true);
  await signingIn(visitor().agent, who);
  const { passwordHash } = await prisma.user.findUniqueOrThrow({ where: { id: who.id } });
  const [{ sess }] = await prisma.$queryRaw<{ sess: Record<string, unknown> }[]>`SELECT sess FROM session WHERE sess->>'mfaPendingUserId' = ${who.id}`;
  expect(sess.mfaPasswordMark).toEqual(expect.any(String));
  expect(JSON.stringify(sess)).not.toContain(passwordHash!.split('$').pop());
});

it('is made anew where it waited for its code from before its password was remembered', async () => {
  const who = await person(true);
  const { agent } = visitor();
  await signingIn(agent, who);
  await prisma.$executeRaw`UPDATE session SET sess = (sess::jsonb - 'mfaPasswordMark')::json WHERE sess->>'mfaPendingUserId' = ${who.id}`;
  const answer = await sendingCode(agent, who);
  expect([answer.status, answer.body.error]).toEqual([401, 'Sign-In Expired']);
});
