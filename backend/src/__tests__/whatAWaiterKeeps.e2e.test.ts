/**
 * A change that waits keeps no row that was read to judge it, which may be
 * megabytes and is counted nowhere: what counts is what its request was sent
 * with (utils/underWay.ts). Nor does an import keep what it has read of its
 * archive for the last time.
 *
 * Each row holds something `unread`, and whatever is read of that is followed
 * by a weak reference, which comes to nothing once nobody keeps it.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import { setFlagsFromString } from 'v8';
import { runInNewContext } from 'vm';
import type { Prisma } from '@prisma/client';
import request from 'supertest';
import { changesWaiting } from '../services/changeThatWaits';
import { getCharacterTemplate } from '../utils/character-templates';
import { toJson } from '../utils/prisma-json';
import { TEST_PASSWORD, cleanupCampaigns, cleanupUsers, createTestCampaign, createTestUser, prisma } from './helpers/db';
import { takeRows } from './helpers/lockWaits';
import { createTestApp } from './helpers/test-app';
import { zipBuffer } from './helpers/zipFixtures';
import { soon } from './helpers/soon';
import { IMPORT_LIMITS } from '../validators/campaignImport';

jest.setTimeout(20_000);

type Agent = ReturnType<typeof request.agent>;
type Lock = (tx: Prisma.TransactionClient) => Promise<unknown>;

const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });
const UNREAD = Array.from({ length: 300 }, () => ({}));
const ids = { gm: '', campaign: '', other: '', character: '', creature: '', template: '', characterTemplate: '' };
const SHEET = getCharacterTemplate('HORROR_D100', 'blank')?.data as Record<string, unknown>;
const abilities = { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 };
const STAT_BLOCK = { ac: 12, speed: '30 ft.', abilities };
const STORED_STAT_BLOCK = { ...STAT_BLOCK, abilities: { ...abilities, unread: UNREAD } };

/** The campaigns that came of an archive. */
const imported: string[] = [];

let gm: Agent;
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
  ids.character = (await prisma.character.create({ data: { userId: ids.gm, name: 'Reeve', gameSystem: 'HORROR_D100', campaignId: ids.campaign, data: toJson({ ...SHEET, unread: UNREAD }) } })).id;
  ids.creature = (await prisma.creatureTemplate.create({ data: { name: 'Dog', source: 'custom', campaignId: ids.campaign, createdById: ids.gm, statBlock: STORED_STAT_BLOCK, size: { width: 1, height: 1 }, disposition: 'hostile', displayMode: 'pog' } })).id;
  ids.template = (await prisma.tokenTemplate.create({ data: { name: 'Dog', type: 'npc', displayMode: 'pog', size: { width: 1, height: 1 }, statBlock: STORED_STAT_BLOCK, campaignId: ids.campaign, createdById: ids.gm } })).id;
  ids.characterTemplate = (await prisma.characterTemplate.create({ data: { name: 'Miller', gameSystem: 'HORROR_D100', data: toJson({ ...SHEET, unread: UNREAD }), createdById: ids.gm } })).id;
});

afterAll(async () => {
  JSON.parse = parse;
  await prisma.characterTemplate.deleteMany({ where: { createdById: ids.gm } });
  await prisma.character.deleteMany({ where: { userId: ids.gm } });
  await cleanupCampaigns([ids.campaign, ids.other, ...imported]);
  await cleanupUsers([ids.gm]);
  await prisma.$disconnect();
});

const row = (table: 'Campaign' | 'Character' | 'CreatureTemplate' | 'TokenTemplate' | 'CharacterTemplate' | 'User', id: () => string): Lock =>
  (tx) => tx.$queryRawUnsafe(`SELECT id FROM "${table}" WHERE id = $1 FOR UPDATE`, id());
const theCampaign = row('Campaign', () => ids.campaign);
const at = (path: string) => `/api/campaigns/${ids.campaign}${path}`;
const status = (asked: request.Test): Promise<number> => asked.then((answer) => answer.status);

const WRITES: [what: string, lock: Lock, asked: () => Promise<number>, answer: number][] = [
  ['a sheet', row('Character', () => ids.character), () => status(gm.put(`/api/characters/${ids.character}`).send({ data: SHEET })), 200],
  ['a template of a sheet', row('CharacterTemplate', () => ids.characterTemplate), () => status(gm.put(`/api/character-templates/${ids.characterTemplate}`).send({ data: SHEET })), 200],
  // Before the two below, whose change leaves nothing unread in the row.
  ['a copy of a creature', theCampaign, () => status(gm.post(at(`/creatures/${ids.creature}/duplicate`))), 201],
  ['a copy of a token template', row('Campaign', () => ids.other), () => status(gm.post(at(`/token-templates/${ids.template}/copy-to/${ids.other}`))), 201],
  ['a creature', row('CreatureTemplate', () => ids.creature), () => status(gm.put(at(`/creatures/${ids.creature}`)).send({ statBlock: STAT_BLOCK })), 200],
  ['a token template', row('TokenTemplate', () => ids.template), () => status(gm.put(at(`/token-templates/${ids.template}`)).send({ statBlock: STAT_BLOCK })), 200],
];

/** That something unread was read, and that nobody keeps any of it. */
async function keepsNothingUnread(): Promise<void> {
  expect(unread).not.toEqual([]);
  for (let tries = 0; isKept() && tries < 6; tries += 1) {
    await pause(20);
    collect();
  }
  expect(isKept()).toBe(false);
}

it.each(WRITES)('%s keeps no row it has read while it waits', async (_what, lock, asked, answer) => {
  unread = [];
  const hold = takeRows(prisma, lock);
  await hold.taken();
  const answered = asked();
  try {
    await soon(() => changesWaiting() > 0);
    expect(changesWaiting()).toBe(1);
    await keepsNothingUnread();
  } finally {
    await hold.letGo();
    await answered;
  }
  expect(await answered).toBe(answer);
  expect(changesWaiting()).toBe(0);
});

it('an import of a campaign keeps none of what it has read for the last time while it waits', async () => {
  unread = [];
  const archive = await zipBuffer({
    'manifest.json': JSON.stringify({
      formatVersion: IMPORT_LIMITS.FORMAT_VERSION, exportedAt: new Date().toISOString(), exportedFrom: 'a test', campaignName: 'The weir', gameSystem: '',
      mapCount: 0, tokenCount: 0, creatureCount: 0, tokenTemplateCount: 0, assetCount: 1, includesAudio: false, totalSizeBytes: 0,
    }),
    'campaign.json': JSON.stringify({ name: 'The weir', unread: UNREAD }),
    'assets/asset-manifest.json': JSON.stringify({ [randomUUID()]: { type: 'MAP', originalName: 'weir.png', mimeType: 'image/png', unread: UNREAD } }),
  });
  const hold = takeRows(prisma, row('User', () => ids.gm));
  await hold.taken();
  const answered = gm.post('/api/campaigns/import').attach('file', archive, 'weir.cozyvtt').then(({ status: code, body }) => {
    if (code === 201) imported.push(body.campaignId as string);
    return code;
  });
  try {
    await soon(() => changesWaiting() > 0);
    expect(changesWaiting()).toBe(1);
    expect(unread).toHaveLength(2);
    await keepsNothingUnread();
  } finally {
    await hold.letGo();
    await answered;
  }
  expect(await answered).toBe(201);
});
