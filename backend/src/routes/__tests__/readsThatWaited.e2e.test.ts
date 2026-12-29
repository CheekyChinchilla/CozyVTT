/**
 * A read that waited for a turn or a place is answered as one that comes only
 * now would be: whoever signed out, left the campaign, or stopped being its GM
 * or an administrator meanwhile is not sent what they could read as they asked.
 * A list or an export already on its way is cut off there.
 *
 * The routes are found in the source (helpers/waitingReads.ts), so one that
 * begins to wait fails this file until it is asked for here, and then until it
 * asks again after the wait.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import type { AssetType } from '@prisma/client';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { cleanupCampaigns, cleanupUsers, createTestCampaign, createTestUser, prisma } from '../../__tests__/helpers/db';
import { NOT_SIGNED_IN, signedIn } from '../../__tests__/helpers/signedIn';
import { soon } from '../../__tests__/helpers/soon';
import { waitingReads } from '../../__tests__/helpers/waitingReads';
import { prisma as appPrisma } from '../../config/database';
import { GM_ROLE_NEEDED_MESSAGE } from '../../middleware/rbac';
import * as assetUsage from '../../services/assetUsage';
import * as campaignDeletion from '../../services/campaignDeletion';
import * as exportsAtOnce from '../../services/exportsAtOnce';
import { NOT_AN_ADMIN_MESSAGE } from '../../services/platformAdmins';
import * as sharedDocumentPictures from '../../services/sharedDocumentPictures';
import { SIGN_IN_ASKED } from '../../services/signedIn';
import { backgroundWork } from '../../utils/backgroundWork';
import { getUploadsDirectory } from '../../utils/fileUtils';
import { inPlaceToRead, piecesWaiting, READING } from '../../utils/longWork';
import { toJson } from '../../utils/prisma-json';

jest.setTimeout(30_000);

const app = createTestApp();
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082', 'hex');
const LIGHT = { id: randomUUID(), x: 100, y: 100, brightRadius: 2, dimRadius: 4, color: '#ffcc66', enabled: true };

interface Person { id: string; email: string }
let [gm, player, admin]: Person[] = [];
let [campaignId, mapId, characterId, templateId] = ['', '', '', ''];
const assets = {} as Record<'MAP' | 'TOKEN' | 'DOCUMENT' | 'AUDIO', string>;

const KINDS = { MAP: ['maps', 'png'], TOKEN: ['tokens', 'png'], DOCUMENT: ['documents', 'txt'], AUDIO: ['audio', 'ogg'] } as const;

/** A picture, document or track of the GM's own, which the others may read only while a token they are sent shows it. */
async function assetOf(type: AssetType & keyof typeof KINDS): Promise<string> {
  const filename = `${randomUUID()}.${KINDS[type][1]}`;
  const filePath = path.join(getUploadsDirectory(), filename);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, PNG);
  return (await prisma.asset.create({
    data: { type, scope: 'USER', uploadedById: gm.id, filename, originalName: filename, mimeType: 'image/png', fileSize: PNG.length, filePath, name: type },
  })).id;
}

const token = (name: string, over: Record<string, unknown> = {}) => ({
  id: randomUUID(), name, imageUrl: '', position: { x: 2, y: 2 }, size: { width: 1, height: 1 }, layer: 'token', visible: true, ...over,
});

beforeAll(async () => {
  [gm, player] = [await createTestUser({ displayName: 'Keeper' }), await createTestUser({ displayName: 'Player' })];
  admin = await createTestUser({ displayName: 'Administrator', role: 'ADMIN' });
  campaignId = (await createTestCampaign(gm.id, { name: 'Read later' })).id;
  for (const type of Object.keys(KINDS) as Array<keyof typeof KINDS>) assets[type] = await assetOf(type);
  const background = `/api/assets/maps/${await assetOf('MAP')}`;
  mapId = (await prisma.map.create({
    data: {
      campaignId, name: 'Cellar', imageUrl: background, baseLayerUrl: '', width: 10, height: 10, gridSize: 50, annotations: [],
      lightingEnabled: true, globalIllumination: false, lights: toJson([LIGHT]),
      tokens: toJson([
        token('Lurker', { visible: false }),
        ...Object.entries(KINDS).map(([type, [at]]) => token(type, { controlledBy: player.id, imageUrl: `/api/assets/${at}/${assets[type as keyof typeof KINDS]}` })),
      ]),
    },
  })).id;
  characterId = (await prisma.character.create({ data: { name: 'Wren', userId: player.id, campaignId, gameSystem: 'HORROR_D100', data: { notes: 'owes the guild' } } })).id;
  const creature = await prisma.creatureTemplate.create({ data: { name: 'Bog lurker', campaignId, statBlock: {} } });
  await prisma.creatureFavorite.create({ data: { campaignId, userId: gm.id, creatureId: creature.id } });
  await prisma.tokenTemplate.create({ data: { name: 'Barrel', campaignId, notes: 'false bottom' } });
  templateId = (await prisma.characterTemplate.create({ data: { name: 'Scout', data: {}, createdById: gm.id } })).id;
});

