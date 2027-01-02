/**
 * What is an account's alone, while something else has its row as its deletion
 * has it: the confirmation of a change with a password, two-factor sign-in, the
 * making of an account, and what a request does beside its answer, such as the
 * stamp of a sign-in, which keeps nobody from the answer. changesThatWait has
 * what is asked of every change of one.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

// Every limiter lets the request through. The rest of the package stays
// real: the sign-in limiter keys an address with its ipKeyGenerator.
jest.mock('express-rate-limit', () => ({
  ...jest.requireActual<typeof import('express-rate-limit')>('express-rate-limit'),
  __esModule: true,
  rateLimit: () => (_req: Request, _res: Response, next: NextFunction) => next(),
}));

const emails = jest.fn(() => Promise.resolve());
jest.mock('../../services/email', () => ({
  ...jest.requireActual<typeof import('../../services/email')>('../../services/email'),
  isSmtpConfigured: () => true,
  sendPasswordResetEmail: () => emails(),
  sendInvitationEmail: () => emails(),
  sendWelcomeEmail: () => emails(),
  sendEmailChangedNotice: () => emails(),
}));

import type { Prisma } from '@prisma/client';
import type { NextFunction, Request, Response } from 'express';
import { generateSync } from 'otplib';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, testEmail, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { packageOf } from '../../__tests__/helpers/installedPackage';
import { turnApiKeysOn } from '../../__tests__/helpers/instanceSettings';
import { askedWhileHeld, takeRows, waitingFor } from '../../__tests__/helpers/lockWaits';
import { restored } from '../../__tests__/helpers/restored';
import { askedBy, NOT_SIGNED_IN, signedIn } from '../../__tests__/helpers/signedIn';
import { soon } from '../../__tests__/helpers/soon';
import { prisma as appDb } from '../../config/database';
import { accountLoginKey, accountLoginLimiter, passwordCheckLimiter } from '../../middleware/authLimiters';
import { registerUser, REGISTRATION_LOCK_KEY } from '../../services/auth';
import { changesWaiting, LIVE_CHANGE, WaitedTooLong, WAITING_TRANSACTION } from '../../services/changeThatWaits';
import { NOT_MADE } from '../../utils/refused';
import { issueApiKey } from '../../services/apiKeys';
import * as accountUses from '../../services/assetUsage';
import { importGameSystem } from '../../services/installedGameSystems';
import { accountFor, connectAccount } from '../../services/openid/account';
import { issueResetToken } from '../../services/passwordResetTokens';
import { NOT_AN_ADMIN_MESSAGE } from '../../services/platformAdmins';
import { SIGN_IN_ASKED } from '../../services/signedIn';
import { RESTORING_MESSAGE } from '../../services/restoreState';
import { getSignInConfig } from '../../services/signInSettings';
import { backgroundWork } from '../../utils/backgroundWork';
import { hashBackupCodes } from '../../utils/backupCodes';
import { forgetTotpSteps, newTotpSecret } from '../../utils/totp';
import { MAX_API_KEYS_PER_ACCOUNT } from '../../validators/apiKeys';
import { credentialLimiter } from '../auth';
import { PasswordReplaced } from '../../services/confirmIdentity';

type Agent = ReturnType<typeof request.agent>;
type Lock = (tx: Prisma.TransactionClient) => Promise<unknown>;

const app = createTestApp();
const NEW_PASSWORD = 'An0ther-Good-One!';
const BACKUP_CODE = 'ABCD-EFGH';
const secret = newTotpSecret();
const newcomer = testEmail('newcomer');

/** The account whose row is held, one with two-factor sign-in, and an administrator's. */
const agents = {} as { person: Agent; guarded: Agent; admin: Agent };
const ids = { person: '', guarded: '', admin: '', other: '', key: '', template: '' };
let [personEmail, guardedEmail, adminEmail]: string[] = [];
let theKey = '';
/** The accounts as each test finds them. */
let accounts: Prisma.UserUncheckedUpdateInput[] = [];

const accountIds = () => [ids.person, ids.guarded, ids.admin, ids.other];

