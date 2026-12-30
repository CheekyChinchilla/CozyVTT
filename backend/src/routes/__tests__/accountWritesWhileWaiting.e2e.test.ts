/**
 * What changes an account while something else has its row, as its deletion
 * has it while it waits for something itself.
 *
 * Each such request waited in the database with no limit, on a connection of
 * its own: ten changes of one's own profile were enough to leave the server
 * with none. Now it waits as any change does, and is answered that nothing was
 * changed where that is too long. What a request does beside its answer, such
 * as the stamp of a sign-in, keeps nobody from the answer.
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
import { prisma, createTestUser, cleanupUsers, testEmail, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { packageOf } from '../../__tests__/helpers/installedPackage';
import { askedWhileHeld, takeRows, waitingFor } from '../../__tests__/helpers/lockWaits';
import { restored } from '../../__tests__/helpers/restored';
import { askedBy } from '../../__tests__/helpers/signedIn';
import { soon } from '../../__tests__/helpers/soon';
import { passwordCheckLimiter } from '../../middleware/authLimiters';
import { registerUser, REGISTRATION_LOCK_KEY } from '../../services/auth';
import { changesWaiting, LIVE_CHANGE, WaitedTooLong, WAITING_AT_ONCE, WAITING_TRANSACTION } from '../../services/changeThatWaits';
import { NOT_MADE } from '../../utils/refused';
import { issueApiKey } from '../../services/apiKeys';
import { importGameSystem } from '../../services/installedGameSystems';
import { accountFor, connectAccount } from '../../services/openid/account';
import { issueResetToken } from '../../services/passwordResetTokens';
import { NOT_AN_ADMIN_MESSAGE } from '../../services/platformAdmins';
import { RESTORING_MESSAGE } from '../../services/restoreState';
import { getSignInConfig } from '../../services/signInSettings';
import { backgroundWork } from '../../utils/backgroundWork';
import { hashBackupCodes } from '../../utils/backupCodes';
import { forgetTotpSteps, newTotpSecret } from '../../utils/totp';
import { MAX_API_KEYS_PER_ACCOUNT } from '../../validators/apiKeys';
import { credentialLimiter } from '../auth';
import { PasswordReplaced } from '../../services/confirmIdentity';

jest.setTimeout(30_000);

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
let personEmail = '';
let guardedEmail = '';
let link = '';
let theKey = '';
/** The accounts as each test finds them. */
let accounts: Prisma.UserUncheckedUpdateInput[] = [];

const accountIds = () => [ids.person, ids.guarded, ids.admin, ids.other];

async function signedIn(email: string): Promise<Agent> {
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email, password: TEST_PASSWORD })).status).toBe(200);
  return agent;
}

beforeAll(async () => {
  const person = await createTestUser({ displayName: 'Ferrier' });
  const guarded = await createTestUser({ displayName: 'Reeve' });
  const admin = await createTestUser({ displayName: 'Keeper', role: 'ADMIN' });
  // Another administrator, so that neither is the only one.
  const other = await createTestUser({ displayName: 'Second keeper', role: 'ADMIN' });
  [ids.person, ids.guarded, ids.admin, ids.other] = [person.id, guarded.id, admin.id, other.id];
  [personEmail, guardedEmail] = [person.email, guarded.email];
  await prisma.user.update({ where: { id: ids.person }, data: { apiKeysEnabled: true } });
  [agents.person, agents.guarded, agents.admin] = [await signedIn(person.email), await signedIn(guarded.email), await signedIn(admin.email)];
  await prisma.user.update({ where: { id: ids.guarded }, data: { mfaEnabled: true, mfaSecret: secret, mfaBackupCodes: await hashBackupCodes([BACKUP_CODE]) } });
  accounts = await prisma.user.findMany({ where: { id: { in: accountIds() } } }) as Prisma.UserUncheckedUpdateInput[];
});

