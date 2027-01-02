/**
 * An update or a restore of a package with creatures on it: every creature
 * template, token template and token on a map whose stat block is labelled
 * with the package keeps the values the new version takes, and has the rest
 * written into its notes, under the labels of the version it was stored
 * under, in the update's transaction and time. Nothing is refused for what
 * a creature holds, nothing is lost (every value stored before is kept or
 * found in the notes after), the preview counts what moves, a failure part
 * way changes nothing, and a stat block saved from an editor afterwards is
 * taken as it is. A stat block written while the update walks the maps is
 * either refused, a write that holds to the package waiting for the update
 * and finding it changed, or brought by the update, which goes over the
 * tables again for what it has not seen.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomBytes, randomUUID } from 'crypto';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { installPackage, uninstallPackage } from '../../__tests__/helpers/installedPackage';
import { CREATURE_CHANGES, CREATURE_VALUES, creatureField, creatureSection, valuesLost, withCreature } from '../../__tests__/helpers/creaturePackage';
import { bytesOf, exampleCopy } from '../../validators/systemPackage/__fixtures__/refused/cases';
import { readSystemPackage, type SystemPackage } from '../../validators/systemPackage';
import type { JsonValue } from '../../validators/systemPackage/canonical';
import { ADMIN_MFA_POLICY_MESSAGE, resetAdminMfaPolicyCache } from '../../services/adminMfaPolicy';
import { REPLACING_LOCK } from '../../services/installedGameSystems';
import { OUT_OF_ORDER } from '../../services/statBlockWalk';
import { splitCreatureValues, valuesMovedLine } from '../../game-systems/creatureValues';
import * as creatureValues from '../../game-systems/creatureValues';
import * as walkPace from '../../services/walkPace';
import { sessionOf, untilBlockedBy } from '../../__tests__/helpers/lockWaits';
import { toJson } from '../../utils/prisma-json';
import { statBlockFingerprint } from '../../utils/rules/statBlockFingerprint';
import { bytesOnceStored } from '../../utils/bytesHeld';
import { MAX_TOKENS_BYTES, WRITTEN_PAST_TOKENS_LIMIT } from '../../utils/tokensHeld';
import { changesWaiting } from '../../services/changeThatWaits';

jest.setTimeout(120_000);

type Json = { [key: string]: JsonValue };
type Agent = ReturnType<typeof request.agent>;
type StatBlock = Record<string, unknown>;

const app = createTestApp();
const DAY = 24 * 60 * 60 * 1000;
const ROOT = '/api/admin/game-systems';
const NOTES = 'Lurks under the pier.';

const users: string[] = [];
const campaigns: string[] = [];
const systems: string[] = [];
let admin: Agent;
let gm: Agent;
let gmId = '';

const send = (method: 'post' | 'put', url: string, bytes: Buffer): request.Test =>
  admin[method](url).attach('file', bytes, { filename: 'package.json', contentType: 'application/json' });

/** The package file of `id` with the test creature, at `version`, with `change` made to its creature. */
function fileOf(id: string, version: string, change: (creatures: Json, pkg: Json) => void = () => {}): Buffer {
  const pkg = exampleCopy();
  pkg.id = id;
  pkg.version = version;
  withCreature(change)(pkg);
  return bytesOf(pkg);
}

/** That file as the reader accepts it. */
function definitionOf(bytes: Buffer): SystemPackage {
  const read = readSystemPackage(bytes);
  if (!read.ok) throw new Error(`refused: ${JSON.stringify(read.issues)}`);
  return read.definition;
}

const statBlockOf = (gameSystem: string, values: unknown = CREATURE_VALUES()): StatBlock => ({
  gameSystem, ac: 0, speed: '', abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, hpMax: 34, notes: NOTES, values,
});

/** What an update from `from` to `to` writes after a creature's notes, today: a line saying where the values come from, then `lines`. */
const moved = (lines: string, from = '1.0.0', to = '2.0.0'): string => `${valuesMovedLine(from, to, new Date().toISOString())}\n${lines}`;

const tokenOf = (statBlock: StatBlock | null, name = 'Harbour eel') => ({
  id: randomUUID(), name, imageUrl: '', position: { x: 2, y: 2 }, size: { width: 1, height: 1 }, rotation: 0, layer: 'token',
  visible: true, conditions: [], controlledBy: null, characterId: null, type: 'npc', statBlock,
});