beforeAll(async () => {
  const person = await createTestUser({ displayName: 'Ferrier' });
  const guarded = await createTestUser({ displayName: 'Reeve' });
  const admin = await createTestUser({ displayName: 'Keeper', role: 'ADMIN' });
  // Another administrator, so that neither is the only one.
  const other = await createTestUser({ displayName: 'Second keeper', role: 'ADMIN' });
  [ids.person, ids.guarded, ids.admin, ids.other] = [person.id, guarded.id, admin.id, other.id];
  [personEmail, guardedEmail, adminEmail] = [person.email, guarded.email, admin.email];
  await prisma.user.update({ where: { id: ids.person }, data: { apiKeysEnabled: true } });
  for (const [who, { email }] of [['person', person], ['guarded', guarded], ['admin', admin]] as const) agents[who] = (await signedIn(app, email)).agent;
  await prisma.user.update({ where: { id: ids.guarded }, data: { mfaEnabled: true, mfaSecret: secret, mfaBackupCodes: await hashBackupCodes([BACKUP_CODE]) } });
  accounts = await prisma.user.findMany({ where: { id: { in: accountIds() } } }) as Prisma.UserUncheckedUpdateInput[];
});

beforeEach(turnApiKeysOn);

beforeEach(async () => {
  emails.mockClear();
  forgetTotpSteps(ids.person);
  forgetTotpSteps(ids.guarded);
  await issueResetToken(ids.person, 60 * 60 * 1000);
  const { key, keyHash, prefix } = issueApiKey();
  theKey = key;
  ids.key = (await prisma.apiKey.create({ data: { userId: ids.person, name: 'Tally', permissions: { '*': 'read' }, keyHash, prefix } })).id;
  ids.template = (await prisma.characterTemplate.create({ data: { name: 'Miller', data: {}, createdById: ids.person } })).id;
});

afterEach(async () => {
  jest.restoreAllMocks();
  await backgroundWork.finished();
  for (const account of accounts) await prisma.user.update({ where: { id: String(account.id) }, data: account });
  await prisma.passwordResetToken.deleteMany({ where: { userId: { in: accountIds() } } });
  await prisma.apiKey.deleteMany({ where: { userId: ids.person } });
  await prisma.characterTemplate.deleteMany({ where: { createdById: ids.person } });
  await prisma.user.deleteMany({ where: { email: newcomer } });
});

afterAll(async () => {
  await cleanupUsers(accountIds());
  await prisma.$disconnect();
});

const stored = async () => ({
  accounts: await prisma.user.findMany({ where: { id: { in: accountIds() } }, orderBy: { id: 'asc' } }),
  links: await prisma.passwordResetToken.findMany({ where: { userId: { in: accountIds() } }, orderBy: { id: 'asc' } }),
  keys: await prisma.apiKey.findMany({ where: { userId: ids.person }, orderBy: { id: 'asc' } }),
  templates: await prisma.characterTemplate.findMany({ where: { createdById: ids.person }, orderBy: { id: 'asc' } }),
});

/** What something comes to that must not wait for long: that it was made, its error, or that it still waits. */
const inTime = (asked: Promise<unknown>) => Promise.race([
  asked.then(() => 'made', (error: unknown) => error),
  new Promise((resolve) => { setTimeout(() => resolve('still waiting'), 3_000); }),
]);

const account = (id: () => string): Lock => (tx) => tx.$queryRaw`SELECT id FROM "User" WHERE id = ${id()} FOR UPDATE`;
const person = account(() => ids.person);
const guarded = account(() => ids.guarded);
/** The row as a promotion has it until it is stored. */
const promoted: Lock = (tx) => tx.user.update({ where: { id: ids.guarded }, data: { platformRole: 'ADMIN' } });
const itsKey: Lock = (tx) => tx.$queryRaw`SELECT id FROM "ApiKey" WHERE id = ${ids.key} FOR UPDATE`;
const itsTemplate: Lock = (tx) => tx.$queryRaw`SELECT id FROM "CharacterTemplate" WHERE id = ${ids.template} FOR UPDATE`;
const itsLinks: Lock = (tx) => tx.$queryRaw`SELECT id FROM "PasswordResetToken" WHERE "userId" = ${ids.person} FOR UPDATE`;
const code = () => generateSync({ secret });

