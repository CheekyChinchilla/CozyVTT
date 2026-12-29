/**
 * A change of a campaign's members, the deletion of one and the import of one
 * wait for whoever holds the rows they write, as every change here does. Whoever
 * signed out meanwhile, or whose API key was taken away, has nothing changed
 * for them (demotedWhileWaiting, gmWritesWhileWaiting and assetsJudgedAgain
 * have the other changes, each beside what else is asked of it).
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import type { Prisma } from '@prisma/client';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns } from '../../__tests__/helpers/db';
import { askedWhileHeld } from '../../__tests__/helpers/lockWaits';
import { NOT_SIGNED_IN, signedIn } from '../../__tests__/helpers/signedIn';
import { zipBuffer } from '../../__tests__/helpers/zipFixtures';
import { issueApiKey } from '../../services/apiKeys';
import { importTempDirectory } from '../../services/campaignImporter';
import { SIGN_IN_ASKED } from '../../services/signedIn';
import { getSystemSettings } from '../../services/systemSettings';
import * as archiveDirectory from '../../utils/archive';
import { getFilePath } from '../../utils/fileUtils';

jest.setTimeout(30_000);

const app = createTestApp();
type Agent = ReturnType<typeof request.agent>;
type Person = { id: string; email: string };
let [gm, player, watcher]: Person[] = [];
let campaignId: string;
let apiKeysEnabled: boolean;

beforeAll(async () => {
  [gm, player, watcher] = [await createTestUser({ displayName: 'Keeper' }), await createTestUser({ displayName: 'Player' }), await createTestUser({ displayName: 'Watcher' })];
  apiKeysEnabled = (await getSystemSettings()).apiKeysEnabled;
  await prisma.systemSettings.updateMany({ data: { apiKeysEnabled: true } });
  await prisma.user.update({ where: { id: gm.id }, data: { apiKeysEnabled: true } });
});

beforeEach(async () => {
  jest.replaceProperty(SIGN_IN_ASKED, 'againAfterMs', 0);
  campaignId = (await createTestCampaign(gm.id, { name: 'Signed out' })).id;
  await prisma.campaignMembership.createMany({
    data: [{ userId: gm.id, campaignId, role: 'GM', characterIds: [] }, { userId: player.id, campaignId, role: 'PLAYER', characterIds: [] }, { userId: watcher.id, campaignId, role: 'SPECTATOR', characterIds: [] }],
  });
  await prisma.character.create({ data: { name: 'Wren', userId: player.id, campaignId, gameSystem: 'FIFTH_EDITION', data: {} } });
});

afterEach(async () => {
  jest.restoreAllMocks();
  await prisma.apiKey.deleteMany({ where: { userId: gm.id } });
  await prisma.asset.deleteMany({ where: { uploadedById: gm.id } });
  await prisma.character.deleteMany({ where: { userId: player.id } });
  await cleanupCampaigns((await prisma.campaign.findMany({ where: { ownerId: gm.id }, select: { id: true } })).map(({ id }) => id));
});

afterAll(async () => {
  await prisma.systemSettings.updateMany({ data: { apiKeysEnabled } });
  await cleanupUsers([gm.id, player.id, watcher.id]);
  await prisma.$disconnect();
});

/** What the requests here could change. */
const stored = async () => ({
  campaigns: await prisma.campaign.findMany({ where: { ownerId: gm.id }, select: { id: true, name: true }, orderBy: { id: 'asc' } }),
  members: await prisma.campaignMembership.findMany({ where: { campaignId }, select: { userId: true, role: true }, orderBy: { userId: 'asc' } }),
  characters: await prisma.character.findMany({ where: { userId: player.id }, select: { name: true, campaignId: true } }),
  assets: await prisma.asset.findMany({ where: { uploadedById: gm.id }, select: { id: true, scope: true, campaignId: true } }),
});

type Lock = (tx: Prisma.TransactionClient) => Promise<unknown>;
const seatOf = (who: () => Person): Lock => (tx) => tx.$queryRaw`SELECT id FROM "CampaignMembership" WHERE "campaignId" = ${campaignId} AND "userId" = ${who().id} FOR UPDATE`;
const campaign: Lock = (tx) => tx.$queryRaw`SELECT id FROM "Campaign" WHERE id = ${campaignId} FOR UPDATE`;
/** A new campaign names its owner, so it waits for whoever holds them. */
const owner: Lock = (tx) => tx.$queryRaw`SELECT id FROM "User" WHERE id = ${gm.id} FOR UPDATE`;
const at = (rest = '') => `/api/campaigns/${campaignId}${rest}`;