/** A package with the test creature, a campaign on it, and a creature, a token template and a placed token of it, beside tokens of no package and of 5E. */
async function scene() {
  const id = `crt-${randomBytes(6).toString('hex')}`;
  systems.push(id);
  await installPackage(id, { change: withCreature() });
  const campaign = await createTestCampaign(gmId, { gameSystem: id, name: 'Quay' });
  campaigns.push(campaign.id);
  await prisma.campaignMembership.create({ data: { userId: gmId, campaignId: campaign.id, role: 'GM', characterIds: [] } });
  const creature = await prisma.creatureTemplate.create({
    data: { name: 'Harbour eel', gameSystem: id, source: 'custom', statBlock: toJson(statBlockOf(id)), campaignId: campaign.id, createdById: gmId },
  });
  const template = await prisma.tokenTemplate.create({ data: { name: 'Harbour eel', type: 'npc', statBlock: toJson(statBlockOf(id)), campaignId: campaign.id, createdById: gmId } });
  const placed = tokenOf(statBlockOf(id));
  const unlabelled = tokenOf({ ...statBlockOf(id), gameSystem: undefined, values: undefined }, 'Crate');
  const fifth = tokenOf({ ...statBlockOf('FIFTH_EDITION'), values: undefined }, 'Wolf');
  const map = await prisma.map.create({
    data: {
      campaignId: campaign.id, name: 'Quay', imageUrl: '', baseLayerUrl: '', width: 20, height: 20, gridSize: 50,
      annotations: [], wallSegments: [], tokens: toJson([placed, unlabelled, fifth]),
    },
  });
  return { id, campaignId: campaign.id, creatureId: creature.id, templateId: template.id, mapId: map.id, tokenId: placed.id };
}

type Scene = Awaited<ReturnType<typeof scene>>;

/** The stat blocks of the scene's creature, token template and token, and its map's tokens, as stored now. */
async function storedOf(at: Scene) {
  const creature = await prisma.creatureTemplate.findUniqueOrThrow({ where: { id: at.creatureId } });
  const template = await prisma.tokenTemplate.findUniqueOrThrow({ where: { id: at.templateId } });
  const map = await prisma.map.findUniqueOrThrow({ where: { id: at.mapId } });
  const tokens = map.tokens as { id: string; statBlock: StatBlock }[];
  return {
    creature: creature.statBlock as StatBlock,
    template: template.statBlock as StatBlock,
    token: tokens.find((token) => token.id === at.tokenId)!.statBlock,
    tokens,
  };
}

/** What a preview or an update answers of creatures when one of each kind has values moved, none cut. */
const ONE_OF_EACH_MOVED = { creatures: { moved: 1, cut: 0 }, tokenTemplates: { moved: 1, cut: 0 }, tokens: { moved: 1, cut: 0 } };
const ONE_OF_EACH_MOVED_TWO_TOKENS = { creatures: { moved: 1, cut: 0 }, tokenTemplates: { moved: 1, cut: 0 }, tokens: { moved: 2, cut: 0 } };
const NONE_MOVED = { creatures: { moved: 0, cut: 0 }, tokenTemplates: { moved: 0, cut: 0 }, tokens: { moved: 0, cut: 0 } };

beforeAll(async () => {
  await prisma.systemLog.updateMany({ where: { message: ADMIN_MFA_POLICY_MESSAGE }, data: { createdAt: new Date(Date.now() - 30 * DAY) } });
  if ((await prisma.systemLog.count({ where: { message: ADMIN_MFA_POLICY_MESSAGE } })) === 0) {
    await prisma.systemLog.create({ data: { level: 'INFO', message: ADMIN_MFA_POLICY_MESSAGE, createdAt: new Date(Date.now() - 30 * DAY) } });
  }
  resetAdminMfaPolicyCache();
  const adminUser = await createTestUser({ role: 'ADMIN', displayName: 'Creature update admin' });
  const gmUser = await createTestUser({ displayName: 'Creature update GM' });
  users.push(adminUser.id, gmUser.id);
  gmId = gmUser.id;
  admin = request.agent(app);
  expect((await admin.post('/api/auth/login').send({ email: adminUser.email, password: TEST_PASSWORD })).status).toBe(200);
  gm = request.agent(app);
  expect((await gm.post('/api/auth/login').send({ email: gmUser.email, password: TEST_PASSWORD })).status).toBe(200);
});

afterEach(() => jest.restoreAllMocks());

afterAll(async () => {
  try {
    await prisma.creatureTemplate.deleteMany({ where: { campaignId: { in: campaigns } } });
    await prisma.tokenTemplate.deleteMany({ where: { campaignId: { in: campaigns } } });
    for (const id of systems) await uninstallPackage(id);
    await cleanupCampaigns(campaigns);
    await prisma.systemLog.deleteMany({ where: { userId: { in: users } } });
    await cleanupUsers(users);
  } finally {
    await prisma.$disconnect();
  }
});

