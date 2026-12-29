/**
 * An account, its keys and what an administrator changes wait for whoever
 * holds the rows they write, as a campaign's changes do
 * (signedOutWhileWaiting) and a person's own work (ownWorkAfterSigningOut).
 * Whoever signed out meanwhile has nothing changed for them, and no email
 * goes out.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

jest.mock('../../services/email', () => ({
  ...jest.requireActual('../../services/email'),
  isSmtpConfigured: () => true,
  sendWelcomeEmail: jest.fn(async () => undefined),
  sendInvitationEmail: jest.fn(async () => undefined),
  sendPasswordResetEmail: jest.fn(async () => undefined),
}));

import type { Prisma } from '@prisma/client';
import { generateSync } from 'otplib';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestCampaign, createTestUser, cleanupUsers, testEmail, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { installPackage, uninstallPackage } from '../../__tests__/helpers/installedPackage';
import { askedWhileHeld } from '../../__tests__/helpers/lockWaits';
import { NOT_SIGNED_IN, signedIn } from '../../__tests__/helpers/signedIn';
import { bytesOf, exampleCopy, put } from '../../validators/systemPackage/__fixtures__/refused/cases';
import { prisma as appDb } from '../../config/database';
import { accountLoginKey, accountLoginLimiter } from '../../middleware/authLimiters';
import { sendInvitationEmail, sendPasswordResetEmail, sendWelcomeEmail } from '../../services/email';
import { issueApiKey } from '../../services/apiKeys';
import * as accountUses from '../../services/assetUsage';
import { SIGN_IN_ASKED } from '../../services/signedIn';
import { newTotpSecret } from '../../utils/totp';
import { FONT_IDS } from '../../validators/appearance';

jest.setTimeout(30_000);

const app = createTestApp();
const [PACKAGE, NEW_PACKAGE] = ['accounts-while-signed-out', 'accounts-while-signed-out-new'];
type Agent = ReturnType<typeof request.agent>;
type Person = { id: string; email: string };
/** An administrator, somebody they change, and somebody who changes their own account. */
let [admin, target, owner]: Person[] = [];
let [keyId, newAddress, secret]: string[] = [];
/** What the whole instance's settings were: these rows are other tests' too. */
let were: { fontId: string; buttonText: string };
const mails = [sendWelcomeEmail, sendInvitationEmail, sendPasswordResetEmail].map((send) => jest.mocked(send));

beforeAll(async () => {
  admin = await createTestUser({ displayName: 'Admin', role: 'ADMIN' });
  // Of one row each, which the first request makes where there is none yet.
  if ((await prisma.systemSettings.count()) === 0) await prisma.systemSettings.create({ data: {} });
  await prisma.signInSettings.createMany({ data: { id: 1 }, skipDuplicates: true });
  const { settings, signIn } = await instance();
  were = { fontId: settings.fontId, buttonText: signIn.buttonText };
});

beforeEach(async () => {
  jest.replaceProperty(SIGN_IN_ASKED, 'againAfterMs', 0);
  mails.forEach((mail) => mail.mockClear());
  [target, owner] = [await createTestUser({ displayName: 'Target' }), await createTestUser({ displayName: 'Owner' })];
  secret = newTotpSecret();
  newAddress = testEmail('new');
  const { keyHash, prefix } = issueApiKey();
  await prisma.user.update({ where: { id: owner.id }, data: { apiKeysEnabled: true } });
  keyId = (await prisma.apiKey.create({ data: { userId: owner.id, name: 'Dice bot', permissions: { campaigns: 'read' }, keyHash, prefix } })).id;
  await installPackage(PACKAGE);
});

afterEach(async () => {
  jest.restoreAllMocks();
  const made = await prisma.user.findMany({ where: { email: newAddress }, select: { id: true } });
  await prisma.campaign.deleteMany({ where: { ownerId: owner.id } });
  await cleanupUsers([target.id, owner.id, ...made.map(({ id }) => id)]);
  await uninstallPackage(NEW_PACKAGE);
  await prisma.systemSettings.updateMany({ data: { fontId: were.fontId } });
  await prisma.signInSettings.updateMany({ data: { buttonText: were.buttonText } });
});