beforeEach(async () => {
  jest.replaceProperty(SIGN_IN_ASKED, 'againAfterMs', 0);
  await prisma.campaignMembership.deleteMany({ where: { campaignId } });
  await prisma.campaignMembership.createMany({
    data: [{ userId: gm.id, campaignId, role: 'GM', characterIds: [] }, { userId: player.id, campaignId, role: 'PLAYER', characterIds: [characterId] }],
  });
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId, status: 'ACTIVE' } });
  await prisma.user.update({ where: { id: admin.id }, data: { platformRole: 'ADMIN' } });
});

afterEach(async () => {
  jest.restoreAllMocks();
  await backgroundWork.finished();
});

afterAll(async () => {
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: null } });
  await prisma.characterTemplate.deleteMany({ where: { id: templateId } });
  await prisma.asset.deleteMany({ where: { uploadedById: gm.id } });
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gm.id, player.id, admin.id]);
  await prisma.$disconnect();
});

type Loss = [what: string, lose: () => Promise<unknown>, answered?: { status: number; message: string }];
const seat = (who: () => Person) => ({ userId_campaignId: { userId: who().id, campaignId } });
const leaves = (who: () => Person): Loss => ['left the campaign', () => prisma.campaignMembership.delete({ where: seat(who) })];
const isGmNoMore: Loss = ['gave the GM seat away', () => prisma.campaignMembership.update({ where: seat(() => gm), data: { role: 'PLAYER' } })];
/** Their session says otherwise until it is told, so the next request is not what this is held against. */
const isAdminNoMore: Loss = [
  'is no administrator any more', () => prisma.user.update({ where: { id: admin.id }, data: { platformRole: 'USER' } }), { status: 403, message: NOT_AN_ADMIN_MESSAGE },
];
const mayDeleteItNoMore: Loss = [isAdminNoMore[0], isAdminNoMore[1], { status: 403, message: 'Only the campaign owner or admin can delete this campaign' }];
const tableMoved: Loss = ['is not sent the token any more', () => prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: null } })];

interface Read { as: () => Person; at: () => string; losses: Loss[]; waitsFor?: 'documents' }
const inCampaign = (rest: string) => () => `/api/campaigns/${campaignId}${rest}`;
const gmsAlone = (rest: string): Read => ({ as: () => gm, at: inCampaign(rest), losses: [isGmNoMore, leaves(() => gm)] });
const picture = (type: keyof typeof KINDS, rest = ''): Read => ({
  as: () => player, at: () => `/api/assets/${KINDS[type][0]}/${assets[type]}${rest}`, losses: [leaves(() => player), tableMoved],
});

const READS: Record<string, Read> = {
  'routes/assets.ts /:id': { ...picture('TOKEN'), at: () => `/api/assets/${assets.TOKEN}` },
  'routes/assets.ts /:id/download': { ...picture('TOKEN'), at: () => `/api/assets/${assets.TOKEN}/download` },
  'routes/assets.ts /documents/:id': picture('DOCUMENT'),
  'routes/assets.ts /maps/:id': picture('MAP'),
  'routes/assets.ts /tokens/:id': picture('TOKEN'),
  'routes/assets.ts /maps/:id/thumbnail': picture('MAP', '/thumbnail'),
  'routes/assets.ts /tokens/:id/thumbnail': picture('TOKEN', '/thumbnail'),
  'routes/assets.ts /audio/:id': picture('AUDIO'),
  'routes/campaigns.ts /': { as: () => player, at: () => '/api/campaigns', losses: [leaves(() => player)] },
  'routes/campaigns.ts /:campaignId/characters': { as: () => player, at: inCampaign('/characters'), losses: [leaves(() => player)] },
  'routes/campaigns.ts /:campaignId/deletion-files': { as: () => admin, at: inCampaign('/deletion-files'), losses: [mayDeleteItNoMore], waitsFor: 'documents' },
  'routes/campaigns.ts /admin/all': { as: () => admin, at: () => '/api/campaigns/admin/all', losses: [isAdminNoMore] },
  'routes/campaigns.ts /:campaignId/export': gmsAlone('/export'),
  'routes/characterTemplates.ts /:id': { as: () => player, at: () => `/api/character-templates/${templateId}`, losses: [] },
  'routes/characters.ts /:id': { as: () => gm, at: () => `/api/characters/${characterId}`, losses: [isGmNoMore, leaves(() => gm)] },
  'routes/characters.ts /:id/validate': { as: () => player, at: () => `/api/characters/${characterId}/validate`, losses: [] },
  'routes/creatures.ts /': gmsAlone('/creatures'),
  'routes/creatures.ts /favorites/list': gmsAlone('/creatures/favorites/list'),
  'routes/maps.ts /:id/export-uvtt': { ...gmsAlone(''), at: () => `/api/campaigns/${campaignId}/maps/${mapId}/export-uvtt` },
  'routes/maps.ts /:id': { ...gmsAlone(''), at: () => `/api/campaigns/${campaignId}/maps/${mapId}` },
  'routes/maps.ts /:id/lights': { ...gmsAlone(''), at: () => `/api/campaigns/${campaignId}/maps/${mapId}/lights` },
  'routes/tokenTemplates.ts /': gmsAlone('/token-templates'),
};