describe('each kind of change to a creature\'s parts, on a creature, a token template and a placed token', () => {
  it.each(CREATURE_CHANGES)('%s: the update goes through, keeps what fits and writes the rest into the notes', async (_name, change, _left, text) => {
    const at = await scene();
    const file = fileOf(at.id, '2.0.0', change);
    const before = await storedOf(at);

    const preview = await send('post', `${ROOT}/preview`, file);
    expect(preview.status).toBe(200);
    expect(preview.body.summary.installed).toMatchObject({
      creatures: 1, tokenTemplates: 1, creatureTokens: 1, creatureValues: ONE_OF_EACH_MOVED, updateRefused: false, refusal: null,
    });
    expect(await storedOf(at)).toEqual(before);

    const res = await send('put', `${ROOT}/${at.id}`, file);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ message: 'Game system updated', creatures: 1, tokenTemplates: 1, creatureTokens: 1, creatureValues: ONE_OF_EACH_MOVED });

    const kept = splitCreatureValues(CREATURE_VALUES(), definitionOf(file), definitionOf(fileOf(at.id, '1.0.0'))).kept;
    const after = await storedOf(at);
    for (const statBlock of [after.creature, after.template, after.token]) {
      expect(statBlock).toEqual({ ...statBlockOf(at.id, kept), notes: `${NOTES}\n\n${moved(text)}` });
      expect(valuesLost(CREATURE_VALUES(), statBlock.values, JSON.stringify(statBlock))).toEqual([]);
    }
    // Tokens of no package and of 5E are left as they were.
    expect(after.tokens.filter((token) => token.id !== at.tokenId)).toEqual(before.tokens.filter((token) => token.id !== at.tokenId));
  });
});

it('a version that changes nothing a creature stores walks no creature, and leaves them as they are', async () => {
  const at = await scene();
  const before = await storedOf(at);
  const res = await send('put', `${ROOT}/${at.id}`, fileOf(at.id, '2.0.0', (creatures) => { creatureField(creatures, 'grit').label = 'Sinew'; }));
  expect(res.status).toBe(200);
  expect(res.body).toMatchObject({ creatures: null, tokenTemplates: null, creatureTokens: null, creatureValues: NONE_MOVED });
  expect(await storedOf(at)).toEqual(before);
});

describe('a map whose tokens hold as much as they may together', () => {
  const NOTE = 'w'.repeat(5000);
  /** A title as long as one may be: a small number written under it takes far more room than it did as a value. */
  const LONG_TITLE = 'What the tide has taught it, and what it has forgotten since '.repeat(3).trim();
  const EELS = 300;
  const knacks = Array.from({ length: 30 }, (_, i) => ({ id: `row-${i}`, knack_name: `Knack ${i}`, value: i }));

  /**
   * The scene with a package of that title, and its map given tokens of the
   * creature, each with a table full, and as many others as fill it up to the
   * limit, and `more` past it.
   */
  async function fullScene(more: number) {
    const at = await scene();
    const titled = fileOf(at.id, '1.1.0', (creatures) => { creatureSection(creatures, 'knacks').title = LONG_TITLE; });
    expect((await send('put', `${ROOT}/${at.id}`, titled)).status).toBe(200);
    const eels = Array.from({ length: EELS }, (_, i) => tokenOf(statBlockOf(at.id, { knacks }), `Eel ${i}`));
    const crates = Array.from({ length: 420 }, (_, i) => ({ ...tokenOf(null, `Crate ${i}`), notes: NOTE }));
    const bytesWith = (many: number) => bytesOnceStored([...eels, ...crates.slice(0, many)]);
    const each = bytesWith(20) - bytesWith(19);
    const tokens = [...eels, ...crates.slice(0, Math.floor((MAX_TOKENS_BYTES + more - bytesWith(0)) / each))];
    await prisma.map.update({ where: { id: at.mapId }, data: { tokens: toJson(tokens) } });
    return { ...at, tokens };
  }
  /** A version whose creature has no place for the table. */
  const without = (id: string) => fileOf(id, '2.0.0', (creatures) => {
    creatures.sections = (creatures.sections as Json[]).filter((section) => section.id !== 'knacks');
  });
  const tokensStored = async (mapId: string) =>
    (await prisma.map.findUniqueOrThrow({ where: { id: mapId } })).tokens as { id: string; name: string; notes?: string; statBlock: StatBlock | null }[];
  const eelsOf = (tokens: { name: string; statBlock: StatBlock | null }[]) => tokens.filter(({ name }) => name.startsWith('Eel')).map(({ statBlock }) => statBlock!);

  it.each([
    ['an update', async (id: string) => {
      const preview = await send('post', `${ROOT}/preview`, without(id));
      const res = await send('put', `${ROOT}/${id}`, without(id));
      return [preview.body.summary.installed.creatureValues.tokens, { status: res.status, ...res.body.creatureValues.tokens }];
    }],
    ['a removal', async (id: string) => {
      const preview = await admin.get(`${ROOT}/${id}/removal`);
      const res = await admin.delete(`${ROOT}/${id}`).send({ confirmId: id });
      return [{ cut: preview.body.counts.creatureValuesCut }, { status: res.status, cut: res.body.counts.creatureValuesCut }];
    }],
  ])('%s goes a little past it with what it writes into the notes, for the first creatures in its list, and says before how many it leaves without', async (_name, change) => {
    const at = await fullScene(0);
    const [said, done] = await change(at.id);

    expect(done.status).toBe(200);
    const after = await tokensStored(at.mapId);
    expect(bytesOnceStored(after)).toBeLessThanOrEqual(MAX_TOKENS_BYTES + WRITTEN_PAST_TOKENS_LIMIT);
    const written = eelsOf(after).map((statBlock) => JSON.stringify(statBlock).includes(LONG_TITLE));
    const many = written.filter(Boolean).length;
    expect(many).toBeGreaterThan(0);
    expect(many).toBeLessThan(EELS);
    expect(written).toEqual(Array.from({ length: EELS }, (_, i) => i < many));
    // Every one is a stat block of the version, or of no system: none keeps the values.
    expect(eelsOf(after).every((statBlock) => !('values' in statBlock) && String(statBlock.notes).startsWith(NOTES))).toBe(true);
    expect([said.cut, done.cut]).toEqual([EELS - many, EELS - many]);
    expect(after.filter(({ name }) => name.startsWith('Crate'))).toEqual(at.tokens.filter(({ name }) => name.startsWith('Crate')));
  });

  it('goes as little past what a map that held more already did', async () => {
    const at = await fullScene(1_200_000);
    const before = bytesOnceStored(await tokensStored(at.mapId));
    expect(before).toBeGreaterThan(MAX_TOKENS_BYTES + WRITTEN_PAST_TOKENS_LIMIT);

    const res = await send('put', `${ROOT}/${at.id}`, without(at.id));

    expect(res.status).toBe(200);
    const after = await tokensStored(at.mapId);
    expect(bytesOnceStored(after)).toBeLessThanOrEqual(before + WRITTEN_PAST_TOKENS_LIMIT);
    expect(after).toHaveLength(at.tokens.length);
    expect(res.body.creatureValues.tokens.cut).toBeGreaterThan(0);
    expect(res.body.creatureValues.tokens.cut).toBeLessThan(EELS);
  });
});