it('counts an account\'s API keys as each new one is made, so that two sent together leave no more than there may be', async () => {
  await prisma.apiKey.createMany({
    data: Array.from({ length: MAX_API_KEYS_PER_ACCOUNT - 2 }, () => { const { keyHash, prefix } = issueApiKey(); return { userId: ids.person, name: 'Old', permissions: {}, keyHash, prefix }; }),
  });
  const statuses = await askedWhileHeld(prisma, {
    lock: person,
    ask: () => Promise.all(['Second', 'Third'].map((name) => agents.person.post('/api/api-keys').send({ name, permissions: { '*': 'read' }, currentPassword: TEST_PASSWORD, expiresAt: null }).then(({ status }) => status))),
    meanwhile: () => soon(() => changesWaiting() >= 2),
  });
  expect(statuses.sort()).toEqual([201, 409]);
  expect((await stored()).keys).toHaveLength(MAX_API_KEYS_PER_ACCOUNT);
});

it('imports no game system for an administrator who is none by the time it is stored', async () => {
  const { definition } = packageOf('late-import');
  const file = Buffer.from(JSON.stringify(definition));
  // A demotion with the whole row, which a new row that names the account waits for.
  const demoted: Lock = async (tx) => {
    await account(() => ids.admin)(tx);
    await tx.user.update({ where: { id: ids.admin }, data: { platformRole: 'USER' } });
  };
  try {
    const { status, body } = await askedWhileHeld(prisma, {
      lock: demoted, ask: () => agents.admin.post('/api/admin/game-systems').attach('file', file, 'late-import.json'), meanwhile: () => Promise.resolve(),
    });
    expect({ status, body: body as unknown }).toEqual({ status: 403, body: { error: 'Forbidden', message: NOT_AN_ADMIN_MESSAGE } });
    expect(await prisma.installedGameSystem.count({ where: { id: 'late-import' } })).toBe(0);
  } finally {
    await prisma.installedGameSystem.deleteMany({ where: { id: 'late-import' } });
  }
});

describe('a change its owner confirmed with a password that is replaced by the time it is made', () => {
  /** The account as someone taking it back has it, until that is stored, and its keys, so that each change below waits. */
  const replaced = (id: () => string): Lock => async (tx) => {
    await account(id)(tx);
    await tx.$queryRaw`SELECT id FROM "ApiKey" WHERE "userId" = ${id()} FOR UPDATE`;
    await tx.user.update({ where: { id: id() }, data: { passwordHash: 'another' } });
  };
  const CURRENT = 'Current password is incorrect';
  const INCORRECT = 'Incorrect password';
  const CONFIRMED: [what: string, who: 'person' | 'guarded', asked: () => request.Test, limiter: typeof credentialLimiter, message: string][] = [
    ['a change of one\'s address', 'person', () => agents.person.put(`/api/users/${ids.person}`).send({ email: newcomer, currentPassword: TEST_PASSWORD }), passwordCheckLimiter, CURRENT],
    ['a change of one\'s password', 'person', () => agents.person.post('/api/auth/change-password').send({ currentPassword: TEST_PASSWORD, newPassword: NEW_PASSWORD }), passwordCheckLimiter, CURRENT],
    ['the start of two-factor setup', 'person', () => agents.person.post('/api/auth/mfa/setup').send({ password: TEST_PASSWORD }), credentialLimiter, INCORRECT],
    ['turning two-factor sign-in off', 'guarded', () => agents.guarded.post('/api/auth/mfa/disable').send({ password: TEST_PASSWORD, token: code() }), credentialLimiter, INCORRECT],
    ['new backup codes', 'guarded', () => agents.guarded.post('/api/auth/mfa/backup-codes').send({ password: TEST_PASSWORD }), credentialLimiter, INCORRECT],
    ['a new API key', 'person', () => agents.person.post('/api/api-keys').send({ name: 'Second', permissions: { '*': 'read' }, currentPassword: TEST_PASSWORD, expiresAt: null }), passwordCheckLimiter, CURRENT],
    ['an API key that reaches more', 'person', () => agents.person.patch(`/api/api-keys/${ids.key}`).send({ permissions: { '*': 'write' }, currentPassword: TEST_PASSWORD }), passwordCheckLimiter, CURRENT],
    ['a new secret for an API key', 'person', () => agents.person.post(`/api/api-keys/${ids.key}/regenerate`).send({ currentPassword: TEST_PASSWORD }), passwordCheckLimiter, CURRENT],
  ];

  it.each(CONFIRMED)('is answered and counted as a wrong password is, and changes nothing: %s', async (_what, who, asked, limiter, message) => {
    const counted = jest.spyOn(limiter, 'recordFailure').mockImplementation(() => undefined);
    // But for what replaced the password.
    const others = ({ accounts: all, ...rest }: Awaited<ReturnType<typeof stored>>) => ({ ...rest, accounts: all.map((one) => (one.id === ids[who] ? { ...one, passwordHash: '', updatedAt: null } : one)) });
    const was = await stored();
    const { status, body } = await askedWhileHeld(prisma, { lock: replaced(() => ids[who]), ask: asked, meanwhile: () => Promise.resolve() });
    expect({ status, body: body as unknown }).toEqual({ status: 401, body: { error: 'Authentication Failed', message } });
    expect(counted).toHaveBeenCalledTimes(1);
    const now = await stored();
    expect(others(now)).toEqual(others(was));
    expect(now.accounts.find(({ id }) => id === ids[who])?.passwordHash).toBe('another');
    expect(emails).not.toHaveBeenCalled();
  });

  it('keeps the account that was to be deleted', async () => {
    const { id, email } = await createTestUser({ displayName: 'Going' });
    try {
      const { agent } = await signedIn(app, email);
      const counted = jest.spyOn(passwordCheckLimiter, 'recordFailure').mockImplementation(() => undefined);
      const { status, body } = await askedWhileHeld(prisma, { lock: replaced(() => id), ask: () => agent.delete('/api/auth/account').send({ password: TEST_PASSWORD }), meanwhile: () => Promise.resolve() });
      expect({ status, body: body as unknown }).toEqual({ status: 401, body: { error: 'Authentication Failed', message: INCORRECT } });
      expect(counted).toHaveBeenCalledTimes(1);
      expect(await prisma.user.count({ where: { id } })).toBe(1);
    } finally {
      await cleanupUsers([id]);
    }
  });
});

