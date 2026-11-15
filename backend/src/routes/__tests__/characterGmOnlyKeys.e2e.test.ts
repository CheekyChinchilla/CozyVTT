/**
 * Every key a game system lists as the GM's alone is kept from everyone but
 * the GM of the character's campaign, on every route and event that sends
 * or stores a sheet.
 *
 * The systems CozyVTT ships list one key at most. A game system package may
 * list several, so these run against an installed package with three (a
 * text, a resource and a table), loaded into the registry as the server
 * loads it.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import request from 'supertest';
import type { Socket as ClientSocket } from 'socket.io-client';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { createWsTestServer, waitForEvent, type WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import {
  prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD,
} from '../../__tests__/helpers/db';
import {
  GM_ONLY_KEYS, GM_ONLY_VALUES, OPEN_VALUES, gmOnlyPackageEntry, gmOnlySheet,
} from '../../__tests__/helpers/gmOnlyPackage';
import { systemEntry } from '../../game-systems/registry';
import { reloadInstalledSystem } from '../../services/loadedGameSystems';
import { toJson } from '../../utils/prisma-json';

const entry = gmOnlyPackageEntry('gm-only-keys-e2e');
const SYSTEM = entry.id;
const app = createTestApp();

type Agent = ReturnType<typeof request.agent>;
type Member = { id: string; agent: Agent };
type Sheet = Record<string, unknown>;

let server: WsTestServer;
const userIds: string[] = [];
const campaignIds: string[] = [];
let gm: Member;
let player: Member;
let other: Member;
let spectator: Member;
let campaignId: string;

async function signedIn(displayName: string): Promise<Member> {
  const user = await createTestUser({ displayName });
  userIds.push(user.id);
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
  return { id: user.id, agent };
}

/** The player's character in the campaign, with the GM's three parts written. */
async function packageCharacter(data: Sheet = gmOnlySheet()): Promise<string> {
  const character = await prisma.character.create({
    data: { userId: player.id, campaignId, name: 'Maren Tolk', gameSystem: SYSTEM, data: toJson(data) },
  });
  await prisma.campaignMembership.update({
    where: { userId_campaignId: { userId: player.id, campaignId } },
    data: { characterIds: { push: character.id } },
  });
  return character.id;
}

const storedSheet = async (id: string): Promise<Sheet> =>
  (await prisma.character.findUniqueOrThrow({ where: { id } })).data as Sheet;

/** That nothing the GM wrote is anywhere in what was sent. */
function expectNothingOfTheGms(sent: unknown): void {
  const text = JSON.stringify(sent);
  expect(text).not.toContain('Skeleton key');
  expect(text).not.toContain('harbour master');
  expect(text).not.toContain('"favour"');
  expect(text).not.toContain('"gm_notes"');
  expect(text).not.toContain('"tools"');
}

function expectNoGmOnlyKey(sheet: unknown): void {
  for (const key of GM_ONLY_KEYS) expect(sheet).not.toHaveProperty(key);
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
  gm = await signedIn('GM');
  player = await signedIn('Character Player');
  other = await signedIn('Other Player');
  spectator = await signedIn('Spectator');
  const campaign = await createTestCampaign(gm.id, { gameSystem: SYSTEM });
  campaignId = campaign.id;
  campaignIds.push(campaignId);
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gm.id, campaignId, role: 'GM', characterIds: [] },
      { userId: player.id, campaignId, role: 'PLAYER', characterIds: [] },
      { userId: other.id, campaignId, role: 'PLAYER', characterIds: [] },
      { userId: spectator.id, campaignId, role: 'SPECTATOR', characterIds: [] },
    ],
  });
  server = await createWsTestServer();
});

afterAll(async () => {
  await server?.close();
  await prisma.character.deleteMany({ where: { gameSystem: SYSTEM } });
  await prisma.characterTemplate.deleteMany({ where: { gameSystem: SYSTEM } });
  await cleanupCampaigns(campaignIds);
  await prisma.installedGameSystem.deleteMany({ where: { id: SYSTEM } });
  await cleanupUsers(userIds);
  await prisma.$disconnect();
});

