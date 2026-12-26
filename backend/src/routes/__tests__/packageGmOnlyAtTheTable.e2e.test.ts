/**
 * Nothing of a game system package's parts for the GM alone reaches anyone
 * but the GM through the table: the campaign roster with its hit points,
 * what the live table sends (a save, hit points, initiative, the dice log),
 * a template made from the character, invitations, and a secret roll of
 * such a part. Each is read as the GM,
 * the character's owner, another player, a spectator and someone signed out.
 *
 * The package has three parts for the GM only (a text, a resource and a
 * table), loaded into the registry as the server loads it, and each holds a
 * value found nowhere else on the sheet or at the table, so what is sent is
 * searched for the GM's values as well as for the parts' keys. Its hit
 * points and initiative are read from the sheet at the table.
 *
 * The rest of the matrix is in characterGmOnlyKeys.e2e.test.ts (the
 * character the pickers and an export fetch, a player's save, templates
 * stored, a character changing campaign), and a package whose hit points,
 * initiative, name or open rolls read a part for the GM only is refused
 * (validators/systemPackage/__fixtures__/refused/cases.ts).
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import request from 'supertest';
import { io as ioc, type Socket as ClientSocket } from 'socket.io-client';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { createWsTestServer, waitForEvent, type WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import {
  prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD,
} from '../../__tests__/helpers/db';
import { GM_ONLY_KEYS, OPEN_VALUES, gmOnlyPackageEntry } from '../../__tests__/helpers/gmOnlyPackage';
import { systemEntry } from '../../game-systems/registry';
import { reloadInstalledSystem } from '../../services/loadedGameSystems';
import { extractCharacterHp } from '../../utils/characterHp';
import { toJson } from '../../utils/prisma-json';

jest.setTimeout(30000);

const entry = gmOnlyPackageEntry('gm-only-table-e2e');
const SYSTEM = entry.id;
const app = createTestApp();

type Agent = ReturnType<typeof request.agent>;
type Member = { id: string; agent: Agent };
type Sheet = Record<string, unknown>;

let server: WsTestServer;
const userIds: string[] = [];
const campaignIds: string[] = [];
let gm: Member;
let owner: Member;
let other: Member;
let spectator: Member;
let campaignId: string;

/**
 * What the GM wrote in each part for the GM alone: a row of the tools table
 * (a text and a number), the notes, and the favour owed. No other value on
 * the sheet or at the table is this text or either number.
 */
const GM_WROTE = {
  tools: [{ id: 'row-1', tool: 'Rusted through', condition: 'fine', edge: 17 }],
  gm_notes: 'Owes the harbour master a season of pilotage',
  favour: { current: 23 },
};

/** The character's sheet as stored, with what the GM wrote. */
function tableSheet(): Sheet {
  return JSON.parse(JSON.stringify({ ...OPEN_VALUES, ...GM_WROTE })) as Sheet;
}

/** The players and the spectator: everyone at the table who is not the GM. */
const notTheGm = (): [string, Member][] => [['the owner', owner], ['another player', other], ['a spectator', spectator]];

async function signedIn(displayName: string): Promise<Member> {
  const user = await createTestUser({ displayName });
  userIds.push(user.id);
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
  return { id: user.id, agent };
}

/** The owner's character in the campaign, with the GM's three parts written, and a token bound to it on the campaign's map. */
async function packageCharacter(data: Sheet = tableSheet()) {
  const character = await prisma.character.create({
    data: { userId: owner.id, campaignId, name: 'Maren Tolk', gameSystem: SYSTEM, data: toJson(data) },
  });
  await prisma.campaignMembership.update({
    where: { userId_campaignId: { userId: owner.id, campaignId } },
    data: { characterIds: { push: character.id } },
  });
  const tokenId = randomUUID();
  const map = await prisma.map.create({
    data: {
      campaignId, name: 'Quay', imageUrl: '/api/assets/maps/placeholder', baseLayerUrl: '/api/assets/maps/placeholder',
      width: 30, height: 30, gridSize: 50, fogEnabled: false, annotations: toJson([]), wallSegments: toJson([]),
      tokens: toJson([{
        id: tokenId, name: 'Maren', imageUrl: '', position: { x: 5, y: 5 }, size: { width: 1, height: 1 }, rotation: 0, layer: 'token',
        visible: true, locked: false, conditions: [], controlledBy: owner.id, characterId: character.id, type: 'pc',
      }]),
    },
  });
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: map.id } });
  return { characterId: character.id, mapId: map.id, tokenId };
}