it('makes one of two changes of one\'s password that were confirmed with the same one', async () => {
  const wrong = jest.spyOn(passwordCheckLimiter, 'recordFailure').mockImplementation(() => undefined);
  const wanted = [NEW_PASSWORD, `${NEW_PASSWORD}2`];
  const answers = await askedWhileHeld(prisma, {
    lock: person,
    ask: () => Promise.all(wanted.map((newPassword) => agents.person.post('/api/auth/change-password').send({ currentPassword: TEST_PASSWORD, newPassword }).then(({ status }) => status))),
    // Both have been let through with the password the account has by now.
    meanwhile: async () => {
      await soon(() => changesWaiting() >= 2);
      expect(changesWaiting()).toBe(2);
    },
  });
  expect([...answers].sort()).toEqual([200, 401]);
  expect(wrong).toHaveBeenCalledTimes(1);
  const made = await Promise.all(wanted.map(async (password) => (await request(app).post('/api/auth/login').send({ email: personEmail, password })).status));
  expect(made).toEqual(answers);
});

describe('someone who may not change a character template any more once their change of it is made', () => {
  const setEditor = (templateEditor: boolean) => prisma.user.update({ where: { id: ids.guarded }, data: { templateEditor } });
  const CHANGES: [what: string, who: 'guarded' | 'admin', lose: () => Promise<unknown>, asked: (agent: Agent) => request.Test, message: string][] = [
    ['a template editor\'s change', 'guarded', () => setEditor(false), (agent) => agent.put(`/api/character-templates/${ids.template}`).send({ name: 'Ferryman' }), 'You do not have permission to edit this template'],
    ['a template editor\'s deletion', 'guarded', () => setEditor(false), (agent) => agent.delete(`/api/character-templates/${ids.template}`), 'You do not have permission to delete this template'],
    ['an administrator\'s change', 'admin', () => prisma.user.update({ where: { id: ids.admin }, data: { platformRole: 'USER' } }), (agent) => agent.put(`/api/character-templates/${ids.template}`).send({ name: 'Ferryman' }), 'You do not have permission to edit this template'],
  ];

  it.each(CHANGES)('is refused %s', async (_what, who, lose, asked, message) => {
    await setEditor(true);
    const { templates } = await stored();
    const { status, body } = await askedWhileHeld(prisma, { lock: itsTemplate, ask: () => asked(agents[who]), meanwhile: lose });
    expect({ status, body: body as unknown }).toEqual({ status: 403, body: { error: 'Forbidden', message } });
    expect((await stored()).templates).toEqual(templates);
  });
});

