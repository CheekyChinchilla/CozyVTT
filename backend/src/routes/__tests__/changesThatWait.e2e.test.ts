/**
 * A change waits for whoever has the row it writes. When its turn comes it is
 * made only for somebody who is signed in still and may still make it, and it
 * gives up, and says so, where that takes too long.
 *
 * Every change here is one row of a table, and each test asks one thing of all
 * of them. gmWritesWhileWaiting and demotedWhileWaiting have what only a
 * campaign's GM may change, and accountWritesWhileWaiting what is an account's
 * alone.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

jest.mock('../../services/email', () => ({
  ...jest.requireActual('../../services/email'),
  isSmtpConfigured: () => true,
  sendWelcomeEmail: jest.fn(async () => undefined),
  sendInvitationEmail: jest.fn(async () => undefined),
  sendPasswordResetEmail: jest.fn(async () => undefined),
  sendEmailChangedNotice: jest.fn(async () => undefined),
}));

import type { Prisma } from '@prisma/client';
import { generateSync } from 'otplib';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestCampaign, cleanupUsers, testEmail, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { gmOnlySheet, withGmOnlyParts } from '../../__tests__/helpers/gmOnlyPackage';
import { installPackage, uninstallPackage } from '../../__tests__/helpers/installedPackage';
import { askedWhileHeld, takeRows, waitingFor } from '../../__tests__/helpers/lockWaits';
import { NOT_SIGNED_IN, signedIn } from '../../__tests__/helpers/signedIn';
import { soon } from '../../__tests__/helpers/soon';
import { zipBuffer } from '../../__tests__/helpers/zipFixtures';
import { issueApiKey } from '../../services/apiKeys';
import { hashPassword } from '../../services/auth';
import { changesWaiting, WAITING_AT_ONCE, WAITING_TRANSACTION } from '../../services/changeThatWaits';
import { sendEmailChangedNotice, sendInvitationEmail, sendPasswordResetEmail, sendWelcomeEmail } from '../../services/email';
import { issueResetToken } from '../../services/passwordResetTokens';
import { NOT_AN_ADMIN_MESSAGE } from '../../services/platformAdmins';
import { SIGN_IN_ASKED } from '../../services/signedIn';
import { backgroundWork } from '../../utils/backgroundWork';
import { getCharacterTemplate } from '../../utils/character-templates';
import { toJson } from '../../utils/prisma-json';
import { NOT_A_MEMBER_MESSAGE, NOT_MADE } from '../../utils/refused';
import { newTotpSecret } from '../../utils/totp';
import { FONT_IDS } from '../../validators/appearance';
import { MAX_MACROS_PER_CAMPAIGN } from '../../validators/diceMacros';
import { MAX_NOTES_PER_CAMPAIGN } from '../../validators/personalNotes';
import { bytesOf, exampleCopy, put } from '../../validators/systemPackage/__fixtures__/refused/cases';

const app = createTestApp();
const mails = [sendWelcomeEmail, sendInvitationEmail, sendPasswordResetEmail, sendEmailChangedNotice].map((send) => jest.mocked(send));

type Agent = ReturnType<typeof request.agent>;
type Lock = (tx: Prisma.TransactionClient) => Promise<unknown>;
type Row = { id: string; updatedAt: Date };

/** `gm` runs a campaign with `player` and `watcher` in it; `owner` changes their own account, and `admin` changes `target`'s. Two administrators, so that neither is the only one. */
const NAMES = ['gm', 'player', 'watcher', 'owner', 'target', 'admin', 'otherAdmin'] as const;
type Name = typeof NAMES[number];
const people = {} as Record<Name, { id: string; email: string }>;

/** What there is to change, made afresh for each test: `invitedTo` is a campaign the player is not in yet. */
const ids = { campaign: '', invitedTo: '', note: '', macro: '', invitation: '', key: '' };
const sheets = {} as Record<'character' | 'onPackage' | 'loose' | 'template' | 'templateOnPackage', Row>;
let [secret, newAddress, link, passwordHash]: string[] = [];
/** What the whole instance's settings were: these rows are other tests' too. */
let were: Awaited<ReturnType<typeof instance>>;

