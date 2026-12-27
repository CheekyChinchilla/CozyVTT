/**
 * What any member may write in a campaign while something else has the
 * campaign, or the row they change, for long.
 *
 * Each such request waited in the database with no limit, on a connection of
 * its own: a player's notes, macros and characters in a campaign that was
 * being deleted were enough to leave the server with none.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import type { Prisma } from '@prisma/client';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { takeRows, waitingFor } from '../../__tests__/helpers/lockWaits';
import { changesWaiting, NOT_MADE, WAITING_AT_ONCE, WAITING_TRANSACTION } from '../../services/changeThatWaits';
import { getCharacterTemplate } from '../../utils/character-templates';
import { toJson } from '../../utils/prisma-json';

jest.setTimeout(20_000);

type Agent = ReturnType<typeof request.agent>;
type Lock = (tx: Prisma.TransactionClient) => Promise<unknown>;

let player: Agent;
let gm: Agent;
let gmId = '';
let playerId = '';
let campaignId = '';
let invitedTo = '';
const ids = { note: '', macro: '', character: '', placed: '', invitation: '' };
const SHEET = getCharacterTemplate('HORROR_D100', 'blank')?.data;

beforeAll(async () => {
  const [keeper, member] = [await createTestUser({ displayName: 'Keeper' }), await createTestUser({ displayName: 'Player' })];
  [gmId, playerId] = [keeper.id, member.id];
  const app = createTestApp();
  [player, gm] = [request.agent(app), request.agent(app)];
  for (const [agent, { email }] of [[player, member], [gm, keeper]] as const) {
    expect((await agent.post('/api/auth/login').send({ email, password: TEST_PASSWORD })).status).toBe(200);
  }
  [campaignId, invitedTo] = [(await createTestCampaign(gmId, { name: 'The mill' })).id, (await createTestCampaign(gmId, { name: 'The ford' })).id];
  await prisma.campaign.updateMany({ where: { id: { in: [campaignId, invitedTo] } }, data: { gameSystem: 'HORROR_D100' } });
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gmId, campaignId, role: 'GM', characterIds: [] },
      { userId: gmId, campaignId: invitedTo, role: 'GM', characterIds: [] },
      { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] },
    ],
  });
});

beforeEach(async () => {
  ids.note = (await prisma.personalNote.create({ data: { campaignId, userId: playerId, title: 'The miller', content: 'Owes us.' } })).id;
  ids.macro = (await prisma.diceMacro.create({ data: { campaignId, userId: playerId, name: 'Listen', expression: '1d100' } })).id;
  const character = async (name: string, into: string | null) => (await prisma.character.create({ data: { userId: playerId, name, gameSystem: 'HORROR_D100', campaignId: into, data: toJson(SHEET) } })).id;
  [ids.character, ids.placed] = [await character('Ferrier', null), await character('Reeve', campaignId)];
  const seat = { userId: playerId, campaignId };
  await prisma.campaignMembership.upsert({ where: { userId_campaignId: seat }, update: { characterIds: [ids.placed] }, create: { ...seat, role: 'PLAYER', characterIds: [ids.placed] } });
  ids.invitation = (await prisma.campaignInvitation.create({ data: { campaignId: invitedTo, userId: playerId } })).id;
});

afterEach(async () => {
  jest.restoreAllMocks();
  await prisma.personalNote.deleteMany({ where: { userId: playerId } });
  await prisma.diceMacro.deleteMany({ where: { userId: playerId } });
  await prisma.character.deleteMany({ where: { userId: playerId } });
  await prisma.campaignInvitation.deleteMany({ where: { userId: playerId } });
  await prisma.campaignMembership.deleteMany({ where: { userId: playerId, campaignId: invitedTo } });
});

afterAll(async () => {
  await cleanupCampaigns([campaignId, invitedTo]);
  await cleanupUsers([gmId, playerId]);
  await prisma.$disconnect();
});

const stored = async () => ({
  notes: await prisma.personalNote.findMany({ where: { userId: playerId }, orderBy: { id: 'asc' } }),
  macros: await prisma.diceMacro.findMany({ where: { userId: playerId }, orderBy: { id: 'asc' } }),
  characters: await prisma.character.findMany({ where: { userId: playerId }, orderBy: { id: 'asc' } }),
  invitations: await prisma.campaignInvitation.findMany({ where: { userId: playerId } }),
  memberships: await prisma.campaignMembership.findMany({ where: { userId: playerId }, orderBy: { campaignId: 'asc' } }),
});

const at = (path: string) => `/api/campaigns/${campaignId}${path}`;
const campaign = (id: () => string): Lock => (tx) => tx.$queryRaw`SELECT id FROM "Campaign" WHERE id = ${id()} FOR UPDATE`;
const note: Lock = (tx) => tx.$queryRaw`SELECT id FROM "PersonalNote" WHERE id = ${ids.note} FOR UPDATE`;
const macro: Lock = (tx) => tx.$queryRaw`SELECT id FROM "DiceMacro" WHERE id = ${ids.macro} FOR UPDATE`;
const character = (id: () => string): Lock => (tx) => tx.$queryRaw`SELECT id FROM "Character" WHERE id = ${id()} FOR UPDATE`;
const themselves: Lock = (tx) => tx.$queryRaw`SELECT id FROM "User" WHERE id = ${playerId} FOR UPDATE`;
const invitation: Lock = (tx) => tx.$queryRaw`SELECT id FROM "CampaignInvitation" WHERE id = ${ids.invitation} FOR UPDATE`;
const its = campaign(() => campaignId);
const theirSeat: Lock = (tx) => tx.$queryRaw`SELECT id FROM "CampaignMembership" WHERE "campaignId" = ${campaignId} AND "userId" = ${playerId} FOR UPDATE`;

/** Each write, the row it waits for, and what it answers where the database fails. */
const WRITES: [what: string, lock: Lock, asked: () => request.Test, failure: string][] = [
  ['a new note', its, () => player.post(at('/notes')).send({ title: 'The ford' }), 'Failed to create note'],
  ['a change of a note', note, () => player.put(at(`/notes/${ids.note}`)).send({ title: 'The reeve' }), 'Failed to update note'],
  ['the deletion of a note', note, () => player.delete(at(`/notes/${ids.note}`)), 'Failed to delete note'],
  ['a new macro', its, () => player.post(at('/macros')).send({ name: 'Spot', expression: '1d100' }), 'Failed to create macro'],
  ['a change of a macro', macro, () => player.put(at(`/macros/${ids.macro}`)).send({ name: 'Hear' }), 'Failed to update macro'],
  ['the deletion of a macro', macro, () => player.delete(at(`/macros/${ids.macro}`)), 'Failed to delete macro'],
  ['a new character of the campaign', its, () => player.post('/api/characters').send({ name: 'Smith', campaignId, gameSystem: 'HORROR_D100', data: SHEET }), 'Failed to create character'],
  ['a copy of a character', themselves, () => player.post(`/api/characters/${ids.character}/copy`).send({}), 'Failed to copy character'],
  ['bringing a character into the campaign', character(() => ids.character), () => player.post(`/api/characters/${ids.character}/assign`).send({ campaignId }), 'Failed to assign character to campaign'],
  ['taking a character out of it', character(() => ids.placed), () => player.post(`/api/characters/${ids.placed}/assign`).send({ campaignId: null }), 'Failed to assign character to campaign'],
  ['the deletion of a character', character(() => ids.placed), () => player.delete(`/api/characters/${ids.placed}`), 'Failed to delete character'],
  ['leaving the campaign', theirSeat, () => player.post(at('/leave')).send({}), 'Failed to leave the campaign'],
  ['accepting an invitation', campaign(() => invitedTo), () => player.post(`/api/invitations/${ids.invitation}/accept`).send({ characterIds: [ids.character] }), 'Failed to accept invitation'],
  ['declining an invitation', invitation, () => player.post(`/api/invitations/${ids.invitation}/decline`).send({}), 'Failed to decline invitation'],
];

