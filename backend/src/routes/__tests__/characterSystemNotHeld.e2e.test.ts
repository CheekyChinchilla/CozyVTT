/**
 * A character or template of a game system the registry does not hold: an
 * installed package that is not loaded. The server cannot tell which keys of
 * its sheet are the GM's alone, or check a sheet sent for it, so the sheet is
 * sent to the campaign's GM alone, empty to everyone else, and nothing
 * changes it or carries it anywhere.
 *
 * The registry answers as it does: nothing stands in for it here.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { PlatformRole } from '@prisma/client';
import request from 'supertest';
import type { Socket as ClientSocket } from 'socket.io-client';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { createWsTestServer, expectNoEvent, waitForEvent, type WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import {
  prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD,
} from '../../__tests__/helpers/db';
import { OPEN_VALUES, gmOnlyPackageEntry, gmOnlySheet } from '../../__tests__/helpers/gmOnlyPackage';
import { GAME_SYSTEM_NOT_AVAILABLE } from '../../game-systems';
import { systemIsHeld } from '../../game-systems/registry';
import { toJson } from '../../utils/prisma-json';

const entry = gmOnlyPackageEntry('system-not-held-e2e');
const SYSTEM = entry.id;
const app = createTestApp();

type Agent = ReturnType<typeof request.agent>;
type Member = { id: string; agent: Agent };
type Sheet = Record<string, unknown>;

const REFUSED = { error: 'Service Unavailable', message: GAME_SYSTEM_NOT_AVAILABLE };

let server: WsTestServer;
const userIds: string[] = [];
const campaignIds: string[] = [];
let gm: Member;
let player: Member;
let other: Member;
let spectator: Member;
let campaignId: string;

async function signedIn(displayName: string, role?: PlatformRole): Promise<Member> {
  const user = await createTestUser({ displayName, role });
  userIds.push(user.id);
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
  return { id: user.id, agent };
}

/** The player's character in the campaign, with the GM's three parts written. */
async function packageCharacter(): Promise<string> {
  const character = await prisma.character.create({
    data: { userId: player.id, campaignId, name: 'Maren Tolk', gameSystem: SYSTEM, data: toJson(gmOnlySheet()) },
  });
  await prisma.campaignMembership.update({
    where: { userId_campaignId: { userId: player.id, campaignId } },
    data: { characterIds: { push: character.id } },
  });
  return character.id;
}

const stored = async (id: string) => prisma.character.findUniqueOrThrow({ where: { id } });
const storedSheet = async (id: string): Promise<Sheet> => (await stored(id)).data as Sheet;

/** That nothing of the sheet, the GM's parts or anyone's, is in what was sent. */
function expectNothingOfTheSheet(sent: unknown): void {
  const text = JSON.stringify(sent);
  for (const part of ['Skeleton key', 'harbour master', 'favour', 'gm_notes', 'tools', 'tide flats', 'grit']) expect(text).not.toContain(part);
}

