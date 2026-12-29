/**
 * A change that waits keeps what it is to change, and nothing else of what its
 * request or its event brought: a body may hold twenty times its size in
 * memory under a name that nothing reads. Nor does it keep a row that was read
 * to judge it, which may be as large. What it came with is counted, wherever it
 * waits.
 *
 * Each body and message, and each row there is, holds something `unread`, and
 * whatever is read of that is followed by a weak reference, which comes to
 * nothing once nobody keeps it.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import { setFlagsFromString } from 'v8';
import { runInNewContext } from 'vm';
import type { Prisma } from '@prisma/client';
import type { Socket } from 'socket.io-client';
import sharp from 'sharp';
import request from 'supertest';
import { bytesWaiting, changesWaiting } from '../services/changeThatWaits';
import * as uvttParser from '../services/uvttParser';
import { getCharacterTemplate } from '../utils/character-templates';
import { bytesHeld } from '../utils/bytesHeld';
import { toJson } from '../utils/prisma-json';
import { bytesUnderWay } from '../utils/underWay';
import { TEST_PASSWORD, cleanupCampaigns, cleanupUsers, createTestCampaign, createTestUser, prisma } from './helpers/db';
import { takeRows } from './helpers/lockWaits';
import { createTestApp } from './helpers/test-app';
import { createWsTestServer, type WsTestServer } from './helpers/websocket-test-server';
import { packageOf } from './helpers/installedPackage';
import { zipBuffer } from './helpers/zipFixtures';
import { IMPORT_LIMITS } from '../validators/campaignImport';

jest.setTimeout(20_000);

type Agent = ReturnType<typeof request.agent>;
type Lock = (tx: Prisma.TransactionClient) => Promise<unknown>;

const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });
const UNREAD = Array.from({ length: 300 }, () => ({}));
const UNREAD_BYTES = bytesHeld(UNREAD);
const ids = { gm: '', campaign: '', other: '', map: '', token: randomUUID(), character: '', creature: '', template: '', characterTemplate: '' };
const SHEET = getCharacterTemplate('HORROR_D100', 'blank')?.data as Record<string, unknown>;
/** Each with what nothing reads inside of it, where its schema looks. */
const STAT_BLOCK = { ac: 12, speed: '30 ft.', abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10, unread: UNREAD } };
const wall = () => ({ id: randomUUID(), x1: 0, y1: 0, x2: 50, y2: 50, type: 'wall', unread: UNREAD });

/** The campaigns that came of an archive. */
const imported: string[] = [];

let gm: Agent;
let server: WsTestServer;
let socket: Socket;
let collect: () => void;

/** What was read of each text that names `unread`, wherever in it that is. */
let unread: WeakRef<object>[] = [];
const isKept = (): boolean => unread.some((one) => one.deref() !== undefined);
const parse = JSON.parse;
const findUnread = (value: unknown): object | undefined => {
  if (typeof value !== 'object' || value === null) return undefined;
  if ('unread' in value && typeof value.unread === 'object' && value.unread !== null) return value.unread;
  for (const part of Object.values(value)) {
    const found = findUnread(part);
    if (found) return found;
  }
  return undefined;
};

