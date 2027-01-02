/**
 * How much of a campaign an export has in memory.
 *
 * A campaign may have hundreds of maps of megabytes each, and anybody may
 * export the campaigns they make. So an export reads one map at a time, each
 * once the one before it has been taken by whoever downloads the archive, and
 * only so many exports at once are at the part that holds campaign data. One
 * more waits for a while and is then refused, with nothing sent; one that is
 * at its pictures, which are read from the disk piece by piece, is in nobody's
 * way.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { Writable } from 'stream';

const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), 'cozyvtt-export-in-turn-'));
process.env.UPLOAD_DIR = path.join(SCRATCH, 'uploads');

import { importCampaign } from '../campaignImporter';
import { NOT_A_MEMBER, Refused } from '../../utils/refused';
import { ExportTooLargeError, prepareCampaignExport } from '../campaignExporter';
import { EndedForOthers, EXPORTS } from '../exportsAtOnce';
import { isForWantOfPlace } from '../../utils/longWork';
import { prisma, createTestUser, createTestCampaign, cleanupUsers } from '../../__tests__/helpers/db';
import { readZip } from '../../__tests__/helpers/zipFixtures';
import * as archiveSize from '../../utils/campaignArchiveSize';

jest.setTimeout(60_000);

const kept = structuredClone(EXPORTS);
const userIds: string[] = [];

/** Somebody with a campaign of `maps` maps, each of which takes well over what a stream holds back. */
async function campaignOf(maps: number): Promise<{ userId: string; campaignId: string }> {
  const userId = (await createTestUser({ displayName: 'Export In Turn' })).id;
  userIds.push(userId);
  const campaignId = (await createTestCampaign(userId, { name: 'Long Road' })).id;
  await prisma.campaignMembership.create({ data: { userId, campaignId, role: 'GM', characterIds: [] } });
  for (let i = 0; i < maps; i++) await mapOf(campaignId, `Stage ${i + 1}`);
  return { userId, campaignId };
}