const HORROR = 'HORROR_D100' as const;
/** Two game system packages: one with sheets on it, and one that is changed itself. */
const [SHEETS, SYSTEM, NEW_SYSTEM] = ['changes-wait-sheets', 'changes-wait-system', 'changes-wait-new'];
const horrorSheet = (notes: string) => ({ ...getCharacterTemplate(HORROR, 'blank')?.data, notes });
const RETIRED = { rank: { label: 'Rank', value: 'mate', version: '1.0.0', retiredAt: '2026-11-28T10:00:00.000Z' } };

const instance = async () => ({
  ...await prisma.systemSettings.findFirstOrThrow({ orderBy: { id: 'asc' }, select: { fontId: true } }),
  ...await prisma.signInSettings.findUniqueOrThrow({ where: { id: 1 }, select: { buttonText: true } }),
});

beforeAll(async () => {
  passwordHash = await hashPassword(TEST_PASSWORD);
  await installPackage(SHEETS, { change: withGmOnlyParts });
  // Of one row each, which the first request makes where there is none yet.
  if ((await prisma.systemSettings.count()) === 0) await prisma.systemSettings.create({ data: {} });
  await prisma.signInSettings.createMany({ data: { id: 1 }, skipDuplicates: true });
  were = await instance();
});

beforeEach(async () => {
  // Off on a new instance, and another file may have turned them off again. The
  // font and the button's words are ones the changes below do change.
  await prisma.systemSettings.updateMany({ data: { apiKeysEnabled: true, fontId: 'default' } });
  await prisma.signInSettings.updateMany({ data: { buttonText: '' } });
});

beforeEach(async () => {
  jest.replaceProperty(SIGN_IN_ASKED, 'againAfterMs', 0);
  mails.forEach((mail) => mail.mockClear());
  const made = await prisma.user.createManyAndReturn({
    data: NAMES.map((name) => ({ email: testEmail(name), displayName: name, passwordHash, isApproved: true, apiKeysEnabled: true, platformRole: name.endsWith('dmin') ? 'ADMIN' : 'USER' })),
  });
  for (const { displayName, id, email } of made) people[displayName as Name] = { id, email };
  const { gm, player, watcher, owner } = people;
  [secret, newAddress, link] = [newTotpSecret(), testEmail('new'), await issueResetToken(owner.id, 60 * 60 * 1000)];

  [ids.campaign, ids.invitedTo] = [(await createTestCampaign(gm.id, { name: 'The mill', gameSystem: HORROR })).id, (await createTestCampaign(gm.id, { name: 'The ford', gameSystem: HORROR })).id];
  const packageSheet = toJson({ ...gmOnlySheet(), retired: RETIRED });
  const [userId, createdById, asItWas] = [player.id, player.id, toJson(horrorSheet('As it was'))];
  sheets.character = await prisma.character.create({ data: { userId, name: 'Maren', campaignId: ids.campaign, gameSystem: HORROR, data: asItWas } });
  sheets.onPackage = await prisma.character.create({ data: { userId, name: 'Wren', campaignId: ids.campaign, gameSystem: SHEETS, data: packageSheet } });
  sheets.loose = await prisma.character.create({ data: { userId, name: 'Rook', gameSystem: HORROR, data: asItWas } });
  sheets.template = await prisma.characterTemplate.create({ data: { createdById, name: 'Sailor', gameSystem: HORROR, data: asItWas } });
  sheets.templateOnPackage = await prisma.characterTemplate.create({ data: { createdById, name: 'Pilot', gameSystem: SHEETS, data: packageSheet } });
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gm.id, campaignId: ids.campaign, role: 'GM', characterIds: [] },
      { userId: gm.id, campaignId: ids.invitedTo, role: 'GM', characterIds: [] },
      { userId, campaignId: ids.campaign, role: 'PLAYER', characterIds: [sheets.character.id, sheets.onPackage.id] },
      { userId: watcher.id, campaignId: ids.campaign, role: 'SPECTATOR', characterIds: [] },
    ],
  });
  ids.note = (await prisma.personalNote.create({ data: { campaignId: ids.campaign, userId, title: 'Clues', content: 'As it was' } })).id;
  ids.macro = (await prisma.diceMacro.create({ data: { campaignId: ids.campaign, userId, name: 'Boathook', expression: '1d8' } })).id;
  ids.invitation = (await prisma.campaignInvitation.create({ data: { campaignId: ids.invitedTo, userId } })).id;
  const { keyHash, prefix } = issueApiKey();
  ids.key = (await prisma.apiKey.create({ data: { userId: owner.id, name: 'Dice bot', permissions: { campaigns: 'read' }, keyHash, prefix } })).id;
});