beforeAll(async () => {
  setFlagsFromString('--expose-gc');
  collect = runInNewContext('gc') as () => void;
  JSON.parse = (text: string, reviver?: Parameters<typeof parse>[1]) => {
    const read: unknown = parse(text, reviver);
    if (typeof text === 'string' && text.includes('"unread"')) {
      const found = findUnread(read);
      if (found) unread.push(new WeakRef(found));
    }
    return read;
  };

  const keeper = await createTestUser({ displayName: 'Keeper' });
  ids.gm = keeper.id;
  gm = request.agent(createTestApp());
  expect((await gm.post('/api/auth/login').send({ email: keeper.email, password: TEST_PASSWORD })).status).toBe(200);
  ids.campaign = (await createTestCampaign(ids.gm, { name: 'The mill' })).id;
  await prisma.campaign.update({ where: { id: ids.campaign }, data: { gameSystem: 'HORROR_D100' } });
  await prisma.campaignMembership.create({ data: { userId: ids.gm, campaignId: ids.campaign, role: 'GM', characterIds: [] } });
  ids.other = (await createTestCampaign(ids.gm, { name: 'The ford' })).id;
  await prisma.campaignMembership.create({ data: { userId: ids.gm, campaignId: ids.other, role: 'GM', characterIds: [] } });
  const picture = '/api/assets/maps/none';
  ids.map = (await prisma.map.create({
    data: {
      campaignId: ids.campaign, name: 'The yard', imageUrl: picture, baseLayerUrl: picture, width: 20, height: 20, gridSize: 50, annotations: [],
      tokens: [{ id: ids.token, name: 'Dog', imageUrl: '', position: { x: 1, y: 1 }, size: { width: 1, height: 1 }, layer: 'token', visible: true, controlledBy: null, rotation: 0, conditions: [], metadata: {}, statBlock: STAT_BLOCK }],
      wallSegments: [wall()],
    },
  })).id;
  ids.character = (await prisma.character.create({ data: { userId: ids.gm, name: 'Reeve', gameSystem: 'HORROR_D100', campaignId: ids.campaign, data: toJson({ ...SHEET, unread: UNREAD }) } })).id;
  ids.creature = (await prisma.creatureTemplate.create({ data: { name: 'Dog', source: 'custom', campaignId: ids.campaign, createdById: ids.gm, statBlock: STAT_BLOCK, size: { width: 1, height: 1 }, disposition: 'hostile', displayMode: 'pog' } })).id;
  ids.template = (await prisma.tokenTemplate.create({ data: { name: 'Dog', type: 'npc', displayMode: 'pog', size: { width: 1, height: 1 }, statBlock: STAT_BLOCK, campaignId: ids.campaign, createdById: ids.gm } })).id;
  ids.characterTemplate = (await prisma.characterTemplate.create({ data: { name: 'Miller', gameSystem: 'HORROR_D100', data: toJson({ ...SHEET, unread: UNREAD }), createdById: ids.gm } })).id;
  server = await createWsTestServer();
  socket = await server.connectAndAuth(await server.loginAs(ids.gm), ids.campaign);
});

afterAll(async () => {
  JSON.parse = parse;
  await server?.close();
  await prisma.characterTemplate.deleteMany({ where: { createdById: ids.gm } });
  await prisma.character.deleteMany({ where: { userId: ids.gm } });
  await cleanupCampaigns([ids.campaign, ids.other, ...imported]);
  await cleanupUsers([ids.gm]);
  await prisma.$disconnect();
});

const row = (table: 'Campaign' | 'Map' | 'Character' | 'CreatureTemplate' | 'TokenTemplate' | 'CharacterTemplate' | 'User', id: () => string): Lock =>
  (tx) => tx.$queryRawUnsafe(`SELECT id FROM "${table}" WHERE id = $1 FOR UPDATE`, id());
const theCampaign = row('Campaign', () => ids.campaign);
const theMap = row('Map', () => ids.map);
const at = (path: string) => `/api/campaigns/${ids.campaign}${path}`;
const status = (asked: request.Test): Promise<number> => asked.then((answer) => answer.status);
const sent = async (event: string, payload: object): Promise<unknown> => ((await socket.timeout(10_000).emitWithAck(event, payload)) as { ok: boolean }).ok;