const archive = () => zipBuffer({
  'manifest.json': JSON.stringify({
    formatVersion: 1, exportedAt: '2026-10-06T00:00:00.000Z', exportedFrom: 'CozyVTT test', campaignName: 'Brought in', gameSystem: 'FIFTH_EDITION',
    mapCount: 0, tokenCount: 0, creatureCount: 0, tokenTemplateCount: 0, assetCount: 0, includesAudio: false, totalSizeBytes: 0,
  }),
  'campaign.json': JSON.stringify({ name: 'Brought in', gameSystem: 'FIFTH_EDITION' }),
});

const CHANGES: [what: string, by: () => Person, lock: Lock, asked: (agent: Agent) => PromiseLike<request.Response>][] = [
  ['taking a member out', () => gm, seatOf(() => player), (agent) => agent.delete(at(`/members/${player.id}`))],
  ['leaving', () => player, seatOf(() => player), (agent) => agent.post(at('/leave')).send({})],
  ['changing a member’s role', () => gm, seatOf(() => watcher), (agent) => agent.put(at(`/members/${watcher.id}/role`)).send({ role: 'PLAYER' })],
  ['handing the GM seat over', () => gm, seatOf(() => player), (agent) => agent.put(at('/gm')).send({ userId: player.id })],
  ['deleting the campaign', () => gm, campaign, (agent) => agent.delete(at()).send({})],
  ['importing a campaign', () => gm, owner, async (agent) => agent.post('/api/campaigns/import').attach('file', await archive(), 'brought-in.cozyvtt')],
];

it.each(CHANGES)('%s is not done for one who signed out while it waited', async (_what, by, lock, asked) => {
  const { agent, signOut } = await signedIn(app, by().email);
  const before = await stored();
  const { status, body } = await askedWhileHeld(prisma, { lock, ask: () => asked(agent), meanwhile: signOut });
  expect({ status, body: body as unknown }).toEqual(NOT_SIGNED_IN);
  expect(await stored()).toEqual(before);
});

it.each(CHANGES)('%s is done for one who is signed in still', async (what, by, lock, asked) => {
  const { agent } = await signedIn(app, by().email);
  const before = await stored();
  const { status } = await askedWhileHeld(prisma, { lock, ask: () => asked(agent), meanwhile: async () => undefined });
  expect({ what, status }).toEqual({ what, status: [200, 201].includes(status) ? status : 'done' });
  expect(await stored()).not.toEqual(before);
});

it('reads no archive of one who signed out as it was on its way', async () => {
  const { agent, signOut } = await signedIn(app, gm.email);
  const [opened, before] = [jest.spyOn(archiveDirectory, 'openArchiveFile'), await stored()];
  const arriving = () => (fs.existsSync(importTempDirectory()) ? fs.readdirSync(importTempDirectory()) : []);
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'brought-in-'));
  const file = path.join(folder, 'brought-in.cozyvtt');
  fs.writeFileSync(file, await archive());
  // The rest of it is sent once the server has begun to store it and its sender has signed out.
  let [reads, isOut]: [number, Promise<void> | null] = [0, null];
  const out = async () => {
    while (arriving().length === 0) await new Promise((resolve) => { setTimeout(resolve, 10); });
    await signOut();
  };
  const read = (fd: number, into: Buffer, offset: number, length: number, from: number | null, done: (error: Error | null, bytes: number, buffer: Buffer) => void) => {
    const go = () => { fs.read(fd, into, offset, length, from, done); };
    if (reads++ === 0) return go();
    isOut ??= out();
    isOut.then(go, (error: Error) => done(error, 0, into));
  };
  try {
    const sent = fs.createReadStream(file, { highWaterMark: 40, fs: { open: fs.open, close: fs.close, read } });
    const { status, body } = await agent.post('/api/campaigns/import').attach('file', sent, 'brought-in.cozyvtt').timeout(12_000);
    expect({ status, body: body as unknown }).toEqual(NOT_SIGNED_IN);
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
  expect(opened).not.toHaveBeenCalled();
  expect(await stored()).toEqual(before);
  expect(arriving()).toEqual([]);
});