describe('reading a sheet', () => {
  it('sends all three to the GM and none to the owner, another member or a spectator', async () => {
    const id = await packageCharacter();

    const asGm = await gm.agent.get(`/api/characters/${id}`);
    expect(asGm.status).toBe(200);
    expect(asGm.body.character.data).toEqual(gmOnlySheet());

    for (const reader of [player, other, spectator]) {
      const read = await reader.agent.get(`/api/characters/${id}`);
      expect(read.status).toBe(200);
      expect(read.body.character.data).toEqual(OPEN_VALUES);
      expectNothingOfTheGms(read.body);
    }
  });

  it('sends nothing to someone signed out, or to a member of another campaign', async () => {
    const id = await packageCharacter();
    const signedOut = await request(app).get(`/api/characters/${id}`);
    expect(signedOut.status).toBe(401);
    expectNothingOfTheGms(signedOut.body);

    const stranger = await signedIn('Stranger');
    const read = await stranger.agent.get(`/api/characters/${id}`);
    expect(read.status).toBe(404);
    expectNothingOfTheGms(read.body);
  });

  it('sends none to its owner once it is in no campaign, where nobody is its GM', async () => {
    const id = await packageCharacter();
    const left = await player.agent.post(`/api/characters/${id}/assign`).send({ campaignId: null });
    expect(left.status).toBe(200);
    expectNothingOfTheGms(left.body);
    expectNothingOfTheGms((await player.agent.get(`/api/characters/${id}`)).body);
  });

  it('sends the GM the sheet as stored when a part is not filled in yet', async () => {
    const id = await packageCharacter({ ...OPEN_VALUES, favour: { current: 1 } });
    const asGm = await gm.agent.get(`/api/characters/${id}`);
    expect(asGm.body.character.data).toEqual({ ...OPEN_VALUES, favour: { current: 1 } });
  });

  it('leaves them out of the lists, the roster and the campaign, which carry no sheets', async () => {
    const id = await packageCharacter();
    for (const reader of [player, other, spectator]) {
      for (const path of ['/api/characters', `/api/campaigns/${campaignId}`, `/api/campaigns/${campaignId}/characters`]) {
        const res = await reader.agent.get(path);
        expect(res.status).toBe(200);
        expectNothingOfTheGms(res.body);
      }
    }
    const roster = await other.agent.get(`/api/campaigns/${campaignId}/characters`);
    expect(JSON.stringify(roster.body)).toContain(id);
  });

  it('judges a sheet for its owner without the GM\'s parts, so the answer says nothing of them', async () => {
    const id = await packageCharacter({ ...OPEN_VALUES, favour: 'not a resource', gm_notes: 7 });
    const report = await player.agent.get(`/api/characters/${id}/validate`);
    expect(report.status).toBe(200);
    expect(report.body).toEqual({ isValid: true });
  });

  it('judges the whole sheet for an owner who is its GM', async () => {
    const character = await prisma.character.create({
      data: { userId: gm.id, campaignId, name: 'Maren Tolk', gameSystem: SYSTEM, data: toJson({ ...OPEN_VALUES, favour: 'not a resource', gm_notes: 7 }) },
    });
    const report = await gm.agent.get(`/api/characters/${character.id}/validate`);
    expect(report.status).toBe(200);
    expect(report.body.isValid).toBe(false);
    expect((report.body.errors as Array<{ path: string }>).map((issue) => issue.path.split('.')[0]).sort()).toEqual(['favour', 'gm_notes']);
  });

  it('answers the GM who takes it out of the campaign with none of them: it has no GM then', async () => {
    const id = await packageCharacter();
    const taken = await gm.agent.post(`/api/characters/${id}/assign`).send({ campaignId: null });
    expect(taken.status).toBe(200);
    expect(taken.body.character.data).toEqual(OPEN_VALUES);
    expectNothingOfTheGms(taken.body);
    expect(await storedSheet(id)).toEqual(gmOnlySheet());
  });
});