it('is atomic: a failure part way through the creatures changes nothing, the sheets and the package included', async () => {
  const at = await scene();
  const character = await prisma.character.create({ data: { userId: gmId, name: 'Maren', gameSystem: at.id, data: toJson({ name: 'Maren', motto: 'Read the water first' }) } });
  const before = await storedOf(at);
  const row = await prisma.installedGameSystem.findUniqueOrThrow({ where: { id: at.id } });
  const real = creatureValues.creatureForVersion;
  let calls = 0;
  jest.spyOn(creatureValues, 'creatureForVersion').mockImplementation((...args) => {
    calls += 1;
    // The creature and the token template are brought, then the token fails.
    if (calls === 3) throw new Error('A failure part way through the creatures');
    return real(...args);
  });
  const file = fileOf(at.id, '2.0.0', (creatures, pkg) => {
    creatureField(creatures, 'nerve').max = 200;
    const identity = ((pkg.sheet as Json).sections as Json[])[0].fields as Json[];
    identity.splice(identity.findIndex((field) => field.id === 'motto'), 1);
  });
  const res = await send('put', `${ROOT}/${at.id}`, file);
  expect(res.status).toBe(500);
  expect(calls).toBe(3);
  expect(await storedOf(at)).toEqual(before);
  expect((await prisma.character.findUniqueOrThrow({ where: { id: character.id } })).data).toEqual({ name: 'Maren', motto: 'Read the water first' });
  expect(await prisma.installedGameSystem.findUniqueOrThrow({ where: { id: at.id } })).toEqual(row);
  expect((await gm.get(`/api/game-systems/${at.id}/definition`)).body.definition).toMatchObject({ version: '1.0.0' });
});

it('is undone whole where a creature would keep values the new version does not take as they are', async () => {
  const at = await scene();
  const before = await storedOf(at);
  const row = await prisma.installedGameSystem.findUniqueOrThrow({ where: { id: at.id } });
  const real = creatureValues.creatureForVersion;
  let calls = 0;
  jest.spyOn(creatureValues, 'creatureForVersion').mockImplementation((...args) => {
    calls += 1;
    // The creature and the token template are brought; the token's would not be taken.
    return calls === 3 ? { kind: 'failed' } : real(...args);
  });
  const res = await send('put', `${ROOT}/${at.id}`, fileOf(at.id, '2.0.0', (creatures) => { creatureField(creatures, 'nerve').max = 200; }));
  expect(res.status).toBe(500);
  expect(calls).toBe(3);
  expect(await storedOf(at)).toEqual(before);
  expect(await prisma.installedGameSystem.findUniqueOrThrow({ where: { id: at.id } })).toEqual(row);
});

it('walks the creatures on the update\'s own deadline: one past it ends as a change that took too long, nothing changed', async () => {
  const at = await scene();
  const before = await storedOf(at);
  // No sheet is on the package, so the creatures are the first rows the walk paces.
  jest.spyOn(walkPace, 'walkDeadline').mockImplementation(() => Date.now() - 1);
  const res = await send('put', `${ROOT}/${at.id}`, fileOf(at.id, '2.0.0', (creatures) => { creatureField(creatures, 'nerve').max = 200; }));
  expect(res.status).toBe(409);
  expect(res.body.message).toBe('Bringing the characters, character templates and creatures on this game system to this version took longer than the server allows. Nothing was changed.');
  expect(await storedOf(at)).toEqual(before);
  expect((await prisma.installedGameSystem.findUniqueOrThrow({ where: { id: at.id } })).version).toBe('1.0.0');
});