describe('two-factor sign-in, set up or turned off', () => {
  const setUp = () => prisma.user.update({ where: { id: ids.person }, data: { mfaSecret: secret } });
  const answered = ({ status, body }: request.Response) => ({ status, error: (body as { error?: string }).error });
  const theirs = () => prisma.user.findUniqueOrThrow({ where: { id: ids.person }, select: { mfaEnabled: true, mfaSecret: true, mfaBackupCodes: true } });
  const verify = (token: string) => agents.person.post('/api/auth/mfa/verify').send({ token });

  it.each<[string, Lock, () => Promise<unknown>, (token: string) => request.Test]>([
    ['the end of the setup', person, setUp, verify],
    ['turning it off', guarded, () => Promise.resolve(), (token) => agents.guarded.post('/api/auth/mfa/disable').send({ password: TEST_PASSWORD, token })],
  ])('takes the same code again for %s where that was not made', async (_what, lock, before, asked) => {
    await before();
    const token = code();
    const limit = jest.replaceProperty(WAITING_TRANSACTION, 'timeout', 200);
    const hold = takeRows(prisma, lock);
    await hold.taken();
    try {
      expect((await asked(token).timeout(4_000)).status).toBe(503);
    } finally {
      await hold.letGo();
      limit.restore();
    }
    expect((await asked(token)).status).toBe(200);
  });

  it('keeps the secret it was turned on with while another setup waited', async () => {
    await setUp();
    const on: Lock = (tx) => tx.user.update({ where: { id: ids.person }, data: { mfaEnabled: true } });
    const started = await askedWhileHeld(prisma, { lock: on, ask: () => agents.person.post('/api/auth/mfa/setup').send({ password: TEST_PASSWORD }), meanwhile: () => Promise.resolve() });
    expect(answered(started)).toEqual({ status: 400, error: 'Bad Request' });
    expect(started.body).not.toHaveProperty('secret');
    expect(await theirs()).toEqual({ mfaEnabled: true, mfaSecret: secret, mfaBackupCodes: [] });
  });

  it('is not turned on by a code of a secret that another setup replaced meanwhile', async () => {
    await setUp();
    const another = newTotpSecret();
    const replaced: Lock = (tx) => tx.user.update({ where: { id: ids.person }, data: { mfaSecret: another } });
    expect(answered(await askedWhileHeld(prisma, { lock: replaced, ask: () => verify(code()), meanwhile: () => Promise.resolve() }))).toEqual({ status: 401, error: 'Invalid Code' });
    expect(await theirs()).toEqual({ mfaEnabled: false, mfaSecret: another, mfaBackupCodes: [] });
  });

  it('keeps the backup codes it was turned on with while another code waited', async () => {
    await setUp();
    const on: Lock = (tx) => tx.user.update({ where: { id: ids.person }, data: { mfaEnabled: true, mfaBackupCodes: ['the first'] } });
    expect(answered(await askedWhileHeld(prisma, { lock: on, ask: () => verify(code()), meanwhile: () => Promise.resolve() }))).toEqual({ status: 400, error: 'Bad Request' });
    expect(await theirs()).toEqual({ mfaEnabled: true, mfaSecret: secret, mfaBackupCodes: ['the first'] });
  });
});

it('keeps two-factor sign-in on for someone made an administrator while they were turning it off', async () => {
  const { status, body } = await askedWhileHeld(prisma, {
    lock: promoted, ask: () => agents.guarded.post('/api/auth/mfa/disable').send({ password: TEST_PASSWORD, token: code() }),
    meanwhile: () => Promise.resolve(),
  });
  expect({ status, body: body as unknown }).toEqual({ status: 403, body: { error: 'Forbidden', message: 'Admin accounts must keep MFA enabled.' } });
  expect((await prisma.user.findUniqueOrThrow({ where: { id: ids.guarded } })).mfaEnabled).toBe(true);
});

