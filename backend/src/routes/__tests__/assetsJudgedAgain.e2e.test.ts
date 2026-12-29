/**
 * What may be done with a file is asked of the file as it is when it is done.
 *
 * A delete, a move or a save of a file waits for whoever holds it, such as the
 * deletion of its campaign, which gives each file back to its uploader. The
 * GM's delete, sent before, then took a file that was the player's own, and
 * their save wrote over a document its owner had taken to Personal.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import fs from 'fs';
import type { AssetScope, AssetType, Prisma } from '@prisma/client';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns } from '../../__tests__/helpers/db';
import { askedWhileHeld } from '../../__tests__/helpers/lockWaits';
import { NOT_SIGNED_IN, signedIn } from '../../__tests__/helpers/signedIn';
import { prisma as appPrisma } from '../../config/database';
import { fileSavesWaitingFor } from '../../services/fileSaves';
import { SIGN_IN_ASKED } from '../../services/signedIn';
import { getFilePath } from '../../utils/fileUtils';
import { DRAWN_MAP_TAG } from '../../validators/assetLimits';

jest.setTimeout(30_000);

const app = createTestApp();
type Agent = ReturnType<typeof request.agent>;
type Person = { id: string; email: string; agent: Agent };
let gm: Person;
let player: Person;
let campaignId: string;
let otherId: string;

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const FOLDERS = (['MAP', 'TOKEN', 'DOCUMENT'] as const).flatMap((type) => (['CAMPAIGN', 'GLOBAL'] as const).map((scope) => [type, scope] as const));

beforeAll(async () => {
  const person = async (displayName: string): Promise<Person> => {
    const { id, email } = await createTestUser({ displayName });
    return { id, email, agent: (await signedIn(app, email)).agent };
  };
  [gm, player] = [await person('Keeper'), await person('Player')];
  [campaignId, otherId] = [(await createTestCampaign(gm.id, { name: 'Judged again' })).id, (await createTestCampaign(gm.id, { name: 'Judged again elsewhere' })).id];
});

beforeEach(async () => {
  for (const id of [campaignId, otherId]) await Promise.all([seat(gm, id, 'GM'), seat(player, id, 'PLAYER')]);
});

afterEach(async () => {
  jest.restoreAllMocks();
  await prisma.map.deleteMany({ where: { campaignId: { in: [campaignId, otherId] } } });
  const mine = { uploadedById: { in: [gm.id, player.id] } };
  for (const { filePath } of await prisma.asset.findMany({ where: mine })) fs.rmSync(filePath, { force: true });
  await prisma.asset.deleteMany({ where: mine });
  // Of a save that was refused or judged again, nothing it wrote is left.
  expect(onDisk().filter((name) => name.endsWith('.tmp'))).toEqual([]);
  await prisma.user.updateMany({ where: { id: { in: [gm.id, player.id] } }, data: { platformRole: 'USER', globalAssetManager: false } });
});

afterAll(async () => {
  await cleanupCampaigns([campaignId, otherId]);
  await cleanupUsers([gm.id, player.id]);
  await prisma.$disconnect();
});

const seat = ({ id: userId }: Person, id: string, role: 'GM' | 'PLAYER' | null): Promise<unknown> => (role === null
  ? prisma.campaignMembership.deleteMany({ where: { userId, campaignId: id } })
  : prisma.campaignMembership.upsert({ where: { userId_campaignId: { userId, campaignId: id } }, update: { role }, create: { userId, campaignId: id, role, characterIds: [] } }));

const TEXT = 'as it was';
/** A file on disk and its row, in the campaign unless it says otherwise. A document's is as read for its pictures, so no other test file's request waits where one here is awaited (waitingFor). */
async function file(type: AssetType, owner: Pick<Person, 'id'>, scope: AssetScope = 'CAMPAIGN') {
  const folder = getFilePath(type, scope === 'CAMPAIGN' ? 'CAMPAIGN' : 'GLOBAL', scope === 'CAMPAIGN' ? campaignId : undefined);
  const name = `${randomUUID()}.${type === 'DOCUMENT' ? 'md' : 'png'}`;
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(`${folder}/${name}`, TEXT);
  return prisma.asset.create({
    data: {
      type, scope, campaignId: scope === 'CAMPAIGN' ? campaignId : null, uploadedById: owner.id, filename: name, originalName: name,
      mimeType: type === 'DOCUMENT' ? 'text/markdown' : 'image/png', fileSize: TEXT.length, filePath: `${folder}/${name}`, name: 'Cellar',
      tags: type === 'MAP' ? [DRAWN_MAP_TAG] : [], picturesReadAt: type === 'DOCUMENT' ? new Date() : null,
    },
  });
}
type File = Awaited<ReturnType<typeof file>>;