it('waits only so long for a map whose tokens another write holds, then says to try again, nothing changed', async () => {
  const at = await scene();
  const before = await storedOf(at);
  expect(REPLACING_LOCK.waitMs).toBe(5_000);
  jest.replaceProperty(REPLACING_LOCK, 'waitMs', 500);
  let taken: () => void = () => {};
  const isTaken = new Promise<void>((resolve) => { taken = resolve; });
  let letGo: () => void = () => {};
  const isAnswered = new Promise<void>((resolve) => { letGo = resolve; });
  const released = prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${at.mapId}))`;
    taken();
    // For as long as the answer takes: it comes of the wait running out.
    await isAnswered;
  }, { timeout: 60_000 });
  await isTaken;
  const started = Date.now();
  const res = await send('put', `${ROOT}/${at.id}`, fileOf(at.id, '2.0.0', (creatures) => { creatureField(creatures, 'nerve').max = 200; })).then((answer) => answer).finally(letGo);
  const took = Date.now() - started;
  await released;
  expect({ status: res.status, body: res.body }).toEqual({
    status: 409,
    body: { error: 'Conflict', message: 'Something on this game system is being saved right now. Nothing was changed. Try again in a moment.' },
  });
  expect(took).toBeGreaterThanOrEqual(500);
  expect(took).toBeLessThan(5_500);
  expect(await storedOf(at)).toEqual(before);
});

it('ends as one something being saved holds back where a write holding a map waits for the package, nothing changed', async () => {
  const at = await scene();
  const before = await storedOf(at);
  let mapTaken: (session: number) => void = () => {};
  const isTaken = new Promise<number>((resolve) => { mapTaken = resolve; });
  let goOn: () => void = () => {};
  const toGoOn = new Promise<void>((resolve) => { goOn = resolve; });
  // A write that takes the map first, then the package's row: the order no write of this server takes, which the database ends as a deadlock.
  const other = prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${at.mapId}))`;
    mapTaken(await sessionOf(tx));
    await toGoOn;
    await tx.$queryRaw`SELECT "id" FROM "InstalledGameSystem" WHERE "id" = ${at.id} FOR SHARE`;
  }, { timeout: 30_000 }).then(() => 'done', () => 'ended');
  const holder = await isTaken;
  const update = send('put', `${ROOT}/${at.id}`, fileOf(at.id, '2.0.0', (creatures) => { creatureField(creatures, 'nerve').max = 200; })).then((res) => res);
  await untilBlockedBy(prisma, holder, 'The update');
  goOn();
  const [res] = await Promise.all([update, other]);
  expect({ status: res.status, body: res.body }).toEqual({
    status: 409,
    body: { error: 'Conflict', message: 'Something on this game system is being saved right now. Nothing was changed. Try again in a moment.' },
  });
  expect(await storedOf(at)).toEqual(before);
  expect((await prisma.installedGameSystem.findUniqueOrThrow({ where: { id: at.id } })).version).toBe('1.0.0');
});

it('an update then a restore: the fields come back empty, and what the update wrote into the notes stays there', async () => {
  const at = await scene();
  const narrowed = fileOf(at.id, '2.0.0', (creatures) => {
    creatureField(creatures, 'nerve').max = 200;
    const makings = creatureSection(creatures, 'makings');
    makings.fields = (makings.fields as Json[]).filter((field) => field.id !== 'habitat');
  });
  expect((await send('put', `${ROOT}/${at.id}`, narrowed)).status).toBe(200);
  const updated = await storedOf(at);
  expect(updated.creature.notes).toBe(`${NOTES}\n\n${moved('Nerve: 283\nHabitat: Under the pier')}`);

  const preview = await admin.get(`${ROOT}/${at.id}/restore`);
  expect(preview.status).toBe(200);
  // Giving parts back and widening bounds changes nothing a creature stores: the creatures are not walked.
  expect(preview.body.summary.installed).toMatchObject({ creatureValues: NONE_MOVED, creatures: null, tokenTemplates: null, creatureTokens: null });
  const restored = await admin.post(`${ROOT}/${at.id}/restore`);
  expect(restored.status).toBe(200);
  expect(restored.body).toMatchObject({ message: 'Game system restored', creatureValues: NONE_MOVED });
  const after = await storedOf(at);
  for (const statBlock of [after.creature, after.template, after.token]) {
    expect(statBlock).toEqual(updated.creature);
    expect(statBlock.values).not.toHaveProperty('nerve');
    expect(statBlock.values).not.toHaveProperty('habitat');
  }
  // The restored version has the fields again: a GM may copy the values back from the notes.
  expect((await gm.get(`/api/game-systems/${at.id}/definition`)).body.definition).toMatchObject({ version: '1.0.0' });
});