it.each(WRITES)('%s answers as it does when the database fails, changes nothing, and gives its connection back', async (what, lock, asked, message) => {
  jest.replaceProperty(WAITING_TRANSACTION, 'timeout', 700);
  const before = await stored();
  const hold = takeRows(prisma, lock);
  const pid = await hold.taken();
  try {
    const { status, body } = await asked().timeout(3_000);
    expect({ what, status, body: body as unknown }).toMatchObject({ what, status: 500, body: { message } });
    expect(await waitingFor(prisma, pid)).toEqual([]);
  } finally {
    await hold.letGo();
  }
  expect(await stored()).toEqual(before);
});

it.each(WRITES)('%s is made once nobody has the row', async (_what, lock, asked) => {
  const before = await stored();
  const hold = takeRows(prisma, lock);
  await hold.taken();
  const sent = asked().then(({ status }) => status);
  await new Promise((resolve) => { setTimeout(resolve, 200); });
  expect(await stored()).toEqual(before);
  await hold.letGo();
  expect([200, 201]).toContain(await sent);
  expect(await stored()).not.toEqual(before);
});

it('leaves the database to everyone else while many wait, and all are made once it is free', async () => {
  const hold = takeRows(prisma, its);
  await hold.taken();
  const sent = Array.from({ length: 10 }, (_, n) => player.post(at('/notes')).send({ title: `Note ${n}` }).then(({ status }) => status));
  try {
    await new Promise((resolve) => { setTimeout(resolve, 500); });
    expect((await player.get(at('')).timeout(3_000)).status).toBe(200);
  } finally {
    await hold.letGo();
    await Promise.all(sent);
  }
  expect(await Promise.all(sent)).toEqual(Array.from({ length: 10 }, () => 201));
});

