/**
 * A new character of a game system package carries the package's default of
 * each number field only the GM reads, however it was made: by a player or
 * the GM, from a starting sheet, a template or nothing, in a campaign or out
 * of one and brought in later, or as a copy. Only the GM of its campaign is
 * ever sent the value.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import {
  prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD,
} from '../../__tests__/helpers/db';
import { bytesOf, exampleCopy, push, put } from '../../validators/systemPackage/__fixtures__/refused/cases';
import { readSystemPackage } from '../../validators/systemPackage';
import { packageEntry } from '../../game-systems/packageEntry';
import { systemEntry } from '../../game-systems/registry';
import { reloadInstalledSystem } from '../../services/loadedGameSystems';
import { toJson } from '../../utils/prisma-json';

/** The GM-only number field, and its default: no other number on the sheet. */
const FIELD = 'renown';
const DEFAULT = 37;

function packageWithGmNumber() {
  const pkg = exampleCopy();
  put(pkg, 'id', 'gm-number-defaults-e2e');
  push(pkg, 'sheet.sections', {
    id: 'ledger', type: 'group', title: 'Ledger',
    fields: [{ id: FIELD, type: 'number', label: 'Renown', default: DEFAULT, gmOnly: true }],
  });
  const read = readSystemPackage(bytesOf(pkg));
  if (!read.ok) throw new Error(`refused: ${JSON.stringify(read.issues)}`);
  const made = packageEntry(read.definition);
  if (!made.ok) throw new Error(`refused: ${JSON.stringify(made.issues)}`);
  return made.entry;
}

const entry = packageWithGmNumber();
const SYSTEM = entry.id;
const app = createTestApp();

type Agent = ReturnType<typeof request.agent>;
type Member = { id: string; agent: Agent };
type Sheet = Record<string, unknown>;

const userIds: string[] = [];
const campaignIds: string[] = [];
let gm: Member;
let player: Member;
let campaignId: string;

async function signedIn(displayName: string): Promise<Member> {
  const user = await createTestUser({ displayName });
  userIds.push(user.id);
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
  return { id: user.id, agent };
}

const storedSheet = async (id: string): Promise<Sheet> =>
  (await prisma.character.findUniqueOrThrow({ where: { id } })).data as Sheet;

/** That a response sent to the player names neither the field nor its value. */
function expectKeptFromPlayer(sent: unknown): void {
  const text = JSON.stringify(sent);
  expect(text).not.toContain(`"${FIELD}"`);
  expect(text).not.toMatch(new RegExp(`[:[,]${DEFAULT}[,}\\]]`));
}

/** What the GM and the player are sent of the character now. */
async function readBoth(id: string) {
  const asGm = await gm.agent.get(`/api/characters/${id}`);
  const asPlayer = await player.agent.get(`/api/characters/${id}`);
  expect([asGm.status, asPlayer.status]).toEqual([200, 200]);
  return { gmSees: (asGm.body.character.data as Sheet)[FIELD], playerSent: asPlayer.body };
}

beforeAll(async () => {
  await prisma.installedGameSystem.create({
    data: {
      id: SYSTEM, builtIn: false, name: entry.definition.name, version: entry.definition.version,
      definition: toJson(entry.definition), checksum: entry.checksum,
    },
  });
  await reloadInstalledSystem(SYSTEM);
  expect(systemEntry(SYSTEM).rules.gmOnlyFields).toEqual(['gm_notes', FIELD]);
  gm = await signedIn('GM');
  player = await signedIn('Character Player');
  const campaign = await createTestCampaign(gm.id, { gameSystem: SYSTEM });
  campaignId = campaign.id;
  campaignIds.push(campaignId);
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gm.id, campaignId, role: 'GM', characterIds: [] },
      { userId: player.id, campaignId, role: 'PLAYER', characterIds: [] },
    ],
  });
});

afterAll(async () => {
  await prisma.character.deleteMany({ where: { gameSystem: SYSTEM } });
  await cleanupCampaigns(campaignIds);
  await prisma.installedGameSystem.deleteMany({ where: { id: SYSTEM } });
  await cleanupUsers(userIds);
  await prisma.$disconnect();
});

