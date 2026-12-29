/**
 * What a person keeps as their own, and their answer to an invitation, wait
 * for whoever holds the rows they write, as a campaign's changes do
 * (signedOutWhileWaiting). Whoever signed out meanwhile has nothing changed
 * for them.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import type { Prisma } from '@prisma/client';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns } from '../../__tests__/helpers/db';
import { gmOnlySheet, withGmOnlyParts } from '../../__tests__/helpers/gmOnlyPackage';
import { installPackage, uninstallPackage } from '../../__tests__/helpers/installedPackage';
import { askedWhileHeld } from '../../__tests__/helpers/lockWaits';
import { NOT_SIGNED_IN, signedIn } from '../../__tests__/helpers/signedIn';
import { SIGN_IN_ASKED } from '../../services/signedIn';
import { getCharacterTemplate } from '../../utils/character-templates';
import { toJson } from '../../utils/prisma-json';

jest.setTimeout(30_000);

const app = createTestApp();
const PACKAGE = 'own-work-e2e';
const HORROR = 'HORROR_D100' as const;
type Agent = ReturnType<typeof request.agent>;
type Person = { id: string; email: string };
type Row = { id: string; updatedAt: Date };
let [player, keeper]: Person[] = [];
/** The campaign the player is in, and one they are invited to. */
let [campaignId, otherId]: string[] = [];
let [character, onPackage, loose, template, templateOnPackage]: Row[] = [];
let [noteId, macroId, invitationId]: string[] = [];

const RETIRED = { rank: { label: 'Rank', value: 'mate', version: '1.0.0', retiredAt: '2026-11-28T10:00:00.000Z' } };
const horrorSheet = (notes: string) => ({ ...getCharacterTemplate(HORROR, 'blank')?.data, notes });

beforeAll(async () => {
  await installPackage(PACKAGE, { change: withGmOnlyParts });
  [player, keeper] = [await createTestUser({ displayName: 'Player' }), await createTestUser({ displayName: 'Keeper' })];
});

beforeEach(async () => {
  jest.replaceProperty(SIGN_IN_ASKED, 'againAfterMs', 0);
  await prisma.user.update({ where: { id: player.id }, data: { displayName: 'Player', bio: 'As it was', preferences: {} } });
  [campaignId, otherId] = [(await createTestCampaign(keeper.id, { name: 'Own work' })).id, (await createTestCampaign(keeper.id, { name: 'Invited to' })).id];
  await prisma.campaignMembership.createMany({ data: [{ userId: keeper.id, campaignId, role: 'GM', characterIds: [] }, { userId: keeper.id, campaignId: otherId, role: 'GM', characterIds: [] }, { userId: player.id, campaignId, role: 'PLAYER', characterIds: [] }] });
  const packageSheet = toJson({ ...gmOnlySheet(), retired: RETIRED });
  character = await prisma.character.create({ data: { userId: player.id, name: 'Maren', campaignId, gameSystem: HORROR, data: toJson(horrorSheet('As it was')) } });
  onPackage = await prisma.character.create({ data: { userId: player.id, name: 'Wren', campaignId, gameSystem: PACKAGE, data: packageSheet } });
  loose = await prisma.character.create({ data: { userId: player.id, name: 'Rook', gameSystem: null, data: {} } });
  template = await prisma.characterTemplate.create({ data: { createdById: player.id, name: 'Sailor', gameSystem: HORROR, data: toJson(horrorSheet('As it was')) } });
  templateOnPackage = await prisma.characterTemplate.create({ data: { createdById: player.id, name: 'Pilot', gameSystem: PACKAGE, data: packageSheet } });
  noteId = (await prisma.personalNote.create({ data: { campaignId, userId: player.id, title: 'Clues', content: 'As it was' } })).id;
  macroId = (await prisma.diceMacro.create({ data: { campaignId, userId: player.id, name: 'Boathook', expression: '1d8' } })).id;
  invitationId = (await prisma.campaignInvitation.create({ data: { campaignId: otherId, userId: player.id } })).id;
});

afterEach(async () => {
  jest.restoreAllMocks();
  await prisma.character.deleteMany({ where: { userId: player.id } });
  await prisma.characterTemplate.deleteMany({ where: { createdById: player.id } });
  await cleanupCampaigns([campaignId, otherId]);
});

afterAll(async () => {
  await cleanupUsers([player.id, keeper.id]);
  await uninstallPackage(PACKAGE);
  await prisma.$disconnect();
});

/** Everything the requests here could change. */
const stored = async () => ({
  person: await prisma.user.findUniqueOrThrow({ where: { id: player.id }, select: { displayName: true, bio: true, preferences: true } }),
  characters: await prisma.character.findMany({ where: { userId: player.id }, orderBy: { id: 'asc' } }),
  templates: await prisma.characterTemplate.findMany({ where: { createdById: player.id }, orderBy: { id: 'asc' } }),
  notes: await prisma.personalNote.findMany({ where: { userId: player.id }, orderBy: { id: 'asc' } }),
  macros: await prisma.diceMacro.findMany({ where: { userId: player.id }, orderBy: { id: 'asc' } }),
  invitation: await prisma.campaignInvitation.findUniqueOrThrow({ where: { id: invitationId }, select: { status: true } }),
  seats: await prisma.campaignMembership.findMany({ where: { userId: player.id }, select: { campaignId: true, characterIds: true }, orderBy: { campaignId: 'asc' } }),
});

