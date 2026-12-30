/**
 * A list comes in the same order each time it is read, also where two entries
 * have the same time or the same name, and after one of them has been changed.
 *
 * The database gives rows that are equal in what they are sorted by in any
 * order, and all of them where they are not sorted at all, and a change moves
 * a row. So the rows here are made in the opposite order to the one they are to
 * come in, and those a page shows people side by side are changed as well.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { cleanupCampaigns, cleanupUsers, createTestUser, prisma, TEST_PASSWORD } from '../../__tests__/helpers/db';

const app = createTestApp();
type Agent = ReturnType<typeof request.agent>;
type Who = 'gm' | 'admin';

/** Three ids in the order their rows are to come in: `up` from the lowest, `down` from the highest. */
const three = (order: 'up' | 'down'): string[] => {
  const ids = [randomUUID(), randomUUID(), randomUUID()].sort();
  return order === 'up' ? ids : ids.reverse();
};
/** Make a row for each, one after another and the last one first, so that they lie in the table in that order. */
const made = async (ids: readonly string[], make: (id: string, nth: number) => Promise<unknown>): Promise<void> => {
  for (const [nth, id] of [...ids.entries()].reverse()) await make(id, nth);
};

const AT = new Date();
const ids = { gm: '', admin: '', left: randomUUID() };
const agents = {} as Record<Who, Agent>;
const campaigns = three('up');
const [campaignId] = campaigns;
const players = three('up');
const accounts = [...players];
const theirs = three('up');
const at = (path = '') => `/api/campaigns/${campaignId}${path}`;

async function signedIn(email: string): Promise<Agent> {
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email, password: TEST_PASSWORD })).status).toBe(200);
  return agent;
}
async function read(who: Who, path: string): Promise<unknown> {
  const { status, body } = await agents[who].get(path);
  expect(status).toBe(200);
  return body as unknown;
}

const account = (id: string) => prisma.user.create({ data: { id, email: `${id}@test.invalid`, displayName: 'Ferrier', passwordHash: 'none', createdAt: AT } });
const campaign = (id: string) => prisma.campaign.create({ data: { id, name: 'The Low Road', ownerId: ids.gm, vibeSettings: {}, createdAt: AT } });
const map = (id: string) => prisma.map.create({
  data: { id, campaignId, name: 'Ford', imageUrl: '', baseLayerUrl: '', width: 100, height: 100, gridSize: 50, tokens: [], annotations: [], wallSegments: [], lights: [], createdAt: AT },
});
const creature = (id: string) => prisma.creatureTemplate.create({ data: { id, name: 'Marsh hound', source: 'custom', campaignId, createdById: ids.gm, statBlock: {}, size: { width: 1, height: 1 } } });
const document = (id: string, more: { scope: 'USER' } | { scope: 'CAMPAIGN'; campaignId: string }) => prisma.asset.create({
  data: { id, type: 'DOCUMENT', uploadedById: ids.gm, filename: `${id}.md`, originalName: 'a.md', mimeType: 'text/markdown', fileSize: 1, filePath: `uploads/${id}.md`, name: 'Ledger', tags: [], createdAt: AT, ...more },
});
const macro = (id: string, campaignId: string) => prisma.diceMacro.create({ data: { id, userId: ids.gm, campaignId, name: 'Axe', expression: '1d8', createdAt: AT } });
const note = (id: string, campaignId: string) => prisma.personalNote.create({ data: { id, userId: ids.gm, campaignId, title: 'Mill', content: 'x', updatedAt: AT } });

beforeAll(async () => {
  const gm = await createTestUser({ displayName: 'Mara' });
  const admin = await createTestUser({ displayName: 'Keeper', role: 'ADMIN' });
  [ids.gm, ids.admin] = [gm.id, admin.id];
  await made(players, account);
  await made(campaigns, campaign);
  await campaign(ids.left);
  const seats = three('up');
  await made(seats, (id, nth) => prisma.campaignMembership.create({ data: { id, userId: ids.gm, campaignId: campaigns[nth], role: 'GM', joinedAt: AT } }));
  await made(three('up'), (id, nth) => prisma.campaignMembership.create({
    data: { id, userId: players[nth], campaignId, role: 'PLAYER', joinedAt: new Date(AT.getTime() + 1000), characterIds: nth === 0 ? theirs : [] },
  }));
  await made(theirs, (id) => prisma.character.create({ data: { id, name: 'Hollis', userId: players[0], campaignId, data: {}, createdAt: AT } }));
  [agents.gm, agents.admin] = [await signedIn(gm.email), await signedIn(admin.email)];
});