describe('what a request does beside its answer', () => {
  /** What `ask` comes to while the rows are held, with a live change's limit cut short, and whether it left anything waiting for them. */
  async function whileHeld<T>(lock: Lock, ask: (heldBy: number) => PromiseLike<T>): Promise<{ answer: T; waiting: string[] }> {
    jest.replaceProperty(LIVE_CHANGE, 'timeout', 200);
    const hold = takeRows(prisma, lock);
    const pid = await hold.taken();
    try {
      const answer = await ask(pid).then((given) => given);
      return { answer, waiting: await waitingFor(prisma, pid) };
    } finally {
      await hold.letGo();
    }
  }

  it('lets someone sign in, unstamped', async () => {
    const { answer, waiting } = await whileHeld(person, () => request(app).post('/api/auth/login').send({ email: personEmail, password: TEST_PASSWORD }).timeout(4_000));
    expect(answer.status).toBe(200);
    expect(waiting).toEqual([]);
  });

  it('answers the page that asks who is signed in, unstamped', async () => {
    await prisma.user.update({ where: { id: ids.person }, data: { lastLoginAt: null } });
    const { answer, waiting } = await whileHeld(person, () => agents.person.get('/api/auth/me').timeout(4_000));
    expect(answer.status).toBe(200);
    expect(waiting).toEqual([]);
  });

  it('answers a request with an API key at once', async () => {
    const { answer, waiting } = await whileHeld(itsKey, () => request(app).get('/api/campaigns').set('X-API-Key', theKey).timeout(4_000));
    expect(answer.status).toBe(200);
    expect(waiting).toEqual([]);
    expect((await prisma.apiKey.findUniqueOrThrow({ where: { id: ids.key } })).lastUsedAt).toBeNull();
    expect((await request(app).get('/api/campaigns').set('X-API-Key', theKey)).status).toBe(200);
    expect((await prisma.apiKey.findUniqueOrThrow({ where: { id: ids.key } })).lastUsedAt).not.toBeNull();
  });

  it('answers a request for a reset link as for an address nobody has, and holds no connection while it issues one', async () => {
    // One sent just before would be left as it is.
    await prisma.passwordResetToken.updateMany({ where: { userId: ids.person }, data: { createdAt: new Date(Date.now() - 30 * 60 * 1000) } });
    const ask = (email: string) => request(app).post('/api/auth/forgot-password').send({ email });
    let isGivenBack = false;
    const { answer: [known, unknown] } = await whileHeld(itsLinks, async (heldBy) => {
      const both = [await ask(personEmail), await ask(testEmail('nobody'))];
      // It has met the links somebody has, and waits for them on no connection.
      await soon(async () => (isGivenBack = changesWaiting() > 0 && (await waitingFor(prisma, heldBy)).length === 0));
      return both;
    });
    expect(known.status).toBe(200);
    expect([known.status, known.body]).toEqual([unknown.status, unknown.body]);
    expect(isGivenBack).toBe(true);
    await backgroundWork.finished();
    // The link from before is void, and the new one is on its way.
    expect((await prisma.passwordResetToken.findMany({ where: { userId: ids.person, used: false } })).length).toBe(1);
    expect(emails).toHaveBeenCalledTimes(1);
  });
});

it('spends no backup code for a sign-in it gives up', async () => {
  jest.replaceProperty(WAITING_TRANSACTION, 'timeout', 400);
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: guardedEmail, password: TEST_PASSWORD })).body).toMatchObject({ mfaRequired: true });
  const sign = () => agent.post('/api/auth/mfa/verify-login').send({ backupCode: BACKUP_CODE });
  const hold = takeRows(prisma, guarded);
  await hold.taken();
  const { status, body } = await sign().timeout(4_000).then((given) => given, (error: unknown) => ({ status: String(error), body: null }));
  await hold.letGo();
  expect({ status, body: body as unknown }).toEqual({ status: 503, body: { error: 'Service Unavailable', message: NOT_MADE.tooLong } });
  expect((await sign()).status).toBe(200);
});