afterAll(async () => {
  await uninstallPackage(PACKAGE);
  await cleanupUsers([admin.id]);
  await prisma.$disconnect();
});

const instance = async () => ({
  settings: await prisma.systemSettings.findFirstOrThrow({ orderBy: { id: 'asc' } }),
  signIn: await prisma.signInSettings.findUniqueOrThrow({ where: { id: 1 } }),
});
/** Everything the requests here could change. */
const stored = async () => ({
  ...await instance(),
  people: await prisma.user.findMany({ where: { OR: [{ id: { in: [target.id, owner.id] } }, { email: newAddress }] }, orderBy: { id: 'asc' } }),
  links: await prisma.passwordResetToken.findMany({ where: { userId: { in: [target.id, owner.id] } }, orderBy: { id: 'asc' } }),
  keys: await prisma.apiKey.findMany({ where: { userId: owner.id }, orderBy: { id: 'asc' } }),
  campaigns: await prisma.campaign.findMany({ where: { ownerId: owner.id }, select: { id: true, name: true } }),
  packages: await prisma.installedGameSystem.findMany({ where: { id: { in: [PACKAGE, NEW_PACKAGE] } }, orderBy: { id: 'asc' } }),
});

type Lock = (tx: Prisma.TransactionClient) => Promise<unknown>;
/** A new row that names its owner waits for whoever holds them. */
const person = (of: () => Person): Lock => (tx) => tx.$queryRaw`SELECT id FROM "User" WHERE id = ${of().id} FOR UPDATE`;
const key: Lock = (tx) => tx.$queryRaw`SELECT id FROM "ApiKey" WHERE id = ${keyId} FOR UPDATE`;
/** A package's row is asked for again and again (lockSystem, services/installedGameSystems.ts). */
const systemPackage: Lock = (tx) => tx.$queryRaw`SELECT id FROM "InstalledGameSystem" WHERE id = ${PACKAGE} FOR UPDATE`;
const settings: Lock = (tx) => tx.$queryRaw`SELECT id FROM "SystemSettings" FOR UPDATE`;
const signInSettings: Lock = (tx) => tx.$queryRaw`SELECT id FROM "SignInSettings" FOR UPDATE`;
/** A new account waits to hear whether its address is taken: here by one that is not made after all. */
const address: Lock = async (tx) => {
  const { id } = await tx.user.create({ data: { email: newAddress, displayName: 'Nobody', passwordHash: null } });
  await tx.user.delete({ where: { id } });
};

function packageFile(id: string, version: string): Buffer {
  const file = exampleCopy();
  put(file, 'id', id);
  put(file, 'version', version);
  return bytesOf(file);
}
const sendFile = (asked: request.Test, bytes: Buffer) => asked.attach('file', bytes, 'package.json');
const withMfa = (on: boolean) => prisma.user.update({ where: { id: owner.id }, data: { mfaEnabled: on, mfaSecret: secret } });
const password = { password: TEST_PASSWORD };
const currentPassword = TEST_PASSWORD;

type Asked = { status: number; body: unknown };
/**
 * What was asked while its row was held, `meanwhile` done before it was let
 * go. Nothing waits on a package's row, which is asked for again and again
 * for three seconds: the request is given half of one to come to it.
 */
async function askedMeanwhile({ lock, asked }: Change, agent: Agent, meanwhile: () => Promise<void>): Promise<Asked> {
  const ask = () => asked(agent).timeout(12_000);
  if (lock !== systemPackage) return askedWhileHeld(prisma, { lock, ask, meanwhile });
  const { answer } = await prisma.$transaction(async (tx) => {
    await lock(tx);
    const given = ask().then((res) => res);
    await new Promise((resolve) => { setTimeout(resolve, 500); });
    await meanwhile();
    return { answer: given };
  }, { timeout: 15_000 });
  return answer;
}

interface Change {
  by: () => Person;
  lock: Lock;
  asked: (agent: Agent) => request.Test;
  /** What has to be so before it is asked, once its sender is signed in. */
  given?: () => Promise<unknown>;
}