afterAll(async () => {
  await cleanupCampaigns([...campaigns, ids.left]);
  await prisma.systemLog.deleteMany({ where: { userId: ids.admin } });
  await prisma.asset.deleteMany({ where: { uploadedById: ids.gm } });
  await prisma.characterTemplate.deleteMany({ where: { createdById: ids.gm } });
  await cleanupUsers([ids.gm, ids.admin, ...accounts]);
  await prisma.$disconnect();
});

type Lists = Record<string, { id: string; shared?: boolean }[]>;
type Case = [what: string, who: Who, path: () => string, order: 'up' | 'down', make: (id: string, nth: number) => Promise<unknown>, listed: (body: Lists) => { id: string }[]];
const CASES: Case[] = [
  ['own macros', 'gm', () => at('/macros'), 'up', (id) => macro(id, campaignId), (body) => body.macros],
  ['own notes', 'gm', () => at('/notes'), 'down', (id) => note(id, campaignId), (body) => body.notes],
  ['the macros in a campaign that was left', 'gm', () => `/api/campaigns/left/${ids.left}`, 'up', (id) => macro(id, ids.left), (body) => body.macros],
  ['the notes in a campaign that was left', 'gm', () => `/api/campaigns/left/${ids.left}`, 'down', (id) => note(id, ids.left), (body) => body.notes],
  ['the text of the notes in a campaign that was left', 'gm', () => `/api/campaigns/left/${ids.left}/notes`, 'down', (id) => note(id, ids.left), (body) => body.notes],
  ['the sessions', 'gm', () => at('/sessions'), 'down', (id) => prisma.session.create({ data: { id, campaignId, sessionNumber: 1, startedAt: AT, endedAt: AT } }), (body) => body.sessions],
  ['the maps', 'gm', () => at('/maps'), 'down', map, (body) => body.maps],
  ['the creatures', 'gm', () => at('/creatures?source=custom'), 'up', creature, (body) => body.creatures],
  ['the favourite creatures', 'gm', () => at('/creatures/favorites/list'), 'up', async (id) => {
    await creature(id);
    await prisma.creatureFavorite.create({ data: { campaignId, userId: ids.gm, creatureId: id } });
  }, (body) => body.creatures],
  ['the token templates', 'gm', () => at('/token-templates'), 'up', (id) => prisma.tokenTemplate.create({
    data: { id, name: 'Miller', type: 'npc', displayMode: 'pog', size: { width: 1, height: 1 }, campaignId, createdById: ids.gm },
  }), (body) => body.templates],
  ['the character templates', 'gm', () => '/api/character-templates?mine=true', 'up', (id) => prisma.characterTemplate.create({ data: { id, name: 'Ranger', createdById: ids.gm, data: {} } }), (body) => body.templates],
  ['own characters', 'gm', () => '/api/characters', 'down', (id) => prisma.character.create({ data: { id, name: 'Osric', userId: ids.gm, data: {}, createdAt: AT } }), (body) => body.characters],
  ['the documents of the campaign', 'gm', () => at('/documents'), 'up', (id) => document(id, { scope: 'CAMPAIGN', campaignId }), (body) => body.documents.filter((entry) => !entry.shared)],
  ['own API keys', 'gm', () => '/api/api-keys', 'down', (id) => prisma.apiKey.create({ data: { id, userId: ids.gm, name: 'Tool', prefix: 'x', keyHash: id, createdAt: AT } }), (body) => body.apiKeys],
  ['everyone\'s API keys', 'admin', () => '/api/api-keys?all=true', 'down', (id) => prisma.apiKey.create({ data: { id, userId: ids.gm, name: 'Tool', prefix: 'x', keyHash: id, createdAt: AT } }), (body) => body.apiKeys],
  ['the accounts', 'admin', () => '/api/users', 'down', (id) => { accounts.push(id); return account(id); }, (body) => body.users],
  ['the activity log', 'admin', () => '/api/admin/activity', 'down', (id) => prisma.systemLog.create({ data: { id, level: 'INFO', message: 'Opened the mill', userId: ids.admin, createdAt: AT } }), (body) => body.recentLogs],
];