afterEach(async () => {
  jest.restoreAllMocks();
  await backgroundWork.finished();
  const everyone = NAMES.map((name) => people[name].id);
  await prisma.campaign.deleteMany({ where: { ownerId: { in: everyone } } });
  // A template outlives whoever made it.
  await prisma.characterTemplate.deleteMany({ where: { createdById: { in: everyone } } });
  await cleanupUsers(everyone);
  await prisma.user.deleteMany({ where: { email: newAddress } });
  for (const id of [SYSTEM, NEW_SYSTEM]) await uninstallPackage(id);
  await prisma.systemSettings.updateMany({ data: { fontId: were.fontId } });
  await prisma.signInSettings.updateMany({ data: { buttonText: were.buttonText } });
});

afterAll(async () => {
  await uninstallPackage(SHEETS);
  await prisma.$disconnect();
});

/** Everything the changes here could change. */
const stored = async () => {
  const [inOrder, everyone] = [{ orderBy: { id: 'asc' as const } }, { in: NAMES.map((name) => people[name].id) }];
  return {
    instance: await instance(),
    people: await prisma.user.findMany({ where: { OR: [{ id: everyone }, { email: newAddress }] }, ...inOrder }),
    links: await prisma.passwordResetToken.findMany({ where: { userId: everyone }, ...inOrder }),
    keys: await prisma.apiKey.findMany({ where: { userId: everyone }, ...inOrder }),
    campaigns: await prisma.campaign.findMany({ where: { ownerId: everyone }, select: { id: true, name: true }, ...inOrder }),
    seats: await prisma.campaignMembership.findMany({ where: { userId: everyone }, select: { userId: true, campaignId: true, role: true, characterIds: true }, ...inOrder }),
    invitations: await prisma.campaignInvitation.findMany({ where: { userId: everyone }, select: { status: true }, ...inOrder }),
    characters: await prisma.character.findMany({ where: { userId: everyone }, ...inOrder }),
    templates: await prisma.characterTemplate.findMany({ where: { createdById: everyone }, ...inOrder }),
    notes: await prisma.personalNote.findMany({ where: { userId: everyone }, ...inOrder }),
    macros: await prisma.diceMacro.findMany({ where: { userId: everyone }, ...inOrder }),
    packages: await prisma.installedGameSystem.findMany({ where: { id: { in: [SYSTEM, NEW_SYSTEM] } }, ...inOrder }),
  };
};

/** A new row that names somebody waits for whoever has them. */
const person = (who: Name): Lock => (tx) => tx.$queryRaw`SELECT id FROM "User" WHERE id = ${people[who].id} FOR UPDATE`;
const campaign: Lock = (tx) => tx.$queryRaw`SELECT id FROM "Campaign" WHERE id = ${ids.campaign} FOR UPDATE`;
const seatOf = (who: Name): Lock => (tx) => tx.$queryRaw`SELECT id FROM "CampaignMembership" WHERE "campaignId" = ${ids.campaign} AND "userId" = ${people[who].id} FOR UPDATE`;
const sheet = (of: keyof typeof sheets): Lock => (tx) => tx.$queryRaw`SELECT id FROM "Character" WHERE id = ${sheets[of].id} FOR UPDATE`;
const form = (of: keyof typeof sheets): Lock => (tx) => tx.$queryRaw`SELECT id FROM "CharacterTemplate" WHERE id = ${sheets[of].id} FOR UPDATE`;
const note: Lock = (tx) => tx.$queryRaw`SELECT id FROM "PersonalNote" WHERE id = ${ids.note} FOR UPDATE`;
const macro: Lock = (tx) => tx.$queryRaw`SELECT id FROM "DiceMacro" WHERE id = ${ids.macro} FOR UPDATE`;
const invitation: Lock = (tx) => tx.$queryRaw`SELECT id FROM "CampaignInvitation" WHERE id = ${ids.invitation} FOR UPDATE`;
const key: Lock = (tx) => tx.$queryRaw`SELECT id FROM "ApiKey" WHERE id = ${ids.key} FOR UPDATE`;
const settings: Lock = (tx) => tx.$queryRaw`SELECT id FROM "SystemSettings" FOR UPDATE`;
const signInSettings: Lock = (tx) => tx.$queryRaw`SELECT id FROM "SignInSettings" FOR UPDATE`;
/** A package's row is asked for again and again (lockSystem, services/installedGameSystems.ts). */
const systemPackage: Lock = (tx) => tx.$queryRaw`SELECT id FROM "InstalledGameSystem" WHERE id = ${SYSTEM} FOR UPDATE`;
/** A new account waits to hear whether its address is taken: here by one that is not made after all. */
const address: Lock = async (tx) => {
  const { id } = await tx.user.create({ data: { email: newAddress, displayName: 'Nobody', passwordHash: null } });
  await tx.user.delete({ where: { id } });
};