it('asks every read that waits, as they are found in the source', () => {
  expect(Object.keys(READS).sort()).toEqual(waitingReads().map(({ file, path: at }) => `${file} ${at}`).sort());
});

type Agent = ReturnType<typeof request.agent>;
interface Answer { status: number; body: unknown }
const ask = async (agent: Agent, at: string): Promise<Answer> => {
  const { status, body } = await agent.get(at);
  return { status, body: body as unknown };
};

/** Has every place to read in, until they are let go. */
async function placesHeld(): Promise<() => Promise<void>> {
  let letGo = () => { /* set below */ };
  const free = new Promise<void>((resolve) => { letGo = resolve; });
  let taken = 0;
  const held = Array.from({ length: READING.inAll }, (_, nth) => inPlaceToRead(`held ${nth}`, () => { taken += 1; return free; }));
  await soon(() => taken === READING.inAll);
  return async () => { letGo(); await Promise.all(held); };
}

/** What `read` is answered where `meanwhile` happens while it waits. */
async function answeredAfter({ at, waitsFor }: Read, agent: Agent, meanwhile: () => Promise<unknown>): Promise<Answer> {
  if (waitsFor === 'documents') {
    const real = sharedDocumentPictures.readUnreadDocumentsBy;
    jest.spyOn(sharedDocumentPictures, 'readUnreadDocumentsBy').mockImplementationOnce(async (...of) => { await meanwhile(); return real(...of); });
    return ask(agent, at());
  }
  const letGo = await placesHeld();
  try {
    const answer = ask(agent, at());
    await soon(() => piecesWaiting() > 0);
    expect(piecesWaiting()).toBeGreaterThan(0);
    await meanwhile();
    await letGo();
    return await answer;
  } finally {
    await letGo();
  }
}

const reads = Object.entries(READS);
it.each(reads)('%s is answered to one who may still read it', async (_name, read) => {
  const { agent } = await signedIn(app, read.as().email);
  expect((await answeredAfter(read, agent, async () => undefined)).status).toBe(200);
});

it.each(reads)('%s is not answered to one who signed out as it waited', async (_name, read) => {
  const { agent, signOut } = await signedIn(app, read.as().email);
  expect(await answeredAfter(read, agent, signOut)).toEqual(NOT_SIGNED_IN);
});

it.each(reads.flatMap(([name, read]) => read.losses.map((loss): [string, string, Read, Loss] => [name, loss[0], read, loss])))(
  '%s is answered as one who asks only now is, to one who %s as it waited', async (_name, _what, read, [, lose, answered]) => {
    const { agent } = await signedIn(app, read.as().email);
    const before = await ask(agent, read.at());
    const answer = await answeredAfter(read, agent, lose);
    expect(answer).not.toEqual(before);
    expect(answer).toEqual(answered ? { status: answered.status, body: { error: 'Forbidden', message: answered.message } } : await ask(agent, read.at()));
  },
);

it('asks again of one that waited for its sender’s request before it, and no other', async () => {
  const { agent } = await signedIn(app, gm.email);
  const letGo = await placesHeld();
  try {
    const both = [ask(agent, inCampaign('/creatures')()), ask(agent, inCampaign('/token-templates')())];
    await soon(() => piecesWaiting() > 0);
    await isGmNoMore[1]();
    await letGo();
    expect((await Promise.all(both)).map(({ status }) => status)).toEqual([403, 403]);
  } finally {
    await letGo();
  }
});