type Lock = (tx: Prisma.TransactionClient) => Promise<unknown>;
/** A new row that names its owner waits for whoever holds them. */
const person: Lock = (tx) => tx.$queryRaw`SELECT id FROM "User" WHERE id = ${player.id} FOR UPDATE`;
const sheet = (of: () => Row): Lock => (tx) => tx.$queryRaw`SELECT id FROM "Character" WHERE id = ${of().id} FOR UPDATE`;
const form = (of: () => Row): Lock => (tx) => tx.$queryRaw`SELECT id FROM "CharacterTemplate" WHERE id = ${of().id} FOR UPDATE`;
const note: Lock = (tx) => tx.$queryRaw`SELECT id FROM "PersonalNote" WHERE id = ${noteId} FOR UPDATE`;
const macro: Lock = (tx) => tx.$queryRaw`SELECT id FROM "DiceMacro" WHERE id = ${macroId} FOR UPDATE`;
const invitation: Lock = (tx) => tx.$queryRaw`SELECT id FROM "CampaignInvitation" WHERE id = ${invitationId} FOR UPDATE`;

const characterAt = (of: () => Row, rest = '') => `/api/characters/${of().id}${rest}`;
const templateAt = (of: () => Row, rest = '') => `/api/character-templates/${of().id}${rest}`;
const mine = (rest: string) => `/api/campaigns/${campaignId}${rest}`;
const written = { data: horrorSheet('Written while waiting') };
const loaded = (row: Row) => ({ updatedAt: row.updatedAt.toISOString() });

const CHANGES: [what: string, lock: Lock, asked: (agent: Agent) => request.Test][] = [
  ['creating a character', person, (agent) => agent.post('/api/characters').send({ name: 'Tamsin', gameSystem: HORROR, data: horrorSheet('New') })],
  ['naming a character', sheet(() => character), (agent) => agent.put(characterAt(() => character)).send({ name: 'Renamed' })],
  ['a sheet of the version loaded', sheet(() => character), (agent) => agent.put(characterAt(() => character)).send({ ...written, ...loaded(character) })],
  ['a sheet of a package', sheet(() => onPackage), (agent) => agent.put(characterAt(() => onPackage)).send({ data: { ...gmOnlySheet(), story: 'Written while waiting' } })],
  ['discarding a value no longer on a sheet', sheet(() => onPackage), (agent) => agent.delete(characterAt(() => onPackage, '/retired/rank'))],
  ['taking a character out of its campaign', sheet(() => character), (agent) => agent.post(characterAt(() => character, '/assign')).send({ campaignId: null })],
  ['putting a character in a campaign', sheet(() => loose), (agent) => agent.post(characterAt(() => loose, '/assign')).send({ campaignId })],
  ['copying a character', person, (agent) => agent.post(characterAt(() => character, '/copy')).send({})],
  ['deleting a character', sheet(() => character), (agent) => agent.delete(characterAt(() => character))],
  ['creating a template', person, (agent) => agent.post('/api/character-templates').send({ name: 'Stoker', gameSystem: HORROR, data: horrorSheet('New') })],
  ['naming a template', form(() => template), (agent) => agent.put(templateAt(() => template)).send({ name: 'Renamed' })],
  ['a template of the version loaded', form(() => template), (agent) => agent.put(templateAt(() => template)).send({ ...written, ...loaded(template) })],
  ['a template of a package', form(() => templateOnPackage), (agent) => agent.put(templateAt(() => templateOnPackage)).send({ data: { ...gmOnlySheet(), story: 'Written while waiting' } })],
  ['discarding a value no longer on a template', form(() => templateOnPackage), (agent) => agent.delete(templateAt(() => templateOnPackage, '/retired/rank'))],
  ['deleting a template', form(() => template), (agent) => agent.delete(templateAt(() => template))],
  ['accepting an invitation', invitation, (agent) => agent.post(`/api/invitations/${invitationId}/accept`).send({ characterIds: [] })],
  ['declining an invitation', invitation, (agent) => agent.post(`/api/invitations/${invitationId}/decline`).send({})],
  ['a profile', person, (agent) => agent.put(`/api/users/${player.id}`).send({ displayName: 'Renamed', bio: 'Written while waiting' })],
  ['preferences', person, (agent) => agent.put(`/api/users/${player.id}/preferences`).send({ themeId: 'autumn-hearth' })],
  ['creating a note', person, (agent) => agent.post(mine('/notes')).send({ title: 'New', content: 'Written while waiting' })],
  ['a note', note, (agent) => agent.put(mine(`/notes/${noteId}`)).send({ content: 'Written while waiting' })],
  ['deleting a note', note, (agent) => agent.delete(mine(`/notes/${noteId}`))],
  ['creating a macro', person, (agent) => agent.post(mine('/macros')).send({ name: 'Oar', expression: '1d6' })],
  ['a macro', macro, (agent) => agent.put(mine(`/macros/${macroId}`)).send({ name: 'Renamed' })],
  ['deleting a macro', macro, (agent) => agent.delete(mine(`/macros/${macroId}`))],
];

it.each(CHANGES)('%s is not done for one who signed out while it waited', async (_what, lock, asked) => {
  const { agent, signOut } = await signedIn(app, player.email);
  const before = await stored();
  const { status, body } = await askedWhileHeld(prisma, { lock, ask: () => asked(agent).timeout(12_000), meanwhile: signOut });
  expect({ status, body: body as unknown }).toEqual(NOT_SIGNED_IN);
  expect(await stored()).toEqual(before);
});

it.each(CHANGES)('%s is done for one who is signed in still', async (what, lock, asked) => {
  const { agent } = await signedIn(app, player.email);
  const before = await stored();
  const { status } = await askedWhileHeld(prisma, { lock, ask: () => asked(agent).timeout(12_000), meanwhile: async () => undefined });
  expect({ what, status }).toEqual({ what, status: [200, 201].includes(status) ? status : 'done' });
  expect(await stored()).not.toEqual(before);
});