const row = ({ id }: File) => prisma.asset.findUnique({ where: { id } });
const answered = ({ status, body }: request.Response) => ({ status, body: body as unknown });
const onDisk = () => FOLDERS.flatMap(([type, scope]) => {
  const folder = getFilePath(type, scope, scope === 'CAMPAIGN' ? campaignId : undefined);
  return fs.existsSync(folder) ? fs.readdirSync(folder) : [];
}).sort();

/** What the deletion of its campaign does to each file. */
const givenBack = ({ id }: File) => (tx: Prisma.TransactionClient) => tx.asset.update({ where: { id }, data: { scope: 'USER', campaignId: null } });
const held = ({ id }: File) => (tx: Prisma.TransactionClient) => tx.$queryRaw`SELECT id FROM "Asset" WHERE id = ${id} FOR UPDATE`;
const nothing = async () => undefined;

type Ask = (agent: Agent, file: File) => request.Test;
const CHANGES: [what: string, type: AssetType, ask: Ask][] = [
  ['a delete', 'MAP', (agent, { id }) => agent.delete(`/api/assets/${id}?force=true`)],
  ['a move to another campaign', 'MAP', (agent, { id }) => agent.patch(`/api/assets/${id}/scope`).send({ scope: 'CAMPAIGN', campaignId: otherId })],
  ['a save of its text', 'DOCUMENT', (agent, { id }) => agent.put(`/api/assets/documents/${id}/content`).send({ content: 'The bridge is out.' })],
  ['a save over its picture', 'MAP', (agent, { id }) => agent.put(`/api/assets/${id}/picture`).attach('file', PNG, 'cellar.png')],
];

describe.each(CHANGES)('%s, by the GM, of a file a player brought to the campaign', (what, type, ask) => {
  const refusedAs = async (file: File, asked: request.Response) => {
    const [stored, text] = [await row(file), fs.readFileSync(file.filePath, 'utf8')];
    expect(answered(asked)).toEqual(answered(await ask(gm.agent, file)));
    expect(asked.status).toBeGreaterThanOrEqual(400);
    expect(asked.status).toBeLessThan(500);
    return { stored, text };
  };

  it('is refused, once the file is the player’s own again', async () => {
    const its = await file(type, player);
    const asked = await askedWhileHeld(prisma, { lock: givenBack(its), ask: () => ask(gm.agent, its).timeout(12_000), meanwhile: nothing });
    const { stored, text } = await refusedAs(its, asked);
    expect(stored).toMatchObject({ scope: 'USER', campaignId: null, fileSize: TEXT.length });
    expect(text).toBe(TEXT);
  });

  it('is refused, once its sender is no longer the GM', async () => {
    const its = await file(type, player);
    const asked = await askedWhileHeld(prisma, { lock: held(its), ask: () => ask(gm.agent, its).timeout(12_000), meanwhile: () => seat(gm, campaignId, 'PLAYER') });
    const { stored, text } = await refusedAs(its, asked);
    expect(stored).toMatchObject({ scope: 'CAMPAIGN', campaignId, fileSize: TEXT.length });
    expect(text).toBe(TEXT);
  });

  it('is answered as of no file, once it is gone', async () => {
    const its = await file(type, player);
    const asked = await askedWhileHeld(prisma, {
      lock: (tx) => tx.asset.delete({ where: { id: its.id } }), ask: () => ask(gm.agent, its).timeout(12_000), meanwhile: nothing,
    });
    expect({ what, status: asked.status }).toEqual({ what, status: 404 });
    expect(fs.readFileSync(its.filePath, 'utf8')).toBe(TEXT);
  });

  it('is not made for one who signed out while it waited', async () => {
    jest.replaceProperty(SIGN_IN_ASKED, 'againAfterMs', 0);
    const its = await file(type, player);
    const [before, files] = [await row(its), onDisk()];
    const { agent, signOut } = await signedIn(app, gm.email);
    const asked = await askedWhileHeld(prisma, { lock: held(its), ask: () => ask(agent, its).timeout(12_000), meanwhile: signOut });
    expect(answered(asked)).toEqual(NOT_SIGNED_IN);
    expect([await row(its), fs.readFileSync(its.filePath, 'utf8'), onDisk()]).toEqual([before, TEXT, files]);
  });

  it('is made, where nothing changed while it waited', async () => {
    jest.replaceProperty(SIGN_IN_ASKED, 'againAfterMs', 0);
    const its = await file(type, player);
    const asked = await askedWhileHeld(prisma, { lock: held(its), ask: () => ask(gm.agent, its).timeout(12_000), meanwhile: nothing });
    expect({ what, status: asked.status }).toEqual({ what, status: 200 });
  });
});

