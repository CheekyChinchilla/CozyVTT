/**
 * Deleting a campaign or an account while someone has a row it needs.
 *
 * The deletion waited in the database for that row with no limit, on a
 * connection of its own, and was not answered until the row was free. Now it
 * waits as long as it may, holding nothing, and one that gives up has deleted
 * nothing: no row, and no file.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';

const UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cozyvtt-deletions-waited-for-'));
process.env.UPLOAD_DIR = UPLOAD_DIR;

import { randomUUID } from 'crypto';
import type { Prisma } from '@prisma/client';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { takeRows, untilBlockedBy, waitingFor } from '../../__tests__/helpers/lockWaits';
import { ACCOUNT_DELETION, FILE_REMOVAL, personalFilesBeingRemoved, removePersonalFiles } from '../../services/accountDeletion';
import { CAMPAIGN_DELETION } from '../../services/campaignDeletion';
import { changesWaiting, WAITING_TRANSACTION } from '../../services/changeThatWaits';
import { NOT_MADE } from '../../utils/refused';
import { prisma as appPrisma } from '../../config/database';
import { getFilePath } from '../../utils/fileUtils';

/** As many as the connections the server has, and more than it has in a test. */
const MANY = 10;

type Agent = ReturnType<typeof request.agent>;
type Lock = (tx: Prisma.TransactionClient) => Promise<unknown>;

const app = createTestApp();
let admin: Agent;
let adminId = '';
/** The campaign the accounts to delete are players of. Nobody deletes it. */
let tableId = '';
let campaignIds: string[] = [];
let userIds: string[] = [];

async function signedIn(displayName: string, role: 'USER' | 'ADMIN' = 'USER'): Promise<{ id: string; agent: Agent }> {
  const { id, email } = await createTestUser({ displayName, role });
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email, password: TEST_PASSWORD })).status).toBe(200);
  return { id, agent };
}

async function campaignOf(gmId: string, name: string): Promise<string> {
  const { id } = await createTestCampaign(gmId, { name });
  await prisma.campaignMembership.create({ data: { userId: gmId, campaignId: id, role: 'GM', characterIds: [] } });
  return id;
}

beforeAll(async () => {
  ({ id: adminId, agent: admin } = await signedIn('Keeper', 'ADMIN'));
  tableId = await campaignOf(adminId, 'The long table');
});

afterEach(async () => {
  jest.restoreAllMocks();
  await personalFilesBeingRemoved.finished();
  await cleanupCampaigns(campaignIds);
  await prisma.asset.deleteMany({ where: { filePath: { startsWith: UPLOAD_DIR } } });
  await prisma.message.deleteMany({ where: { campaignId: tableId } });
  await cleanupUsers(userIds);
  [campaignIds, userIds] = [[], []];
  fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
  fs.mkdirSync(UPLOAD_DIR);
});

afterAll(async () => {
  await cleanupCampaigns([tableId]);
  await cleanupUsers([adminId]);
  await prisma.$disconnect();
  fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
});

/** A map picture on disk and its row, in a campaign or in its uploader's own library. */
async function picture(uploadedById: string | null, campaignId: string | null): Promise<string> {
  const folder = getFilePath('MAP', campaignId ? 'CAMPAIGN' : 'GLOBAL', campaignId ?? undefined);
  const name = `${randomUUID()}.png`;
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(`${folder}/${name}`, 'as it was');
  return (await prisma.asset.create({
    data: {
      type: 'MAP', scope: campaignId ? 'CAMPAIGN' : 'USER', campaignId, uploadedById, filename: name, originalName: name,
      mimeType: 'image/png', fileSize: 9, filePath: `${folder}/${name}`, name: 'Cellar',
    },
  })).id;
}

const onDisk = () => fs.readdirSync(UPLOAD_DIR, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map(({ parentPath, name }) => path.join(parentPath, name)).sort();
const pause = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });
const answered = ({ status, body }: request.Response) => ({ status, body: body as unknown });
const gaveUp = { status: 503, body: { error: 'Service Unavailable', message: NOT_MADE.tooLong } };

/** Everything of the campaigns and the accounts under test. */
const stored = async () => ({
  campaigns: await prisma.campaign.findMany({ where: { id: { in: [...campaignIds, tableId] } }, include: { maps: { orderBy: { id: 'asc' } }, messages: { orderBy: { id: 'asc' } }, memberships: { orderBy: { userId: 'asc' } } }, orderBy: { id: 'asc' } }),
  users: await prisma.user.findMany({ where: { id: { in: userIds } }, include: { characters: { orderBy: { id: 'asc' } } }, orderBy: { id: 'asc' } }),
  files: await prisma.asset.findMany({ where: { filePath: { startsWith: UPLOAD_DIR } }, orderBy: { id: 'asc' } }),
  onDisk: onDisk(),
});