/** Who makes a change, the row it waits for, how it is asked for, and what has to be so first, once its sender is signed in. */
type Change = [what: string, by: Name, lock: Lock, asked: (agent: Agent) => PromiseLike<request.Response>, given?: () => Promise<unknown>];

const at = (rest = '') => `/api/campaigns/${ids.campaign}${rest}`;
const characterAt = (of: keyof typeof sheets, rest = '') => `/api/characters/${sheets[of].id}${rest}`;
const templateAt = (of: keyof typeof sheets, rest = '') => `/api/character-templates/${sheets[of].id}${rest}`;
const written = { data: horrorSheet('Written while waiting') };
const writtenOnPackage = () => ({ data: { ...gmOnlySheet(), story: 'Written while waiting' } });
const loaded = (row: Row) => ({ updatedAt: row.updatedAt.toISOString() });
const [password, currentPassword] = [TEST_PASSWORD, TEST_PASSWORD];
const NEW_PASSWORD = 'An0ther-Good-One!';
const code = () => generateSync({ secret });
const withMfa = (who: Name, mfaEnabled: boolean) => () => prisma.user.update({ where: { id: people[who].id }, data: { mfaEnabled, mfaSecret: secret } });
const change = (who: Name, data: Prisma.UserUpdateInput) => () => prisma.user.update({ where: { id: people[who].id }, data });
const archive = () => zipBuffer({
  'manifest.json': JSON.stringify({
    formatVersion: 1, exportedAt: '2026-10-06T00:00:00.000Z', exportedFrom: 'CozyVTT test', campaignName: 'Brought in', gameSystem: 'FIFTH_EDITION',
    mapCount: 0, tokenCount: 0, creatureCount: 0, tokenTemplateCount: 0, assetCount: 0, includesAudio: false, totalSizeBytes: 0,
  }),
  'campaign.json': JSON.stringify({ name: 'Brought in', gameSystem: 'FIFTH_EDITION' }),
});
function packageFile(id: string, version: string): Buffer {
  const file = exampleCopy();
  put(file, 'id', id);
  put(file, 'version', version);
  return bytesOf(file);
}
const installed = () => installPackage(SYSTEM);

/** What a member keeps in a campaign they are in, which they lose with their seat. */
const IN_A_CAMPAIGN: Change[] = [
  ['creating a note', 'player', campaign, (agent) => agent.post(at('/notes')).send({ title: 'New', content: 'Written while waiting' })],
  ['a note', 'player', note, (agent) => agent.put(at(`/notes/${ids.note}`)).send({ content: 'Written while waiting' })],
  ['deleting a note', 'player', note, (agent) => agent.delete(at(`/notes/${ids.note}`))],
  ['creating a macro', 'player', campaign, (agent) => agent.post(at('/macros')).send({ name: 'Oar', expression: '1d6' })],
  ['a macro', 'player', macro, (agent) => agent.put(at(`/macros/${ids.macro}`)).send({ name: 'Renamed' })],
  ['deleting a macro', 'player', macro, (agent) => agent.delete(at(`/macros/${ids.macro}`))],
];