describe('a new character of the package', () => {
  it('made by a player from the starting sheet carries the default, which only the GM is sent', async () => {
    const blank = await player.agent.get(`/api/characters/templates/${SYSTEM}/blank`);
    expect(blank.status).toBe(200);
    const res = await player.agent.post('/api/characters').send({ name: 'Ilse Varn', data: blank.body.data, campaignId });
    expect(res.status).toBe(201);
    expectKeptFromPlayer(res.body);
    expect((await storedSheet(res.body.character.id))[FIELD]).toBe(DEFAULT);
    const { gmSees, playerSent } = await readBoth(res.body.character.id);
    expect(gmSees).toBe(DEFAULT);
    expectKeptFromPlayer(playerSent);
  });

  it('made by a player takes the default whatever they send for the field', async () => {
    const res = await player.agent.post('/api/characters').send({ name: 'Ilse Varn', data: { name: 'Ilse Varn', [FIELD]: 99 }, campaignId });
    expect(res.status).toBe(201);
    expect((await storedSheet(res.body.character.id))[FIELD]).toBe(DEFAULT);
  });

  it('made by the GM keeps what they wrote, and the default where they wrote nothing, as from a template', async () => {
    const wrote = await gm.agent.post('/api/characters').send({ name: 'Ilse Varn', data: { name: 'Ilse Varn', [FIELD]: 12 }, campaignId });
    expect(wrote.status).toBe(201);
    expect((await storedSheet(wrote.body.character.id))[FIELD]).toBe(12);
    const nothing = await gm.agent.post('/api/characters').send({ name: 'Ilse Varn', data: { name: 'Ilse Varn' }, campaignId });
    expect(nothing.status).toBe(201);
    expect((await storedSheet(nothing.body.character.id))[FIELD]).toBe(DEFAULT);
  });

  it('made in no campaign and brought into one carries the default for the GM there', async () => {
    const res = await player.agent.post('/api/characters').send({ name: 'Ilse Varn', data: { name: 'Ilse Varn' }, gameSystem: SYSTEM });
    expect(res.status).toBe(201);
    expectKeptFromPlayer(res.body);
    const id = res.body.character.id as string;
    const moved = await player.agent.post(`/api/characters/${id}/assign`).send({ campaignId });
    expect(moved.status).toBe(200);
    expectKeptFromPlayer(moved.body);
    expect((await storedSheet(id))[FIELD]).toBe(DEFAULT);
    const { gmSees, playerSent } = await readBoth(id);
    expect(gmSees).toBe(DEFAULT);
    expectKeptFromPlayer(playerSent);
  });

  it('brought into a campaign by accepting an invitation carries the default in place of the last GM\'s value', async () => {
    const invited = await signedIn('Invited Player');
    const made = await invited.agent.post('/api/characters').send({ name: 'Ilse Varn', data: { name: 'Ilse Varn' }, gameSystem: SYSTEM });
    expect(made.status).toBe(201);
    const id = made.body.character.id as string;
    // What the GM of a campaign it was in before wrote, left in no campaign.
    await prisma.character.update({ where: { id }, data: { data: toJson({ ...(await storedSheet(id)), [FIELD]: 12 }) } });
    const invitation = await prisma.campaignInvitation.create({ data: { campaignId, userId: invited.id } });

    const accepted = await invited.agent.post(`/api/invitations/${invitation.id}/accept`).send({ characterIds: [id] });

    expect(accepted.status).toBe(200);
    expectKeptFromPlayer(accepted.body);
    expect((await storedSheet(id))[FIELD]).toBe(DEFAULT);
    const asGm = await gm.agent.get(`/api/characters/${id}`);
    expect((asGm.body.character.data as Sheet)[FIELD]).toBe(DEFAULT);
    const asOwner = await invited.agent.get(`/api/characters/${id}`);
    expect(asOwner.status).toBe(200);
    expectKeptFromPlayer(asOwner.body);
  });

  it('made as a copy carries the default in place of the GM\'s value', async () => {
    const original = await gm.agent.post('/api/characters').send({ name: 'Ilse Varn', data: { name: 'Ilse Varn', [FIELD]: 12 }, campaignId });
    await prisma.character.update({ where: { id: original.body.character.id }, data: { userId: player.id } });
    const copy = await player.agent.post(`/api/characters/${original.body.character.id}/copy`);
    expect(copy.status).toBe(201);
    expectKeptFromPlayer(copy.body);
    expect((await storedSheet(copy.body.character.id))[FIELD]).toBe(DEFAULT);
  });
});