const WRITES: [what: string, lock: Lock, asked: () => Promise<unknown>, answer: unknown][] = [
  ['a note', theCampaign, () => status(gm.post(at('/notes')).send({ title: 'The ford', unread: UNREAD })), 201],
  ['a new sheet', row('User', () => ids.gm), () => status(gm.post('/api/characters').send({ name: 'Smith', gameSystem: 'HORROR_D100', data: { ...SHEET, unread: UNREAD } })), 201],
  ['a new template of a sheet', row('User', () => ids.gm), () => status(gm.post('/api/character-templates').send({ name: 'Smith', gameSystem: 'HORROR_D100', data: { ...SHEET, unread: UNREAD } })), 201],
  ['a sheet', row('Character', () => ids.character), () => status(gm.put(`/api/characters/${ids.character}`).send({ data: { ...SHEET, unread: UNREAD } })), 200],
  ['a template of a sheet', row('CharacterTemplate', () => ids.characterTemplate), () => status(gm.put(`/api/character-templates/${ids.characterTemplate}`).send({ data: { ...SHEET, unread: UNREAD } })), 200],
  // Before the two below, whose change leaves nothing unread in the row.
  ['a copy of a creature', theCampaign, () => status(gm.post(at(`/creatures/${ids.creature}/duplicate`))), 201],
  ['a copy of a token template', row('Campaign', () => ids.other), () => status(gm.post(at(`/token-templates/${ids.template}/copy-to/${ids.other}`))), 201],
  ['a creature', row('CreatureTemplate', () => ids.creature), () => status(gm.put(at(`/creatures/${ids.creature}`)).send({ statBlock: STAT_BLOCK })), 200],
  ['a token template', row('TokenTemplate', () => ids.template), () => status(gm.put(at(`/token-templates/${ids.template}`)).send({ statBlock: STAT_BLOCK })), 200],
  ['a map', theMap, () => status(gm.put(at(`/maps/${ids.map}`)).send({ name: 'The barn', feetPerSquare: 5, unread: UNREAD })), 200],
  ['a new token', theMap, () => status(gm.post(at(`/maps/${ids.map}/tokens`)).send({ name: 'Cat', position: { x: 2, y: 2, unread: UNREAD } })), 201],
  ['a token', theMap, () => status(gm.put(at(`/maps/${ids.map}/tokens/${ids.token}`)).send({ name: 'Hound', statBlock: STAT_BLOCK })), 200],
  ['the walls of a map', theMap, () => status(gm.put(at(`/maps/${ids.map}/walls`)).send({ segments: [wall()] })), 200],
  ['a message', theCampaign, () => sent('chat.message', { content: 'Who goes there?', unread: UNREAD }), true],
  ['the walls of a map at the table', theMap, () => sent('walls:replace', { mapId: ids.map, segments: [wall()] }), true],
  ['a drawing', theMap, () => sent('drawing:add', { mapId: ids.map, drawing: { kind: 'pen', width: 3, color: '#3d8bd9', points: [[0, 0], [30, 0]], unread: UNREAD } }), true],
];

it.each(WRITES)('%s keeps nothing unread while it waits, and is counted by what it came with', async (what, lock, asked, answer) => {
  unread = [];
  const hold = takeRows(prisma, lock);
  await hold.taken();
  const answered = asked();
  try {
    for (let tries = 0; changesWaiting() === 0 && tries < 200; tries += 1) await pause(10);
    expect(changesWaiting()).toBe(1);
    if (!what.startsWith('a copy')) expect(bytesWaiting()).toBeGreaterThan(UNREAD_BYTES);
    // Under way still, so what waits is no more than that (memoryLimits.test.ts).
    expect(bytesUnderWay()).toBeGreaterThanOrEqual(bytesWaiting());
    expect(unread).not.toEqual([]);
    for (let tries = 0; isKept() && tries < 6; tries += 1) {
      await pause(20);
      collect();
    }
    expect(isKept()).toBe(false);
  } finally {
    await hold.letGo();
    await answered;
  }
  expect(await answered).toBe(answer);
  expect([changesWaiting(), bytesWaiting()]).toEqual([0, 0]);
});

it('an upload is counted by what the fields of its form hold', async () => {
  const hold = takeRows(prisma, theCampaign);
  await hold.taken();
  const picture = await sharp({ create: { width: 4, height: 4, channels: 3, background: 'red' } }).png().toBuffer();
  const answered = status(gm.post('/api/assets/upload')
    .field('type', 'TOKEN').field('scope', 'CAMPAIGN').field('campaignId', ids.campaign).field('unread', 'x'.repeat(5_000))
    .attach('file', picture, 'dog.png'));
  try {
    for (let tries = 0; changesWaiting() === 0 && tries < 200; tries += 1) await pause(10);
    expect(changesWaiting()).toBe(1);
    expect(bytesWaiting()).toBeGreaterThan(5_000);
  } finally {
    await hold.letGo();
    await answered;
  }
  expect(await answered).toBe(201);
});

