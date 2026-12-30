/**
 * A new password ends a two-factor setup that was not finished.
 *
 * The setup stores its secret before a code of it turns it on. Whoever knew
 * the old password could have begun one, so a password set by a link, by its
 * owner or by an administrator takes that secret away with it. The secret of
 * an account that has two-factor sign-in on stays.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { generateSync } from 'otplib';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, cleanupUsers, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { askedWhileHeld } from '../../__tests__/helpers/lockWaits';
import { issueResetToken } from '../../services/passwordResetTokens';
import { newTotpSecret } from '../../utils/totp';

const app = createTestApp();
const NEW_PASSWORD = 'An0ther-Good-One!';

const users: string[] = [];
let admin: request.Agent;
let person: request.Agent;
let id = '';
let email = '';
let link = '';

async function signedIn(address: string, password = TEST_PASSWORD): Promise<request.Agent> {
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: address, password })).status).toBe(200);
  return agent;
}

beforeAll(async () => {
  const keeper = await createTestUser({ displayName: 'Keeper', role: 'ADMIN' });
  users.push(keeper.id);
  admin = await signedIn(keeper.email);
});

beforeEach(async () => {
  const user = await createTestUser({ displayName: 'Ferrier' });
  users.push(user.id);
  ({ id, email } = user);
  person = await signedIn(email);
  link = await issueResetToken(id, 60 * 60 * 1000);
});

afterAll(async () => {
  await cleanupUsers(users);
  await prisma.$disconnect();
});

const secondFactor = () => prisma.user.findUniqueOrThrow({ where: { id }, select: { mfaEnabled: true, mfaSecret: true } });

/** Each way a password is set, and the password it leaves the account with. */
const WAYS: [what: string, set: () => request.Test, password: (body: { temporaryPassword?: string }) => string][] = [
  ['by a link', () => request(app).post('/api/auth/reset-password').send({ token: link, newPassword: NEW_PASSWORD }), () => NEW_PASSWORD],
  ['by its owner', () => person.post('/api/auth/change-password').send({ currentPassword: TEST_PASSWORD, newPassword: NEW_PASSWORD }), () => NEW_PASSWORD],
  ['by an administrator', () => admin.post(`/api/users/${id}/reset-password`).send({}), ({ temporaryPassword }) => temporaryPassword ?? ''],
];

it.each(WAYS)('ends a setup that was not finished: a password set %s', async (_way, set, passwordIn) => {
  const { secret } = (await person.post('/api/auth/mfa/setup').send({ password: TEST_PASSWORD })).body as { secret: string };
  expect(await secondFactor()).toEqual({ mfaEnabled: false, mfaSecret: secret });

  const { status, body } = await set();
  expect(status).toBe(200);
  expect(await secondFactor()).toEqual({ mfaEnabled: false, mfaSecret: null });

  await prisma.user.update({ where: { id }, data: { mustChangePassword: false } });
  const now = await signedIn(email, passwordIn(body as { temporaryPassword?: string }));
  const verified = await now.post('/api/auth/mfa/verify').send({ token: generateSync({ secret }) });
  expect({ status: verified.status, body: verified.body as unknown }).toEqual({
    status: 400, body: { error: 'Bad Request', code: 'MFA_SETUP_ENDED', message: 'This two-factor setup has ended. Start it again.' },
  });
  expect((await secondFactor()).mfaEnabled).toBe(false);
});

it.each(WAYS)('ends one that was begun while the password waited: a password set %s', async (_way, set) => {
  const { status } = await askedWhileHeld(prisma, {
    lock: (tx) => tx.user.update({ where: { id }, data: { mfaSecret: newTotpSecret() } }), ask: set, meanwhile: () => Promise.resolve(),
  });
  expect(status).toBe(200);
  expect(await secondFactor()).toEqual({ mfaEnabled: false, mfaSecret: null });
});

it.each(WAYS)('leaves the secret of an account that has two-factor sign-in on: a password set %s', async (_way, set) => {
  const inUse = { mfaEnabled: true, mfaSecret: newTotpSecret() };
  await prisma.user.update({ where: { id }, data: inUse });
  expect((await set()).status).toBe(200);
  expect(await secondFactor()).toEqual(inUse);
});
