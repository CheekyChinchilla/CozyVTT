/**
 * What only the GM may store or remove is theirs to change when it is written.
 *
 * A new row that names the campaign waits for whoever holds the campaign, and
 * a change of a row for whoever holds that. Each was written on the role its
 * sender had as the request came, so a GM who handed the seat over during the
 * wait still made it (demotedWhileWaiting.e2e.test.ts has the maps, the
 * sessions and the campaign itself).
 *
 * And none of them waits without an end, on a connection of its own: ten that
 * did, while a campaign was being deleted, left the server with none.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import fs from 'fs';
import type { Prisma } from '@prisma/client';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { askedWhileHeld, takeRows, waitingFor } from '../../__tests__/helpers/lockWaits';
import { prisma as appPrisma } from '../../config/database';
import { NOT_MADE, WAITING_AT_ONCE, WAITING_TRANSACTION } from '../../services/changeThatWaits';
import { getCharacterTemplate } from '../../utils/character-templates';
import { getFilePath } from '../../utils/fileUtils';
import { toJson } from '../../utils/prisma-json';
import { DRAWN_MAP_TAG } from '../../validators/assetLimits';

jest.setTimeout(20000);

const app = createTestApp();
type Agent = ReturnType<typeof request.agent>;
let sender: Agent;
let player: Agent;
let gmId: string;
let playerId: string;
let strangerId: string;
let campaignId: string;
let otherId: string;
const ids = { creature: '', template: '', shared: '', unshared: '', invitation: '', session: '', character: '', loadedAt: '', picture: '' };

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

beforeAll(async () => {
  const stamp = Date.now();
  const made = async (name: string) => createTestUser({ email: `gm-writes-${name.toLowerCase()}-${stamp}@test.cozyvtt.local`, displayName: name });
  const [gm, member, stranger] = [await made('Keeper'), await made('Player'), await made('Stranger')];
  [gmId, playerId, strangerId] = [gm.id, member.id, stranger.id];
  [campaignId, otherId] = [(await createTestCampaign(gmId, { name: `GM writes ${stamp}` })).id, (await createTestCampaign(gmId, { name: `GM writes elsewhere ${stamp}` })).id];
  await prisma.campaignMembership.createMany({
    data: [campaignId, otherId].flatMap((id) => [{ userId: gmId, campaignId: id, role: 'GM' as const, characterIds: [] }, { userId: playerId, campaignId: id, role: 'PLAYER' as const, characterIds: [] }]),
  });
  const signedIn = async (email: string) => {
    const agent = request.agent(app);
    expect((await agent.post('/api/auth/login').send({ email, password: TEST_PASSWORD })).status).toBe(200);
    return agent;
  };
  [sender, player] = [await signedIn(gm.email), await signedIn(member.email)];
});

beforeEach(async () => {
  const document = async (name: string) => (await prisma.asset.create({
    data: { type: 'DOCUMENT', scope: 'USER', uploadedById: gmId, filename: `${name}.md`, originalName: `${name}.md`, mimeType: 'text/markdown', fileSize: 1, filePath: `uploads/${name}.md`, name, tags: [] },
  })).id;
  [ids.shared, ids.unshared] = [await document('shared'), await document('unshared')];
  await prisma.campaignDocument.create({ data: { campaignId, assetId: ids.shared, linkedById: gmId } });
  ids.creature = (await prisma.creatureTemplate.create({ data: { name: 'Marsh hound', source: 'custom', campaignId, createdById: gmId, statBlock: {}, size: { width: 1, height: 1 } } })).id;
  ids.template = (await prisma.tokenTemplate.create({ data: { name: 'Miller', type: 'npc', displayMode: 'pog', size: { width: 1, height: 1 }, campaignId, createdById: gmId } })).id;
  ids.invitation = '';
});

afterEach(async () => {
  for (const id of [campaignId, otherId]) await seat(id, 'GM');
  const where = { campaignId: { in: [campaignId, otherId] } };
  await prisma.message.deleteMany({ where });
  await prisma.campaignInvitation.deleteMany({ where });
  await prisma.tokenTemplate.deleteMany({ where });
  await prisma.creatureTemplate.deleteMany({ where });
  await prisma.asset.deleteMany({ where: { uploadedById: gmId } });
});

afterAll(async () => {
  await cleanupCampaigns([campaignId, otherId]);
  await cleanupUsers([gmId, playerId, strangerId]);
  await prisma.$disconnect();
});

const seat = (id: string, role: 'GM' | 'PLAYER') => prisma.campaignMembership.update({ where: { userId_campaignId: { userId: gmId, campaignId: id } }, data: { role } });

/** All that the requests here could change, in both campaigns. */
const stored = async () => {
  const where = { campaignId: { in: [campaignId, otherId] } };
  return {
    creatures: await prisma.creatureTemplate.findMany({ where, orderBy: { id: 'asc' } }),
    favourites: await prisma.creatureFavorite.findMany({ where }),
    templates: await prisma.tokenTemplate.findMany({ where, orderBy: { id: 'asc' } }),
    documents: await prisma.campaignDocument.findMany({ where, orderBy: { id: 'asc' } }),
    invitations: await prisma.campaignInvitation.findMany({ where }),
    messages: await prisma.message.findMany({ where }),
    assets: await prisma.asset.findMany({ where: { uploadedById: gmId }, orderBy: { id: 'asc' } }),
  };
};