describe('a stat block saved from an editor after the update', () => {
  const narrowed = (id: string) => fileOf(id, '2.0.0', (creatures) => {
    creatureField(creatures, 'nerve').max = 200;
    const makings = creatureSection(creatures, 'makings');
    makings.fields = (makings.fields as Json[]).filter((field) => field.id !== 'habitat');
  });
  const edited = (statBlock: StatBlock): StatBlock => ({ ...statBlock, values: { ...(statBlock.values as Record<string, unknown>), grit: 62 } });
  const expected = (statBlock: StatBlock): StatBlock => ({ ...edited(statBlock) });

  it('drawn from a copy from before the update, by a page that holds the new definition already, is refused with 409 on each, nothing written', async () => {
    const at = await scene();
    const before = await storedOf(at);
    // Only a field taken away: the copy from before passes every bound, and its habitat would be dropped with no word.
    const file = fileOf(at.id, '2.0.0', (creatures) => {
      const makings = creatureSection(creatures, 'makings');
      makings.fields = (makings.fields as Json[]).filter((field) => field.id !== 'habitat');
    });
    expect((await send('put', `${ROOT}/${at.id}`, file)).status).toBe(200);
    const after = await storedOf(at);
    const listed = (await gm.get('/api/game-systems')).body.systems as { id: string; checksum: string }[];
    const systemChecksum = listed.find((system) => system.id === at.id)?.checksum;
    expect(systemChecksum).toMatch(/^[0-9a-f]{64}$/);

    const saves = [
      gm.put(`/api/campaigns/${at.campaignId}/maps/${at.mapId}/tokens/${at.tokenId}`).send({ statBlock: edited(before.token), systemChecksum, drawnFrom: statBlockFingerprint(before.token) }),
      gm.put(`/api/campaigns/${at.campaignId}/token-templates/${at.templateId}`).send({ statBlock: edited(before.template), systemChecksum, drawnFrom: statBlockFingerprint(before.template) }),
      gm.put(`/api/campaigns/${at.campaignId}/creatures/${at.creatureId}`).send({ statBlock: edited(before.creature), systemChecksum, drawnFrom: statBlockFingerprint(before.creature) }),
    ];
    for (const save of saves) {
      const res = await save;
      expect({ status: res.status, code: res.body.code }).toEqual({ status: 409, code: 'GAME_SYSTEM_CHANGED' });
    }
    expect(await storedOf(at)).toEqual(after);

    // Drawn from the stat blocks as the update left them, the same edit is taken.
    const fresh = [
      gm.put(`/api/campaigns/${at.campaignId}/maps/${at.mapId}/tokens/${at.tokenId}`).send({ statBlock: edited(after.token), systemChecksum, drawnFrom: statBlockFingerprint(after.token) }),
      gm.put(`/api/campaigns/${at.campaignId}/token-templates/${at.templateId}`).send({ statBlock: edited(after.template), systemChecksum, drawnFrom: statBlockFingerprint(after.template) }),
      gm.put(`/api/campaigns/${at.campaignId}/creatures/${at.creatureId}`).send({ statBlock: edited(after.creature), systemChecksum, drawnFrom: statBlockFingerprint(after.creature) }),
    ];
    for (const save of fresh) expect((await save).status).toBe(200);
    expect((await storedOf(at)).creature).toEqual(expected(after.creature));
  });

  it('is taken as it is from Edit Token, the token template\'s editor and the Creature Library, the moved values neither refused nor brought back', async () => {
    const at = await scene();
    expect((await send('put', `${ROOT}/${at.id}`, narrowed(at.id))).status).toBe(200);
    const after = await storedOf(at);

    // What each editor reads after the table reloads, changed in one field and saved.
    const map = await gm.get(`/api/campaigns/${at.campaignId}/maps/${at.mapId}`);
    expect(map.status).toBe(200);
    const shown = (map.body.map.tokens as { id: string; statBlock: StatBlock }[]).find((token) => token.id === at.tokenId)!.statBlock;
    const token = await gm.put(`/api/campaigns/${at.campaignId}/maps/${at.mapId}/tokens/${at.tokenId}`).send({ statBlock: edited(shown) });
    expect(token.status).toBe(200);

    const template = await gm.put(`/api/campaigns/${at.campaignId}/token-templates/${at.templateId}`).send({ statBlock: edited(after.template) });
    expect(template.status).toBe(200);

    const creature = await gm.put(`/api/campaigns/${at.campaignId}/creatures/${at.creatureId}`).send({ statBlock: edited(after.creature) });
    expect(creature.status).toBe(200);

    const saved = await storedOf(at);
    expect(saved.token).toEqual(expected(after.token));
    expect(saved.template).toEqual(expected(after.template));
    expect(saved.creature).toEqual(expected(after.creature));
    for (const statBlock of [saved.creature, saved.template, saved.token]) {
      expect(statBlock.values).not.toHaveProperty('nerve');
      expect(statBlock.values).not.toHaveProperty('habitat');
      expect(statBlock.notes).toBe(`${NOTES}\n\n${moved('Nerve: 283\nHabitat: Under the pier')}`);
    }
  });
});