describe('saving a sheet', () => {
  it('keeps all three when the player saves without them, or sends others', async () => {
    const id = await packageCharacter();

    const without = await player.agent.put(`/api/characters/${id}`).send({ data: { ...OPEN_VALUES, grit: 45 } });
    expect(without.status).toBe(200);
    expect(without.body.character.data).toEqual({ ...OPEN_VALUES, grit: 45 });
    expect(await storedSheet(id)).toEqual({ ...gmOnlySheet(), grit: 45 });

    const overwrite = await player.agent.put(`/api/characters/${id}`).send({
      data: { ...OPEN_VALUES, grit: 50, tools: [], gm_notes: 'Nothing to see here', favour: { current: 5 } },
    });
    expect(overwrite.status).toBe(200);
    expectNothingOfTheGms(overwrite.body);
    expect(await storedSheet(id)).toEqual({ ...gmOnlySheet(), grit: 50 });
  });

  it('keeps all three when the save names the version it was made on', async () => {
    const id = await packageCharacter();
    const { updatedAt } = await prisma.character.findUniqueOrThrow({ where: { id } });
    const saved = await player.agent.put(`/api/characters/${id}`).send({
      updatedAt: updatedAt.toISOString(),
      data: { ...OPEN_VALUES, grit: 45, tools: [], gm_notes: '', favour: { current: 0 } },
    });
    expect(saved.status).toBe(200);
    expectNothingOfTheGms(saved.body);
    expect(await storedSheet(id)).toEqual({ ...gmOnlySheet(), grit: 45 });
  });

  it('stores none for a player on a sheet that has none', async () => {
    const id = await packageCharacter({ ...OPEN_VALUES });
    const saved = await player.agent.put(`/api/characters/${id}`).send({
      data: { ...OPEN_VALUES, ...GM_ONLY_VALUES },
    });
    expect(saved.status).toBe(200);
    expect(await storedSheet(id)).toEqual(OPEN_VALUES);
  });

  it('lets the GM change each of them', async () => {
    const id = await packageCharacter();
    const changed = { ...OPEN_VALUES, tools: [], gm_notes: 'Debt settled', favour: { current: 0 } };
    const res = await gm.agent.put(`/api/characters/${id}`).send({ data: changed });
    expect(res.status).toBe(200);
    expect(res.body.character.data).toEqual(changed);
    expect(await storedSheet(id)).toEqual(changed);
  });

  it('sends the live update with all three to the GM and with none to anyone else', async () => {
    const id = await packageCharacter();
    const sockets: ClientSocket[] = [];
    const listening = async (member: Member) => {
      const socket = await server.connectAndAuth(await server.loginAs(member.id), campaignId);
      sockets.push(socket);
      return socket;
    };
    type Update = { characterId: string; character?: { data: Sheet } };
    const toGm = waitForEvent<Update>(await listening(gm), 'character.updated');
    const toOthers = [
      waitForEvent<Update>(await listening(player), 'character.updated'),
      waitForEvent<Update>(await listening(other), 'character.updated'),
      waitForEvent<Update>(await listening(spectator), 'character.updated'),
    ];
    expect((await player.agent.put(`/api/characters/${id}`).send({ data: { ...OPEN_VALUES, grit: 45 } })).status).toBe(200);

    expect((await toGm).character?.data).toEqual({ ...gmOnlySheet(), grit: 45 });
    for (const update of await Promise.all(toOthers)) {
      expect(update.character?.data).toEqual({ ...OPEN_VALUES, grit: 45 });
      expectNothingOfTheGms(update);
    }
    for (const socket of sockets) socket.disconnect();
  });
});

describe('a sheet leaving the GM\'s campaign', () => {
  it('loses all three when its player moves it into a campaign they run', async () => {
    const id = await packageCharacter();
    const theirs = await createTestCampaign(player.id, { gameSystem: SYSTEM });
    campaignIds.push(theirs.id);
    await prisma.campaignMembership.create({ data: { userId: player.id, campaignId: theirs.id, role: 'GM', characterIds: [] } });

    const moved = await player.agent.post(`/api/characters/${id}/assign`).send({ campaignId: theirs.id });
    expect(moved.status).toBe(200);
    expect(moved.body.character.data).toEqual(OPEN_VALUES);
    expect((await player.agent.get(`/api/characters/${id}`)).body.character.data).toEqual(OPEN_VALUES);
    expect(await storedSheet(id)).toEqual(OPEN_VALUES);
  });

  it('loses all three when it is brought into a campaign by accepting an invitation', async () => {
    const id = await packageCharacter();
    await prisma.character.update({ where: { id }, data: { campaignId: null } });
    const theirs = await createTestCampaign(other.id, { gameSystem: SYSTEM });
    campaignIds.push(theirs.id);
    await prisma.campaignMembership.create({ data: { userId: other.id, campaignId: theirs.id, role: 'GM', characterIds: [] } });
    const invitation = await prisma.campaignInvitation.create({ data: { campaignId: theirs.id, userId: player.id } });

    const accepted = await player.agent.post(`/api/invitations/${invitation.id}/accept`).send({ characterIds: [id] });
    expect(accepted.status).toBe(200);
    expect(await storedSheet(id)).toEqual(OPEN_VALUES);
  });

  it('is copied with none of them', async () => {
    const id = await packageCharacter();
    const copy = await player.agent.post(`/api/characters/${id}/copy`);
    expect(copy.status).toBe(201);
    expectNothingOfTheGms(copy.body);
    expectNoGmOnlyKey(await storedSheet(copy.body.character.id));
  });
});