const byOwner = (lock: Lock, asked: Change['asked'], given?: Change['given']): Change => ({ by: () => owner, lock, asked, given });
const byAdmin = (lock: Lock, asked: Change['asked'], given?: Change['given']): Change => ({ by: () => admin, lock, asked, given });
const own = person(() => owner);
const theirs = person(() => target);

const CHANGES: [what: string, change: Change][] = [
  ['creating a campaign', byOwner(own, (agent) => agent.post('/api/campaigns').send({ name: 'The Quiet Forge' }))],

  ['making an API key', byOwner(own, (agent) => agent.post('/api/api-keys').send({ name: 'New', permissions: { campaigns: 'read' }, expiresAt: null, currentPassword }))],
  ['changing an API key', byOwner(key, (agent) => agent.patch(`/api/api-keys/${keyId}`).send({ name: 'Renamed' }))],
  ['regenerating an API key', byOwner(key, (agent) => agent.post(`/api/api-keys/${keyId}/regenerate`).send({ currentPassword }))],
  ['revoking an API key', byOwner(key, (agent) => agent.delete(`/api/api-keys/${keyId}`))],
  ['revoking somebody else’s API key', byAdmin(key, (agent) => agent.delete(`/api/api-keys/${keyId}`))],

  ['changing a password', byOwner(own, (agent) => agent.post('/api/auth/change-password').send({ currentPassword, newPassword: 'Another1!Cozy' }))],
  ['deleting one’s account', byOwner(own, (agent) => agent.delete('/api/auth/account').send(password))],
  ['starting two-factor setup', byOwner(own, (agent) => agent.post('/api/auth/mfa/setup').send(password))],
  ['turning two-factor on', byOwner(own, (agent) => agent.post('/api/auth/mfa/verify').send({ token: generateSync({ secret }) }), () => withMfa(false))],
  ['turning two-factor off', byOwner(own, (agent) => agent.post('/api/auth/mfa/disable').send({ ...password, token: generateSync({ secret }) }), () => withMfa(true))],
  ['new backup codes', byOwner(own, (agent) => agent.post('/api/auth/mfa/backup-codes').send(password), () => withMfa(true))],

  ['the instance’s settings', byAdmin(settings, (agent) => agent.put('/api/admin/settings').send({ fontId: FONT_IDS.at(-1) }))],
  ['how people sign in', byAdmin(signInSettings, (agent) => agent.put('/api/admin/sign-in').send({ buttonText: 'Sign in here', currentPassword }))],
  ['creating a user', byAdmin(address, (agent) => agent.post('/api/admin/users').send({ email: newAddress, displayName: 'New' }))],
  ['inviting a user', byAdmin(address, (agent) => agent.post('/api/admin/users/invite').send({ email: newAddress, displayName: 'New' }))],
  ['sending an invitation again', byAdmin(theirs, (agent) => agent.post(`/api/admin/users/${target.id}/resend-invite`).send({}))],
  ['approving an account', byAdmin(theirs, (agent) => agent.post(`/api/admin/users/${target.id}/approve`).send({}), () => prisma.user.update({ where: { id: target.id }, data: { isApproved: false } }))],
  ['resetting somebody’s two-factor', byAdmin(theirs, (agent) => agent.post(`/api/admin/users/${target.id}/reset-mfa`).send({}), () => prisma.user.update({ where: { id: target.id }, data: { mfaEnabled: true, mfaSecret: secret } }))],
  ['resetting somebody’s password', byAdmin(theirs, (agent) => agent.post(`/api/users/${target.id}/reset-password`).send({}))],
  ['sending a password reset link', byAdmin(theirs, (agent) => agent.post(`/api/users/${target.id}/send-reset-link`).send({}))],
  ['deleting an account', byAdmin(theirs, (agent) => agent.delete(`/api/users/${target.id}`))],

  ['importing a game system', byAdmin(person(() => admin), (agent) => sendFile(agent.post('/api/admin/game-systems'), packageFile(NEW_PACKAGE, '1.0.0')))],
  ['updating a game system', byAdmin(systemPackage, (agent) => sendFile(agent.put(`/api/admin/game-systems/${PACKAGE}`), packageFile(PACKAGE, '9.0.0')))],
  ['restoring a game system', byAdmin(systemPackage, (agent) => agent.post(`/api/admin/game-systems/${PACKAGE}/restore`).send({}), async () => {
    const { definition } = await prisma.installedGameSystem.findUniqueOrThrow({ where: { id: PACKAGE } });
    await prisma.installedGameSystem.update({ where: { id: PACKAGE }, data: { previousDefinition: definition as Prisma.InputJsonValue, version: '9.0.0', checksum: 'of another' } });
  })],
  ['disabling a game system', byAdmin(systemPackage, (agent) => agent.patch(`/api/admin/game-systems/${PACKAGE}`).send({ enabled: false }))],
  ['removing a game system', byAdmin(systemPackage, (agent) => agent.delete(`/api/admin/game-systems/${PACKAGE}`))],
];