/** The GM's texts, a later note included. */
const GM_TEXTS = ['Rusted through', 'harbour master', 'Debt settled'];

/** The GM's numbers, each as a number of its own in JSON: after `:`, `[` or `,` and before `,`, `}` or `]`. */
const GM_NUMBERS = [17, 23];

/** What of the GM's is in what was sent: their texts, their numbers, and the keys of the parts. */
function gmPartsIn(sent: unknown): string[] {
  const text = JSON.stringify(sent) ?? '';
  return [
    ...GM_TEXTS.filter((words) => text.includes(words)),
    ...GM_NUMBERS.filter((number) => new RegExp(`[:[,]${number}[,}\\]]`).test(text)).map(String),
    ...GM_ONLY_KEYS.filter((key) => text.includes(`"${key}"`)),
  ];
}

/** That nothing the GM wrote is anywhere in what was sent. */
function expectNothingOfTheGms(sent: unknown): void {
  expect(gmPartsIn(sent)).toEqual([]);
}

/** A socket at the table for `member`. */
async function atTheTable(member: Member): Promise<ClientSocket> {
  return server.connectAndAuth(await server.loginAs(member.id), campaignId);
}

/** Who is at the table, sent as sockets join; nobody's action. */
const PRESENCE = new Set(['user.joined', 'user.left', 'presence.state']);

/** Every event a socket hears from now on, with what it carried, presence aside. */
function record(socket: ClientSocket): [string, unknown][] {
  const heard: [string, unknown][] = [];
  socket.onAny((event: string, ...payload: unknown[]) => {
    if (!PRESENCE.has(event)) heard.push([event, payload]);
  });
  return heard;
}

beforeAll(async () => {
  await prisma.installedGameSystem.create({
    data: {
      id: SYSTEM, builtIn: false, name: entry.definition.name, version: entry.definition.version,
      definition: toJson(entry.definition), checksum: entry.checksum,
    },
  });
  await reloadInstalledSystem(SYSTEM);
  expect(systemEntry(SYSTEM).rules.gmOnlyFields).toEqual([...GM_ONLY_KEYS]);
  // One after another: sign-ins at once are refused as too many password checks.
  gm = await signedIn('GM');
  owner = await signedIn('Character Owner');
  other = await signedIn('Other Player');
  spectator = await signedIn('Spectator');
  const campaign = await createTestCampaign(gm.id, { gameSystem: SYSTEM });
  campaignId = campaign.id;
  campaignIds.push(campaignId);
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gm.id, campaignId, role: 'GM', characterIds: [] },
      { userId: owner.id, campaignId, role: 'PLAYER', characterIds: [] },
      { userId: other.id, campaignId, role: 'PLAYER', characterIds: [] },
      { userId: spectator.id, campaignId, role: 'SPECTATOR', characterIds: [] },
    ],
  });
  server = await createWsTestServer();
});

afterAll(async () => {
  await server?.close();
  await prisma.diceRoll.deleteMany({ where: { campaignId: { in: campaignIds } } });
  await prisma.campaign.updateMany({ where: { id: { in: campaignIds } }, data: { currentMapId: null } });
  await prisma.map.deleteMany({ where: { campaignId: { in: campaignIds } } });
  await prisma.character.deleteMany({ where: { gameSystem: SYSTEM } });
  await prisma.characterTemplate.deleteMany({ where: { gameSystem: SYSTEM } });
  await cleanupCampaigns(campaignIds);
  await prisma.installedGameSystem.deleteMany({ where: { id: SYSTEM } });
  await cleanupUsers(userIds);
  await prisma.$disconnect();
});

