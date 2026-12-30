/**
 * An update of a package that makes parts only the GM read open to
 * everyone: it goes through, every value a character holds in those parts
 * moves to the sheet's record of values no longer on the sheet as the GM's,
 * and the opened parts start empty. Nothing the GM wrote there reaches the
 * character's owner, another player, a spectator or someone signed out,
 * by any route or at the live table, nor through a copy or a template made
 * from the character; the GM reads it in the record, a player's save
 * leaves it there, and the GM alone can discard it.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import request from 'supertest';
import type { Socket as ClientSocket } from 'socket.io-client';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { createWsTestServer, waitForEvent, type WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { GM_ONLY_KEYS, OPEN_VALUES, gmOnlySheet, withGmOnlyParts } from '../../__tests__/helpers/gmOnlyPackage';
import { installPackage, uninstallPackage } from '../../__tests__/helpers/installedPackage';
import { askedBy } from '../../__tests__/helpers/signedIn';
import { bytesOf, exampleCopy } from '../../validators/systemPackage/__fixtures__/refused/cases';
import type { JsonValue } from '../../validators/systemPackage/canonical';
import { compareWithInstalled, readPackageFile, updateGameSystem } from '../../services/installedGameSystems';

jest.setTimeout(60_000);

type Json = { [key: string]: JsonValue };
type Agent = ReturnType<typeof request.agent>;
type Member = { id: string; agent: Agent };
type Sheet = Record<string, unknown>;

const SYSTEM = 'gm-opened-e2e';
const app = createTestApp();

let server: WsTestServer;
const userIds: string[] = [];
const campaignIds: string[] = [];
let gm: Member;
let owner: Member;
let other: Member;
let spectator: Member;
let campaignId: string;

/** What the GM wrote in the three parts for the GM alone (helpers/gmOnlyPackage.ts): texts and numbers found nowhere else. */
const GM_TEXTS = ['Skeleton key', 'harbour master'];

/** What of the GM's is in what was sent: their texts, and their favour's and tool's numbers as numbers of their own. */
function gmPartsIn(sent: unknown): string[] {
  const text = JSON.stringify(sent) ?? '';
  return [
    ...GM_TEXTS.filter((words) => text.includes(words)),
    ...(/"edge":3[,}]/.test(text) ? ['edge 3'] : []),
    ...(/"favour"/.test(text) ? ['favour'] : []),
  ];
}

async function signedIn(displayName: string): Promise<Member> {
  const user = await createTestUser({ displayName });
  userIds.push(user.id);
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
  return { id: user.id, agent };
}

/** The players and the spectator: everyone at the table who is not the GM. */
const notTheGm = (): [string, Member][] => [['the owner', owner], ['another player', other], ['a spectator', spectator]];

/** The package at `version`, its three parts for the GM alone opened to everyone. */
function opened(version: string): Buffer {
  const pkg = exampleCopy();
  pkg.id = SYSTEM;
  pkg.version = version;
  withGmOnlyParts(pkg);
  for (const section of (pkg.sheet as Json).sections as Json[]) {
    if (section.id === 'tools' || section.id === 'gm_notes' || section.id === 'favour') delete section.gmOnly;
  }
  return bytesOf(pkg);
}

/** A socket at the table for `member`. */
async function atTheTable(member: Member): Promise<ClientSocket> {
  return server.connectAndAuth(await server.loginAs(member.id), campaignId);
}

/** Every event a socket hears from now on, with what it carried. */
function record(socket: ClientSocket): [string, unknown][] {
  const heard: [string, unknown][] = [];
  socket.onAny((event: string, ...payload: unknown[]) => { heard.push([event, payload]); });
  return heard;
}

const storedSheet = async (id: string): Promise<Sheet> => (await prisma.character.findUniqueOrThrow({ where: { id } })).data as Sheet;

beforeAll(async () => {
  await uninstallPackage(SYSTEM);
  await installPackage(SYSTEM, { change: withGmOnlyParts });
  gm = await signedIn('Opened GM');
  owner = await signedIn('Opened Owner');
  other = await signedIn('Opened Player');
  spectator = await signedIn('Opened Spectator');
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
  await prisma.character.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.characterTemplate.deleteMany({ where: { gameSystem: SYSTEM } });
  await uninstallPackage(SYSTEM);
  await cleanupCampaigns(campaignIds);
  await cleanupUsers(userIds);
  await prisma.$disconnect();
});