beforeEach(async () => {
  emails.mockClear();
  forgetTotpSteps(ids.person);
  forgetTotpSteps(ids.guarded);
  link = await issueResetToken(ids.person, 60 * 60 * 1000);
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

type Write = [what: string, lock: Lock, asked: () => request.Test, before?: () => Promise<unknown>];
/** Rows with all four of them, since a test takes a parameter left out for the callback that ends it. */
const whole = (writes: Write[]) => writes.map(([what, lock, asked, before = () => Promise.resolve()]) => [what, lock, asked, before] as const);

/** Each change an account's owner makes, or someone with their link, and the row it waits for. */
const OWN_WRITES: Write[] = [
  ['a change of one\'s profile', person, () => agents.person.put(`/api/users/${ids.person}`).send({ displayName: 'Farrier' })],
  ['a change of one\'s address', person, () => agents.person.put(`/api/users/${ids.person}`).send({ email: newcomer, currentPassword: TEST_PASSWORD })],
  ['a change of one\'s preferences', person, () => agents.person.put(`/api/users/${ids.person}/preferences`).send({ fontId: 'default' })],
  ['a change of one\'s password', person, () => agents.person.post('/api/auth/change-password').send({ currentPassword: TEST_PASSWORD, newPassword: NEW_PASSWORD })],
  ['a new password by a link', person, () => request(app).post('/api/auth/reset-password').send({ token: link, newPassword: NEW_PASSWORD })],
  ['the start of two-factor setup', person, () => agents.person.post('/api/auth/mfa/setup').send({ password: TEST_PASSWORD })],
  ['the end of two-factor setup', person, () => agents.person.post('/api/auth/mfa/verify').send({ token: code() }), () => prisma.user.update({ where: { id: ids.person }, data: { mfaSecret: secret } })],
  ['turning two-factor sign-in off', guarded, () => agents.guarded.post('/api/auth/mfa/disable').send({ password: TEST_PASSWORD, token: code() })],
  ['new backup codes', guarded, () => agents.guarded.post('/api/auth/mfa/backup-codes').send({ password: TEST_PASSWORD })],
  ['a new API key', person, () => agents.person.post('/api/api-keys').send({ name: 'Second', permissions: { '*': 'read' }, currentPassword: TEST_PASSWORD, expiresAt: null })],
  ['a change of an API key', itsKey, () => agents.person.patch(`/api/api-keys/${ids.key}`).send({ name: 'Tallies' })],
  ['a new secret for an API key', itsKey, () => agents.person.post(`/api/api-keys/${ids.key}/regenerate`).send({ currentPassword: TEST_PASSWORD })],
  ['the end of an API key', itsKey, () => agents.person.delete(`/api/api-keys/${ids.key}`)],
  ['a new character template', person, () => agents.person.post('/api/character-templates').send({ name: 'Smith', data: {} })],
  ['a change of a character template', itsTemplate, () => agents.person.put(`/api/character-templates/${ids.template}`).send({ name: 'Ferryman' })],
  ['the deletion of a character template', itsTemplate, () => agents.person.delete(`/api/character-templates/${ids.template}`)],
];

/** Each change an administrator makes of someone's account. */
const ADMIN_WRITES: Write[] = [
  ['an administrator\'s change of an account', person, () => agents.admin.put(`/api/users/${ids.person}`).send({ templateEditor: true })],
  ['a change of someone\'s role', person, () => agents.admin.put(`/api/users/${ids.person}`).send({ platformRole: 'USER' }), () => prisma.user.update({ where: { id: ids.person }, data: { platformRole: 'ADMIN' } })],
  ['someone else\'s preferences', person, () => agents.admin.put(`/api/users/${ids.person}/preferences`).send({ fontId: 'default' })],
  ['a temporary password', person, () => agents.admin.post(`/api/users/${ids.person}/reset-password`).send({})],
  ['a reset link', itsLinks, () => agents.admin.post(`/api/users/${ids.person}/send-reset-link`).send({})],
  ['an approval', person, () => agents.admin.post(`/api/admin/users/${ids.person}/approve`).send({}), () => prisma.user.update({ where: { id: ids.person }, data: { isApproved: false } })],
  ['a reset of two-factor sign-in', guarded, () => agents.admin.post(`/api/admin/users/${ids.guarded}/reset-mfa`).send({})],
  ['another invitation', itsLinks, () => agents.admin.post(`/api/admin/users/${ids.person}/resend-invite`).send({}), () => prisma.user.update({ where: { id: ids.person }, data: { lastLoginAt: null } })],
  ['the end of someone\'s API key', itsKey, () => agents.admin.delete(`/api/api-keys/${ids.key}`)],
];

const WRITES = whole([...OWN_WRITES, ...ADMIN_WRITES]);

it.each(WRITES)('%s says that it was not made once it has waited its time, changes nothing, and gives its connection back', async (what, lock, asked, before) => {
  jest.replaceProperty(WAITING_TRANSACTION, 'timeout', 400);
  await before();
  const was = await stored();
  const hold = takeRows(prisma, lock);
  const pid = await hold.taken();
  try {
    const { status, body } = await asked().timeout(4_000);
    expect({ what, status, body: body as unknown }).toEqual({ what, status: 503, body: { error: 'Service Unavailable', message: NOT_MADE.tooLong } });
    expect(await waitingFor(prisma, pid)).toEqual([]);
  } finally {
    await hold.letGo();
  }
  expect(await stored()).toEqual(was);
  expect(emails).not.toHaveBeenCalled();
});

it.each(WRITES)('%s is made once nobody has the row', async (_what, lock, asked, before) => {
  await before();
  const was = await stored();
  const { status } = await askedWhileHeld(prisma, {
    lock, ask: asked, meanwhile: async () => { expect(await stored()).toEqual(was); },
  });
  expect([200, 201, 204]).toContain(status);
  expect(await stored()).not.toEqual(was);
});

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

it('answers one with too many changes waiting that this one was not made', async () => {
  jest.replaceProperty(WAITING_AT_ONCE, 'each', 0);
  const { status, body } = await agents.person.put(`/api/users/${ids.person}`).send({ displayName: 'Farrier' });
  expect({ status, body: body as unknown }).toEqual({ status: 429, body: { error: 'Too Many Requests', message: NOT_MADE.yours } });
});

describe('an administrator who is none by the time their change of an account is made', () => {
  const demote = () => prisma.user.update({ where: { id: ids.admin }, data: { platformRole: 'USER' } });
  const DELETION: Write = ['the deletion of an account', person, () => agents.admin.delete(`/api/users/${ids.person}`)];
  /** One's own key is one's own to end, so an administrator's right to end anyone's is asked apart. */
  const [ENDS_A_KEY] = ADMIN_WRITES.slice(-1);

  it.each(whole([...ADMIN_WRITES.filter((write) => write !== ENDS_A_KEY), DELETION]))('is refused %s', async (_what, lock, asked, before) => {
    await before();
    const was = await stored();
    const { status, body } = await askedWhileHeld(prisma, { lock, ask: asked, meanwhile: demote });
    expect({ status, body: body as unknown }).toEqual({ status: 403, body: { error: 'Forbidden', message: NOT_AN_ADMIN_MESSAGE } });
    const others = (all: Awaited<ReturnType<typeof stored>>) => ({ ...all, accounts: all.accounts.filter(({ id }) => id !== ids.admin) });
    expect(others(await stored())).toEqual(others(was));
    expect(emails).not.toHaveBeenCalled();
  });

  it('is told that someone else\'s API key is not there, as anyone is', async () => {
    const [, lock, asked] = ENDS_A_KEY;
    const { status } = await askedWhileHeld(prisma, { lock, ask: asked, meanwhile: demote });
    expect(status).toBe(404);
    expect(await prisma.apiKey.count({ where: { id: ids.key } })).toBe(1);
  });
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
      const agent = await signedIn(email);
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
  async function whileHeld<T>(lock: Lock, ask: () => PromiseLike<T>): Promise<{ answer: T; waiting: string[] }> {
    jest.replaceProperty(LIVE_CHANGE, 'timeout', 200);
    const hold = takeRows(prisma, lock);
    const pid = await hold.taken();
    try {
      const answer = await ask().then((given) => given);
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
    const { answer: [known, unknown], waiting } = await whileHeld(itsLinks, async () => {
      const both = [await ask(personEmail), await ask(testEmail('nobody'))];
      await new Promise((resolve) => { setTimeout(resolve, 200); });
      return both;
    });
    expect(known.status).toBe(200);
    expect([known.status, known.body]).toEqual([unknown.status, unknown.body]);
    expect(waiting).toEqual([]);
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