/** What `ask` is answered while someone has the rows, and whether it still waits for them by then. */
async function askedWhileTaken(lock: Lock, ask: () => request.Test): Promise<ReturnType<typeof answered>> {
  const hold = takeRows(prisma, lock);
  const pid = await hold.taken();
  try {
    const answer = answered(await ask().timeout(5_000));
    expect(await waitingFor(prisma, pid)).toEqual([]);
    return answer;
  } finally {
    await hold.letGo();
  }
}

describe('the deletion of a campaign', () => {
  /** A campaign with a map, a message and two files, one of which is asked to go with it. */
  async function campaign() {
    const id = await campaignOf(adminId, 'To be deleted');
    campaignIds.push(id);
    const map = await prisma.map.create({ data: { campaignId: id, name: 'Mill', imageUrl: '', baseLayerUrl: '', width: 5, height: 5, tokens: [], annotations: [] } });
    const message = await prisma.message.create({ data: { campaignId: id, userId: adminId, type: 'GM', content: 'Who goes there?' } });
    return { id, map: map.id, message: message.id, goes: await picture(adminId, id), stays: await picture(adminId, id) };
  }
  type Made = Awaited<ReturnType<typeof campaign>>;
  const remove = ({ id, goes }: Made) => admin.delete(`/api/campaigns/${id}`).send({ deleteFiles: [goes] });

  const HELD: [what: string, lock: (made: Made) => Lock][] = [
    ['its own row', ({ id }) => (tx) => tx.$queryRaw`SELECT id FROM "Campaign" WHERE id = ${id} FOR UPDATE`],
    ['a file that is to go with it', ({ goes }) => (tx) => tx.$queryRaw`SELECT id FROM "Asset" WHERE id = ${goes} FOR UPDATE`],
    ['a file that is to stay', ({ stays }) => (tx) => tx.$queryRaw`SELECT id FROM "Asset" WHERE id = ${stays} FOR UPDATE`],
    ['one of its maps', ({ map }) => (tx) => tx.$queryRaw`SELECT id FROM "Map" WHERE id = ${map} FOR UPDATE`],
    ['one of its messages', ({ message }) => (tx) => tx.$queryRaw`SELECT id FROM "Message" WHERE id = ${message} FOR UPDATE`],
  ];

  it.each(HELD)('that gives up on %s says so and deletes nothing', async (_what, lock) => {
    jest.replaceProperty(CAMPAIGN_DELETION, 'timeout', 700);
    const made = await campaign();
    const before = await stored();
    expect(await askedWhileTaken(lock(made), () => remove(made))).toEqual(gaveUp);
    expect(await stored()).toEqual(before);

    jest.restoreAllMocks();
    expect(answered(await remove(made))).toEqual({ status: 200, body: { message: 'Campaign deleted successfully', deletedFiles: 1 } });
    expect(await prisma.asset.findMany({ where: { id: { in: [made.goes, made.stays] } }, select: { id: true, scope: true, campaignId: true } })).toEqual([{ id: made.stays, scope: 'USER', campaignId: null }]);
    expect(onDisk()).toHaveLength(1);
  });

  it('waits where it is for a row it comes to after those, and is not sent back to its start', async () => {
    const made = await campaign();
    const hold = takeRows(prisma, (tx) => tx.$queryRaw`SELECT id FROM "Message" WHERE id = ${made.message} FOR UPDATE`);
    const pid = await hold.taken();
    const sent = remove(made).then(answered);
    try {
      await untilBlockedBy(prisma, pid, 'the deletion');
      await pause(300);
      expect({ inPlace: (await waitingFor(prisma, pid)).length, outside: changesWaiting() }).toEqual({ inPlace: 1, outside: 0 });
    } finally {
      await hold.letGo();
      await sent;
    }
    expect((await sent).status).toBe(200);
  });

  it('leaves the database to everyone else while many wait, and each is deleted once its files are free', async () => {
    const made: Made[] = [];
    for (let n = 0; n < MANY; n += 1) made.push(await campaign());
    const hold = takeRows(prisma, (tx) => tx.asset.updateMany({ where: { id: { in: made.map(({ goes }) => goes) } }, data: { description: 'Held' } }));
    await hold.taken();
    const sent = made.map((one) => remove(one).then(answered));
    try {
      await pause(500);
      expect((await admin.get(`/api/campaigns/${tableId}`).timeout(3_000)).status).toBe(200);
    } finally {
      await hold.letGo();
      await Promise.all(sent);
    }
    expect(await Promise.all(sent)).toEqual(made.map(() => ({ status: 200, body: { message: 'Campaign deleted successfully', deletedFiles: 1 } })));
    expect(await prisma.campaign.count({ where: { id: { in: campaignIds } } })).toBe(0);
    expect(onDisk()).toHaveLength(MANY);
  });
});

