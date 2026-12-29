/**
 * What the deletion of a campaign keeps from everyone else, and for how long.
 *
 * What uses each file is a long look: it reads every map, character and
 * creature the server has, for each file in turn. Its rows are taken after
 * that look, for the change alone, so nobody waits for the look. A file that
 * something came to use meanwhile is kept all the same.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';

const UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cozyvtt-campaign-delete-holds-'));
process.env.UPLOAD_DIR = UPLOAD_DIR;

import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import * as assetUsage from '../../services/assetUsage';
import { CAMPAIGN_DELETION } from '../../services/campaignDeletion';
import { NOT_MADE } from '../../services/changeThatWaits';
import { getFilePath } from '../../utils/fileUtils';

jest.setTimeout(20_000);

let gm: ReturnType<typeof request.agent>;
let gmId: string;
let campaignId: string;
let elsewhere: string;
/** The campaign's own map, creature, character and token template. */
let its: { map: string; creature: string; character: string; tokenTemplate: string };

beforeAll(async () => {
  const user = await createTestUser({ displayName: 'Keeper' });
  gmId = user.id;
  gm = request.agent(createTestApp());
  expect((await gm.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
});

const MAP = { imageUrl: '', baseLayerUrl: '', width: 5, height: 5, tokens: [], annotations: [] };
const campaignOf = async (name: string) => {
  const { id } = await createTestCampaign(gmId, { name });
  await prisma.campaignMembership.create({ data: { userId: gmId, campaignId: id, role: 'GM', characterIds: [] } });
  return id;
};

beforeEach(async () => {
  campaignId = await campaignOf('To be deleted');
  elsewhere = await campaignOf('Another table');
  its = {
    map: (await prisma.map.create({ data: { ...MAP, campaignId, name: 'Mill' } })).id,
    creature: (await prisma.creatureTemplate.create({ data: { campaignId, name: 'Warden', creatureType: 'npc', source: 'custom', statBlock: {} } })).id,
    character: (await prisma.character.create({ data: { campaignId, userId: gmId, name: 'Miller', gameSystem: 'HORROR_D100', data: {} } })).id,
    tokenTemplate: (await prisma.tokenTemplate.create({ data: { campaignId, name: 'Barrel' } })).id,
  };
});

afterEach(async () => {
  jest.restoreAllMocks();
  await cleanupCampaigns([campaignId, elsewhere]);
  await prisma.character.deleteMany({ where: { userId: gmId } });
  await prisma.characterTemplate.deleteMany({ where: { createdById: gmId } });
  await prisma.asset.deleteMany({ where: { uploadedById: gmId } });
});

afterAll(async () => {
  await cleanupUsers([gmId]);
  await prisma.$disconnect();
  fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
});

/** A file on disk and its row, in a campaign or in the GM's own library. */
async function file(type: 'MAP' | 'DOCUMENT' = 'MAP', of: string | null = campaignId) {
  const folder = getFilePath(type, of ? 'CAMPAIGN' : 'GLOBAL', of ?? undefined);
  const name = `${randomUUID()}.${type === 'MAP' ? 'png' : 'md'}`;
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(`${folder}/${name}`, 'as it was');
  return prisma.asset.create({
    data: {
      type, scope: of ? 'CAMPAIGN' : 'USER', campaignId: of, uploadedById: gmId, filename: name, originalName: name, fileSize: 9, filePath: `${folder}/${name}`, name: 'Cellar',
      mimeType: type === 'MAP' ? 'image/png' : 'text/markdown', picturesReadAt: type === 'DOCUMENT' ? new Date() : null,
    },
  });
}

const remove = (deleteFiles: string[]) => gm.delete(`/api/campaigns/${campaignId}`).send({ deleteFiles }).timeout(10_000).then(({ status, body }) => ({ status, body: body as unknown }));
const deleted = (deletedFiles: number) => ({ status: 200, body: { message: 'Campaign deleted successfully', deletedFiles } });

/** Do `then` each time what uses a file has been looked at, before anything is made of it. */
function onceLookedAt(then: () => Promise<unknown>) {
  const look = assetUsage.usedOutsideCampaign;
  return jest.spyOn(assetUsage, 'usedOutsideCampaign').mockImplementation(async (...asked) => {
    const uses = await look(...asked);
    await then();
    return uses;
  });
}

it('keeps no row from anyone while it looks at what uses the files', async () => {
  const goes = await file();
  let free!: () => void;
  const freed = new Promise<void>((resolve) => { free = resolve; });
  let looking!: () => void;
  const looks = new Promise<void>((resolve) => { looking = resolve; });
  onceLookedAt(() => { looking(); return freed; });
  const removing = remove([goes.id]);
  try {
    await looks;
    const rows: [table: string, id: string][] = [['Campaign', campaignId], ['Asset', goes.id], ['Map', its.map], ['Character', its.character], ['CreatureTemplate', its.creature], ['TokenTemplate', its.tokenTemplate]];
    for (const [table, id] of rows) {
      const had = await prisma.$queryRaw<unknown[]>`SELECT id FROM ${Prisma.raw(`"${table}"`)} WHERE id = ${id} FOR UPDATE NOWAIT`.then((found) => found.length, () => 'someone has it');
      expect([table, had]).toEqual([table, 1]);
    }
  } finally {
    free();
  }
  expect(await removing).toEqual(deleted(1));
  expect(fs.existsSync(goes.filePath)).toBe(false);
});

const address = (id: string) => `/api/assets/maps/${id}`;
/** A use of each kind that stays when the campaign goes, stored by whoever asks for it. */
const USES: Record<assetUsage.AssetUseKind | 'sharedDocument', (id: string) => Promise<unknown>> = {
  map: (id) => prisma.map.create({ data: { ...MAP, campaignId: elsewhere, name: 'Ford', imageUrl: address(id) } }),
  token: async (id) => {
    const map = await prisma.map.create({ data: { ...MAP, campaignId: elsewhere, name: 'Ford' } });
    // As a row's own time of change does not show.
    await prisma.$executeRaw`UPDATE "Map" SET tokens = ${JSON.stringify([{ id: 't1', name: 'Guard', imageUrl: address(id) }])}::jsonb WHERE id = ${map.id}`;
  },
  // Its character stays with its player.
  character: (id) => prisma.character.update({ where: { id: its.character }, data: { tokenImageUrl: address(id) } }),
  characterTemplate: (id) => prisma.characterTemplate.create({ data: { name: 'Miller', data: {}, createdById: gmId, tokenImageUrl: address(id) } }),
  creature: (id) => prisma.creatureTemplate.create({ data: { campaignId: elsewhere, name: 'Heron', creatureType: 'npc', source: 'custom', statBlock: {}, imageUrl: address(id) } }),
  tokenTemplate: (id) => prisma.tokenTemplate.create({ data: { campaignId: elsewhere, name: 'Cart', imageUrl: address(id) } }),
  campaignSetting: (id) => prisma.campaign.update({ where: { id: elsewhere }, data: { vibeSettings: { atmosphereAudio: { assetId: id } } } }),
  vibePeriod: (id) => prisma.campaign.update({ where: { id: elsewhere }, data: { vibeSettings: { periods: [{ name: 'Dusk', audio: id }] } } }),
  document: async (id) => prisma.documentPicture.create({ data: { documentId: (await file('DOCUMENT', null)).id, pictureId: id } }),
  sharedDocument: (id) => prisma.campaignDocument.create({ data: { campaignId: elsewhere, assetId: id, linkedById: gmId } }),
};

describe('a file that comes to be used elsewhere once that was looked at', () => {
  it.each(Object.keys(USES) as (keyof typeof USES)[])('is kept, and goes to its uploader: %s', async (kind) => {
    const [used, goes] = [await file(), await file()];
    let stored: Promise<unknown> | undefined;
    onceLookedAt(() => (stored ??= USES[kind](used.id)));
    expect(await remove([used.id, goes.id])).toEqual(deleted(1));
    expect(await prisma.asset.findUnique({ where: { id: used.id } })).toMatchObject({ scope: 'USER', campaignId: null, uploadedById: gmId });
    expect([fs.existsSync(used.filePath), fs.existsSync(goes.filePath)]).toEqual([true, false]);
  });

  it('goes with the campaign where only the campaign came to use it, or what changed elsewhere does not name it', async () => {
    const goes = await file();
    let stored: Promise<unknown> | undefined;
    onceLookedAt(() => (stored ??= Promise.all([
      prisma.map.update({ where: { id: its.map }, data: { imageUrl: address(goes.id) } }),
      prisma.creatureTemplate.update({ where: { id: its.creature }, data: { imageUrl: address(goes.id) } }),
      prisma.map.create({ data: { ...MAP, campaignId: elsewhere, name: 'Ford', imageUrl: address(randomUUID()) } }),
    ])));
    expect(await remove([goes.id])).toEqual(deleted(1));
    expect(fs.existsSync(goes.filePath)).toBe(false);
  });
});

it('looks once, however often it asks for its rows', async () => {
  const goes = await file();
  const looked = onceLookedAt(async () => undefined);
  let free!: () => void;
  const freed = new Promise<void>((resolve) => { free = resolve; });
  let taken!: () => void;
  const has = new Promise<void>((resolve) => { taken = resolve; });
  const holding = prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Asset" WHERE id = ${goes.id} FOR UPDATE`;
    taken();
    await freed;
  }, { timeout: 10_000 });
  await has;
  const removing = remove([goes.id]);
  await new Promise((resolve) => { setTimeout(resolve, 600); });
  free();
  await holding;
  expect(await removing).toEqual(deleted(1));
  expect(looked).toHaveBeenCalledTimes(1);
});

it('deletes nothing where that look takes all the time it has', async () => {
  jest.replaceProperty(CAMPAIGN_DELETION, 'timeout', 100);
  const goes = [await file(), await file()];
  onceLookedAt(() => new Promise((resolve) => { setTimeout(resolve, 150); }));
  expect(await remove(goes.map(({ id }) => id))).toEqual({ status: 503, body: { error: 'Service Unavailable', message: NOT_MADE.tooLong } });
  expect(await prisma.campaign.count({ where: { id: campaignId } })).toBe(1);
  expect(await prisma.asset.count({ where: { campaignId, scope: 'CAMPAIGN' } })).toBe(2);
  expect(goes.map(({ filePath }) => fs.existsSync(filePath))).toEqual([true, true]);
});