const BY_A_PERSON: Change[] = [
  ...IN_A_CAMPAIGN,
  ['leaving a campaign', 'player', seatOf('player'), (agent) => agent.post(at('/leave')).send({})],
  ['accepting an invitation', 'player', invitation, (agent) => agent.post(`/api/invitations/${ids.invitation}/accept`).send({ characterIds: [sheets.loose.id] })],
  ['declining an invitation', 'player', invitation, (agent) => agent.post(`/api/invitations/${ids.invitation}/decline`).send({})],
  ['creating a character', 'player', person('player'), (agent) => agent.post('/api/characters').send({ name: 'Tamsin', gameSystem: HORROR, data: horrorSheet('New') })],
  ['creating a character in a campaign', 'player', campaign, (agent) => agent.post('/api/characters').send({ name: 'Smith', campaignId: ids.campaign, gameSystem: HORROR, data: horrorSheet('New') })],
  ['naming a character', 'player', sheet('character'), (agent) => agent.put(characterAt('character')).send({ name: 'Renamed' })],
  ['a sheet of the version loaded', 'player', sheet('character'), (agent) => agent.put(characterAt('character')).send({ ...written, ...loaded(sheets.character) })],
  ['a sheet of a package', 'player', sheet('onPackage'), (agent) => agent.put(characterAt('onPackage')).send(writtenOnPackage())],
  ['discarding a value no longer on a sheet', 'player', sheet('onPackage'), (agent) => agent.delete(characterAt('onPackage', '/retired/rank'))],
  ['taking a character out of its campaign', 'player', sheet('character'), (agent) => agent.post(characterAt('character', '/assign')).send({ campaignId: null })],
  ['putting a character in a campaign', 'player', sheet('loose'), (agent) => agent.post(characterAt('loose', '/assign')).send({ campaignId: ids.campaign })],
  ['copying a character', 'player', person('player'), (agent) => agent.post(characterAt('character', '/copy')).send({})],
  ['deleting a character', 'player', sheet('character'), (agent) => agent.delete(characterAt('character'))],
  ['creating a template', 'player', person('player'), (agent) => agent.post('/api/character-templates').send({ name: 'Stoker', gameSystem: HORROR, data: horrorSheet('New') })],
  ['naming a template', 'player', form('template'), (agent) => agent.put(templateAt('template')).send({ name: 'Renamed' })],
  ['a template of the version loaded', 'player', form('template'), (agent) => agent.put(templateAt('template')).send({ ...written, ...loaded(sheets.template) })],
  ['a template of a package', 'player', form('templateOnPackage'), (agent) => agent.put(templateAt('templateOnPackage')).send(writtenOnPackage())],
  ['discarding a value no longer on a template', 'player', form('templateOnPackage'), (agent) => agent.delete(templateAt('templateOnPackage', '/retired/rank'))],
  ['deleting a template', 'player', form('template'), (agent) => agent.delete(templateAt('template'))],

  ['a profile', 'owner', person('owner'), (agent) => agent.put(`/api/users/${people.owner.id}`).send({ displayName: 'Renamed', bio: 'Written while waiting' })],
  ['one’s address', 'owner', person('owner'), (agent) => agent.put(`/api/users/${people.owner.id}`).send({ email: newAddress, currentPassword })],
  ['preferences', 'owner', person('owner'), (agent) => agent.put(`/api/users/${people.owner.id}/preferences`).send({ themeId: 'autumn-hearth' })],
  ['changing a password', 'owner', person('owner'), (agent) => agent.post('/api/auth/change-password').send({ currentPassword, newPassword: NEW_PASSWORD })],
  ['starting two-factor setup', 'owner', person('owner'), (agent) => agent.post('/api/auth/mfa/setup').send({ password })],
  ['turning two-factor on', 'owner', person('owner'), (agent) => agent.post('/api/auth/mfa/verify').send({ token: code() }), withMfa('owner', false)],
  ['turning two-factor off', 'owner', person('owner'), (agent) => agent.post('/api/auth/mfa/disable').send({ password, token: code() }), withMfa('owner', true)],
  ['new backup codes', 'owner', person('owner'), (agent) => agent.post('/api/auth/mfa/backup-codes').send({ password }), withMfa('owner', true)],
  ['making an API key', 'owner', person('owner'), (agent) => agent.post('/api/api-keys').send({ name: 'New', permissions: { campaigns: 'read' }, expiresAt: null, currentPassword })],
  ['changing an API key', 'owner', key, (agent) => agent.patch(`/api/api-keys/${ids.key}`).send({ name: 'Renamed' })],
  ['regenerating an API key', 'owner', key, (agent) => agent.post(`/api/api-keys/${ids.key}/regenerate`).send({ currentPassword })],
  ['revoking an API key', 'owner', key, (agent) => agent.delete(`/api/api-keys/${ids.key}`)],
];