it('an update that opens parts only the GM read goes through, and keeps what the GM wrote there for the GM alone', async () => {
  const character = await prisma.character.create({ data: { userId: owner.id, campaignId, name: 'Maren Tolk', gameSystem: SYSTEM, data: gmOnlySheet() } });
  await prisma.campaignMembership.update({ where: { userId_campaignId: { userId: owner.id, campaignId } }, data: { characterIds: { push: character.id } } });

  // The preview and the update: nothing refused.
  const file = readPackageFile(opened('2.0.0'));
  if (!file.ok) throw new Error(`refused: ${JSON.stringify(file.issues)}`);
  expect(await compareWithInstalled(file.accepted)).toMatchObject({ updateRefused: false, refusal: null, retiredValues: { characters: { moved: 1, back: 0 } } });
  const keeper = await createTestUser({ displayName: 'Keeper', role: 'ADMIN' });
  userIds.push(keeper.id);
  expect(await updateGameSystem(SYSTEM, file.accepted, askedBy(keeper.id))).toMatchObject({ kind: 'updated', retiredValues: { characters: { moved: 1, back: 0 } } });

  // Stored: the opened parts empty, their values in the record as the GM's.
  const stored = await storedSheet(character.id);
  for (const key of GM_ONLY_KEYS) {
    expect(stored).not.toHaveProperty(key);
    expect((stored.retired as Record<string, Sheet>)[key]).toMatchObject({ gmOnly: true, version: '1.0.0' });
  }
  expect(stored).toMatchObject(OPEN_VALUES);

  // By REST: the GM reads them in the record; nobody else is sent any.
  const asGm = await gm.agent.get(`/api/characters/${character.id}`);
  expect(asGm.status).toBe(200);
  expect(gmPartsIn(asGm.body).sort()).toEqual(['Skeleton key', 'edge 3', 'favour', 'harbour master'].sort());
  for (const [, reader] of notTheGm()) {
    const read = await reader.agent.get(`/api/characters/${character.id}`);
    expect(gmPartsIn(read.body)).toEqual([]);
  }
  const signedOut = await request(app).get(`/api/characters/${character.id}`);
  expect(signedOut.status).toBe(401);
  expect(gmPartsIn(signedOut.body)).toEqual([]);
  const roster = await owner.agent.get(`/api/campaigns/${campaignId}/characters`);
  expect(gmPartsIn(roster.body)).toEqual([]);

  // At the table: the owner writes in the opened part; the players and the spectator hear nothing of the GM's, the GM still has it.
  const gmSocket = await atTheTable(gm);
  const others = await Promise.all(notTheGm().map(([, member]) => atTheTable(member)));
  const heard = others.map(record);
  const toGm = waitForEvent<{ character?: { data: Sheet } }>(gmSocket, 'character.updated');
  const toOthers = others.map((socket) => waitForEvent<unknown>(socket, 'character.updated'));
  const before = (await storedSheet(character.id)).retired;
  const written = { ...OPEN_VALUES, gm_notes: 'The player writes here now.', retired: { gm_notes: { label: 'x', value: 'forged', version: '9' } } };
  const save = await owner.agent.put(`/api/characters/${character.id}`).send({ data: written });
  expect(save.status).toBe(200);
  expect(gmPartsIn(save.body)).toEqual([]);
  const gmHeard = await toGm;
  await Promise.all(toOthers);
  expect(gmHeard.character?.data).toMatchObject({ gm_notes: 'The player writes here now.' });
  expect(gmPartsIn(gmHeard)).toEqual(expect.arrayContaining(['harbour master', 'Skeleton key']));
  for (const events of heard) expect(gmPartsIn(events)).toEqual([]);
  // The player's save neither changed the record nor brought anything back out of it.
  expect((await storedSheet(character.id)).retired).toEqual(before);
  for (const socket of [gmSocket, ...others]) socket.disconnect();

  // A copy the owner makes, and a template the owner makes from what they are sent, hold none of it.
  const copy = await owner.agent.post(`/api/characters/${character.id}/copy`);
  expect(copy.status).toBe(201);
  expect(gmPartsIn(copy.body)).toEqual([]);
  expect(gmPartsIn(await storedSheet(copy.body.character.id))).toEqual([]);
  const sent = (await owner.agent.get(`/api/characters/${character.id}`)).body.character as { data: Sheet };
  const template = await owner.agent.post('/api/character-templates').send({ name: 'From Maren', gameSystem: SYSTEM, data: sent.data });
  expect(template.status).toBe(201);
  expect(gmPartsIn(await prisma.characterTemplate.findUniqueOrThrow({ where: { id: template.body.id } }))).toEqual([]);

  // Discarding: not by the owner, since the entry is the GM's alone; by the GM.
  expect((await owner.agent.delete(`/api/characters/${character.id}/retired/gm_notes`)).status).toBe(404);
  expect((await storedSheet(character.id)).retired).toEqual(before);
  const discarded = await gm.agent.delete(`/api/characters/${character.id}/retired/gm_notes`);
  expect(discarded.status).toBe(200);
  const after = await storedSheet(character.id);
  expect(after.retired).not.toHaveProperty('gm_notes');
  expect(after.retired).toHaveProperty('tools');
  expect(after.gm_notes).toBe('The player writes here now.');
});