/** What the requests waiting for something else could change. */
const storedElsewhere = async () => ({
  campaigns: await prisma.campaign.findMany({ where: { ownerId: gmId }, include: { maps: true, sessions: true, memberships: true }, orderBy: { id: 'asc' } }),
  characters: await prisma.character.findMany({ where: { userId: gmId } }),
});

/** The files a campaign's library folders hold. */
const files = () => (['MAP', 'DOCUMENT'] as const).flatMap((type) => {
  const folder = getFilePath(type, 'CAMPAIGN', campaignId);
  return fs.existsSync(folder) ? fs.readdirSync(folder) : [];
});

type Lock = (tx: Prisma.TransactionClient) => Promise<unknown>;
const at = (path: string) => `/api/campaigns/${campaignId}${path}`;
const campaign: Lock = (tx) => tx.$queryRaw`SELECT id FROM "Campaign" WHERE id = ${campaignId} FOR UPDATE`;
const otherCampaign: Lock = (tx) => tx.$queryRaw`SELECT id FROM "Campaign" WHERE id = ${otherId} FOR UPDATE`;
const creature: Lock = (tx) => tx.$queryRaw`SELECT id FROM "CreatureTemplate" WHERE id = ${ids.creature} FOR UPDATE`;
const template: Lock = (tx) => tx.$queryRaw`SELECT id FROM "TokenTemplate" WHERE id = ${ids.template} FOR UPDATE`;
const share: Lock = (tx) => tx.$queryRaw`SELECT id FROM "CampaignDocument" WHERE "campaignId" = ${campaignId} FOR UPDATE`;
const invitation: Lock = (tx) => tx.$queryRaw`SELECT id FROM "CampaignInvitation" WHERE "campaignId" = ${campaignId} FOR UPDATE`;
const messages: Lock = (tx) => tx.$queryRaw`SELECT id FROM "Message" WHERE "campaignId" = ${campaignId} FOR UPDATE`;

const STAT_BLOCK = { ac: 10, hpMax: 4, speed: '30 ft.', abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 14, cha: 10 } };
const TOKEN = { name: 'Ferrier', type: 'npc', displayMode: 'pog', size: { width: 1, height: 1 } };