/** One's own key is one's own to end, so an administrator who is none any more is told that somebody else's is not there. */
const REVOKES_ANY_KEY: Change = ['revoking somebody else’s API key', 'admin', key, (agent) => agent.delete(`/api/api-keys/${ids.key}`)];
const OF_AN_ACCOUNT: Change[] = [
  ['somebody’s account', 'admin', person('target'), (agent) => agent.put(`/api/users/${people.target.id}`).send({ templateEditor: true })],
  ['somebody’s role', 'admin', person('target'), (agent) => agent.put(`/api/users/${people.target.id}`).send({ platformRole: 'USER' }), change('target', { platformRole: 'ADMIN' })],
  ['somebody’s preferences', 'admin', person('target'), (agent) => agent.put(`/api/users/${people.target.id}/preferences`).send({ themeId: 'autumn-hearth' })],
  ['sending an invitation again', 'admin', person('target'), (agent) => agent.post(`/api/admin/users/${people.target.id}/resend-invite`).send({})],
  ['approving an account', 'admin', person('target'), (agent) => agent.post(`/api/admin/users/${people.target.id}/approve`).send({}), change('target', { isApproved: false })],
  ['resetting somebody’s two-factor', 'admin', person('target'), (agent) => agent.post(`/api/admin/users/${people.target.id}/reset-mfa`).send({}), withMfa('target', true)],
  ['resetting somebody’s password', 'admin', person('target'), (agent) => agent.post(`/api/users/${people.target.id}/reset-password`).send({})],
  ['sending a password reset link', 'admin', person('target'), (agent) => agent.post(`/api/users/${people.target.id}/send-reset-link`).send({})],
];

const DELETES_AN_ACCOUNT: Change = ['deleting an account', 'admin', person('target'), (agent) => agent.delete(`/api/users/${people.target.id}`)];

/** These have limits of their own, or are among what gmWritesWhileWaiting holds to the usual one. */
const OTHERS: Change[] = [
  DELETES_AN_ACCOUNT,
  ['deleting one’s account', 'owner', person('owner'), (agent) => agent.delete('/api/auth/account').send({ password })],
  ['taking a member out', 'gm', seatOf('player'), (agent) => agent.delete(at(`/members/${people.player.id}`))],
  ['changing a member’s role', 'gm', seatOf('watcher'), (agent) => agent.put(at(`/members/${people.watcher.id}/role`)).send({ role: 'PLAYER' })],
  ['handing the GM seat over', 'gm', seatOf('player'), (agent) => agent.put(at('/gm')).send({ userId: people.player.id })],
  ['deleting a campaign', 'gm', campaign, (agent) => agent.delete(at()).send({})],
  ['creating a campaign', 'owner', person('owner'), (agent) => agent.post('/api/campaigns').send({ name: 'The Quiet Forge' })],
  ['importing a campaign', 'gm', person('gm'), async (agent) => agent.post('/api/campaigns/import').attach('file', await archive(), 'brought-in.cozyvtt')],
  ['the instance’s settings', 'admin', settings, (agent) => agent.put('/api/admin/settings').send({ fontId: FONT_IDS.at(-1) })],
  ['how people sign in', 'admin', signInSettings, (agent) => agent.put('/api/admin/sign-in').send({ buttonText: 'Sign in here', currentPassword })],
  ['creating a user', 'admin', address, (agent) => agent.post('/api/admin/users').send({ email: newAddress, displayName: 'New' })],
  ['inviting a user', 'admin', address, (agent) => agent.post('/api/admin/users/invite').send({ email: newAddress, displayName: 'New' })],
  ['importing a game system', 'admin', person('admin'), (agent) => agent.post('/api/admin/game-systems').attach('file', packageFile(NEW_SYSTEM, '1.0.0'), 'package.json')],
  ['updating a game system', 'admin', systemPackage, (agent) => agent.put(`/api/admin/game-systems/${SYSTEM}`).attach('file', packageFile(SYSTEM, '9.0.0'), 'package.json'), installed],
  ['restoring a game system', 'admin', systemPackage, (agent) => agent.post(`/api/admin/game-systems/${SYSTEM}/restore`).send({}), async () => {
    await installed();
    const { definition } = await prisma.installedGameSystem.findUniqueOrThrow({ where: { id: SYSTEM } });
    await prisma.installedGameSystem.update({ where: { id: SYSTEM }, data: { previousDefinition: definition as Prisma.InputJsonValue, version: '9.0.0', checksum: 'of another' } });
  }],
  ['disabling a game system', 'admin', systemPackage, (agent) => agent.patch(`/api/admin/game-systems/${SYSTEM}`).send({ enabled: false }), installed],
  ['removing a game system', 'admin', systemPackage, (agent) => agent.delete(`/api/admin/game-systems/${SYSTEM}`), installed],
];