describe('creating a sheet in the campaign', () => {
  const sent = { name: 'Maren Tolk', data: { ...OPEN_VALUES, ...GM_ONLY_VALUES } };

  it('stores none of the three sent by someone who is not the GM', async () => {
    const res = await player.agent.post('/api/characters').send({ ...sent, campaignId });
    expect(res.status).toBe(201);
    expectNothingOfTheGms(res.body);
    expectNoGmOnlyKey(await storedSheet(res.body.character.id));
  });

  it('stores all three sent by the GM', async () => {
    const res = await gm.agent.post('/api/characters').send({ ...sent, campaignId });
    expect(res.status).toBe(201);
    expect(res.body.character.data).toMatchObject(GM_ONLY_VALUES);
    expect(await storedSheet(res.body.character.id)).toMatchObject(GM_ONLY_VALUES);
  });

  it('does the same when the request names the package itself', async () => {
    const asPlayer = await player.agent.post('/api/characters').send({ ...sent, campaignId, gameSystem: SYSTEM });
    expect(asPlayer.status).toBe(201);
    expect(asPlayer.body.character.gameSystem).toBe(SYSTEM);
    expectNothingOfTheGms(asPlayer.body);
    expectNoGmOnlyKey(await storedSheet(asPlayer.body.character.id));

    const asGm = await gm.agent.post('/api/characters').send({ ...sent, campaignId, gameSystem: SYSTEM });
    expect(asGm.status).toBe(201);
    expect(await storedSheet(asGm.body.character.id)).toMatchObject(GM_ONLY_VALUES);
  });

  it('stores none of them in no campaign, where nobody is the GM, whoever makes it', async () => {
    for (const maker of [player, gm]) {
      const res = await maker.agent.post('/api/characters').send({ ...sent, gameSystem: SYSTEM });
      expect(res.status).toBe(201);
      expectNothingOfTheGms(res.body);
      expectNoGmOnlyKey(await storedSheet(res.body.character.id));
    }
  });
});

describe('a template', () => {
  /** A template one published with the three still in it. */
  async function storedTemplate(): Promise<string> {
    const template = await prisma.characterTemplate.create({
      data: { name: `Pilot ${Date.now()}`, gameSystem: SYSTEM, data: toJson(gmOnlySheet()), createdById: player.id },
    });
    return template.id;
  }

  it('is sent with none of them, to anyone', async () => {
    const id = await storedTemplate();
    for (const reader of [gm, player, other]) {
      const read = await reader.agent.get(`/api/character-templates/${id}`);
      expect(read.status).toBe(200);
      expectNothingOfTheGms(read.body);
      expect(read.body.data).toMatchObject({ grit: 40, story: 'Born on the tide flats' });
    }
  });

  it('is listed without its sheet', async () => {
    const id = await storedTemplate();
    const template = await prisma.characterTemplate.findUniqueOrThrow({ where: { id } });
    const list = await other.agent.get('/api/character-templates').query({ search: template.name });
    expect(list.status).toBe(200);
    expect((list.body.templates as Array<{ id: string }>).map((each) => each.id)).toContain(id);
    expectNothingOfTheGms(list.body);
    for (const listed of list.body.templates) expect(listed).not.toHaveProperty('data');
  });

  it('stores none of them when it is made, by a player or by a GM', async () => {
    for (const maker of [player, gm]) {
      const made = await maker.agent.post('/api/character-templates').send({
        name: `Pilot ${Date.now()}`, gameSystem: SYSTEM, data: { ...OPEN_VALUES, ...GM_ONLY_VALUES },
      });
      expect(made.status).toBe(201);
      expectNothingOfTheGms(made.body);
      const stored = (await prisma.characterTemplate.findUniqueOrThrow({ where: { id: made.body.id as string } })).data;
      expectNoGmOnlyKey(stored);
      expect(stored).toMatchObject({ grit: 40, story: 'Born on the tide flats' });
    }
  });

  it('stores none of them when it is saved', async () => {
    const id = await storedTemplate();
    const saved = await player.agent.put(`/api/character-templates/${id}`).send({ data: { ...OPEN_VALUES, ...GM_ONLY_VALUES, grit: 45 } });
    expect(saved.status).toBe(200);
    expectNothingOfTheGms(saved.body);
    const stored = (await prisma.characterTemplate.findUniqueOrThrow({ where: { id } })).data;
    expectNoGmOnlyKey(stored);
    expect(stored).toMatchObject({ grit: 45 });
  });
});