/** Each write, the row it waits for, and what it answers where the database fails. */
type Write = [what: string, lock: Lock, asked: (agent: Agent) => request.Test, failure: string];
const WRITES: Write[] = [
  ['making a creature', campaign, (agent) => agent.post(at('/creatures')).send({ name: 'Bog hound', statBlock: STAT_BLOCK }), 'Failed to create creature template'],
  ['copying a creature', campaign, (agent) => agent.post(at(`/creatures/${ids.creature}/duplicate`)).send({}), 'Failed to duplicate creature template'],
  ['changing a creature', creature, (agent) => agent.put(at(`/creatures/${ids.creature}`)).send({ name: 'Renamed' }), 'Failed to update creature template'],
  ['deleting a creature', creature, (agent) => agent.delete(at(`/creatures/${ids.creature}`)), 'Failed to delete creature template'],
  ['marking a creature a favourite', campaign, (agent) => agent.post(at(`/creatures/${ids.creature}/favorite`)).send({}), 'Failed to toggle favorite'],
  ['making a token template', campaign, (agent) => agent.post(at('/token-templates')).send(TOKEN), 'Failed to create token template'],
  ['saving a token as a template', campaign, (agent) => agent.post(at('/token-templates/from-token')).send(TOKEN), 'Failed to save token as template'],
  ['changing a token template', template, (agent) => agent.put(at(`/token-templates/${ids.template}`)).send({ name: 'Renamed' }), 'Failed to update token template'],
  ['deleting a token template', template, (agent) => agent.delete(at(`/token-templates/${ids.template}`)), 'Failed to delete token template'],
  ['copying a token template to another campaign', otherCampaign, (agent) => agent.post(at(`/token-templates/${ids.template}/copy-to/${otherId}`)).send({}), 'Failed to copy token template'],
  ['sharing a document', campaign, (agent) => agent.post(at('/documents')).send({ assetId: ids.unshared }), 'Failed to share document'],
  ['stopping sharing a document', share, (agent) => agent.delete(at(`/documents/${ids.shared}`)), 'Failed to unshare document'],
  ['inviting someone', campaign, (agent) => agent.post(at('/invite')).send({ userId: strangerId }), 'Failed to invite user'],
  ['withdrawing an invitation', invitation, (agent) => agent.delete(at(`/invitations/${ids.invitation}`)), 'Failed to withdraw invitation'],
  ['clearing the join and leave messages', messages, (agent) => agent.delete(at('/messages/join-leave')), 'Failed to clear join and leave messages'],
  ['uploading a picture to the campaign', campaign, (agent) => agent.post('/api/assets/upload').field({ type: 'MAP', scope: 'CAMPAIGN', campaignId, name: 'Cellar' }).attach('file', PNG, 'cellar.png'), 'Failed to save asset'],
  ['writing a document of the campaign', campaign, (agent) => agent.post('/api/assets/documents').send({ name: 'Notice', format: 'md', content: 'The bridge is out.', scope: 'CAMPAIGN', campaignId }), 'Failed to create document'],
];

it.each(WRITES)('%s ends as a player’s once its sender is no longer the GM', async (what, lock, asked) => {
  if (lock === invitation) ids.invitation = (await prisma.campaignInvitation.create({ data: { campaignId, userId: strangerId } })).id;
  if (lock === messages) await prisma.message.create({ data: { campaignId, userId: playerId, type: 'SYSTEM', content: 'Player joined', metadata: { action: 'user.joined' } } });
  const [before, onDisk] = [await stored(), files()];
  const { status, body } = await askedWhileHeld(prisma, { lock, ask: () => asked(sender).timeout(12_000), meanwhile: () => seat(campaignId, 'PLAYER') });
  const players = await asked(player);
  expect({ what, status, body: body as unknown }).toEqual({ what, status: players.status, body: players.body as unknown });
  expect(status).toBe(403);
  expect(await stored()).toEqual(before);
  expect(files()).toEqual(onDisk);
});

it.each(WRITES)('%s is done once the wait is over for a GM who is one still', async (what, lock, asked) => {
  if (lock === invitation) ids.invitation = (await prisma.campaignInvitation.create({ data: { campaignId, userId: strangerId } })).id;
  if (lock === messages) await prisma.message.create({ data: { campaignId, userId: playerId, type: 'SYSTEM', content: 'Player joined', metadata: { action: 'user.joined' } } });
  const before = await stored();
  const { status } = await askedWhileHeld(prisma, { lock, ask: () => asked(sender).timeout(12_000), meanwhile: async () => undefined });
  expect({ what, status }).toEqual({ what, status: [200, 201].includes(status) ? status : 'done' });
  expect(await stored()).not.toEqual(before);
});

const theSender: Lock = (tx) => tx.$queryRaw`SELECT id FROM "User" WHERE id = ${gmId} FOR UPDATE`;
const character: Lock = (tx) => tx.$queryRaw`SELECT id FROM "Character" WHERE id = ${ids.character} FOR UPDATE`;
const session: Lock = (tx) => tx.$queryRaw`SELECT id FROM "Session" WHERE id = ${ids.session} FOR UPDATE`;
const SHEET = getCharacterTemplate('HORROR_D100', 'blank')?.data;
const UVTT = Buffer.from(JSON.stringify({
  format: 0.3, resolution: { map_origin: { x: 0, y: 0 }, map_size: { x: 1, y: 1 }, pixels_per_grid: 70 }, line_of_sight: [], portals: [], lights: [], image: PNG.toString('base64'),
}));

const seatOf = (person: () => string): Lock => (tx) => tx.$queryRaw`SELECT id FROM "CampaignMembership" WHERE "campaignId" = ${campaignId} AND "userId" = ${person()} FOR UPDATE`;

