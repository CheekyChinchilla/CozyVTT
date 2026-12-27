/**
 * A sign-in whose account is deleted while it is being made comes to nothing:
 * it is answered as a wrong password is, and leaves no session. The guards
 * read the session and not the account, so one that was left would read what
 * any signed-in user may until it ran out.
 *
 * The provider's sign-in is in openidSignIn.e2e.test.ts and the setup
 * wizard's in setupWizard.e2e.test.ts, which run on databases of their own.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import request from 'supertest';
import { generateSecret, generateSync } from 'otplib';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, cleanupUsers, testEmail, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { changesWaiting } from '../../services/changeThatWaits';
import * as systemSettings from '../../services/systemSettings';
import * as session from '../../utils/session';

const app = createTestApp();
const created: string[] = [];
let wrongPassword: request.Response;

beforeAll(async () => {
  wrongPassword = await request(app).post('/api/auth/login').send({ email: testEmail('nobody'), password: TEST_PASSWORD });
  expect(wrongPassword.status).toBe(401);
});
afterEach(() => { jest.restoreAllMocks(); });
afterAll(async () => {
  await cleanupUsers(created);
  await prisma.$disconnect();
});

async function person(data: object = {}) {
  const user = await createTestUser({ displayName: 'Going' });
  created.push(user.id);
  await prisma.user.update({ where: { id: user.id }, data });
  return user;
}

/** Deletes the account once its password, or its code, has been found right. */
function deletedOnceProved(where: { email: string }): void {
  const regenerate = session.regenerateSession;
  jest.spyOn(session, 'regenerateSession').mockImplementation(async (req) => {
    await prisma.user.delete({ where });
    return regenerate(req);
  });
}

/** Refused as a wrong password is, with nothing signed in after it. */
async function expectRefused(agent: request.Agent, answer: request.Response): Promise<void> {
  expect([answer.status, answer.body]).toEqual([wrongPassword.status, wrongPassword.body]);
  expect(answer.headers['set-cookie']).toBeUndefined();
  expect((await agent.get('/api/campaigns')).status).toBe(401);
}

it('is refused where the deletion had the account as it was stamped', async () => {
  const user = await person();
  let letGo!: () => void;
  const free = new Promise<void>((resolve) => { letGo = resolve; });
  let gone!: () => void;
  const going = new Promise<void>((resolve) => { gone = resolve; });
  const deletion = prisma.$transaction(async (tx) => {
    await tx.user.delete({ where: { id: user.id } });
    gone();
    await free;
  });
  await going;
  const agent = request.agent(app);
  const answer = agent.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD, rememberMe: true }).then((res) => res);
  for (let tries = 0; changesWaiting() === 0 && tries < 200; tries += 1) await new Promise((again) => { setTimeout(again, 10); });
  expect(changesWaiting()).toBe(1);
  letGo();
  await deletion;
  await expectRefused(agent, await answer);
});

it('is refused, and counted, as a wrong password', async () => {
  const user = await person();
  deletedOnceProved({ email: user.email });
  const agent = request.agent(app);
  const answer = await agent.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD });
  await expectRefused(agent, answer);
  expect(Object.keys(answer.headers).sort()).toEqual(Object.keys(wrongPassword.headers).sort());
});

it('is refused at the code step of a two-factor sign-in', async () => {
  const secret = generateSecret();
  const user = await person({ mfaEnabled: true, mfaSecret: secret });
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).body.mfaRequired).toBe(true);
  deletedOnceProved({ email: user.email });
  await expectRefused(agent, await agent.post('/api/auth/mfa/verify-login').send({ token: generateSync({ secret }) }));
});

it('is refused to an account that has only just registered', async () => {
  const stored = systemSettings.getSystemSettings;
  jest.spyOn(systemSettings, 'getSystemSettings').mockImplementation(async () => ({ ...(await stored()), allowRegistration: true, requireAdminApproval: false }));
  const email = testEmail('gone_register');
  deletedOnceProved({ email });
  const agent = request.agent(app);
  await expectRefused(agent, await agent.post('/api/auth/register').send({ email, password: TEST_PASSWORD, displayName: 'Rowan Thistle' }));
});

it('is made in one place, whichever way someone signs in', () => {
  const routes = join(__dirname, '..');
  const made = readdirSync(routes).filter((name) => name.endsWith('.ts'))
    .flatMap((name) => [...readFileSync(join(routes, name), 'utf8').matchAll(/session\.userId = /g)].map(() => name));
  expect(made).toEqual(['auth.ts']);
});