describe('what the table reads of the sheet', () => {
  it('comes to the same hit points and initiative with or without the GM\'s parts', () => {
    const { rules } = systemEntry(SYSTEM);
    expect(extractCharacterHp(rules, tableSheet())).toEqual({ current: 6, max: 9, temp: 0 });
    expect(extractCharacterHp(rules, tableSheet())).toEqual(extractCharacterHp(rules, { ...OPEN_VALUES }));
    expect(rules.characterInitiative(tableSheet())).toEqual({ kind: 'roll', expression: '1d10 + 6', label: '1d10 + 6' });
    expect(rules.characterInitiative(tableSheet())).toEqual(rules.characterInitiative({ ...OPEN_VALUES }));
  });
});

describe('the campaign roster', () => {
  it('gives every member the hit points and no sheet, the GM included', async () => {
    const { characterId } = await packageCharacter();
    for (const [, reader] of [['the GM', gm] as [string, Member], ...notTheGm()]) {
      const roster = await reader.agent.get(`/api/campaigns/${campaignId}/characters`);
      expect(roster.status).toBe(200);
      const listed = (roster.body.roster as { characters: Sheet[] }[]).flatMap((member) => member.characters);
      const character = listed.find((each) => each.id === characterId);
      expect(character).toMatchObject({ hp: { current: 6, max: 9, temp: 0 } });
      expect(character).not.toHaveProperty('data');
      expectNothingOfTheGms(roster.body);
    }
  });

  it('gives someone signed out nothing', async () => {
    await packageCharacter();
    const roster = await request(app).get(`/api/campaigns/${campaignId}/characters`);
    expect(roster.status).toBe(401);
    expectNothingOfTheGms(roster.body);
  });
});