it('gives up on a game system package whose importer something has', async () => {
  jest.replaceProperty(WAITING_TRANSACTION, 'timeout', 400);
  const accepted = { ...packageOf('kept-waiting'), startingSheets: [] };
  const hold = takeRows(prisma, account(() => ids.admin));
  const pid = await hold.taken();
  const importing = importGameSystem(accepted, askedBy(ids.admin));
  const answer = await inTime(importing);
  const waiting = await waitingFor(prisma, pid);
  await hold.letGo();
  await importing.catch(() => undefined);
  const made = await prisma.installedGameSystem.deleteMany({ where: { id: accepted.definition.id } });
  expect(answer).toBeInstanceOf(WaitedTooLong);
  expect(waiting).toEqual([]);
  expect(made.count).toBe(0);
});

describe('a new account', () => {
  const making: Lock = (tx) => tx.user.create({ data: { email: newcomer, displayName: 'Newcomer' } });

  it('is not made by an administrator while someone else is making one with its address', async () => {
    for (const change of [WAITING_TRANSACTION, LIVE_CHANGE]) jest.replaceProperty(change, 'timeout', 400);
    for (const path of ['/api/admin/users', '/api/admin/users/invite']) {
      const hold = takeRows(prisma, making);
      const pid = await hold.taken();
      const { status } = await agents.admin.post(path).send({ email: newcomer, displayName: 'Newcomer' }).timeout(4_000).then((given) => given, (error: unknown) => ({ status: String(error) }));
      const waiting = await waitingFor(prisma, pid);
      await hold.letGo();
      expect({ path, status, waiting }).toEqual({ path, status: 503, waiting: [] });
      await prisma.user.deleteMany({ where: { email: newcomer } });
    }
  });

  it('that an administrator invites waits as long as an event does, since its email and taking it back may follow', async () => {
    jest.replaceProperty(LIVE_CHANGE, 'timeout', 200);
    const hold = takeRows(prisma, making);
    await hold.taken();
    const began = Date.now();
    const { status } = await agents.admin.post('/api/admin/users/invite').send({ email: newcomer, displayName: 'Newcomer' }).timeout(4_000).then((given) => given, (error: unknown) => ({ status: String(error) }));
    const took = Date.now() - began;
    await hold.letGo();
    await prisma.user.deleteMany({ where: { email: newcomer } });
    expect(status).toBe(503);
    expect(took).toBeLessThan(2_000);
  });

  it('that an administrator invited and could not be emailed is taken back, or said to be there, but not in a database replaced since', async () => {
    jest.replaceProperty(LIVE_CHANGE, 'timeout', 400);
    const invite = () => agents.admin.post('/api/admin/users/invite').send({ email: newcomer, displayName: 'Newcomer' }).timeout(4_000);
    const there = () => prisma.user.count({ where: { email: newcomer } });
    const failed = 'Email Delivery Failed';

    emails.mockRejectedValueOnce(new Error('No such mail server'));
    const undone = await invite();
    expect([undone.status, undone.body, await there()]).toEqual([502, { error: failed, message: 'The invitation could not be emailed, so the account was not created. Check your SMTP settings and try again.' }, 0]);

    let hold: ReturnType<typeof takeRows> | undefined;
    emails.mockImplementationOnce(async () => {
      hold = takeRows(prisma, (tx) => tx.$queryRaw`SELECT id FROM "User" WHERE email = ${newcomer} FOR UPDATE`);
      await hold.taken();
      throw new Error('No such mail server');
    });
    const left = await invite();
    await hold?.letGo();
    expect([left.status, left.body, await there()]).toEqual([502, { error: failed, message: 'The invitation could not be emailed, and the account made for it could not be removed. Check your SMTP settings, then use Invite on it in the Users tab, or delete it there.' }, 1]);
    await prisma.user.deleteMany({ where: { email: newcomer } });

    emails.mockImplementationOnce(async () => { await restored(); throw new Error('No such mail server'); });
    const overtaken = await invite();
    await prisma.user.deleteMany({ where: { email: newcomer } });
    expect([overtaken.status, overtaken.body]).toEqual([503, { error: 'Service Unavailable', message: RESTORING_MESSAGE }]);
  });

  it('holds no connection while others register', async () => {
    jest.replaceProperty(WAITING_TRANSACTION, 'timeout', 400);
    const hold = takeRows(prisma, (tx) => tx.$executeRaw`SELECT pg_advisory_xact_lock(${REGISTRATION_LOCK_KEY})`);
    const pid = await hold.taken();
    const registering = registerUser({ email: newcomer, password: TEST_PASSWORD, displayName: 'Newcomer' });
    const cameTo = await inTime(registering);
    const waiting = await waitingFor(prisma, pid);
    await hold.letGo();
    await registering.catch(() => undefined);
    expect(cameTo).toBeInstanceOf(WaitedTooLong);
    expect(waiting).toEqual([]);
  });
});