const MORE_WRITES: Write[] = [
  ['changing a member’s role', seatOf(() => playerId), (agent) => agent.put(at(`/members/${playerId}/role`)).send({ role: 'SPECTATOR' }), 'Failed to update member role'],
  ['handing the GM seat over', seatOf(() => playerId), (agent) => agent.put(at('/gm')).send({ userId: playerId }), 'Failed to transfer the GM role'],
  ['removing a member', seatOf(() => playerId), (agent) => agent.delete(at(`/members/${playerId}`)), 'Failed to remove member'],
  ['making a map', campaign, (agent) => agent.post(at('/maps')).send({ name: 'Made', imageUrl: ids.picture, width: 10, height: 10 }), 'Failed to create map'],
  ['importing a map', campaign, (agent) => agent.post(at('/maps/import-uvtt')).attach('file', UVTT, 'imported.uvtt'), 'Failed to import UVTT file'],
  ['writing the recap of a session', session, (agent) => agent.put(at(`/sessions/${ids.session}/notes`)).send({ notes: 'The mill burnt down.' }), 'Failed to update session notes'],
  ['making a campaign', theSender, (agent) => agent.post('/api/campaigns').send({ name: 'Another table' }), 'Failed to create campaign'],
  ['renaming a character', character, (agent) => agent.put(`/api/characters/${ids.character}`).send({ name: 'Renamed' }), 'Failed to update character'],
  ['saving a character’s sheet as it was loaded', character, (agent) => agent.put(`/api/characters/${ids.character}`).send({ name: 'Renamed', updatedAt: ids.loadedAt }), 'Failed to update character'],
  ['saving a character’s sheet whatever changed meanwhile', character, (agent) => agent.put(`/api/characters/${ids.character}`).send({ data: SHEET }), 'Failed to update character'],
];

describe('a write whose row is held for longer than it may wait', () => {
  beforeEach(async () => {
    await prisma.message.create({ data: { campaignId, userId: playerId, type: 'SYSTEM', content: 'Player joined', metadata: { action: 'user.joined' } } });
    ids.session = (await prisma.session.create({ data: { campaignId, sessionNumber: 1 } })).id;
    const made = await prisma.character.create({ data: { userId: gmId, name: 'Miller', gameSystem: 'HORROR_D100', data: toJson(SHEET) } });
    [ids.character, ids.loadedAt] = [made.id, made.updatedAt.toISOString()];
    ids.picture = (await prisma.asset.create({
      data: { type: 'MAP', scope: 'CAMPAIGN', campaignId, uploadedById: gmId, filename: 'm.png', originalName: 'm.png', mimeType: 'image/png', fileSize: 1, filePath: 'uploads/none.png', name: 'Picture', tags: [] },
    })).id;
  });
  afterEach(async () => {
    jest.restoreAllMocks();
    await prisma.session.deleteMany({ where: { campaignId } });
    await prisma.character.deleteMany({ where: { userId: gmId } });
    await prisma.map.deleteMany({ where: { campaignId } });
    await prisma.campaign.deleteMany({ where: { ownerId: gmId, id: { notIn: [campaignId, otherId] } } });
  });

  it.each([...WRITES, ...MORE_WRITES])('%s answers as it does when the database fails, changes nothing, and gives its connection back', async (what, lock, asked, message) => {
    if (lock === invitation) ids.invitation = (await prisma.campaignInvitation.create({ data: { campaignId, userId: strangerId } })).id;
    jest.replaceProperty(WAITING_TRANSACTION, 'timeout', 700);
    const everything = async () => [await stored(), await storedElsewhere(), files()];
    const before = await everything();
    const hold = takeRows(prisma, lock);
    const pid = await hold.taken();
    try {
      const { status, body } = await asked(sender);
      expect({ what, status, body: body as unknown }).toEqual({ what, status: 500, body: { error: 'Internal Server Error', message } });
      expect(await waitingFor(prisma, pid)).toEqual([]);
    } finally {
      await hold.letGo();
    }
    expect(await everything()).toEqual(before);
  });

  it.each([...WRITES, ...MORE_WRITES])('%s is refused where its sender has as many waiting as they may, and says that it was not made', async (what, lock, asked) => {
    if (lock === invitation) ids.invitation = (await prisma.campaignInvitation.create({ data: { campaignId, userId: strangerId } })).id;
    const everything = async () => [await stored(), await storedElsewhere(), files()];
    const before = await everything();
    jest.replaceProperty(WAITING_AT_ONCE, 'each', 0);
    const { status, body } = await asked(sender);
    expect({ what, status, body: body as unknown }).toEqual({ what, status: 429, body: { error: 'Too Many Requests', message: NOT_MADE.yours } });
    expect(await everything()).toEqual(before);
  });

  it('leaves the database to everyone else while many wait, and all are made once it is free', async () => {
    const hold = takeRows(prisma, campaign);
    await hold.taken();
    const [, , making] = WRITES[0];
    const sent = Array.from({ length: 10 }, () => making(sender).then(({ status }) => status));
    try {
      await new Promise((resolve) => { setTimeout(resolve, 500); });
      expect((await player.get(at('')).timeout(3_000)).status).toBe(200);
    } finally {
      await hold.letGo();
      await Promise.all(sent);
    }
    expect(await Promise.all(sent)).toEqual(Array.from({ length: 10 }, () => 201));
  });
});