it('writes nothing over a document taken to Personal while the save was in line behind another', async () => {
  const its = await file('DOCUMENT', player);
  const save = (content: string) => gm.agent.put(`/api/assets/documents/${its.id}/content`).send({ content }).then((res) => res);
  // The first save has the document's turn while it writes, and fails; the second, judged already, waits for the turn.
  let letGo!: () => void;
  const free = new Promise<void>((resolve) => { letGo = resolve; });
  let writing!: () => void;
  const started = new Promise<void>((resolve) => { writing = resolve; });
  jest.spyOn(fs.promises, 'writeFile').mockImplementationOnce(async () => {
    writing();
    await free;
    throw new Error('the disk is full');
  });
  const first = save('First.');
  await started;
  const second = save('Second.');
  try {
    for (let tries = 0; fileSavesWaitingFor(its.id) === 0 && tries < 200; tries += 1) await new Promise((resolve) => { setTimeout(resolve, 25); });
    expect(fileSavesWaitingFor(its.id)).toBe(1);
    expect((await player.agent.patch(`/api/assets/${its.id}/scope`).send({ scope: 'USER' })).status).toBe(200);
  } finally {
    letGo();
  }
  expect((await first).status).toBe(500);
  expect([(await second).status, fs.readFileSync(its.filePath, 'utf8')]).toEqual([404, TEXT]);
});

describe('a player’s file that only they use', () => {
  const ASKS: [string, Ask][] = CHANGES.slice(0, 1).map(([what, , ask]) => [what, ask]);
  ASKS.push(['a move to Personal', (agent, { id }) => agent.patch(`/api/assets/${id}/scope`).send({ scope: 'USER' })]);

  it.each(ASKS)('stays, where the GM put it on a map while %s waited', async (_what, ask) => {
    const its = await file('MAP', player);
    const imageUrl = `/api/assets/maps/${its.id}`;
    const asked = await askedWhileHeld(prisma, {
      lock: held(its), ask: () => ask(player.agent, its).timeout(12_000),
      meanwhile: () => prisma.map.create({ data: { campaignId, name: 'Cellar', imageUrl, baseLayerUrl: imageUrl, width: 10, height: 10, tokens: [], annotations: [] } }),
    });
    expect(asked.status).toBe(403);
    expect(answered(asked)).toEqual(answered(await ask(player.agent, its)));
    expect(await row(its)).toMatchObject({ scope: 'CAMPAIGN', campaignId });
  });

  it('stays, where the GM gave a token with it to someone else meanwhile', async () => {
    const its = await file('TOKEN', player);
    const token = { id: randomUUID(), name: 'Wren', imageUrl: `/api/assets/tokens/${its.id}`, position: { x: 1, y: 1 }, size: { width: 1, height: 1 }, layer: 'token', visible: true };
    const tokens = (controlledBy: string | null): Prisma.InputJsonArray => [{ ...token, controlledBy }];
    const map = await prisma.map.create({ data: { campaignId, name: 'Quay', imageUrl: '', baseLayerUrl: '', width: 10, height: 10, tokens: tokens(player.id), annotations: [] } });
    const asked = await askedWhileHeld(prisma, {
      lock: held(its), ask: () => player.agent.delete(`/api/assets/${its.id}?force=true`).timeout(12_000),
      meanwhile: () => prisma.map.update({ where: { id: map.id }, data: { tokens: tokens(null) } }),
    });
    expect(asked.status).toBe(403);
    expect(await row(its)).not.toBeNull();
  });
});