it('an import is counted by the walls it is to store, and keeps its picture no longer than until it is on the disk', async () => {
  const picture = await sharp({ create: { width: 20, height: 20, channels: 3, background: 'red' } }).png().toBuffer();
  const file = Buffer.from(JSON.stringify({
    format: 0.3, resolution: { map_origin: { x: 0, y: 0 }, map_size: { x: 10, y: 10 }, pixels_per_grid: 2 }, portals: [], lights: [], image: picture.toString('base64'),
    line_of_sight: Array.from({ length: 300 }, (_, n) => [{ x: 1, y: n / 100 }, { x: 2, y: n / 100 }]),
  }));
  let read: WeakRef<Buffer> | undefined;
  const { readUVTT } = uvttParser;
  const reading = jest.spyOn(uvttParser, 'readUVTT').mockImplementation((...given) => {
    const contents = readUVTT(...given);
    read = new WeakRef(contents.imageBuffer);
    return contents;
  });
  const hold = takeRows(prisma, theCampaign);
  await hold.taken();
  const answered = status(gm.post(at('/maps/import-uvtt')).field('name', 'The cellar').attach('file', file, 'cellar.uvtt'));
  try {
    for (let tries = 0; changesWaiting() === 0 && tries < 200; tries += 1) await pause(10);
    expect(changesWaiting()).toBe(1);
    // Each wall has a name of 36 letters and four numbers.
    expect(bytesWaiting()).toBeGreaterThan(300 * 150);
    // What it was given and answered is kept by the spy too.
    reading.mockClear();
    for (let tries = 0; read?.deref() !== undefined && tries < 6; tries += 1) {
      await pause(20);
      collect();
    }
    expect(read).toBeDefined();
    expect(read?.deref()).toBeUndefined();
  } finally {
    await hold.letGo();
    await answered;
    jest.restoreAllMocks();
  }
  expect(await answered).toBe(201);
});

it('an import of a campaign is counted by what it read out of the archive, and keeps none of what it has read for the last time', async () => {
  unread = [];
  const description = 'The road ends here. '.repeat(100);
  const archive = await zipBuffer({
    'manifest.json': JSON.stringify({
      formatVersion: IMPORT_LIMITS.FORMAT_VERSION, exportedAt: new Date().toISOString(), exportedFrom: 'a test', campaignName: 'The weir', gameSystem: '',
      mapCount: 0, tokenCount: 0, creatureCount: 0, tokenTemplateCount: 0, assetCount: 1, includesAudio: false, totalSizeBytes: 0,
    }),
    'campaign.json': JSON.stringify({ name: 'The weir', description, unread: UNREAD }),
    'assets/asset-manifest.json': JSON.stringify({ [randomUUID()]: { type: 'MAP', originalName: 'weir.png', mimeType: 'image/png', unread: UNREAD } }),
  });
  const hold = takeRows(prisma, row('User', () => ids.gm));
  await hold.taken();
  const answered = gm.post('/api/campaigns/import').attach('file', archive, 'weir.cozyvtt').then(({ status: code, body }) => {
    if (code === 201) imported.push(body.campaignId as string);
    return code;
  });
  try {
    for (let tries = 0; changesWaiting() === 0 && tries < 200; tries += 1) await pause(10);
    expect(changesWaiting()).toBe(1);
    expect(unread).toHaveLength(2);
    for (let tries = 0; isKept() && tries < 6; tries += 1) {
      await pause(20);
      collect();
    }
    expect(isKept()).toBe(false);
    expect(bytesWaiting()).toBeGreaterThan(bytesHeld(description));
    expect(bytesWaiting()).toBeLessThan(bytesHeld(description) + UNREAD_BYTES);
  } finally {
    await hold.letGo();
    await answered;
  }
  expect(await answered).toBe(201);
});

it('an import of a game system is counted by what its file holds', async () => {
  const { definition } = packageOf('waiting-room');
  const file = Buffer.from(JSON.stringify(definition));
  const keeper = await createTestUser({ displayName: 'Admin', role: 'ADMIN' });
  const admin = request.agent(createTestApp());
  expect((await admin.post('/api/auth/login').send({ email: keeper.email, password: TEST_PASSWORD })).status).toBe(200);
  const hold = takeRows(prisma, row('User', () => keeper.id));
  await hold.taken();
  const answered = status(admin.post('/api/admin/game-systems').attach('file', file, 'waiting-room.json'));
  try {
    for (let tries = 0; changesWaiting() === 0 && tries < 200; tries += 1) await pause(10);
    expect(changesWaiting()).toBe(1);
    expect(bytesWaiting()).toBeGreaterThanOrEqual(bytesHeld(definition) + file.length);
  } finally {
    await hold.letGo();
    await answered;
    await prisma.installedGameSystem.deleteMany({ where: { id: 'waiting-room' } });
    await cleanupUsers([keeper.id]);
  }
  expect(await answered).toBe(201);
});
