/**
 * An import holds one of its archive's data files at a time.
 *
 * What a file comes to once it is read has a limit, and one import runs at a
 * time, so that much is what an import is counted for beside everything else
 * the server holds (memoryLimits.test.ts). A file read before it and still in
 * hand would be counted by nobody.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { setFlagsFromString } from 'v8';
import { runInNewContext } from 'vm';
import type * as campaignImportContent from '../campaignImportContent';

// Each test imports two archives and has memory collected: two seconds here, and five on a slow machine.
jest.setTimeout(30_000);

const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), 'cozyvtt-import-held-'));
process.env.UPLOAD_DIR = path.join(SCRATCH, 'uploads');

/** What the heap holds, in bytes, as the first of each file's content is looked at. */
let held: Record<string, number> = {};
const note = (what: string): void => {
  runInNewContext('gc()');
  held[what] ??= process.memoryUsage().heapUsed;
};

jest.mock('../campaignImportContent', () => {
  const real = jest.requireActual<typeof campaignImportContent>('../campaignImportContent');
  return {
    ...real,
    prepareMap: (...args: Parameters<typeof real.prepareMap>) => {
      note(`map ${args[1].index}`);
      return real.prepareMap(...args);
    },
    prepareCreature: (...args: Parameters<typeof real.prepareCreature>) => {
      note('creatures');
      return real.prepareCreature(...args);
    },
    prepareTokenTemplate: (...args: Parameters<typeof real.prepareTokenTemplate>) => {
      note('token templates');
      return real.prepareTokenTemplate(...args);
    },
  };
});

import { importCampaign } from '../campaignImporter';
import { prisma, createTestUser, cleanupUsers } from '../../__tests__/helpers/db';
import { writeZip } from '../../__tests__/helpers/zipFixtures';

const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
);
/** A member no archive of ours has, which comes to about 6 MB once it is read. */
const LARGE = Array.from({ length: 100_000 }, () => ({}));

/** An archive with one of everything, and more in those of its files that are named. */
async function archive(large: readonly string[]): Promise<string> {
  const more = (what: string): object => (large.includes(what) ? { more: LARGE } : {});
  const longName = large.includes('name') ? 'x'.repeat(6_000_000) : '';
  const map = (index: number) => ({ name: `Cellar ${index}${index === 0 ? longName : ''}`, width: 10, height: 10, gridSize: 50, feetPerSquare: 5, tokens: [], ...more(`map ${index}`) });
  const files: Record<string, unknown> = {
    'manifest.json': {
      formatVersion: 1, exportedAt: '2026-10-06T00:00:00.000Z', exportedFrom: 'CozyVTT v1.9.0', campaignName: 'Held', gameSystem: 'FIFTH_EDITION',
      mapCount: 2, tokenCount: 0, creatureCount: 1, tokenTemplateCount: 1, assetCount: 1, includesAudio: false, totalSizeBytes: 0, ...more('manifest'),
    },
    'campaign.json': {
      name: 'Held', gameSystem: large.includes('system') ? LARGE : 'FIFTH_EDITION', ...more('campaign'),
      vibeSettings: { periods: [], ...more('atmosphere'), atmosphereAudio: { assetId: 'none', ...more('track') } },
    },
    'assets/asset-manifest.json': {
      cellar: {
        originalName: 'cellar.png', mimeType: 'image/png', type: 'MAP', fileSize: PNG.length,
        description: large.includes('description') ? 'x'.repeat(6_000_000) : 'A cellar', ...more('assets'),
      },
    },
    'maps/map-0.json': map(0),
    'maps/map-1.json': map(1),
    'creatures/creatures.json': [{
      name: 'Reed Warden', statBlock: { ac: 12, speed: '30 ft.', abilities: { str: 11, dex: 12, con: 12, int: 10, wis: 10, cha: 10 } }, ...more('creatures'),
    }],
    'token-templates/templates.json': [{ name: 'Guard', type: 'npc' }],
  };
  const file = path.join(SCRATCH, `${randomUUID()}.cozyvtt`);
  await writeZip(file, [
    ...Object.entries(files).map(([name, content]) => ({ name, data: JSON.stringify(content) })),
    { name: 'assets/cellar.png', data: PNG },
  ]);
  return file;
}

let userId: string;

async function heldAsItImports(large: readonly string[]): Promise<Record<string, number>> {
  const file = await archive(large);
  held = {};
  expect(await importCampaign(file, userId)).toMatchObject({ mapCount: 2, creatureCount: 1, tokenTemplateCount: 1 });
  return held;
}

beforeAll(async () => {
  setFlagsFromString('--expose-gc');
  userId = (await createTestUser({ displayName: 'Import Held' })).id;
  // The first has the server read what it keeps.
  await heldAsItImports([]);
});

afterAll(async () => {
  await prisma.asset.deleteMany({ where: { uploadedById: userId } });
  await prisma.campaign.deleteMany({ where: { ownerId: userId } });
  await cleanupUsers([userId]);
  await prisma.$disconnect();
  fs.rmSync(SCRATCH, { recursive: true, force: true });
});

it.each([
  ['what the archive says of itself', 'manifest', 'map 0'],
  ['the list of its assets', 'assets', 'map 0'],
  ['a description of an asset that is cut to its limit', 'description', 'map 0'],
  ['the campaign', 'campaign', 'map 0'],
  ['a game system that is none', 'system', 'map 0'],
  ['atmosphere settings past their limit', 'atmosphere', 'map 0'],
  ['the rest of what names their sound', 'track', 'map 0'],
  ['a map', 'map 0', 'map 1'],
  ['the name of a map that is cut to its limit', 'name', 'map 1'],
  ['the last map', 'map 1', 'creatures'],
  ['the creatures', 'creatures', 'token templates'],
])('has let go of %s by the time it has read the next file', async (_what, large, next) => {
  // Just before it, as the tests themselves leave a little behind each time.
  const ordinary = await heldAsItImports([]);
  const now = await heldAsItImports([large]);
  // It is in hand while it is the one being read, where there is something to look at.
  if (large in now && large !== next) expect(now[large] - ordinary[large]).toBeGreaterThan(2_000_000);
  expect(now[next] - ordinary[next]).toBeLessThan(1_000_000);
});
