/**
 * What an import has in hand as it checks what it read, and as it writes it.
 *
 * The database client copies what it is given several times over on its way to
 * the database, and keeps how it wrote each row for a while. So by then what
 * was read of the archive has been let go of, long lists go a few rows at a
 * time, and a map comes back as its id alone. What the fullest map there may
 * be takes is what an import is counted for beside everything else the server
 * holds (memoryLimits.test.ts).
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { setFlagsFromString } from 'v8';
import { runInNewContext } from 'vm';
import { Client } from 'pg';

const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), 'cozyvtt-import-written-'));
process.env.UPLOAD_DIR = path.join(SCRATCH, 'uploads');

/** What is in the heap as the last drawing a map has room for is checked, by when the rest of the map is. */
let checked = { drawings: 0, held: 0 };
jest.mock('../../validators/drawings', () => {
  const real = jest.requireActual<typeof import('../../validators/drawings')>('../../validators/drawings');
  return {
    ...real,
    drawingOutsideMap: (...asked: Parameters<typeof real.drawingOutsideMap>) => {
      checked.drawings += 1;
      if (checked.drawings === MOST_DRAWINGS) checked.held = heapNow();
      return real.drawingOutsideMap(...asked);
    },
  };
});

import { importCampaign } from '../campaignImporter';
import { IMPORT_LIMITS } from '../../validators/campaignImport';
import { DRAWING_LIMITS } from '../../validators/drawingLimits';
import { MAP_LIMITS } from '../../validators/mapLimits';
import { bytesOnceRead } from '../../utils/bytesOnceRead';
import { MAX_TOKENS_BYTES } from '../../utils/tokensHeld';
import { prisma, createTestUser, cleanupUsers } from '../../__tests__/helpers/db';
import { plainPng } from '../../__tests__/helpers/animatedPictures';
import { HELD_BY_AN_IMPORT } from '../../__tests__/helpers/importHeld';
import { writeZip } from '../../__tests__/helpers/zipFixtures';

// Each statement noted costs a collection of the whole heap.
jest.setTimeout(60_000);

const { GM, PLAYERS } = DRAWING_LIMITS.markupShares;
const MOST_DRAWINGS = GM.drawings + PLAYERS.drawings;

/** What is in the heap as each statement that writes to a table is sent, in bytes: no number for a table that is not `weighed`, since each costs a collection of the whole heap. */
let written: Record<string, number[]> = {};
let weighed: readonly string[] = [];
const query = Client.prototype.query;
const heapNow = (): number => {
  runInNewContext('gc()');
  return process.memoryUsage().heapUsed;
};

let userId: string;

beforeAll(async () => {
  setFlagsFromString('--expose-gc');
  Client.prototype.query = function noted(this: Client, ...asked: unknown[]): unknown {
    const [first] = asked;
    const sql = typeof first === 'object' && first !== null && 'text' in first ? String(first.text) : String(first);
    const table = /^INSERT INTO "public"\."(\w+)"/.exec(sql)?.[1];
    if (table !== undefined) (written[table] ??= []).push(weighed.includes(table) ? heapNow() : Number.NaN);
    return Reflect.apply(query, this, asked);
  } as typeof query;
  userId = (await createTestUser({ displayName: 'Import Written' })).id;
  // The first has the server read what it keeps.
  await importOf({});
});

afterAll(async () => {
  Client.prototype.query = query;
  await prisma.campaign.deleteMany({ where: { ownerId: userId } });
  await cleanupUsers([userId]);
  await prisma.$disconnect();
  fs.rmSync(SCRATCH, { recursive: true, force: true });
});

interface Contents {
  map?: object;
  creatures?: object[];
  pictures?: number;
  /** The tables whose statements the heap is weighed at. */
  weigh?: string[];
}

interface Held {
  asChecked: number;
  /** At each statement that wrote to a table. */
  asWritten: Record<string, number[]>;
  afterwards: number;
}

/** Import an archive of one map, a list of creatures and so many pictures, and say what was in the heap meanwhile, past what was there before. */
async function importOf({ map, creatures = [], pictures = 0, weigh = [] }: Contents): Promise<Held> {
  const file = path.join(SCRATCH, `${randomUUID()}.cozyvtt`);
  const picture = await plainPng(1, 1);
  const ids = Array.from({ length: pictures }, () => randomUUID());
  await writeZip(file, [...Object.entries({
    'manifest.json': {
      formatVersion: 1, exportedAt: '2026-10-06T00:00:00.000Z', exportedFrom: 'CozyVTT v1.9.0', campaignName: 'Written', gameSystem: 'FIFTH_EDITION',
      mapCount: 1, tokenCount: 0, creatureCount: creatures.length, tokenTemplateCount: 0, assetCount: pictures, includesAudio: false, totalSizeBytes: 0,
    },
    'campaign.json': { name: 'Written', gameSystem: 'FIFTH_EDITION' },
    'maps/map-0.json': { name: 'Cellar', width: 10, height: 10, gridSize: 50, feetPerSquare: 5, tokens: [], ...map },
    'creatures/creatures.json': creatures,
    'assets/asset-manifest.json': Object.fromEntries(ids.map((id) => [id, { originalName: `${id}.png`, mimeType: 'image/png', type: 'MAP', fileSize: picture.length }])),
  }).map(([name, content]) => ({ name, data: JSON.stringify(content) })), ...ids.map((id) => ({ name: `assets/${id}.png`, data: picture }))]);
  written = {};
  weighed = weigh;
  checked = { drawings: 0, held: 0 };
  const before = heapNow();
  expect(await importCampaign(file, userId)).toMatchObject({ mapCount: 1, creatureCount: creatures.length, skipped: [] });
  return {
    asChecked: checked.held - before,
    asWritten: Object.fromEntries(Object.entries(written).map(([table, held]) => [table, held.map((bytes) => bytes - before)])),
    afterwards: heapNow() - before,
  };
}