describe('the live table', () => {
  it('sends the GM\'s save with the GM\'s parts to the GM, and without them to everyone else', async () => {
    const { characterId } = await packageCharacter();
    type Update = { characterId: string; character?: { data: Sheet } };
    const gmSocket = await atTheTable(gm);
    const others = await Promise.all(notTheGm().map(([, member]) => atTheTable(member)));
    const toGm = waitForEvent<Update>(gmSocket, 'character.updated');
    const toOthers = others.map((socket) => waitForEvent<Update>(socket, 'character.updated'));

    const changed = { ...tableSheet(), gm_notes: 'Debt settled' };
    expect((await gm.agent.put(`/api/characters/${characterId}`).send({ data: changed })).status).toBe(200);

    const gmUpdate = await toGm;
    expect(gmUpdate.character?.data).toEqual(changed);
    // Each of the GM's values is found where it was sent.
    expect(gmPartsIn(gmUpdate).sort()).toEqual(['17', '23', 'Debt settled', 'Rusted through', ...GM_ONLY_KEYS].sort());
    for (const update of await Promise.all(toOthers)) {
      expect(update.characterId).toBe(characterId);
      expect(update.character?.data).toEqual(OPEN_VALUES);
      expectNothingOfTheGms(update);
    }
    for (const socket of [gmSocket, ...others]) socket.disconnect();
  });

  it('sends hit points, initiative and the dice log with nothing of the GM\'s to anyone at the table', async () => {
    const { characterId, mapId, tokenId } = await packageCharacter();
    const gmSocket = await atTheTable(gm);
    const ownerSocket = await atTheTable(owner);
    const otherSocket = await atTheTable(other);
    const spectatorSocket = await atTheTable(spectator);
    const heard = [ownerSocket, otherSocket, spectatorSocket].map(record);

    // Damage from the owner.
    let hp = waitForEvent<unknown>(spectatorSocket, 'character.hp.updated');
    ownerSocket.emit('character.hp.update', { characterId, delta: -3 });
    expect(await hp).toEqual({ characterId, hp: { current: 3, max: 9, temp: 0 } });

    // The GM adds the token to the order and rolls its initiative from the sheet.
    let state = waitForEvent<unknown>(spectatorSocket, 'initiative.state');
    gmSocket.emit('initiative.add', { tokenId, mapId });
    await state;
    state = waitForEvent<unknown>(spectatorSocket, 'initiative.state');
    const logged = waitForEvent<{ expression: string; purpose: string }>(spectatorSocket, 'dice.rolled');
    gmSocket.emit('initiative.roll', { tokenId, mapId });
    expect(await logged).toMatchObject({ expression: '1d10 + 6', purpose: 'Maren Initiative' });
    await state;

    // A save by the owner that changes hit points, then one by the GM of the GM's parts alone.
    hp = waitForEvent<unknown>(spectatorSocket, 'character.hp.updated');
    const updated = waitForEvent<unknown>(spectatorSocket, 'character.updated');
    expect((await owner.agent.put(`/api/characters/${characterId}`).send({ data: { ...OPEN_VALUES, stamina: { current: 1 } } })).status).toBe(200);
    expect(await hp).toEqual({ characterId, hp: { current: 1, max: 9, temp: 0 } });
    await updated;
    const gmSaveSeen = [ownerSocket, otherSocket, spectatorSocket].map((socket) => waitForEvent<unknown>(socket, 'character.updated'));
    const gmSave = { ...tableSheet(), stamina: { current: 1 }, gm_notes: 'Debt settled' };
    expect((await gm.agent.put(`/api/characters/${characterId}`).send({ data: gmSave })).status).toBe(200);
    // The last event of the run, heard by each of them.
    await Promise.all(gmSaveSeen);

    for (const events of heard) {
      const names = events.map(([event]) => event);
      expect(names).toEqual(expect.arrayContaining(['character.hp.updated', 'initiative.state', 'dice.rolled', 'character.updated']));
      expectNothingOfTheGms(events);
    }
    for (const socket of [gmSocket, ownerSocket, otherSocket, spectatorSocket]) socket.disconnect();
  });

  it('does not let someone signed out join it', async () => {
    await packageCharacter();
    const stranger = ioc(server.url, { transports: ['websocket'], forceNew: true, reconnection: false, timeout: 5000 });
    const heard = record(stranger);
    const refused = waitForEvent<{ message: string }>(stranger, 'error');
    stranger.emit('authenticate', { campaignId });
    expect((await refused).message).toBe('Unauthorized');
    await new Promise<void>((resolve) => (stranger.connected ? stranger.once('disconnect', () => resolve()) : resolve()));
    expect(heard.map(([event]) => event)).toEqual(['error']);
    stranger.close();
  });
});

describe('a secret roll of a part for the GM alone', () => {
  it('reaches the GM alone, live and in the dice log', async () => {
    await packageCharacter();
    const gmSocket = await atTheTable(gm);
    const others = await Promise.all(notTheGm().map(([, member]) => atTheTable(member)));
    const heard = others.map(record);

    // A roll of the GM's tools table, as the roll picker names it: the row's tool.
    const rolled = (roll: Record<string, unknown>) => new Promise<string>((resolve) => {
      gmSocket.emit('dice.roll', roll, (answer: { id: string }) => resolve(answer.id));
    });
    const toGm = waitForEvent<{ secret: boolean; purpose: string }>(gmSocket, 'dice.rolled');
    const id = await rolled({ expression: '1d6 + 3', purpose: 'Rusted through', characterName: 'Maren Tolk', secret: true });
    expect(await toGm).toMatchObject({ secret: true, purpose: 'Rusted through' });

    // Then an open roll, which every socket hears after the secret one would have arrived.
    const openSeen = others.map((socket) => waitForEvent<{ id: string }>(socket, 'dice.rolled'));
    const openId = await rolled({ expression: '1d4', purpose: 'Weather', characterName: 'Maren Tolk' });
    for (const seen of await Promise.all(openSeen)) expect(seen.id).toBe(openId);
    for (const events of heard) {
      expect(events.map(([event]) => event)).toEqual(['dice.rolled']);
      expect(events[0][1]).toEqual([expect.objectContaining({ id: openId, secret: false })]);
    }

    const gmLog = await gm.agent.get(`/api/campaigns/${campaignId}/dice-rolls`);
    expect((gmLog.body.rolls as { id: string }[]).map((roll) => roll.id)).toContain(id);
    for (const [, reader] of notTheGm()) {
      const log = await reader.agent.get(`/api/campaigns/${campaignId}/dice-rolls`);
      expect(log.status).toBe(200);
      expect((log.body.rolls as { id: string }[]).map((roll) => roll.id)).not.toContain(id);
      expectNothingOfTheGms(log.body);
    }
    const signedOut = await request(app).get(`/api/campaigns/${campaignId}/dice-rolls`);
    expect(signedOut.status).toBe(401);
    expectNothingOfTheGms(signedOut.body);
    for (const socket of [gmSocket, ...others]) socket.disconnect();
  });
});