describe('with an API key', () => {
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const pictures = () => {
    const folder = getFilePath('MAP', 'CAMPAIGN', campaignId);
    return fs.existsSync(folder) ? fs.readdirSync(path.resolve(folder)) : [];
  };
  let key: string;
  let keyId: string;
  let creatureId: string;

  beforeEach(async () => {
    const issued = issueApiKey();
    key = issued.key;
    keyId = (await prisma.apiKey.create({
      data: { userId: gm.id, name: 'Scenery', keyHash: issued.keyHash, prefix: issued.prefix, permissions: { creatures: 'write', assets: 'write', campaigns: 'write' }, lastUsedAt: new Date() },
    })).id;
    creatureId = (await prisma.creatureTemplate.create({ data: { name: 'Marsh hound', source: 'custom', campaignId, createdById: gm.id, statBlock: {}, size: { width: 1, height: 1 } } })).id;
  });

  const creature: Lock = (tx) => tx.$queryRaw`SELECT id FROM "CreatureTemplate" WHERE id = ${creatureId} FOR UPDATE`;
  const BY_KEY: [what: string, lock: Lock, asked: () => request.Test][] = [
    ['changing a creature', creature, () => request(app).put(at(`/creatures/${creatureId}`)).send({ name: 'Renamed' })],
    ['naming the campaign', campaign, () => request(app).put(at()).send({ name: 'Renamed' })],
    // These read the database as it was when they began (utils/serializable.ts), the key as well.
    ['taking a member out', seatOf(() => player), () => request(app).delete(at(`/members/${player.id}`))],
    ['changing a member’s role', seatOf(() => watcher), () => request(app).put(at(`/members/${watcher.id}/role`)).send({ role: 'PLAYER' })],
    ['uploading a picture', campaign, () => request(app).post('/api/assets/upload').field({ type: 'MAP', scope: 'CAMPAIGN', campaignId, name: 'Cellar' }).attach('file', PNG, 'cellar.png')],
  ];
  const all = async () => ({ ...(await stored()), creature: (await prisma.creatureTemplate.findUniqueOrThrow({ where: { id: creatureId } })).name, pictures: pictures() });

  it.each(BY_KEY)('%s is not done once the key was taken away while it waited', async (_what, lock, asked) => {
    const before = await all();
    const { status, body } = await askedWhileHeld(prisma, { lock, ask: () => asked().set('X-API-Key', key).timeout(12_000), meanwhile: () => prisma.apiKey.delete({ where: { id: keyId } }) });
    expect({ status, body: body as unknown }).toEqual({ status: 401, body: { error: 'Unauthorized', message: 'Invalid API key' } });
    expect(await all()).toEqual(before);
  });

  const UNAUTHORISED = (message: string) => ({ status: 401, body: { error: 'Unauthorized', message } });
  const FORBIDDEN = (message: string) => ({ status: 403, body: { error: 'Forbidden', message } });
  it.each<[what: string, meanwhile: () => Promise<unknown>, refused: ReturnType<typeof UNAUTHORISED | typeof FORBIDDEN>]>([
    ['the key may only read by then', () => prisma.apiKey.update({ where: { id: keyId }, data: { permissions: { campaigns: 'read' } } }), FORBIDDEN('This API key needs write access to campaigns (it has read)')],
    ['the key has expired', () => prisma.apiKey.update({ where: { id: keyId }, data: { expiresAt: new Date(0) } }), UNAUTHORISED('API key has expired')],
    ['its owner may have no keys by then', () => prisma.user.update({ where: { id: gm.id }, data: { apiKeysEnabled: false } }), FORBIDDEN('API keys are not enabled for your account')],
    ['the server takes no keys by then', () => prisma.systemSettings.updateMany({ data: { apiKeysEnabled: false } }), FORBIDDEN('API keys are turned off on this server')],
  ])('changes nobody’s role where %s', async (_what, meanwhile, refused) => {
    const before = await all();
    try {
      const { status, body } = await askedWhileHeld(prisma, {
        lock: seatOf(() => watcher), ask: () => request(app).put(at(`/members/${watcher.id}/role`)).send({ role: 'PLAYER' }).set('X-API-Key', key).timeout(12_000), meanwhile,
      });
      expect({ status, body: body as unknown }).toEqual(refused);
    } finally {
      await prisma.user.update({ where: { id: gm.id }, data: { apiKeysEnabled: true } });
      await prisma.systemSettings.updateMany({ data: { apiKeysEnabled: true } });
    }
    expect(await all()).toEqual(before);
  });

  it('changes a role once with a key that was used elsewhere meanwhile', async () => {
    const used = () => prisma.apiKey.update({ where: { id: keyId }, data: { lastUsedAt: new Date() } });
    const { status } = await askedWhileHeld(prisma, {
      lock: seatOf(() => watcher), ask: () => request(app).put(at(`/members/${watcher.id}/role`)).send({ role: 'PLAYER' }).set('X-API-Key', key).timeout(12_000), meanwhile: used,
    });
    expect(status).toBe(200);
    expect((await stored()).members.find(({ userId }) => userId === watcher.id)?.role).toBe('PLAYER');
  });

  it.each(BY_KEY)('%s is done with a key that is good still', async (what, lock, asked) => {
    const before = await all();
    const { status } = await askedWhileHeld(prisma, { lock, ask: () => asked().set('X-API-Key', key).timeout(12_000), meanwhile: async () => undefined });
    expect({ what, status }).toEqual({ what, status: [200, 201].includes(status) ? status : 'done' });
    expect(await all()).not.toEqual(before);
  });
});