describe('an installed package the server cannot read, updated with creatures on it', () => {
  it('keeps each value the new version takes and writes the rest into the notes by its stored key', async () => {
    const at = await scene();
    const row = await prisma.installedGameSystem.findUniqueOrThrow({ where: { id: at.id } });
    await prisma.installedGameSystem.update({ where: { id: at.id }, data: { definition: toJson({ ...(row.definition as Json), cozyVttPackage: 99 }) } });
    const file = fileOf(at.id, '2.0.0', (creatures) => {
      creatureField(creatures, 'nerve').max = 200;
      const makings = creatureSection(creatures, 'makings');
      makings.fields = (makings.fields as Json[]).filter((field) => field.id !== 'habitat');
    });
    const preview = await send('post', `${ROOT}/preview`, file);
    expect(preview.body.summary.installed).toMatchObject({ changes: null, creatureValues: ONE_OF_EACH_MOVED, updateRefused: false });

    const res = await send('put', `${ROOT}/${at.id}`, file);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ changes: null, creatureValues: ONE_OF_EACH_MOVED });
    const { nerve: _nerve, habitat: _habitat, ...kept } = CREATURE_VALUES();
    const after = await storedOf(at);
    for (const statBlock of [after.creature, after.template, after.token]) {
      expect(statBlock).toEqual({ ...statBlockOf(at.id, kept), notes: `${NOTES}\n\n${moved('nerve: 283\nhabitat: Under the pier')}` });
      expect(valuesLost(CREATURE_VALUES(), statBlock.values, JSON.stringify(statBlock))).toEqual([]);
    }
  });
});