describe('a sign-in through a provider', () => {
  const identity = { issuer: 'https://id.example.test', subject: 'ferrier', claims: { sub: 'ferrier' } };
  it.each([
    ['connecting an account', () => connectAccount({ session: { userId: ids.person } } as unknown as Request, { id: ids.person, passwordHash: String(accounts.find(({ id }) => id === ids.person)?.passwordHash), replaced: () => new PasswordReplaced({ status: 401, message: 'Incorrect password' }) }, identity)],
    ['bringing its account in step', async () => {
      const { settings } = await getSignInConfig();
      return accountFor(identity, { ...settings, groupsClaim: '', permissionsClaim: '' });
    }],
  ])('%s gives up on an account that something has', async (_what, ask) => {
    jest.replaceProperty(WAITING_TRANSACTION, 'timeout', 400);
    await prisma.user.update({ where: { id: ids.person }, data: { oidcIssuer: identity.issuer, oidcSubject: identity.subject } });
    const was = await stored();
    const hold = takeRows(prisma, person);
    const pid = await hold.taken();
    const answer = await inTime(ask());
    const waiting = await waitingFor(prisma, pid);
    await hold.letGo();
    expect(answer).toBeInstanceOf(WaitedTooLong);
    expect(waiting).toEqual([]);
    expect(await stored()).toEqual(was);
  });
});

describe('one who signed out while something was looked up for them', () => {
  beforeEach(() => { jest.replaceProperty(SIGN_IN_ASKED, 'againAfterMs', 0); });

  it.each([
    ['their own account', () => personEmail, (agent: Agent) => agent.delete('/api/auth/account').send({ password: TEST_PASSWORD })],
    ['somebody else’s account', () => adminEmail, (agent: Agent) => agent.delete(`/api/users/${ids.person}`)],
  ])('is told of no campaign that keeps %s', async (_whose, email, asked) => {
    const { agent, signOut } = await signedIn(app, email());
    const { id: campaignId } = await createTestCampaign(ids.person, { name: 'The Quiet Forge' });
    try {
      await prisma.campaignMembership.create({ data: { userId: ids.person, campaignId, role: 'GM', characterIds: [] } });
      await prisma.asset.create({ data: { name: 'Map', filename: 'map.png', originalName: 'map.png', type: 'OTHER', scope: 'USER', filePath: '/none', mimeType: 'image/png', fileSize: 1, uploadedById: ids.person } });
      // What uses the account's files is looked up first, which takes long where there are many.
      const find = accountUses.findUsesOfEach;
      jest.spyOn(accountUses, 'findUsesOfEach').mockImplementationOnce(async (...args) => { await signOut(); return find(...args); });
      const { status, body } = await asked(agent);
      expect({ status, body: body as unknown }).toEqual(NOT_SIGNED_IN);
      expect(await prisma.user.count({ where: { id: ids.person } })).toBe(1);
    } finally {
      await prisma.asset.deleteMany({ where: { uploadedById: ids.person } });
      await prisma.campaign.delete({ where: { id: campaignId } });
    }
  });

  it('lifts nobody’s sign-in lock', async () => {
    const { agent, signOut } = await signedIn(app, adminEmail);
    const lockedOut = jest.spyOn(accountLoginLimiter, 'forget');
    const find = appDb.user.findUnique.bind(appDb.user) as (...args: unknown[]) => unknown;
    jest.spyOn(appDb.user, 'findUnique').mockImplementation(((args: { where: { id?: string } }) => (
      args.where.id === ids.person ? signOut().then(() => find(args)) : find(args)
    )) as never);
    const { status, body } = await agent.delete(`/api/admin/users/${ids.person}/sign-in-lock`);
    expect({ status, body: body as unknown }).toEqual(NOT_SIGNED_IN);
    expect(lockedOut).not.toHaveBeenCalledWith(accountLoginKey(personEmail));
  });
});