const creature = (index: number, notes: string) => ({
  name: `Reed Warden ${index}`,
  statBlock: { ac: 12, speed: '30 ft.', abilities: { str: 11, dex: 12, con: 12, int: 10, wis: 10, cha: 10 }, traits: [{ name: 'Reeds', description: notes }] },
});

it('has let go of the rest of a map file by the time the map is written', async () => {
  const [ordinary] = (await importOf({ weigh: ['Map'] })).asWritten.Map;
  // A member no archive of ours has, which comes to about 6 MB once it is read.
  const [crowded] = (await importOf({ map: { more: Array.from({ length: 100_000 }, () => ({})) }, weigh: ['Map'] })).asWritten.Map;
  expect(crowded - ordinary).toBeLessThan(1_000_000);
});

it('lets go of a long list as its rows are written', async () => {
  // About 6 MB of them.
  const held = (await importOf({ creatures: Array.from({ length: 300 }, (_, index) => creature(index, `${index} ${'r'.repeat(20_000)}`)), weigh: ['CreatureTemplate'] })).asWritten.CreatureTemplate;
  expect(held.length).toBeGreaterThan(5);
  expect(held[held.length - 1]).toBeLessThan(held[0] - 2_500_000);
});

/** A map with as much of everything as one may have. */
function fullestMap(): object {
  const side = MAP_LIMITS.maxSide;
  const far = (n: number) => 1_000.25 + (n % 20_000);
  const wall = (n: number) => ({ x1: far(n), y1: far(n * 3), x2: far(n * 7), y2: far(n * 11), type: 'wall' });
  const token = (n: number, notes: string) => ({ id: randomUUID(), name: `Reed Warden ${n}`, position: { x: n % side, y: n % 7 }, size: { width: 1, height: 1 }, notes });
  const lengthOfNotes = Math.floor((MAX_TOKENS_BYTES / MAP_LIMITS.maxTokens - 800) / 2);
  const drawing = (audience: string, points: number) => (_: unknown, n: number) => ({
    kind: 'pen', layer: 'MARKUP', audience, color: '#d94f3d', width: 4, sortKey: n,
    points: Array.from({ length: points }, (__, at) => [Math.floor(far(n + at)), Math.floor(far(n * at))]),
  });
  return {
    width: side, height: side,
    tokens: Array.from({ length: MAP_LIMITS.maxTokens }, (_, n) => token(n, '\u0101'.repeat(lengthOfNotes))),
    wallSegments: Array.from({ length: MAP_LIMITS.maxWallSegments }, (_, n) => wall(n)),
    lights: Array.from({ length: MAP_LIMITS.maxLightSources }, (_, n) => ({ x: far(n), y: far(n * 5), brightRadius: 20, dimRadius: 40, color: '#ffcc88', intensity: 0.75 })),
    fogData: { fogCols: side, fogRows: side, cellPx: 50, revealed: Array.from({ length: side * side }, (_, n) => n % 3 === 0) },
    drawings: [
      ...Array.from({ length: GM.drawings }, drawing('GM', GM.points / GM.drawings)),
      ...Array.from({ length: PLAYERS.drawings }, drawing('ALL', PLAYERS.points / PLAYERS.drawings)),
    ],
  };
}

it('keeps little of how it wrote a long list', async () => {
  const drawings = Array.from({ length: PLAYERS.drawings }, (_, n) => ({
    kind: 'line', layer: 'MARKUP', audience: 'ALL', color: '#d94f3d', width: 4, sortKey: n, points: [[0, 0], [n % 500, 50]],
  }));
  const { asWritten, afterwards } = await importOf({ map: { drawings } });
  expect(asWritten.MapDrawing.length).toBeGreaterThan(20);
  expect(afterwards).toBeLessThan(HELD_BY_AN_IMPORT.lastRowsWritten);
  expect((await importOf({ pictures: 60 })).asWritten.Asset.length).toBe(3);
});

it('takes no more for the fullest map than it is counted for, as it is checked and as it is written', async () => {
  const map = fullestMap();
  const read = bytesOnceRead(JSON.stringify(map));
  const { asChecked, asWritten } = await importOf({ map, weigh: ['Map'] });
  expect(checked.drawings).toBe(MOST_DRAWINGS);
  expect(asChecked - read).toBeLessThan(HELD_BY_AN_IMPORT.checkedCopy);
  expect(asWritten.Map[0]).toBeLessThan(IMPORT_LIMITS.MAX_JSON_BYTES_ONCE_READ);
});