/** Text that takes about as much room packed as it does unpacked. */
const unpackable = (length: number): string => Array.from({ length }, () => String.fromCharCode(33 + Math.floor(Math.random() * 90))).join('').replace(/["\\]/g, '.');
/** One for each token of a map. Each map is packed on its own, so it takes no less room for having the texts of another. */
const NOTES = Array.from({ length: 100 }, () => unpackable(5_000));

const mapOf = (campaignId: string, name: string) => prisma.map.create({
  data: {
    campaignId, name, imageUrl: '', baseLayerUrl: '', width: 20, height: 20, gridSize: 50, annotations: [],
    tokens: NOTES.map((notes, i) => ({
      id: `t${i}`, name: `Walker ${i}`, imageUrl: '', position: { x: i % 20, y: 1 }, size: { width: 1, height: 1 }, layer: 'token', notes,
    })),
  },
});

/** Gives the campaign's maps a picture of `bytes` as their own. */
async function pictureOn({ userId, campaignId }: { userId: string; campaignId: string }, filename: string, bytes: number): Promise<void> {
  const dir = path.join(SCRATCH, 'uploads');
  await fs.promises.mkdir(dir, { recursive: true });
  const filePath = path.join(dir, filename);
  await fs.promises.writeFile(filePath, Buffer.alloc(bytes, 7));
  const { id } = await prisma.asset.create({
    data: { type: 'MAP', scope: 'CAMPAIGN', campaignId, uploadedById: userId, filename, originalName: filename, mimeType: 'image/png', fileSize: bytes, filePath, name: filename },
  });
  await prisma.map.updateMany({ where: { campaignId }, data: { imageUrl: `/api/assets/maps/${id}`, baseLayerUrl: `/api/assets/maps/${id}` } });
}

/** Somebody who downloads: takes `bytes`, then nothing until `goOn`. */
class Downloader extends Writable {
  readonly chunks: Buffer[] = [];
  taken = 0;
  private held: (() => void) | null = null;
  constructor(private left: number) { super({ highWaterMark: 1 }); }
  override _write(chunk: Buffer, _encoding: BufferEncoding, done: () => void): void {
    this.chunks.push(chunk);
    this.taken += chunk.length;
    if (this.taken < this.left) done();
    else this.held = done;
  }
  goOn(bytes = Infinity): void {
    this.left = bytes;
    this.held?.();
    this.held = null;
  }
  async file(name: string): Promise<string> {
    const file = path.join(SCRATCH, name);
    await fs.promises.writeFile(file, Buffer.concat(this.chunks));
    return file;
  }
}

const exportTo = async (out: Writable, { userId, campaignId }: { userId: string; campaignId: string }) =>
  (await prepareCampaignExport(campaignId, { userId, isAdmin: false })).writeTo(out);

const until = async (isSo: () => boolean): Promise<void> => {
  for (let tries = 0; tries < 500 && !isSo(); tries++) await new Promise((resolve) => setTimeout(resolve, 10));
  expect(isSo()).toBe(true);
};

afterEach(() => {
  jest.restoreAllMocks();
  Object.assign(EXPORTS, structuredClone(kept));
});
afterAll(async () => {
  await prisma.campaign.deleteMany({ where: { ownerId: { in: userIds } } });
  await cleanupUsers(userIds);
  await prisma.$disconnect();
  fs.rmSync(SCRATCH, { recursive: true, force: true });
});

it('reads a map once those before it have been taken', async () => {
  const whose = await campaignOf(6);
  const slow = new Downloader(1_000);
  const written = exportTo(slow, whose);
  await until(() => slow.taken >= 1_000);
  // While the first map is on its way: the last has not been read yet.
  await prisma.map.updateMany({ where: { campaignId: whose.campaignId, name: 'Stage 6' }, data: { name: 'Stage 6, as it is now' } });
  slow.goOn();
  await written;

  const file = await slow.file('in-turn.cozyvtt');
  const maps = (await readZip(file)).filter((entry) => entry.path.startsWith('maps/')).map((entry) => (JSON.parse(entry.data.toString('utf8')) as { name: string }).name);
  expect(maps).toEqual(['Stage 1', 'Stage 2', 'Stage 3', 'Stage 4', 'Stage 5', 'Stage 6, as it is now']);
  // And it is an archive as any other.
  const imported = await importCampaign(file, whose.userId);
  expect(imported).toMatchObject({ mapCount: 6, tokenCount: 600 });
});

it('leaves out a map deleted while the archive was written, which an import says', async () => {
  const whose = await campaignOf(4);
  const slow = new Downloader(1_000);
  const written = exportTo(slow, whose);
  await until(() => slow.taken >= 1_000);
  await prisma.map.deleteMany({ where: { campaignId: whose.campaignId, name: 'Stage 3' } });
  slow.goOn();
  await written;

  const imported = await importCampaign(await slow.file('deleted.cozyvtt'), whose.userId);
  expect(imported.mapCount).toBe(3);
  expect(JSON.stringify(imported.skipped)).toContain('Its file is missing from the archive.');
});

/** What is written of the names in an archive of three maps with one picture, in their order. */
const FILES = ['campaign.json', 'maps/map-0.json', 'maps/map-1.json', 'maps/map-2.json', 'assets/asset-manifest.json', '.png'];

it('asks before each file whether whoever downloads it may have it still, and reads no more once they may not', async () => {
  const whose = await campaignOf(3);
  await pictureOn(whose, 'cellar.png', 1_000);
  const asked = { before: 0, meanwhile: 0 };
  /** What came of an export whose sender is refused the `last` time they are asked for with part of the archive on its way. */
  const exportedUntil = async (last: number): Promise<{ names: string[]; error?: unknown }> => {
    Object.assign(asked, { before: 0, meanwhile: 0 });
    let isOnItsWay = false;
    const orStop = async () => {
      asked[isOnItsWay ? 'meanwhile' : 'before'] += 1;
      if (asked.meanwhile >= last) throw new Refused(NOT_A_MEMBER);
    };
    const out = new Downloader(Infinity);
    const prepared = await prepareCampaignExport(whose.campaignId, { userId: whose.userId, isAdmin: false }, { orStop });
    const error: unknown = await prepared.writeTo(out, () => { isOnItsWay = true; }).then(() => undefined, (reason: unknown) => reason);
    const text = Buffer.concat(out.chunks).toString('latin1');
    return { error, names: FILES.filter((name) => text.includes(name)) };
  };

  // The settings, three maps, the list of files and the picture: each asked for once as it is added up or begun, and once as it is read.
  const whole = await exportedUntil(Infinity);
  expect(whole.error).toBeUndefined();
  expect(whole.names).toEqual(FILES);
  expect(asked).toEqual({ before: 6, meanwhile: 6 });

  const atSecondMap = await exportedUntil(3);
  expect(atSecondMap.error).toBeInstanceOf(Refused);
  expect(atSecondMap.names).not.toContain('maps/map-2.json');
  const atPicture = await exportedUntil(6);
  expect(atPicture.error).toBeInstanceOf(Refused);
  expect(atPicture.names).toEqual(FILES.slice(0, -1));
});

it('refuses one more than may be at their campaign data at once, with nothing sent, and lets it in once there is room', async () => {
  EXPORTS.data.inAll = 2;
  EXPORTS.waitMs = 300;
  const [first, second, third] = [await campaignOf(3), await campaignOf(3), await campaignOf(3)];
  const [slow, slower, late] = [new Downloader(1_000), new Downloader(1_000), new Downloader(Infinity)];
  const under = [exportTo(slow, first), exportTo(slower, second)];
  await until(() => slow.taken >= 1_000 && slower.taken >= 1_000);

  const refusal = await exportTo(late, third).catch((error: unknown) => error);
  expect(isForWantOfPlace(refusal)).toBe(true);
  expect(late.taken).toBe(0);
  expect(late.destroyed).toBe(false);

  EXPORTS.waitMs = 20_000;
  const waiting = exportTo(late, third);
  slow.goOn();
  await waiting;
  expect((await readZip(await late.file('late.cozyvtt'))).filter((entry) => entry.path.startsWith('maps/'))).toHaveLength(3);
  slower.goOn();
  await Promise.all(under);
});

it('ends the one that keeps its place longest for a slow reader where somebody waits for one', async () => {
  EXPORTS.data.inAll = 2;
  EXPORTS.keptWhileOthersWait.data.forReader = 200;
  const [first, second, third] = [await campaignOf(3), await campaignOf(3), await campaignOf(1)];
  const [slow, slower, late] = [new Downloader(1_000), new Downloader(1_000), new Downloader(Infinity)];
  const cutOff = exportTo(slow, first).catch((error: unknown) => error);
  await until(() => slow.taken >= 1_000);
  const goesOn = exportTo(slower, second);
  await until(() => slower.taken >= 1_000);

  await exportTo(late, third);
  expect((await readZip(await late.file('late-in.cozyvtt'))).map((entry) => entry.path)).toContain('maps/map-0.json');
  expect(await cutOff).toBeInstanceOf(EndedForOthers);
  expect([slow.destroyed, slower.destroyed]).toEqual([true, false]);
  slower.goOn();
  await goesOn;
});

it('ends one that takes longer over its pictures than any export may, and lets its owner export again', async () => {
  EXPORTS.allMs = 1_500;
  const whose = await campaignOf(1);
  await pictureOn(whose, 'endless.png', 4_000_000);
  const stuck = new Downloader(2_000_000);
  await expect(exportTo(stuck, whose)).rejects.toThrow(/took longer than/);
  expect(stuck.destroyed).toBe(true);
  EXPORTS.allMs = kept.allMs;
  await exportTo(new Downloader(Infinity), whose);
});

it('is in nobody\'s way once it is at its pictures', async () => {
  EXPORTS.data.inAll = 1;
  EXPORTS.waitMs = 2_000;
  const whose = await campaignOf(1);
  await pictureOn(whose, 'long.png', 4_000_000);

  const slow = new Downloader(2_000_000);
  const written = exportTo(slow, whose);
  await until(() => slow.taken >= 2_000_000);
  const other = new Downloader(Infinity);
  await exportTo(other, await campaignOf(1));
  expect((await readZip(await other.file('other.cozyvtt'))).map((entry) => entry.path)).toContain('maps/map-0.json');
  slow.goOn();
  await written;
});

it('ends an export whose campaign data is not taken in time, and gives its place to the next', async () => {
  EXPORTS.data.inAll = 1;
  EXPORTS.dataMs = 300;
  const stuck = new Downloader(1_000);
  await expect(exportTo(stuck, await campaignOf(3))).rejects.toThrow(/took longer than/);
  expect(stuck.destroyed).toBe(true);
  EXPORTS.dataMs = kept.dataMs;
  await exportTo(new Downloader(Infinity), await campaignOf(1));
});

it('refuses a campaign whose data alone passes the limit without reading the rest of it', async () => {
  const whose = await campaignOf(5);
  jest.spyOn(archiveSize, 'getCampaignArchiveSizeLimit').mockResolvedValue(700_000);
  const read = jest.spyOn(prisma.map, 'findUnique');
  const refusal = await prepareCampaignExport(whose.campaignId, { userId: whose.userId, isAdmin: false }).catch((error: unknown) => error);
  expect(refusal).toBeInstanceOf(ExportTooLargeError);
  expect(String(refusal)).toMatch(/maps, creatures and templates alone/);
  expect(read.mock.calls.length).toBeLessThan(4);
});

it('refuses a campaign with a map an import would not read, for all it would hold once it is read', async () => {
  const whose = await campaignOf(1);
  const crowded = Array.from({ length: 100 }, (_, i) => ({
    id: `t${i}`, name: 'Crowd', imageUrl: '', position: { x: 1, y: 1 }, size: { width: 1, height: 1 }, layer: 'token', extra: Array.from({ length: 8_000 }, () => []),
  }));
  await prisma.map.updateMany({ where: { campaignId: whose.campaignId }, data: { tokens: crowded } });
  await expect(prepareCampaignExport(whose.campaignId, { userId: whose.userId, isAdmin: false })).rejects.toThrow(
    "The map data in this campaign's archive would hold more entries than one part of a campaign archive can. Remove some, then export again.",
  );
});

it('writes its data files as one piece of text would be', async () => {
  const whose = await campaignOf(1);
  await prisma.creatureTemplate.createMany({
    data: Array.from({ length: 45 }, (_, i) => ({
      campaignId: whose.campaignId, createdById: whose.userId, name: `Marsh "hen" ${i}\n`, source: 'custom', statBlock: { ac: 10 + i, notes: 'a\nb', list: [], none: {} },
    })),
  });
  await prisma.tokenTemplate.create({ data: { campaignId: whose.campaignId, createdById: whose.userId, name: 'Post' } });
  const out = new Downloader(Infinity);
  await exportTo(out, whose);
  const entries = await readZip(await out.file('text.cozyvtt'));
  const textOf = (name: string): string => entries.find((entry) => entry.path === name)?.data.toString('utf8') ?? '';
  for (const name of ['manifest.json', 'campaign.json', 'creatures/creatures.json', 'token-templates/templates.json', 'assets/asset-manifest.json']) {
    expect(textOf(name)).toBe(JSON.stringify(JSON.parse(textOf(name)), null, 2));
  }
  expect(textOf('maps/map-0.json')).toBe(JSON.stringify(JSON.parse(textOf('maps/map-0.json'))));
  expect(JSON.parse(textOf('creatures/creatures.json'))).toHaveLength(45);
});