describe('past what may wait at once', () => {
  it.each(WRITES)('%s is refused, and says that it was not made', async (_what, lock, asked) => {
    const before = await stored();
    // Its sender has as many waiting as they may: refused before anything is asked of the database.
    jest.replaceProperty(WAITING_AT_ONCE, 'each', 0);
    const theirs = await asked();
    expect({ status: theirs.status, body: theirs.body as unknown }).toEqual({ status: 429, body: { error: 'Too Many Requests', message: NOT_MADE.yours } });
    jest.restoreAllMocks();
    // Everyone together has, and this one would have to wait.
    jest.replaceProperty(WAITING_AT_ONCE, 'all', 0);
    const hold = takeRows(prisma, lock);
    await hold.taken();
    try {
      const everyones = await asked().timeout(3_000);
      expect({ status: everyones.status, body: everyones.body as unknown }).toEqual({ status: 503, body: { error: 'Service Unavailable', message: NOT_MADE.everyones } });
    } finally {
      await hold.letGo();
    }
    expect(await stored()).toEqual(before);
  });

  it('refuses one member and lets another wait, and a change that need not wait is made however many do', async () => {
    jest.replaceProperty(WAITING_AT_ONCE, 'each', 2);
    const hold = takeRows(prisma, its);
    await hold.taken();
    const sent = [1, 2].map((n) => player.post(at('/notes')).send({ title: `Note ${n}` }).then(({ status }) => status));
    let theirs: Promise<number> | undefined;
    try {
      for (let tries = 0; changesWaiting() < 2 && tries < 100; tries += 1) await new Promise((resolve) => { setTimeout(resolve, 20); });
      expect((await player.post(at('/notes')).send({ title: 'Note 3' })).status).toBe(429);
      theirs = gm.post(at('/notes')).send({ title: 'The ford' }).then(({ status }) => status);
      for (let tries = 0; changesWaiting() < 3 && tries < 100; tries += 1) await new Promise((resolve) => { setTimeout(resolve, 20); });
      expect(changesWaiting()).toBe(3);
      jest.replaceProperty(WAITING_AT_ONCE, 'all', 0);
      expect((await gm.post(`/api/campaigns/${invitedTo}/notes`).send({ title: 'The mill' })).status).toBe(201);
    } finally {
      await hold.letGo();
    }
    expect(await Promise.all([...sent, theirs])).toEqual([201, 201, 201]);
    await prisma.personalNote.deleteMany({ where: { userId: gmId } });
  });
});