describe('entries with the same time or the same name', () => {
  it.each(CASES)('%s come by their id, however they lie in the table', async (_what, who, path, order, make, listed) => {
    const mine = three(order);
    await made(mine, make);
    const come = listed(await read(who, path()) as Lists).map(({ id }) => id);
    expect(come.filter((id) => mine.includes(id))).toEqual(mine);
  });

  it('the documents shared with the campaign do too', async () => {
    const links = three('up');
    const shared = three('up');
    await made(links, async (id, nth) => {
      await document(shared[nth], { scope: 'USER' });
      await prisma.campaignDocument.create({ data: { id, campaignId, assetId: shared[nth], linkedById: ids.gm, createdAt: AT } });
    });
    const { documents } = await read('gm', at('/documents')) as Lists;
    expect(documents.filter((entry) => entry.shared).map(({ id }) => id)).toEqual(shared);
  });

  it('those invited do too', async () => {
    const [invitations, invited] = [three('down'), three('up')];
    accounts.push(...invited);
    await made(invitations, async (id, nth) => {
      await account(invited[nth]);
      await prisma.campaignInvitation.create({ data: { id, campaignId, userId: invited[nth], createdAt: AT } });
    });
    const body = await read('gm', at('/invitations')) as { invitations: { id: string }[] };
    expect(body.invitations.map(({ id }) => id)).toEqual(invitations);
  });
});

describe('what a page shows side by side stays in its place once one of them has changed', () => {
  /** What the lists of a campaign come to: its members, their characters and its maps, by id. */
  const shown = async () => {
    const [mine, one, roster] = [
      await read('gm', '/api/campaigns') as { campaigns: { id: string; memberships: { userId: string }[] }[] },
      await read('gm', at()) as { campaign: { memberships: { userId: string }[]; characters: { id: string }[]; maps: { id: string }[] } },
      await read('gm', at('/characters')) as { roster: { userId: string; characters: { id: string }[] }[] },
    ];
    const all = await read('admin', '/api/campaigns/admin/all') as { campaigns: { id: string }[] };
    return {
      campaigns: mine.campaigns.map(({ id }) => id),
      membersInList: mine.campaigns.find(({ id }) => id === campaignId)?.memberships.map(({ userId }) => userId),
      members: one.campaign.memberships.map(({ userId }) => userId),
      characters: one.campaign.characters.map(({ id }) => id),
      maps: one.campaign.maps.map(({ id }) => id),
      roster: roster.roster.map(({ userId }) => userId),
      rosterCharacters: roster.roster.flatMap(({ characters }) => characters.map(({ id }) => id)),
      everyones: all.campaigns.map(({ id }) => id).filter((id) => campaigns.includes(id)),
    };
  };

  it('a campaign\'s members, characters and maps, and the campaigns themselves', async () => {
    await prisma.map.deleteMany({ where: { campaignId } });
    const maps = three('up');
    await made(maps, map);
    const members = [ids.gm, ...players];
    const inOrder = { campaigns, membersInList: members, members, characters: theirs, maps, roster: members, rosterCharacters: theirs, everyones: campaigns };
    expect(await shown()).toEqual(inOrder);

    const seat = (userId: string) => ({ userId_campaignId: { userId, campaignId } });
    await prisma.campaignMembership.update({ where: seat(ids.gm), data: { role: 'GM' } });
    await prisma.campaignMembership.update({ where: seat(players[0]), data: { characterIds: theirs } });
    await prisma.character.update({ where: { id: theirs[0] }, data: { name: 'Hollis the elder' } });
    await prisma.map.update({ where: { id: maps[0] }, data: { name: 'The old ford' } });
    await prisma.campaign.update({ where: { id: campaigns[0] }, data: { description: 'By the river' } });
    expect(await shown()).toEqual(inOrder);
  });

  it('what a file is used by, and the campaigns that keep an account from being deleted', async () => {
    const file = randomUUID();
    await prisma.asset.create({ data: {
      id: file, type: 'TOKEN', scope: 'USER', uploadedById: ids.gm, filename: 'a.png', originalName: 'a.png', mimeType: 'image/png', fileSize: 1, filePath: `uploads/${file}.png`, name: 'Hound', tags: [],
    } });
    await prisma.creatureTemplate.deleteMany({ where: { campaignId } });
    for (const name of ['Marsh hound', 'Heath hound', 'Bog hound']) {
      await prisma.creatureTemplate.create({ data: { name, source: 'custom', campaignId, createdById: ids.gm, statBlock: {}, size: { width: 1, height: 1 }, imageUrl: `/api/assets/tokens/${file}` } });
    }
    const kept = await agents.gm.delete(`/api/assets/${file}`);
    expect(kept.status).toBe(409);
    expect((kept.body as { usage: { name: string }[] }).usage.map(({ name }) => name)).toEqual(['Bog hound', 'Heath hound', 'Marsh hound']);

    const refused = await agents.admin.delete(`/api/users/${ids.gm}`);
    expect(refused.status).toBe(409);
    const blocking = (refused.body as { campaigns: { id: string; members: { userId: string }[] }[] }).campaigns;
    expect(blocking.map(({ id }) => id).filter((id) => campaigns.includes(id))).toEqual(campaigns);
    expect(blocking.find(({ id }) => id === campaignId)?.members.map(({ userId }) => userId)).toEqual(players);
  });
});