it('lists none of the others’ files a deletion could take to its owner who gave the GM seat away meanwhile', async () => {
  const name = 'the player’s picture';
  const { id } = await prisma.asset.create({
    data: { type: 'MAP', scope: 'CAMPAIGN', campaignId, uploadedById: player.id, filename: 'none.png', originalName: 'none.png', mimeType: 'image/png', fileSize: 1, filePath: 'maps/none.png', name },
  });
  try {
    const { agent } = await signedIn(app, gm.email);
    const files = inCampaign('/deletion-files')();
    expect(await ask(agent, files)).toEqual({ status: 200, body: { files: [{ id, name, type: 'MAP' }], kept: 0 } });
    // Once each file has been judged by who they were.
    const real = assetUsage.usedOutsideCampaign;
    jest.spyOn(assetUsage, 'usedOutsideCampaign').mockImplementationOnce(async (...of) => { await isGmNoMore[1](); return real(...of); });
    expect(await ask(agent, files)).toEqual({ status: 200, body: { files: [], kept: 1 } });
  } finally {
    await prisma.asset.delete({ where: { id } });
  }
});

const GM_NO_MORE: Answer = { status: 403, body: { error: 'Forbidden', message: GM_ROLE_NEEDED_MESSAGE } };

it('cuts a list off before the rows it had not read when its reader stopped being the GM', async () => {
  // Each more than half of what is read at once.
  const large = await Promise.all(['Ash wyrm', 'Bone wyrm', 'Coal wyrm'].map((name) => prisma.creatureTemplate.create({
    data: { name, campaignId, statBlock: { traits: 'x'.repeat(300_000) } },
  })));
  const ofLarge = (ids: unknown): ids is string[] => Array.isArray(ids) && large.some(({ id }) => ids.includes(id));
  const real = appPrisma.creatureTemplate.findMany.bind(appPrisma.creatureTemplate);
  const read: string[][] = [];
  jest.spyOn(appPrisma.creatureTemplate, 'findMany').mockImplementation(((args: { where?: { id?: { in?: unknown } } }) => {
    const ids = args.where?.id?.in;
    if (!ofLarge(ids)) return real(args as never);
    read.push(ids);
    return real(args as never).then(async (rows) => { await isGmNoMore[1](); return rows; });
  }) as never);
  try {
    const { agent } = await signedIn(app, gm.email);
    await expect(ask(agent, inCampaign('/creatures')())).rejects.toThrow(/aborted|hang up|ECONNRESET/);
    expect(read).toHaveLength(1);
  } finally {
    await prisma.creatureTemplate.deleteMany({ where: { id: { in: large.map(({ id }) => id) } } });
  }
});

it('does not begin an export for one who stopped being the GM as it waited for its place', async () => {
  const { EXPORTS, placeToExport } = exportsAtOnce;
  const taken = await Promise.all(Array.from({ length: EXPORTS.data.inAll }, (_, nth) => placeToExport(`export ${nth}`, { writableNeedDrain: false, destroy: () => undefined })));
  try {
    const { agent } = await signedIn(app, gm.email);
    const asked = jest.spyOn(exportsAtOnce, 'placeToExport');
    const answer = ask(agent, inCampaign('/export')());
    await soon(() => asked.mock.calls.length > 0);
    await isGmNoMore[1]();
    taken.forEach((place) => place.isOver());
    expect(await answer).toEqual(GM_NO_MORE);
  } finally {
    taken.forEach((place) => place.isOver());
  }
});

it('sends no picture of a token to one who left the table once its map had been read', async () => {
  const { agent } = await signedIn(app, player.email);
  const real = appPrisma.map.findUnique.bind(appPrisma.map);
  jest.spyOn(appPrisma.map, 'findUnique').mockImplementation(((args: { select?: Record<string, unknown> }) => real(args as never).then(async (map) => {
    if (args.select?.tokens) await prisma.campaignMembership.deleteMany({ where: { campaignId, userId: player.id } });
    return map;
  })) as never);
  expect((await ask(agent, `/api/assets/tokens/${assets.TOKEN}`)).status).toBe(404);
});

it('lists the files a deletion could take as their owner’s to one who is only that by then', async () => {
  const own = (await createTestCampaign(admin.id, { name: 'Their own' })).id;
  const read: Read = { ...READS['routes/campaigns.ts /:campaignId/deletion-files'], at: () => `/api/campaigns/${own}/deletion-files` };
  const judged = jest.spyOn(campaignDeletion, 'campaignFilesOnDeletion');
  try {
    const { agent } = await signedIn(app, admin.email);
    expect((await answeredAfter(read, agent, isAdminNoMore[1])).status).toBe(200);
    expect(judged.mock.calls.map(([, { isAdmin }]) => isAdmin)).toEqual([true, false]);
  } finally {
    await cleanupCampaigns([own]);
  }
});