beforeAll(async () => {
  expect(systemIsHeld(SYSTEM)).toBe(false);
  await prisma.installedGameSystem.create({
    data: {
      id: SYSTEM, builtIn: false, name: entry.definition.name, version: entry.definition.version,
      definition: toJson(entry.definition), checksum: entry.checksum,
    },
  });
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

describe('reading', () => {
  it('sends the sheet to the GM as stored, and an empty one to the owner, another member and a spectator', async () => {
    const id = await packageCharacter();
    const asGm = await gm.agent.get(`/api/characters/${id}`);
    expect(asGm.status).toBe(200);
    expect(asGm.body.character.data).toEqual(gmOnlySheet());

    for (const reader of [player, other, spectator]) {
      const read = await reader.agent.get(`/api/characters/${id}`);
      expect(read.status).toBe(200);
      expect(read.body.character.data).toEqual({});
      expect(read.body.character.name).toBe('Maren Tolk');
      expectNothingOfTheSheet(read.body);
    }
  });

  it('leaves the sheet out of the lists, the roster and the campaign', async () => {
    await packageCharacter();
    for (const reader of [player, other, spectator]) {
      for (const path of ['/api/characters', `/api/campaigns/${campaignId}`, `/api/campaigns/${campaignId}/characters`]) {
        const res = await reader.agent.get(path);
        expect(res.status).toBe(200);
        expectNothingOfTheSheet(res.body);
      }
    }
  });

  it('judges no sheet', async () => {
    const id = await packageCharacter();
    const report = await player.agent.get(`/api/characters/${id}/validate`);
    expect(report.status).toBe(503);
    expect(report.body).toEqual(REFUSED);
  });
});

describe('saving', () => {
  it('refuses a sheet from the owner and from the GM, and stores nothing', async () => {
    const id = await packageCharacter();
    const before = await stored(id);
    for (const saver of [player, gm]) {
      const saved = await saver.agent.put(`/api/characters/${id}`).send({ data: { ...OPEN_VALUES, grit: 45 } });
      expect(saved.status).toBe(503);
      expect(saved.body).toEqual(REFUSED);
      const dated = await saver.agent.put(`/api/characters/${id}`).send({ updatedAt: before.updatedAt.toISOString(), data: {} });
      expect(dated.status).toBe(503);
    }
    expect(await stored(id)).toEqual(before);
  });

  it('takes a new name alone, and sends the sheet with it to the GM only', async () => {
    const id = await packageCharacter();
    const sockets: ClientSocket[] = [];
    const listening = async (member: Member) => {
      const socket = await server.connectAndAuth(await server.loginAs(member.id), campaignId);
      sockets.push(socket);
      return socket;
    };
    type Update = { characterId: string; character?: { name: string; data: Sheet } };
    const toGm = waitForEvent<Update>(await listening(gm), 'character.updated');
    const toOthers = [
      waitForEvent<Update>(await listening(player), 'character.updated'),
      waitForEvent<Update>(await listening(other), 'character.updated'),
      waitForEvent<Update>(await listening(spectator), 'character.updated'),
    ];

    const renamed = await player.agent.put(`/api/characters/${id}`).send({ name: 'Maren of the Flats' });
    expect(renamed.status).toBe(200);
    expect(renamed.body.character.name).toBe('Maren of the Flats');
    expect(renamed.body.character.data).toEqual({});
    expect(await storedSheet(id)).toEqual(gmOnlySheet());

    expect((await toGm).character?.data).toEqual(gmOnlySheet());
    for (const update of await Promise.all(toOthers)) {
      expect(update.character?.data).toEqual({});
      expectNothingOfTheSheet(update.character?.data);
    }
    for (const socket of sockets) socket.disconnect();
  });

  it('creates no character of it', async () => {
    const count = await prisma.character.count({ where: { gameSystem: SYSTEM } });
    for (const creator of [player, gm]) {
      const res = await creator.agent.post('/api/characters').send({ name: 'Maren Tolk', campaignId, data: { ...OPEN_VALUES } });
      expect(res.status).toBe(503);
      expect(res.body).toEqual(REFUSED);
    }
    expect(await prisma.character.count({ where: { gameSystem: SYSTEM } })).toBe(count);
  });
});

describe('at the table', () => {
  it('changes no hit points, temporary hit points or hit dice, for the owner or the GM', async () => {
    const id = await packageCharacter();
    const before = await stored(id);
    for (const member of [player, gm]) {
      const socket = await server.connectAndAuth(await server.loginAs(member.id), campaignId);
      const sends: [string, Record<string, unknown>][] = [
        ['character.hp.update', { characterId: id, delta: -1 }],
        ['character.hp.temporary', { characterId: id, temporary: 3 }],
        ['character.hitdice.spend', { characterId: id, index: 0 }],
      ];
      for (const [event, payload] of sends) {
        const refused = waitForEvent<{ message: string }>(socket, 'error');
        const noHp = expectNoEvent(socket, 'character.hp.updated', 300);
        const noSheet = expectNoEvent(socket, 'character.updated', 300);
        socket.emit(event, payload);
        expect((await refused).message).toBe(GAME_SYSTEM_NOT_AVAILABLE);
        await Promise.all([noHp, noSheet]);
      }
      socket.disconnect();
    }
    expect(await stored(id)).toEqual(before);
  });
});

describe('moving', () => {
  async function campaignRunBy(member: Member): Promise<string> {
    const theirs = await createTestCampaign(member.id, { gameSystem: SYSTEM });
    campaignIds.push(theirs.id);
    await prisma.campaignMembership.create({ data: { userId: member.id, campaignId: theirs.id, role: 'GM', characterIds: [] } });
    return theirs.id;
  }

  it('is refused into another campaign, and from none into one: nothing can clear what was the last GM\'s', async () => {
    const id = await packageCharacter();
    const theirs = await campaignRunBy(player);
    const moved = await player.agent.post(`/api/characters/${id}/assign`).send({ campaignId: theirs });
    expect(moved.status).toBe(503);
    expect(moved.body).toEqual(REFUSED);
    expect((await stored(id)).campaignId).toBe(campaignId);

    await prisma.character.update({ where: { id }, data: { campaignId: null } });
    const brought = await player.agent.post(`/api/characters/${id}/assign`).send({ campaignId: theirs });
    expect(brought.status).toBe(503);
    expect((await stored(id)).campaignId).toBeNull();
    expect(await storedSheet(id)).toEqual(gmOnlySheet());
  });

  it('out of its campaign leaves the sheet as it is, and answers the owner and the GM with an empty one', async () => {
    for (const mover of [player, gm]) {
      const id = await packageCharacter();
      const left = await mover.agent.post(`/api/characters/${id}/assign`).send({ campaignId: null });
      expect(left.status).toBe(200);
      expect(left.body.character.data).toEqual({});
      expect((await stored(id)).campaignId).toBeNull();
      expect(await storedSheet(id)).toEqual(gmOnlySheet());
      // In no campaign it has no GM: its owner is sent an empty sheet.
      expect((await player.agent.get(`/api/characters/${id}`)).body.character.data).toEqual({});
    }
  });

  it('is refused with an invitation, which stays open', async () => {
    const id = await packageCharacter();
    await prisma.character.update({ where: { id }, data: { campaignId: null } });
    const theirs = await campaignRunBy(other);
    const invitation = await prisma.campaignInvitation.create({ data: { campaignId: theirs, userId: player.id } });

    const accepted = await player.agent.post(`/api/invitations/${invitation.id}/accept`).send({ characterIds: [id] });
    expect(accepted.status).toBe(503);
    expect(accepted.body).toEqual(REFUSED);
    expect((await prisma.campaignInvitation.findUniqueOrThrow({ where: { id: invitation.id } })).status).toBe('PENDING');
    expect((await stored(id)).campaignId).toBeNull();
    expect(await storedSheet(id)).toEqual(gmOnlySheet());
  });

  it('is not copied', async () => {
    const id = await packageCharacter();
    const count = await prisma.character.count({ where: { userId: player.id } });
    const copy = await player.agent.post(`/api/characters/${id}/copy`);
    expect(copy.status).toBe(503);
    expect(copy.body).toEqual(REFUSED);
    expect(await prisma.character.count({ where: { userId: player.id } })).toBe(count);
  });
});

describe('a template', () => {
  async function storedTemplate(): Promise<string> {
    const template = await prisma.characterTemplate.create({
      data: { name: `Pilot ${Date.now()}`, gameSystem: SYSTEM, data: toJson(gmOnlySheet()), createdById: player.id },
    });
    return template.id;
  }
  const templateSheet = async (id: string) => (await prisma.characterTemplate.findUniqueOrThrow({ where: { id } })).data;

  it('is sent with an empty sheet to everyone, its author, a template editor and an administrator included', async () => {
    const id = await storedTemplate();
    const editor = await signedIn('Template Editor');
    await prisma.user.update({ where: { id: editor.id }, data: { templateEditor: true } });
    const admin = await signedIn('Administrator', PlatformRole.ADMIN);
    for (const reader of [player, gm, other, editor, admin]) {
      const read = await reader.agent.get(`/api/character-templates/${id}`);
      expect(read.status).toBe(200);
      expect(read.body.data).toEqual({});
      expectNothingOfTheSheet(read.body.data);
    }
  });

  it('takes no sheet, and a new name alone', async () => {
    const id = await storedTemplate();
    const saved = await player.agent.put(`/api/character-templates/${id}`).send({ data: { ...OPEN_VALUES } });
    expect(saved.status).toBe(503);
    expect(saved.body).toEqual(REFUSED);
    expect(await templateSheet(id)).toEqual(gmOnlySheet());

    const renamed = await player.agent.put(`/api/character-templates/${id}`).send({ name: `Harbour pilot ${Date.now()}` });
    expect(renamed.status).toBe(200);
    expect(renamed.body.data).toEqual({});
    expect(await templateSheet(id)).toEqual(gmOnlySheet());
  });
});