/** Asked by whoever has the link, signed in or not. */
const BY_LINK: Change = ['a new password by a link', 'owner', person('owner'), () => request(app).post('/api/auth/reset-password').send({ token: link, newPassword: NEW_PASSWORD })];
const LIMITED = [...BY_A_PERSON, ...OF_AN_ACCOUNT, REVOKES_ANY_KEY, BY_LINK];
const OF_SOMEBODY_SIGNED_IN = [...BY_A_PERSON, ...OF_AN_ACCOUNT, REVOKES_ANY_KEY, ...OTHERS];
const named = (changes: Change[]) => changes.map((asked) => [asked[0], asked] as const);

/** What its sender has by the time a change is asked for. */
async function begun([, by, , , given]: Change): Promise<{ agent: Agent; signOut: () => Promise<void>; before: Awaited<ReturnType<typeof stored>> }> {
  const session = await signedIn(app, people[by].email);
  await given?.();
  return { ...session, before: await stored() };
}

/**
 * What a change came to that was asked for while its row was held, with
 * `meanwhile` done before that was let go. Nothing waits on a package's row,
 * which is asked for again and again for three seconds: the request is given
 * half of one to come to it.
 */
async function askedMeanwhile([, , lock, asked]: Change, agent: Agent, meanwhile: () => Promise<unknown>): Promise<{ status: number; body: unknown }> {
  if (lock !== systemPackage) return askedWhileHeld(prisma, { lock, ask: () => asked(agent), meanwhile });
  const hold = takeRows(prisma, lock);
  await hold.taken();
  const answer = asked(agent).then((given) => given);
  await new Promise((resolve) => { setTimeout(resolve, 500); });
  await meanwhile();
  await hold.letGo();
  return answer;
}

it.each(named(OF_SOMEBODY_SIGNED_IN))('%s is not done for one who signed out while it waited', async (_what, asked) => {
  const { agent, signOut, before } = await begun(asked);
  const { status, body } = await askedMeanwhile(asked, agent, signOut);
  expect({ status, body }).toEqual(NOT_SIGNED_IN);
  expect(await stored()).toEqual(before);
  for (const mail of mails) expect(mail).not.toHaveBeenCalled();
  // Asked with the same cookie, so the sign-out stands.
  expect((await agent.get('/api/auth/me')).status).toBe(401);
});

it.each(named([...OF_SOMEBODY_SIGNED_IN, BY_LINK]))('%s is done once nobody has the row', async (what, asked) => {
  const { agent, before } = await begun(asked);
  const { status } = await askedMeanwhile(asked, agent, async () => { expect(await stored()).toEqual(before); });
  expect({ what, status }).toEqual({ what, status: [200, 201, 204].includes(status) ? status : 'done' });
  expect(await stored()).not.toEqual(before);
});

it.each(named(LIMITED))('%s says that it was not made once it has waited its time, changes nothing, and gives its connection back', async (_what, asked) => {
  const { agent, before } = await begun(asked);
  jest.replaceProperty(WAITING_TRANSACTION, 'timeout', 400);
  const hold = takeRows(prisma, asked[2]);
  const pid = await hold.taken();
  try {
    const { status, body } = await asked[3](agent);
    expect({ status, body: body as unknown }).toEqual({ status: 503, body: { error: 'Service Unavailable', message: NOT_MADE.tooLong } });
    expect(await waitingFor(prisma, pid)).toEqual([]);
  } finally {
    await hold.letGo();
  }
  expect(await stored()).toEqual(before);
  for (const mail of mails) expect(mail).not.toHaveBeenCalled();
});

it.each(named(LIMITED))('%s is refused past what may wait at once, and says that it was not made', async (_what, asked) => {
  const { agent, before } = await begun(asked);
  // Its sender has as many waiting as they may: refused before anything is asked of the database.
  const each = jest.replaceProperty(WAITING_AT_ONCE, 'each', 0);
  const theirs = await asked[3](agent);
  expect({ status: theirs.status, body: theirs.body as unknown }).toEqual({ status: 429, body: { error: 'Too Many Requests', message: NOT_MADE.yours } });
  each.restore();
  // Everyone together has, and this one would have to wait.
  jest.replaceProperty(WAITING_AT_ONCE, 'all', 0);
  const hold = takeRows(prisma, asked[2]);
  await hold.taken();
  try {
    const everyones = await asked[3](agent);
    expect({ status: everyones.status, body: everyones.body as unknown }).toEqual({ status: 503, body: { error: 'Service Unavailable', message: NOT_MADE.everyones } });
  } finally {
    await hold.letGo();
  }
  expect(await stored()).toEqual(before);
});