describe('a stat block written while the update walks the maps', () => {
  const narrowed = (id: string) => fileOf(id, '2.0.0', (creatures) => { creatureField(creatures, 'nerve').max = 200; });

  /** A package with the test creature, a campaign on it, a map holding a token of it, and a second map with none. */
  async function twoMaps() {
    const id = `crt-${randomBytes(6).toString('hex')}`;
    systems.push(id);
    await installPackage(id, { change: withCreature() });
    const campaign = await createTestCampaign(gmId, { gameSystem: id, name: 'Quay' });
    campaigns.push(campaign.id);
    await prisma.campaignMembership.create({ data: { userId: gmId, campaignId: campaign.id, role: 'GM', characterIds: [] } });
    const mapOf = async (tokens: unknown[]) => (await prisma.map.create({
      data: { campaignId: campaign.id, name: 'Quay', imageUrl: '', baseLayerUrl: '', width: 20, height: 20, gridSize: 50, annotations: [], wallSegments: [], tokens: toJson(tokens) },
    })).id;
    const first = await mapOf([tokenOf(statBlockOf(id))]);
    const second = await mapOf([]);
    return { id, campaignId: campaign.id, first, second };
  }

  /**
   * Holds the update's walk at the first row or map it paces (with no sheet,
   * creature or token template on the package, its first map) until the
   * answer's `release` is called; `reached` settles once it is held there.
   */
  function holdTheWalk() {
    let release: () => void = () => {};
    const released = new Promise<void>((resolve) => { release = resolve; });
    let reachedIt: () => void = () => {};
    const reached = new Promise<void>((resolve) => { reachedIt = resolve; });
    let held = false;
    const real = walkPace.paceUntil;
    jest.spyOn(walkPace, 'paceUntil').mockImplementation((deadline) => {
      const pace = real(deadline);
      return {
        async row() {
          if (!held) {
            held = true;
            reachedIt();
            await released;
          }
          return pace.row();
        },
      };
    });
    return { reached, release };
  }

  /** Settles once a write in this process has met the update holding the package's row, and waits for it to let go. */
  async function waitingForPackageRow(): Promise<void> {
    for (let tries = 0; tries < 200; tries += 1) {
      if (changesWaiting() > 0) return;
      await new Promise((resolve) => { setTimeout(resolve, 25); });
    }
    throw new Error('No write waited for the package row');
  }

  it('a token put on a map the walk has not reached, from Edit Token\'s route, waits for the update and is refused with 409, nothing written', async () => {
    const at = await twoMaps();
    const walk = holdTheWalk();
    const update = send('put', `${ROOT}/${at.id}`, narrowed(at.id)).then((res) => res);
    await walk.reached;
    const posted = gm.post(`/api/campaigns/${at.campaignId}/maps/${at.second}/tokens`)
      .send({ name: 'Late eel', imageUrl: '', position: { x: 3, y: 3 }, type: 'npc', statBlock: statBlockOf(at.id) }).then((res) => res);
    await waitingForPackageRow();
    walk.release();

    const [updated, token] = await Promise.all([update, posted]);
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({ creatureTokens: 1, creatureValues: { tokens: { moved: 1, cut: 0 } } });
    expect({ status: token.status, code: token.body.code }).toEqual({ status: 409, code: 'GAME_SYSTEM_CHANGED' });
    expect((await prisma.map.findUniqueOrThrow({ where: { id: at.second } })).tokens).toEqual([]);
  });

  it('a map it finds on going over the tables again, below one it holds, is never waited for: a two-map move holding it goes on, and the update answers busy', async () => {
    expect(OUT_OF_ORDER.tryMs).toBe(5_000);
    jest.replaceProperty(OUT_OF_ORDER, 'tryMs', 500);
    const at = await twoMaps();
    // The map the walk holds first is the one with the later id; the other comes to hold a token of the package meanwhile.
    const [low, high] = [at.first, at.second].sort();
    await prisma.map.update({ where: { id: at.first }, data: { tokens: toJson([]) } });
    await prisma.map.update({ where: { id: high }, data: { tokens: toJson([tokenOf(statBlockOf(at.id))]) } });
    const heldByOthers = async (mapId: string): Promise<boolean> => {
      const [{ held }] = await prisma.$queryRaw<{ held: bigint }[]>`
        SELECT count(*) AS held FROM pg_locks
        WHERE locktype = 'advisory' AND granted AND objid::text::bigint = (hashtext(${mapId})::bigint & 4294967295)`;
      return held > 0n;
    };
    // The walk paced at its first map, where nothing is locked yet; and at the first pace once it holds the later map.
    let firstPace: () => void = () => {};
    const atFirst = new Promise<void>((resolve) => { firstPace = resolve; });
    let goOn: () => void = () => {};
    const toGoOn = new Promise<void>((resolve) => { goOn = resolve; });
    let holdingHigh: () => void = () => {};
    const atHigh = new Promise<void>((resolve) => { holdingHigh = resolve; });
    let goOnAgain: () => void = () => {};
    const toGoOnAgain = new Promise<void>((resolve) => { goOnAgain = resolve; });
    let paced = 0;
    let stoppedAtHigh = false;
    const real = walkPace.paceUntil;
    jest.spyOn(walkPace, 'paceUntil').mockImplementation((deadline) => {
      const pace = real(deadline);
      return {
        async row() {
          paced += 1;
          if (paced === 1) {
            firstPace();
            await toGoOn;
          } else if (!stoppedAtHigh && await heldByOthers(high)) {
            stoppedAtHigh = true;
            holdingHigh();
            await toGoOnAgain;
          }
          return pace.row();
        },
      };
    });
    const update = send('put', `${ROOT}/${at.id}`, narrowed(at.id)).then((res) => res);
    await atFirst;
    // A token of the package put on the earlier map by a write that holds nothing.
    await prisma.map.update({ where: { id: low }, data: { tokens: toJson([tokenOf(statBlockOf(at.id), 'Late eel')]) } });
    goOn();
    await atHigh;
    // A move between the two maps, as tokens/move locks them: the earlier first, then the later, which the walk holds.
    let moveHasLow: () => void = () => {};
    const hasLow = new Promise<void>((resolve) => { moveHasLow = resolve; });
    const move = prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${low}))`;
      moveHasLow();
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${high}))`;
    }, { timeout: 30_000 }).then(() => 'moved', (error: unknown) => `ended: ${String(error)}`);
    await hasLow;
    await new Promise((resolve) => { setTimeout(resolve, 200); });
    goOnAgain();
    const [updated, moved] = await Promise.all([update, move]);
    expect(moved).toBe('moved');
    expect({ status: updated.status, body: updated.body }).toEqual({
      status: 409,
      body: { error: 'Conflict', message: 'Something on this game system is being saved right now. Nothing was changed. Try again in a moment.' },
    });
    expect((await prisma.installedGameSystem.findUniqueOrThrow({ where: { id: at.id } })).version).toBe('1.0.0');
  });

  it('a creature, a token template and a token written meanwhile by a write that holds nothing are brought by the update', async () => {
    const at = await twoMaps();
    const walk = holdTheWalk();
    const update = send('put', `${ROOT}/${at.id}`, narrowed(at.id)).then((res) => res);
    await walk.reached;
    // As another process writing straight to the database would: no lock of the package's row, none of the map's.
    // (A creature whose row names the package waits for the update by the row's key; this one's stat block alone names it.)
    const late = tokenOf(statBlockOf(at.id), 'Late eel');
    await prisma.map.update({ where: { id: at.second }, data: { tokens: toJson([late]) } });
    const creature = await prisma.creatureTemplate.create({
      data: { name: 'Late eel', gameSystem: null, source: 'custom', statBlock: toJson(statBlockOf(at.id)), campaignId: at.campaignId, createdById: gmId },
    });
    const template = await prisma.tokenTemplate.create({ data: { name: 'Late eel', type: 'npc', statBlock: toJson(statBlockOf(at.id)), campaignId: at.campaignId, createdById: gmId } });
    walk.release();

    const updated = await update;
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({ creatures: 1, tokenTemplates: 1, creatureTokens: 2, creatureValues: ONE_OF_EACH_MOVED_TWO_TOKENS });
    const { nerve: _nerve, ...kept } = CREATURE_VALUES();
    const brought = { ...statBlockOf(at.id, kept), notes: `${NOTES}\n\n${moved('Nerve: 283')}` };
    const second = await prisma.map.findUniqueOrThrow({ where: { id: at.second } });
    expect((second.tokens as { statBlock: StatBlock }[])[0].statBlock).toEqual(brought);
    expect((await prisma.creatureTemplate.findUniqueOrThrow({ where: { id: creature.id } })).statBlock).toEqual(brought);
    expect((await prisma.tokenTemplate.findUniqueOrThrow({ where: { id: template.id } })).statBlock).toEqual(brought);
  });
});