it.each(CHANGES)('%s is not done for one who signed out while it waited', async (_what, change) => {
  const { agent, signOut } = await signedIn(app, change.by().email);
  await change.given?.();
  const before = await stored();
  const { status, body } = await askedMeanwhile(change, agent, signOut);
  expect({ status, body }).toEqual(NOT_SIGNED_IN);
  expect(await stored()).toEqual(before);
  for (const mail of mails) expect(mail).not.toHaveBeenCalled();
  // Asked with the same cookie, so the sign-out stands.
  expect((await agent.get('/api/auth/me')).status).toBe(401);
});

it.each(CHANGES)('%s is done for one who is signed in still', async (what, change) => {
  const { agent } = await signedIn(app, change.by().email);
  await change.given?.();
  const before = await stored();
  const { status } = await askedMeanwhile(change, agent, async () => undefined);
  expect({ what, status }).toEqual({ what, status: [200, 201, 204].includes(status) ? status : 'done' });
  expect(await stored()).not.toEqual(before);
});

const DELETIONS: [whose: string, by: () => Person, runs: () => Person, asked: Change['asked']][] = [
  ['one’s own account', () => owner, () => owner, (agent) => agent.delete('/api/auth/account').send(password)],
  ['somebody else’s account', () => admin, () => target, (agent) => agent.delete(`/api/users/${target.id}`)],
];
it.each(DELETIONS)('the refusal to delete %s names no campaign to one who signed out while it waited', async (_whose, by, runs, asked) => {
  const [{ id: ownerId }, { agent, signOut }] = [runs(), await signedIn(app, by().email)];
  const { id: campaignId } = await createTestCampaign(ownerId, { name: 'The Quiet Forge' });
  try {
    await prisma.campaignMembership.create({ data: { userId: ownerId, campaignId, role: 'GM', characterIds: [] } });
    const find = accountUses.findUsesOfEach;
    await prisma.asset.create({ data: { name: 'Map', filename: 'map.png', originalName: 'map.png', type: 'OTHER', scope: 'USER', filePath: '/none', mimeType: 'image/png', fileSize: 1, uploadedById: ownerId } });
    // What uses the account's files is looked up first, which takes long where there are many.
    jest.spyOn(accountUses, 'findUsesOfEach').mockImplementationOnce(async (...args) => { await signOut(); return find(...args); });
    const { status, body } = await asked(agent);
    expect({ status, body: body as unknown }).toEqual(NOT_SIGNED_IN);
    expect(await prisma.user.count({ where: { id: ownerId } })).toBe(1);
  } finally {
    await prisma.asset.deleteMany({ where: { uploadedById: ownerId } });
    await prisma.campaign.delete({ where: { id: campaignId } });
  }
});

it('a sign-in lock stays for an administrator who signed out while it was looked up', async () => {
  const { agent, signOut } = await signedIn(app, admin.email);
  const lockedOut = jest.spyOn(accountLoginLimiter, 'forget');
  const find = appDb.user.findUnique.bind(appDb.user) as (...args: unknown[]) => unknown;
  jest.spyOn(appDb.user, 'findUnique').mockImplementation(((args: { where: { id?: string } }) => (
    args.where.id === target.id ? signOut().then(() => find(args)) : find(args)
  )) as never);
  const { status, body } = await agent.delete(`/api/admin/users/${target.id}/sign-in-lock`);
  expect({ status, body: body as unknown }).toEqual(NOT_SIGNED_IN);
  expect(lockedOut).not.toHaveBeenCalledWith(accountLoginKey(target.email));
});