describe('a template made from the character', () => {
  it('holds none of the GM\'s parts when the GM makes it from what the GM is sent, and nobody reads them', async () => {
    const { characterId } = await packageCharacter();
    const asGm = await gm.agent.get(`/api/characters/${characterId}`);
    expect(asGm.body.character.data).toEqual(tableSheet());

    const made = await gm.agent.post('/api/character-templates').send({ name: `Pilot ${Date.now()}`, gameSystem: SYSTEM, data: asGm.body.character.data });
    expect(made.status).toBe(201);
    expectNothingOfTheGms(made.body);
    const stored = (await prisma.characterTemplate.findUniqueOrThrow({ where: { id: made.body.id as string } })).data;
    expectNothingOfTheGms(stored);

    for (const [, reader] of [['the GM', gm] as [string, Member], ...notTheGm()]) {
      const read = await reader.agent.get(`/api/character-templates/${made.body.id as string}`);
      expect(read.status).toBe(200);
      expect(read.body.data).toMatchObject({ grit: 40, story: 'Born on the tide flats' });
      expectNothingOfTheGms(read.body);
    }
    const signedOut = await request(app).get(`/api/character-templates/${made.body.id as string}`);
    expect(signedOut.status).toBe(401);
    expectNothingOfTheGms(signedOut.body);
  });

  it('holds none of them when the owner makes it from what the owner is sent', async () => {
    const { characterId } = await packageCharacter();
    const asOwner = await owner.agent.get(`/api/characters/${characterId}`);
    expect(asOwner.body.character.data).toEqual(OPEN_VALUES);
    const made = await owner.agent.post('/api/character-templates').send({ name: `Pilot ${Date.now()}`, gameSystem: SYSTEM, data: asOwner.body.character.data });
    expect(made.status).toBe(201);
    expectNothingOfTheGms((await prisma.characterTemplate.findUniqueOrThrow({ where: { id: made.body.id as string } })).data);
  });
});

describe('invitations', () => {
  it('show the invited player, and the GM, nothing of a character, and accepting answers none', async () => {
    await packageCharacter();
    const invited = await signedIn('Invited Player');
    const invitation = await prisma.campaignInvitation.create({ data: { campaignId, userId: invited.id } });

    const theirs = await invited.agent.get('/api/invitations');
    expect(theirs.status).toBe(200);
    expect((theirs.body as { id: string }[]).map((each) => each.id)).toContain(invitation.id);
    expectNothingOfTheGms(theirs.body);

    const gmList = await gm.agent.get(`/api/campaigns/${campaignId}/invitations`);
    expect(gmList.status).toBe(200);
    expectNothingOfTheGms(gmList.body);

    const accepted = await invited.agent.post(`/api/invitations/${invitation.id}/accept`).send({ characterIds: [] });
    expect(accepted.status).toBe(200);
    expectNothingOfTheGms(accepted.body);

    const signedOut = await request(app).get('/api/invitations');
    expect(signedOut.status).toBe(401);
  });
});