it.each(named(IN_A_CAMPAIGN))('%s is refused to one who has been taken out of the campaign while it waited', async (_what, asked) => {
  const { agent, before } = await begun(asked);
  const { status, body } = await askedMeanwhile(asked, agent, () => prisma.campaignMembership.deleteMany({ where: { userId: people.player.id, campaignId: ids.campaign } }));
  expect({ status, body }).toEqual({ status: 403, body: { error: 'Forbidden', message: NOT_A_MEMBER_MESSAGE } });
  expect(await stored()).toMatchObject({ notes: before.notes, macros: before.macros });
});

it.each(named([...OF_AN_ACCOUNT, DELETES_AN_ACCOUNT, REVOKES_ANY_KEY]))('%s is refused to an administrator who is none by the time it is made', async (_what, asked) => {
  const { agent, before } = await begun(asked);
  const { status, body } = await askedMeanwhile(asked, agent, change('admin', { platformRole: 'USER' }));
  if (asked === REVOKES_ANY_KEY) expect(status).toBe(404);
  else expect({ status, body }).toEqual({ status: 403, body: { error: 'Forbidden', message: NOT_AN_ADMIN_MESSAGE } });
  const others = ({ people: all, ...rest }: typeof before) => ({ ...rest, people: all.filter(({ id }) => id !== people.admin.id) });
  expect(others(await stored())).toEqual(others(before));
  for (const mail of mails) expect(mail).not.toHaveBeenCalled();
});

it.each([
  ['notes', { title: 'The ford' }, MAX_NOTES_PER_CAMPAIGN,
    (campaignId: string, userId: string, count: number) => prisma.personalNote.createMany({ data: Array.from({ length: count }, () => ({ campaignId, userId, title: 'Old', content: '' })) })],
  ['macros', { name: 'Spot', expression: '1d100' }, MAX_MACROS_PER_CAMPAIGN,
    (campaignId: string, userId: string, count: number) => prisma.diceMacro.createMany({ data: Array.from({ length: count }, () => ({ campaignId, userId, name: 'Old', expression: '1d20' })) })],
] as const)('counts a member’s %s as each new one is made, so that two sent together leave no more than there may be', async (what, body, most, fill) => {
  const { agent } = await signedIn(app, people.player.email);
  await fill(ids.campaign, people.player.id, most - 2);
  const answers = await askedWhileHeld(prisma, {
    lock: campaign,
    ask: () => Promise.all([1, 2].map(() => agent.post(at(`/${what}`)).send(body).then(({ status, body: { message } }) => ({ status, message: message as string | undefined })))),
    meanwhile: () => soon(() => changesWaiting() >= 2),
  });
  expect(answers.sort((a, b) => a.status - b.status)).toEqual([
    { status: 201, message: undefined },
    { status: 400, message: `You already have ${most} ${what} in this campaign. Delete one to make room.` },
  ]);
  expect((await stored())[what]).toHaveLength(most);
});

it('refuses one member and lets another wait, and a change that need not wait is made however many do', async () => {
  const [{ agent: player }, { agent: gm }] = [await signedIn(app, people.player.email), await signedIn(app, people.gm.email)];
  jest.replaceProperty(WAITING_AT_ONCE, 'each', 2);
  const hold = takeRows(prisma, campaign);
  await hold.taken();
  const asked = (agent: Agent, title: string, campaignId = ids.campaign) => agent.post(`/api/campaigns/${campaignId}/notes`).send({ title }).then(({ status }) => status);
  const sent = ['One', 'Two'].map((title) => asked(player, title));
  try {
    await soon(() => changesWaiting() >= 2);
    expect(await asked(player, 'Three')).toBe(429);
    sent.push(asked(gm, 'The ford'));
    await soon(() => changesWaiting() >= 3);
    expect(changesWaiting()).toBe(3);
    jest.replaceProperty(WAITING_AT_ONCE, 'all', 0);
    expect(await asked(gm, 'The mill', ids.invitedTo)).toBe(201);
  } finally {
    await hold.letGo();
  }
  expect(await Promise.all(sent)).toEqual([201, 201, 201]);
});