describe('the deletion of an account', () => {
  /** A player with a character, a file of the campaign and one of their own. */
  async function player() {
    const { id, agent } = await signedIn('Leaver');
    userIds.push(id);
    await prisma.campaignMembership.create({ data: { userId: id, campaignId: tableId, role: 'PLAYER', characterIds: [] } });
    const character = await prisma.character.create({ data: { userId: id, name: 'Miller', gameSystem: 'HORROR_D100', data: {} } });
    return { id, agent, character: character.id, shared: await picture(id, tableId), own: await picture(id, null) };
  }
  type Made = Awaited<ReturnType<typeof player>>;
  const byThemselves = ({ agent }: Made) => agent.delete('/api/auth/account').send({ password: TEST_PASSWORD });
  const byAnAdmin = ({ id }: Made) => admin.delete(`/api/users/${id}`);

  const HELD: [what: string, lock: (made: Made) => Lock][] = [
    ['a file they uploaded to a campaign', ({ shared }) => (tx) => tx.$queryRaw`SELECT id FROM "Asset" WHERE id = ${shared} FOR UPDATE`],
    ['their character', ({ character }) => (tx) => tx.$queryRaw`SELECT id FROM "Character" WHERE id = ${character} FOR UPDATE`],
  ];
  const ASKED: [who: string, ask: (made: Made) => request.Test, success: string][] = [
    ['by the person', byThemselves, 'Account deleted successfully'],
    ['by an administrator', byAnAdmin, 'User deleted successfully'],
  ];

  describe.each(ASKED)('%s', (_who, ask, success) => {
    it.each(HELD)('that gives up on %s says so and changes nothing', async (_what, lock) => {
      jest.replaceProperty(ACCOUNT_DELETION, 'timeout', 700);
      const made = await player();
      const before = await stored();
      expect(await askedWhileTaken(lock(made), () => ask(made))).toEqual(gaveUp);
      expect(await stored()).toEqual(before);
      expect((await made.agent.get('/api/auth/me')).status).toBe(200);

      jest.restoreAllMocks();
      expect(answered(await ask(made))).toMatchObject({ status: 200, body: { message: success } });
      await personalFilesBeingRemoved.finished();
      expect(await prisma.user.count({ where: { id: made.id } })).toBe(0);
      expect(await prisma.asset.findMany({ where: { id: { in: [made.shared, made.own] } }, select: { id: true, uploadedById: true } })).toEqual([{ id: made.shared, uploadedById: null }]);
      expect(onDisk()).toHaveLength(1);
    });
  });

  describe('of someone with many files of their own', () => {
    const FILES = 120;
    /** How often the server has looked at what uses files: each look reads the tokens saved as templates once. */
    const looks = (ms = 0) => {
      const read = appPrisma.tokenTemplate.findMany.bind(appPrisma.tokenTemplate);
      return jest.spyOn(appPrisma.tokenTemplate, 'findMany').mockImplementation(((args: never) => pause(ms).then(() => read(args))) as never);
    };
    async function collector() {
      const made = await player();
      await prisma.asset.createMany({
        data: Array.from({ length: FILES }, (_, n) => ({
          type: 'MAP' as const, scope: 'USER' as const, uploadedById: made.id, filename: `${n}.png`, originalName: `${n}.png`, mimeType: 'image/png', fileSize: 9, filePath: `${UPLOAD_DIR}/none-${n}.png`, name: `Plan ${n}`,
        })),
      });
      return made;
    }

    it.each(ASKED)('%s looks at what uses them many at a time', async (_who, ask) => {
      const made = await collector();
      const looked = looks();
      expect((await ask(made)).status).toBe(200);
      // Three, and what their removal has looked at by the time the answer is here.
      expect(looked.mock.calls.length).toBeLessThan(FILES / 4);
      jest.restoreAllMocks();
      await personalFilesBeingRemoved.finished();
      expect(await prisma.asset.findMany({ where: { filePath: { startsWith: UPLOAD_DIR } }, select: { id: true } })).toEqual([{ id: made.shared }]);
    });

    it.each(ASKED)('%s says so and changes nothing where looking at them takes all its time', async (_who, ask) => {
      const made = await collector();
      const before = await stored();
      jest.replaceProperty(ACCOUNT_DELETION, 'timeout', 100);
      const looked = looks(150);
      expect(answered(await ask(made))).toEqual(gaveUp);
      expect(looked).toHaveBeenCalledTimes(1);
      expect(await stored()).toEqual(before);
    });
  });

  it('leaves the database to everyone else while many wait, and each is deleted once its files are free', async () => {
    const made: Made[] = [];
    for (let n = 0; n < MANY; n += 1) made.push(await player());
    const hold = takeRows(prisma, (tx) => tx.asset.updateMany({ where: { id: { in: made.map(({ shared }) => shared) } }, data: { description: 'Held' } }));
    await hold.taken();
    const sent = made.map((one) => byAnAdmin(one).then(({ status }) => status));
    try {
      await pause(500);
      expect((await admin.get(`/api/campaigns/${tableId}`).timeout(3_000)).status).toBe(200);
    } finally {
      await hold.letGo();
      await Promise.all(sent);
    }
    // All of them go on at the moment the rows are free, and the database may refuse one for overlapping the
    // others as many times as it is tried (utils/serializable.ts): that one is answered 500 with nothing
    // deleted, and is asked again as its administrator would ask.
    const answers = await Promise.all(sent);
    for (const [n, status] of answers.entries()) {
      if (status === 500) answers[n] = (await byAnAdmin(made[n])).status;
    }
    expect(answers).toEqual(made.map(() => 200));
    expect(await prisma.user.count({ where: { id: { in: userIds } } })).toBe(0);
  });

  it('removes their own files once nobody has them, and leaves the database to everyone else until then', async () => {
    const files: string[] = [];
    for (let n = 0; n < MANY; n += 1) files.push(await picture(null, null));
    const hold = takeRows(prisma, (tx) => tx.asset.updateMany({ where: { id: { in: files } }, data: { description: 'Held' } }));
    await hold.taken();
    const removals = files.map((id) => removePersonalFiles([{ id, type: 'MAP' }]));
    try {
      await pause(500);
      expect((await admin.get(`/api/campaigns/${tableId}`).timeout(3_000)).status).toBe(200);
      expect(onDisk()).toHaveLength(MANY);
    } finally {
      await hold.letGo();
      await Promise.all(removals);
    }
    expect(await prisma.asset.count({ where: { id: { in: files } } })).toBe(0);
    expect(onDisk()).toEqual([]);
  });

  it('removes the files nobody has at once, and one that somebody has when it is free, however long after', async () => {
    // Longer than any change somebody waits for the answer to goes on asking.
    jest.replaceProperty(WAITING_TRANSACTION, 'timeout', 100);
    const [held, ...free] = [await picture(null, null), await picture(null, null), await picture(null, null)];
    const hold = takeRows(prisma, (tx) => tx.$queryRaw`SELECT id FROM "Asset" WHERE id = ${held} FOR UPDATE`);
    await hold.taken();
    const removal = removePersonalFiles([held, ...free].map((id) => ({ id, type: 'MAP' })));
    const left = () => prisma.asset.findMany({ where: { id: { in: [held, ...free] } }, select: { id: true } });
    try {
      // A file leaves the disk once its row has gone, so the row is gone a moment before the file is.
      for (let tries = 0; ((await left()).length > 1 || onDisk().length > 1) && tries < 40; tries += 1) await pause(25);
      expect(await left()).toEqual([{ id: held }]);
      expect(onDisk()).toHaveLength(1);
      await pause(300);
    } finally {
      await hold.letGo();
      await removal;
    }
    expect(await left()).toEqual([]);
    expect(onDisk()).toEqual([]);
  });

  it('tells the administrators of one of their own files that somebody had all the while', async () => {
    jest.replaceProperty(FILE_REMOVAL, 'timeout', 200);
    const id = await picture(null, null);
    const hold = takeRows(prisma, (tx) => tx.$queryRaw`SELECT id FROM "Asset" WHERE id = ${id} FOR UPDATE`);
    await hold.taken();
    try {
      await removePersonalFiles([{ id, type: 'MAP' }]);
    } finally {
      await hold.letGo();
    }
    expect(onDisk()).toHaveLength(1);
    const logged = await prisma.systemLog.findMany({ where: { context: { path: ['assetId'], equals: id } }, select: { level: true, message: true } });
    await prisma.systemLog.deleteMany({ where: { context: { path: ['assetId'], equals: id } } });
    expect(logged).toEqual([{ level: 'WARNING', message: 'Could not delete "Cellar", a personal file of a deleted account that nothing uses. It has no owner now, so only an admin can see it and delete it' }]);
  });

  it('keeps one of their own files that an administrator put in a campaign meanwhile', async () => {
    const id = await picture(null, null);
    let removal: Promise<void> | undefined;
    const hold = takeRows(prisma, (tx) => tx.asset.update({ where: { id }, data: { scope: 'CAMPAIGN', campaignId: tableId } }));
    try {
      const pid = await hold.taken();
      removal = removePersonalFiles([{ id, type: 'MAP' }]);
      await untilBlockedBy(prisma, pid, 'the removal');
    } finally {
      await hold.letGo();
    }
    await removal;
    expect(await prisma.asset.findUnique({ where: { id }, select: { scope: true, campaignId: true } })).toEqual({ scope: 'CAMPAIGN', campaignId: tableId });
    expect(onDisk()).toHaveLength(1);
  });
});