it('copies no token template to a campaign its sender has stopped running', async () => {
  const asked = () => sender.post(at(`/token-templates/${ids.template}/copy-to/${otherId}`)).send({});
  const before = await stored();
  const { status, body } = await askedWhileHeld(prisma, { lock: otherCampaign, ask: () => asked().timeout(12_000), meanwhile: () => seat(otherId, 'PLAYER') });
  const after = await asked();
  expect({ status, body: body as unknown }).toEqual({ status: after.status, body: after.body as unknown });
  expect(status).toBe(403);
  expect(await stored()).toEqual(before);
});

it('files no picture under a campaign that its sender has stopped running', async () => {
  const picture = await prisma.asset.create({
    data: { type: 'MAP', scope: 'USER', uploadedById: gmId, filename: 'm.png', originalName: 'm.png', mimeType: 'image/png', fileSize: 1, filePath: `uploads/${randomUUID()}.png`, name: 'Cellar', tags: [] },
  });
  const asked = () => sender.patch(`/api/assets/${picture.id}/scope`).send({ scope: 'CAMPAIGN', campaignId });
  const { status, body } = await askedWhileHeld(prisma, { lock: campaign, ask: () => asked().timeout(12_000), meanwhile: () => seat(campaignId, 'PLAYER') });
  const after = await asked();
  expect({ status, body: body as unknown }).toEqual({ status: after.status, body: after.body as unknown });
  expect(status).toBe(403);
  expect(await prisma.asset.findUniqueOrThrow({ where: { id: picture.id } })).toMatchObject({ scope: 'USER', campaignId: null });
});

it.each<[string, 'MAP' | 'DOCUMENT', (id: string) => request.Test]>([
  ['a drawn picture', 'MAP', (id) => sender.put(`/api/assets/${id}/picture`).attach('file', PNG, 'cellar.png')],
  ['a document', 'DOCUMENT', (id) => sender.put(`/api/assets/documents/${id}/content`).send({ content: 'The bridge is mended.' })],
])('writes nothing over %s for one who stopped being the GM as it was on its way', async (_what, type, asked) => {
  const [folder, name] = [getFilePath(type, 'CAMPAIGN', campaignId), `${randomUUID()}.${type === 'MAP' ? 'png' : 'md'}`];
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(`${folder}/${name}`, 'as it was');
  const { id } = await prisma.asset.create({
    data: {
      type, scope: 'CAMPAIGN', campaignId, uploadedById: playerId, filename: name, originalName: name, mimeType: type === 'MAP' ? 'image/png' : 'text/markdown',
      fileSize: 9, filePath: `${folder}/${name}`, name: 'Cellar', tags: type === 'MAP' ? [DRAWN_MAP_TAG] : [],
    },
  });
  // The role is read as the request comes, and changes once the last such read has been answered.
  const real = appPrisma.campaignMembership.findUnique.bind(appPrisma.campaignMembership);
  const reads = type === 'MAP' ? 2 : 1;
  let read = 0;
  const spy = jest.spyOn(appPrisma.campaignMembership, 'findUnique').mockImplementation(((args: Parameters<typeof real>[0]) => real(args).then(async (membership) => {
    read += 1;
    if (read === reads) await seat(campaignId, 'PLAYER');
    return membership;
  })) as never);
  try {
    const { status, body } = await asked(id);
    spy.mockRestore();
    const after = await asked(id);
    expect({ status, body: body as unknown }).toEqual({ status: after.status, body: after.body as unknown });
    expect(status).toBe(404);
    expect(fs.readFileSync(`${folder}/${name}`, 'utf8')).toBe('as it was');
  } finally {
    spy.mockRestore();
    await prisma.asset.deleteMany({ where: { id } });
    fs.rmSync(`${folder}/${name}`, { force: true });
  }
});