describe('who may place a file for everyone', () => {
  const ADMIN = { platformRole: 'ADMIN' } as const;
  const MANAGER = { globalAssetManager: true } as const;
  const PLACED: [string, (agent: Agent) => request.Test][] = [
    ['an upload', (agent) => agent.post('/api/assets/upload').field({ type: 'MAP', scope: 'GLOBAL', name: 'Cellar' }).attach('file', PNG, 'cellar.png')],
    ['a document', (agent) => agent.post('/api/assets/documents').send({ name: 'Notice', format: 'md', content: 'The bridge is out.', scope: 'GLOBAL' })],
  ];
  const signedInAs = async (rights: Prisma.UserUpdateInput): Promise<Agent> => {
    await prisma.user.update({ where: { id: gm.id }, data: rights });
    return (await signedIn(app, gm.email)).agent;
  };
  const lost = { platformRole: 'USER', globalAssetManager: false } as const;
  const RIGHTS: [string, Prisma.UserUpdateInput][] = [['an administrator', ADMIN], ['a manager of global assets', MANAGER]];

  it.each(RIGHTS.flatMap(([who, rights]) => PLACED.map(([what, ask]) => [what, who, rights, ask] as const)))('%s is not stored for one who was %s as it was sent', async (_what, _who, rights, ask) => {
    const agent = await signedInAs(rights);
    const before = onDisk();
    // A new row that names its uploader waits for whoever holds theirs.
    const asked = await askedWhileHeld(prisma, {
      lock: async (tx) => {
        await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${gm.id} FOR UPDATE`;
        await tx.user.update({ where: { id: gm.id }, data: lost });
      },
      ask: () => ask(agent).timeout(12_000), meanwhile: nothing,
    });
    expect(answered(asked)).toEqual({ status: 403, body: { error: 'Forbidden', message: 'Only administrators or global asset managers can upload GLOBAL assets' } });
    expect(await prisma.asset.count({ where: { uploadedById: gm.id } })).toBe(0);
    expect(onDisk()).toEqual(before);
  });

  it.each(RIGHTS)('is asked again of %s whose move there waited', async (_who, rights) => {
    const agent = await signedInAs(rights);
    const its = await file('MAP', gm, 'USER');
    const asked = await askedWhileHeld(prisma, {
      lock: held(its), ask: () => agent.patch(`/api/assets/${its.id}/scope`).send({ scope: 'GLOBAL' }).timeout(12_000),
      meanwhile: () => prisma.user.update({ where: { id: gm.id }, data: lost }),
    });
    expect(answered(asked)).toEqual({ status: 403, body: { error: 'Forbidden', message: 'Only administrators or global asset managers can change scope to or from Global' } });
    expect(await row(its)).toMatchObject({ scope: 'USER' });
  });

  it('is answered as of no campaign, when an administrator moves a file into one being deleted', async () => {
    await prisma.user.update({ where: { id: gm.id }, data: ADMIN });
    const [its, gone] = [await file('MAP', player, 'USER'), await createTestCampaign(player.id, { name: 'Going' })];
    const { agent } = await signedIn(app, gm.email);
    const move = () => agent.patch(`/api/assets/${its.id}/scope`).send({ scope: 'CAMPAIGN', campaignId: gone.id });
    const asked = await askedWhileHeld(prisma, { lock: (tx) => tx.campaign.delete({ where: { id: gone.id } }), ask: () => move().timeout(12_000), meanwhile: nothing });
    expect(answered(asked)).toEqual(answered(await move()));
    expect(asked.status).toBe(404);
    expect(await row(its)).toMatchObject({ scope: 'USER', campaignId: null });
  });

  it('is asked again of an administrator deleting another’s file', async () => {
    const agent = await signedInAs(ADMIN);
    const its = await file('MAP', player, 'USER');
    const asked = await askedWhileHeld(prisma, {
      lock: held(its), ask: () => agent.delete(`/api/assets/${its.id}?force=true`).timeout(12_000),
      meanwhile: () => prisma.user.update({ where: { id: gm.id }, data: lost }),
    });
    expect(answered(asked)).toEqual({ status: 404, body: { error: 'Not Found', message: 'Asset not found' } });
    expect(await row(its)).not.toBeNull();
  });
});

it('keeps no token picture of a player taken out of the campaign while it was on its way', async () => {
  const before = onDisk();
  const asked = await askedWhileHeld(prisma, {
    lock: (tx) => tx.$queryRaw`SELECT id FROM "Campaign" WHERE id = ${campaignId} FOR UPDATE`,
    ask: () => player.agent.post('/api/assets/upload').field({ type: 'TOKEN', scope: 'CAMPAIGN', campaignId, name: 'Wren' }).attach('file', PNG, 'wren.png').timeout(12_000),
    meanwhile: () => seat(player, campaignId, null),
  });
  expect(answered(asked)).toEqual({ status: 403, body: { error: 'Forbidden', message: 'You do not have access to this campaign' } });
  expect(await prisma.asset.count({ where: { uploadedById: player.id } })).toBe(0);
  expect(onDisk()).toEqual(before);
});

it('says that a file kept changing, once a delete of it has been judged five times', async () => {
  const its = await file('MAP', player);
  // Each time the delete comes to the file, it is in the other campaign from the one it was judged in.
  const real = appPrisma.$transaction.bind(appPrisma) as (...args: unknown[]) => Promise<unknown>;
  let tries = 0;
  jest.spyOn(appPrisma, '$transaction').mockImplementation((async (...args: unknown[]) => {
    tries += 1;
    await prisma.asset.update({ where: { id: its.id }, data: { campaignId: tries % 2 ? otherId : campaignId } });
    return real(...args);
  }) as never);
  const asked = await gm.agent.delete(`/api/assets/${its.id}?force=true`);
  expect(tries).toBe(5);
  expect(answered(asked)).toEqual({ status: 409, body: { error: 'Conflict', code: 'ASSET_CHANGED', message: 'This file changed while your request waited, so nothing was done. Load the library again, then try once more.' } });
  expect(await row(its)).not.toBeNull();
});

it('deletes a player’s file though someone who has left keeps saving a document with and without it', async () => {
  const its = await file('MAP', player);
  const left = await createTestUser({ displayName: 'Left' });
  try {
    const note = await file('DOCUMENT', left);
    await prisma.asset.update({ where: { id: note.id }, data: { scope: 'USER', campaignId: null } });
    const real = appPrisma.$transaction.bind(appPrisma) as (...args: unknown[]) => Promise<unknown>;
    let tries = 0;
    jest.spyOn(appPrisma, '$transaction').mockImplementation((async (...args: unknown[]) => {
      tries += 1;
      const names = { documentId: note.id, pictureId: its.id };
      if (tries % 2) await prisma.documentPicture.create({ data: names });
      else await prisma.documentPicture.deleteMany({ where: names });
      return real(...args);
    }) as never);
    const asked = await player.agent.delete(`/api/assets/${its.id}?force=true`);
    expect({ status: asked.status, tries }).toEqual({ status: 200, tries: 1 });
    expect(await row(its)).toBeNull();
    fs.rmSync(note.filePath, { force: true });
  } finally {
    await cleanupUsers([left.id]);
  }
});
