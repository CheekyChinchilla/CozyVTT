/**
 * A campaign archive imports everything the app can store, and says what it
 * changed or left out.
 *
 * The importer held maps to limits of its own: at most 500 tokens, a token
 * name of 200 characters and notes of 5,000, and walls and lights inside the
 * map's reach. One value past any of them refused the whole map, walls, fog
 * and tokens with it, and the result still reported the archive's map
 * count. The app allows 1,000 tokens on a map, and earlier versions stored
 * names and notes of any length, so an ordinary campaign could lose maps on
 * the way to a new server. Now a value that can be cut down is cut down, one
 * token or wall the app cannot store is left out on its own, and only a map
 * the app could not hold is left out whole. The result lists each.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import sharp from 'sharp';
import { z } from 'zod';

const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), 'cozyvtt-import-fidelity-'));
const UPLOAD_DIR = path.join(SCRATCH, 'uploads');
process.env.UPLOAD_DIR = UPLOAD_DIR;

import { importCampaign } from '../campaignImporter';
import { prepareCampaignExport } from '../campaignExporter';
import { prisma, createTestUser, createTestCampaign, cleanupUsers } from '../../__tests__/helpers/db';
import { readZip, writeZip, type FixtureEntry } from '../../__tests__/helpers/zipFixtures';
import { bytesOnceStored } from '../../utils/bytesHeld';
import { readJsonArray, readTokens, toJson } from '../../utils/prisma-json';
import { MAX_TOKENS_BYTES } from '../../utils/tokensHeld';

const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex'
);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

interface StoredToken {
  id: string;
  name: string;
  notes?: string | null;
  position: { x: number; y: number };
  size: { width: number; height: number };
  imageUrl: string;
}
interface StoredWall { id: string; x1: number; y1: number; x2: number; y2: number; type: string }
interface StoredLight { id: string; x: number; y: number; brightRadius: number; dimRadius: number; color: string; enabled: boolean }

let userId: string;

beforeAll(async () => {
  userId = (await createTestUser({ displayName: 'Import Fidelity' })).id;
});

afterAll(async () => {
  await prisma.asset.deleteMany({ where: { uploadedById: userId } });
  await prisma.campaign.deleteMany({ where: { ownerId: userId } });
  await cleanupUsers([userId]);
  await prisma.$disconnect();
  fs.rmSync(SCRATCH, { recursive: true, force: true });
});

async function importedMaps(campaignId: string) {
  return prisma.map.findMany({ where: { campaignId }, orderBy: { createdAt: 'asc' } });
}

// ── A round trip through the exporter ───────────────────────────────────────

describe('a campaign exported and imported again', () => {
  it('comes back whole at the limits the app allows', async () => {
    const source = await createTestCampaign(userId, { name: 'At the limits' });
    await prisma.campaignMembership.create({ data: { userId, campaignId: source.id, role: 'GM', characterIds: [] } });
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    const pictureFile = path.join(UPLOAD_DIR, 'source.png');
    fs.writeFileSync(pictureFile, PNG);
    const picture = await prisma.asset.create({
      data: {
        type: 'MAP', scope: 'CAMPAIGN', campaignId: source.id, uploadedById: userId, filename: 'source.png',
        originalName: 'Hall.png', mimeType: 'image/png', fileSize: PNG.length, filePath: pictureFile, name: 'Hall',
      },
    });
    // 1,000 tokens fill a 40 by 25 map one to a square, each with a name as
    // long as the token routes allow and the first 200 with such notes, which
    // is near what the tokens of one map may hold together.
    const tokens = Array.from({ length: 1000 }, (_, i) => ({
      id: randomUUID(),
      name: `${String(i).padStart(4, '0')}${'n'.repeat(196)}`,
      notes: i < 200 ? `${i}:${'w'.repeat(5000 - String(i).length - 1)}` : String(i),
      imageUrl: '',
      position: { x: i % 40, y: Math.floor(i / 40) },
      size: { width: 1, height: 1 },
      layer: i % 10 === 0 ? 'spirit' : 'token',
      visible: i % 7 !== 0,
      type: 'npc',
      disposition: 'hostile',
      displayMode: 'pog',
    }));
    const walls: StoredWall[] = [
      { id: randomUUID(), x1: 0, y1: 0, x2: 2560, y2: 0, type: 'wall' },
      { id: randomUUID(), x1: 256, y1: 256, x2: 512, y2: 256, type: 'door-locked' },
      // Past the map's edge, as a Universal VTT import can put one.
      { id: randomUUID(), x1: -512, y1: 0, x2: 0, y2: 0, type: 'window' },
    ];
    const lights: StoredLight[] = [{ id: randomUUID(), x: 1280, y: 640, brightRadius: 2, dimRadius: 4, color: '#ffcc66', enabled: true }];
    const fogData = { fogCols: 40, fogRows: 25, cellPx: 256, revealed: Array.from({ length: 1000 }, (_, i) => i % 3 === 0) };
    await prisma.map.create({
      data: {
        campaignId: source.id, name: 'h'.repeat(200), imageUrl: `/api/assets/maps/${picture.id}`, baseLayerUrl: `/api/assets/maps/${picture.id}`,
        width: 40, height: 25, gridSize: 256, feetPerSquare: 100, diagonalRule: 'alternating', drawnBackground: '#2b3a4c', tokens, annotations: [],
        wallSegments: walls as unknown as object[], lights: lights as unknown as object[], fogData,
        lightingEnabled: true, fogEnabled: true, globalIllumination: false, explorationEnabled: false,
      },
    });

    const file = path.join(SCRATCH, 'limits.cozyvtt');
    const prepared = await prepareCampaignExport(source.id, { userId, isAdmin: false });
    await prepared.writeTo(fs.createWriteStream(file));

    const result = await importCampaign(file, userId);

    expect(result).toMatchObject({ mapCount: 1, tokenCount: 1000, warnings: [], skipped: [] });
    const [map] = await importedMaps(result.campaignId);
    expect(map).toMatchObject({
      name: 'h'.repeat(200), width: 40, height: 25, gridSize: 256, feetPerSquare: 100, diagonalRule: 'alternating', drawnBackground: '#2b3a4c',
      lightingEnabled: true, fogEnabled: true, globalIllumination: false, explorationEnabled: false, fogData,
    });
    expect(map.imageUrl).toMatch(/^\/api\/assets\/maps\//);
    const stored = map.tokens as unknown as StoredToken[];
    expect(stored.map((t) => [t.name, t.notes, t.position])).toEqual(tokens.map((t) => [t.name, t.notes, t.position]));
    const storedWalls = map.wallSegments as unknown as StoredWall[];
    expect(storedWalls.map(({ id: _id, ...w }) => w)).toEqual(walls.map(({ id: _id, ...w }) => w));
    const storedLights = map.lights as unknown as StoredLight[];
    expect(storedLights.map(({ id: _id, ...l }) => l)).toEqual(lights.map(({ id: _id, ...l }) => l));
  }, 60_000);

  it('keeps how each map is laid out, its unit and its scale', async () => {
    const source = await createTestCampaign(userId, { name: 'Layouts' });
    await prisma.campaignMembership.create({ data: { userId, campaignId: source.id, role: 'GM', characterIds: [] } });
    const fields = [
      { gridType: 'square', distanceUnit: 'ft', distancePerCell: null, feetPerSquare: 10, imageCellSize: null, imageOffsetX: 0, imageOffsetY: 0 },
      { gridType: 'none', distanceUnit: 'm', distancePerCell: 1.5, feetPerSquare: 2, imageCellSize: 70.4, imageOffsetX: 26, imageOffsetY: 0 },
      { gridType: 'square', distanceUnit: 'km', distancePerCell: 1000, feetPerSquare: 100, imageCellSize: 2000, imageOffsetX: 0, imageOffsetY: 1999.99 },
      { gridType: 'none', distanceUnit: 'mi', distancePerCell: 0.1, feetPerSquare: 1, imageCellSize: 4, imageOffsetX: 3.99, imageOffsetY: 0.01 },
      // An offset runs up to one repeat of the hexes: √3 cells on one side.
      { gridType: 'hex-rows', distanceUnit: 'mi', distancePerCell: 6, feetPerSquare: 6, imageCellSize: 70, imageOffsetX: 69.99, imageOffsetY: 121.24 },
      { gridType: 'hex-columns', distanceUnit: 'ft', distancePerCell: null, feetPerSquare: 5, imageCellSize: 2000, imageOffsetX: 3464.1, imageOffsetY: 1999.99 },
    ];
    // A token on a map that is not square stands where it was put down.
    const spots = (gridType: string) => (gridType !== 'square' ? [{ x: 3.5, y: 4.257 }, { x: 0, y: 0.001 }] : [{ x: 3, y: 4 }, { x: 7, y: 5 }]);
    for (const [i, layout] of fields.entries()) {
      const tokens = spots(layout.gridType).map((position) => ({ id: randomUUID(), ...token({ position, layer: 'token', visible: true, type: 'npc' }) }));
      await prisma.map.create({
        data: { campaignId: source.id, name: `Layout ${i}`, imageUrl: '', baseLayerUrl: '', width: 8, height: 6, gridSize: 50, tokens, annotations: [], ...layout },
      });
    }

    const file = path.join(SCRATCH, 'layouts.cozyvtt');
    const prepared = await prepareCampaignExport(source.id, { userId, isAdmin: false });
    await prepared.writeTo(fs.createWriteStream(file));
    const result = await importCampaign(file, userId);

    expect(result).toMatchObject({ mapCount: 6, tokenCount: 12, warnings: [], skipped: [] });
    const byName = (await importedMaps(result.campaignId)).sort((a, b) => a.name.localeCompare(b.name));
    expect(byName.map(({ gridType, distanceUnit, distancePerCell, feetPerSquare, imageCellSize, imageOffsetX, imageOffsetY }) => (
      { gridType, distanceUnit, distancePerCell, feetPerSquare, imageCellSize, imageOffsetX, imageOffsetY }))).toEqual(fields);
    expect(byName.map((m) => readTokens(m.tokens).map((t) => t.position))).toEqual(fields.map((layout) => spots(layout.gridType)));
  }, 60_000);

  it('brings back every picture, creature and token template, each picture byte for byte', async () => {
    const source = await createTestCampaign(userId, { name: 'Every file' });
    await prisma.campaignMembership.create({ data: { userId, campaignId: source.id, role: 'GM', characterIds: [] } });
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    // Four pictures of their own, the map's random enough that deflate
    // cannot shrink it and larger than one read.
    const noise = { type: 'gaussian', mean: 128, sigma: 40 } as const;
    const pictures: Record<string, { bytes: Buffer; type: 'MAP' | 'TOKEN' }> = {
      'Hall.png': { bytes: await sharp({ create: { width: 400, height: 300, channels: 3, background: '#808080', noise } }).png().toBuffer(), type: 'MAP' },
      'Goblin.png': { bytes: await sharp({ create: { width: 2, height: 2, channels: 4, background: '#3a7d44' } }).png().toBuffer(), type: 'TOKEN' },
      'Ogre.png': { bytes: await sharp({ create: { width: 3, height: 2, channels: 4, background: '#7d443a' } }).png().toBuffer(), type: 'TOKEN' },
      'Crate.png': { bytes: await sharp({ create: { width: 2, height: 3, channels: 4, background: '#443a7d' } }).png().toBuffer(), type: 'TOKEN' },
    };
    const address: Record<string, string> = {};
    for (const [name, { bytes, type }] of Object.entries(pictures)) {
      const file = path.join(UPLOAD_DIR, `every-file-${name}`);
      fs.writeFileSync(file, bytes);
      const asset = await prisma.asset.create({
        data: {
          type, scope: 'CAMPAIGN', campaignId: source.id, uploadedById: userId, filename: path.basename(file),
          originalName: name, mimeType: 'image/png', fileSize: bytes.length, filePath: file, name,
        },
      });
      address[name] = `/api/assets/${type === 'MAP' ? 'maps' : 'tokens'}/${asset.id}`;
    }
    await prisma.map.create({
      data: {
        campaignId: source.id, name: 'Hall', imageUrl: address['Hall.png'], baseLayerUrl: address['Hall.png'],
        width: 8, height: 6, gridSize: 50, annotations: [],
        tokens: [{ id: randomUUID(), ...token({ imageUrl: address['Goblin.png'], layer: 'token', visible: true, type: 'npc' }) }],
      },
    });
    const statBlock = { ac: 12, speed: '30 ft.', abilities: { str: 11, dex: 12, con: 12, int: 10, wis: 10, cha: 10 } };
    await prisma.creatureTemplate.create({
      data: { campaignId: source.id, createdById: userId, name: 'Ogre', imageUrl: address['Ogre.png'], statBlock, source: 'custom' },
    });
    await prisma.tokenTemplate.create({
      data: { campaignId: source.id, createdById: userId, name: 'Crate', imageUrl: address['Crate.png'], type: 'object' },
    });

    const file = path.join(SCRATCH, 'every-file.cozyvtt');
    const prepared = await prepareCampaignExport(source.id, { userId, isAdmin: false });
    await prepared.writeTo(fs.createWriteStream(file));
    const result = await importCampaign(file, userId);

    expect(result).toMatchObject({ mapCount: 1, tokenCount: 1, warnings: [], skipped: [] });
    const imported = await prisma.campaign.findUniqueOrThrow({
      where: { id: result.campaignId },
      include: { assets: true, maps: true, creatureTemplates: true, tokenTemplates: true },
    });
    const received = Object.fromEntries(imported.assets.map((a) => [a.originalName, fs.readFileSync(path.resolve(a.filePath))]));
    expect(received).toEqual(Object.fromEntries(Object.entries(pictures).map(([name, p]) => [name, p.bytes])));
    // Each points at its own copy.
    const idOf = (name: string) => imported.assets.find((a) => a.originalName === name)?.id;
    const [map] = imported.maps;
    expect(map.imageUrl).toContain(idOf('Hall.png'));
    expect((map.tokens as unknown as StoredToken[])[0].imageUrl).toContain(idOf('Goblin.png'));
    expect(imported.creatureTemplates.map((c) => [c.name, c.imageUrl?.includes(idOf('Ogre.png')!)])).toEqual([['Ogre', true]]);
    expect(imported.tokenTemplates.map((t) => [t.name, t.imageUrl?.includes(idOf('Crate.png')!)])).toEqual([['Crate', true]]);
  }, 60_000);
});

// ── Archives as other versions wrote them, or as anyone could ─────────────

const PICTURE_ID = '66666666-6666-4666-8666-666666666666';

const token = (fields: Record<string, unknown> = {}) => ({
  name: 'Goblin', imageUrl: '', position: { x: 1, y: 1 }, size: { width: 1, height: 1 }, ...fields,
});
const map = (fields: Record<string, unknown> = {}) => ({
  name: 'Cellar', imageAssetRef: null, width: 10, height: 10, gridSize: 50, feetPerSquare: 5, tokens: [token()], ...fields,
});

/** An archive of these maps (one given as text is written as it is), and optionally assets and other files, written to disk as the import route saves one. */
async function archive(maps: (object | string)[], assets: Record<string, { entry?: FixtureEntry; info: object }> = {}, files: FixtureEntry[] = []): Promise<string> {
  const file = path.join(SCRATCH, `${randomUUID()}.cozyvtt`);
  const entries: FixtureEntry[] = [
    {
      name: 'manifest.json',
      data: JSON.stringify({
        formatVersion: 1, exportedAt: '2026-10-06T00:00:00.000Z', exportedFrom: 'CozyVTT v1.4.0', campaignName: 'Older',
        gameSystem: 'FIFTH_EDITION', mapCount: maps.length, tokenCount: 0, creatureCount: 0, tokenTemplateCount: 0,
        assetCount: Object.keys(assets).length, includesAudio: false, totalSizeBytes: 0,
      }),
    },
    { name: 'campaign.json', data: JSON.stringify({ name: 'Older', gameSystem: 'FIFTH_EDITION' }) },
    { name: 'assets/asset-manifest.json', data: JSON.stringify(Object.fromEntries(Object.entries(assets).map(([id, a]) => [id, a.info]))) },
    ...Object.values(assets).flatMap((a) => (a.entry ? [a.entry] : [])),
    ...maps.map((m, i) => ({ name: `maps/map-${i}.json`, data: typeof m === 'string' ? m : JSON.stringify(m) })),
    ...files,
  ];
  await writeZip(file, entries);
  return file;
}

describe('a token over the limits the token routes apply', () => {
  it('has its name and notes cut down instead of costing the map', async () => {
    const result = await importCampaign(
      await archive([map({ tokens: [token({ name: 'G'.repeat(300), notes: 'N'.repeat(6000) }), token({ name: 'Orc' })] })]),
      userId
    );

    expect(result.mapCount).toBe(1);
    const [stored] = await importedMaps(result.campaignId);
    const tokens = stored.tokens as unknown as StoredToken[];
    expect(tokens.map((t) => t.name)).toEqual(['G'.repeat(200), 'Orc']);
    expect(tokens[0].notes).toBe('N'.repeat(5000));
    expect(result.warnings).toEqual([
      'Map "Cellar": shortened the names of 1 token to 200 characters.',
      'Map "Cellar": shortened the notes of 1 token to 5,000 characters.',
    ]);
    expect(result.skipped).toEqual([]);
  });

  it('keeps a token whose notes are empty', async () => {
    const result = await importCampaign(await archive([map({ tokens: [token({ notes: null })] })]), userId);
    expect(result.tokenCount).toBe(1);
    expect(result.warnings).toEqual([]);
  });

  it('keeps a sight radius held as text, both ways, and none that gives no number', async () => {
    const held = ['12', 6, null, 'far', -3];
    const read = [12, 6, null, 0, 0];
    const tokens = held.map((sightRadius, i) => ({ id: randomUUID(), ...token({ position: { x: i, y: 1 }, sightRadius, layer: 'token', visible: true }) }));
    const source = await createTestCampaign(userId, { name: 'Sight held as text' });
    await prisma.campaignMembership.create({ data: { userId, campaignId: source.id, role: 'GM', characterIds: [] } });
    await prisma.map.create({
      data: { campaignId: source.id, name: 'Tower', imageUrl: '', baseLayerUrl: '', width: 10, height: 10, gridSize: 50, tokens: toJson(tokens), annotations: [] },
    });
    const file = path.join(SCRATCH, 'sight-held-as-text.cozyvtt');
    await (await prepareCampaignExport(source.id, { userId, isAdmin: false })).writeTo(fs.createWriteStream(file));
    const written = (await readZip(file)).find((entry) => entry.path === 'maps/map-0.json');
    expect(JSON.parse(written?.data.toString('utf8') ?? 'null').tokens.map((t: { sightRadius: unknown }) => t.sightRadius)).toEqual(read);

    for (const from of [file, await archive([map({ tokens })])]) {
      const result = await importCampaign(from, userId);
      const [stored] = await importedMaps(result.campaignId);
      expect(readTokens(stored.tokens).map((t) => t.sightRadius ?? null)).toEqual(read);
    }
  });

  it('is moved onto a whole square inside the map', async () => {
    const result = await importCampaign(
      await archive([map({ tokens: [token({ position: { x: 2.4, y: 3.6 } }), token({ position: { x: 40, y: -3 }, size: { width: 2, height: 2 } })] })]),
      userId
    );

    const [stored] = await importedMaps(result.campaignId);
    expect((stored.tokens as unknown as StoredToken[]).map((t) => t.position)).toEqual([{ x: 2, y: 4 }, { x: 8, y: 0 }]);
    expect(result.warnings).toEqual(['Map "Cellar": moved 2 tokens onto whole squares inside the map.']);
  });

  it('is kept inside a map with no grid, at a thousandth of a cell', async () => {
    const tokens = [
      token({ position: { x: 2.4, y: 3.6 } }), token({ position: { x: 3.12345, y: 9 } }),
      token({ position: { x: 40, y: -0.5 }, size: { width: 2, height: 2 } }), token({ position: { x: 1e300, y: 8.5 } }),
    ];
    const result = await importCampaign(await archive([map({ gridType: 'none', tokens })]), userId);

    const [stored] = await importedMaps(result.campaignId);
    expect(readTokens(stored.tokens).map((t) => t.position)).toEqual([{ x: 2.4, y: 3.6 }, { x: 3.123, y: 9 }, { x: 8, y: 0 }, { x: 9, y: 8.5 }]);
    expect(result.warnings).toEqual(['Map "Cellar": moved 2 tokens inside the map.']);
  });

  it('is put on whole squares where the map comes in as one of squares, its grid type unknown', async () => {
    const result = await importCampaign(await archive([map({ gridType: 'hexes', tokens: [token({ position: { x: 2.4, y: 3.6 } })] })]), userId);

    const [stored] = await importedMaps(result.campaignId);
    expect(readTokens(stored.tokens).map((t) => t.position)).toEqual([{ x: 2, y: 4 }]);
    expect(result.warnings).toContain('Map "Cellar": moved 1 token onto whole squares inside the map.');
  });

  it('is left out on its own, and listed, when it cannot be stored at all', async () => {
    const result = await importCampaign(await archive([map({ tokens: [token(), token({ name: 'Ghost', position: 'nowhere' })] })]), userId);

    expect(result.tokenCount).toBe(1);
    expect(result.skipped).toEqual([
      { kind: 'token', name: '"Ghost" on "Cellar"', reason: expect.stringContaining('Position') },
    ]);
  });
});

describe('a map\'s grid type, unit and scale', () => {
  const layoutOf = async (fields: Record<string, unknown>) => {
    const result = await importCampaign(await archive([map({ feetPerSquare: 10, ...fields })]), userId);
    expect(result).toMatchObject({ mapCount: 1, skipped: [] });
    const [{ gridType, distanceUnit, distancePerCell, feetPerSquare }] = await importedMaps(result.campaignId);
    return { stored: { gridType, distanceUnit, distancePerCell, feetPerSquare }, warnings: result.warnings };
  };
  const plain = { gridType: 'square', distanceUnit: 'ft', distancePerCell: null, feetPerSquare: 10 };

  it('are square, feet and the whole number where the archive has none', async () => {
    expect(await layoutOf({})).toEqual({ stored: plain, warnings: [] });
    expect(await layoutOf({ distancePerCell: null })).toEqual({ stored: plain, warnings: [] });
  });

  it.each(['hexes', 7, null, ['none'], { type: 'none' }])('a grid type of %p comes in as square, and the import says so', async (gridType) => {
    expect(await layoutOf({ gridType })).toEqual({
      stored: plain,
      warnings: ['Map "Cellar": came in with a square grid, as its grid type is not one CozyVTT has here.'],
    });
  });

  // Cells of another kind of grid are numbered by its own rows, so the same
  // numbers would show players other places than the GM revealed.
  it.each([
    ['a grid type this server does not know', { gridType: 'hexes' }, ['came in with a square grid, as its grid type is not one CozyVTT has here.']],
    ['that and a picture lined up in a way it cannot store', { gridType: 'hexes', imageCellSize: 70, imageOffsetX: 70 }, [
      'came in with a square grid, as its grid type is not one CozyVTT has here.',
      'came in with its picture stretched across it, as the way its picture was lined up is not one CozyVTT can store.',
    ]],
  ])('starts its fog again with %s, and the import says so once', async (_what, fields, before) => {
    const fogData = { fogCols: 10, fogRows: 10, cellPx: 50, revealed: Array.from({ length: 100 }, (_, cell) => cell < 10) };
    const result = await importCampaign(await archive([map({ ...fields, fogData })]), userId);
    expect((await importedMaps(result.campaignId))[0].fogData).toBeNull();
    expect(result.warnings.map((line) => line.replace('Map "Cellar": ', ''))).toEqual([
      ...before, 'reset its fog, as it was on another kind of grid; every square starts hidden.',
    ]);
  });

  it.each(['leagues', 7, null, '<b>m</b>'])('a unit of %p comes in as feet, and the import says so', async (distanceUnit) => {
    expect(await layoutOf({ distanceUnit })).toEqual({
      stored: plain,
      warnings: ['Map "Cellar": came in measured in feet, as its unit of distance is not one CozyVTT has here.'],
    });
  });

  it.each([0, -1, 0.05, 1000.5, 1e300, '1.5', true, [1.5]])('a scale of %p comes in as the whole number beside it, and the import says so', async (distancePerCell) => {
    expect(await layoutOf({ distancePerCell })).toEqual({
      stored: plain,
      warnings: ['Map "Cellar": came in at the whole number of its scale, as its decimal scale is not from 0.1 to 1000.'],
    });
  });

  it('keep a decimal scale with the whole number a save writes beside it', async () => {
    expect(await layoutOf({ distancePerCell: 2.499, feetPerSquare: 3 })).toEqual({ stored: { ...plain, distancePerCell: 2.5, feetPerSquare: 3 }, warnings: [] });
  });

  it('take the whole number where the decimal scale beside it is another, as a stored map is read, and the import says so', async () => {
    expect(await layoutOf({ distancePerCell: 1.5, distanceUnit: 'm' })).toEqual({
      stored: { ...plain, distanceUnit: 'm' },
      warnings: ['Map "Cellar": came in at the whole number of its scale, 10, as its decimal scale, 1.5, does not match it.'],
    });
  });

  it('go into an archive in step, so a scale changed on 1.9.0 comes back', async () => {
    const source = await createTestCampaign(userId, { name: 'Went back' });
    await prisma.campaignMembership.create({ data: { userId, campaignId: source.id, role: 'GM', characterIds: [] } });
    await prisma.map.create({
      data: { campaignId: source.id, name: 'Moor', imageUrl: '', baseLayerUrl: '', width: 8, height: 6, tokens: [], annotations: [], distancePerCell: 5, feetPerSquare: 10 },
    });
    const file = path.join(SCRATCH, 'went-back.cozyvtt');
    await (await prepareCampaignExport(source.id, { userId, isAdmin: false })).writeTo(fs.createWriteStream(file));
    const result = await importCampaign(file, userId);
    expect(result.warnings).toEqual([]);
    expect(await importedMaps(result.campaignId)).toEqual([expect.objectContaining({ distancePerCell: null, feetPerSquare: 10 })]);
  });
});

// One bad number of the three would put the grid off the picture by up to a
// cell, so the picture comes in stretched, which is plainly not lined up.
describe('how the picture of a map in an archive lies under its grid', () => {
  const wall = { id: 'w', x1: 100, y1: 100, x2: 300, y2: 100, type: 'wall' };
  const placedBy = async (fields: Record<string, unknown>) => {
    const result = await importCampaign(await archive([map({ wallSegments: [wall], ...fields })]), userId);
    expect(result).toMatchObject({ mapCount: 1, skipped: [] });
    const [{ imageCellSize, imageOffsetX, imageOffsetY, wallSegments }] = await importedMaps(result.campaignId);
    // Walls arrive where they were stored, whichever way the picture lies.
    expect(wallSegments).toEqual([{ ...wall, id: expect.any(String) }]);
    return { stored: { imageCellSize, imageOffsetX, imageOffsetY }, warnings: result.warnings };
  };
  const stretched = { imageCellSize: null, imageOffsetX: 0, imageOffsetY: 0 };

  it.each([
    ['none of the three, as from an earlier version', {}, stretched],
    ['no cell size and offsets of 0', stretched, stretched],
    ['a cell size alone', { imageCellSize: 70.4 }, { ...stretched, imageCellSize: 70.4 }],
    ['all three, to two decimal places', { imageCellSize: 70.456, imageOffsetX: 26.004, imageOffsetY: 70.45 }, { imageCellSize: 70.46, imageOffsetX: 26, imageOffsetY: 70.45 }],
    ['all three on a map with no grid', { gridType: 'none', imageCellSize: 112, imageOffsetX: 26 }, { imageCellSize: 112, imageOffsetX: 26, imageOffsetY: 0 }],
    ['an offset past a cell on the longer side of a hex map', { gridType: 'hex-rows', imageCellSize: 70, imageOffsetX: 26, imageOffsetY: 121 }, { imageCellSize: 70, imageOffsetX: 26, imageOffsetY: 121 }],
    ['all three on a map whose grid type is unknown', { gridType: null, imageCellSize: 112, imageOffsetX: 26 }, { imageCellSize: 112, imageOffsetX: 26, imageOffsetY: 0 }],
  ])('is kept with %s', async (_what, fields, stored) => {
    expect(await placedBy(fields)).toEqual({ stored, warnings: 'gridType' in fields && fields.gridType === null ? [expect.stringContaining('square grid')] : [] });
  });

  const good = { imageCellSize: 70, imageOffsetX: 26, imageOffsetY: 10 };
  it.each<[string, Record<string, unknown>]>([
    ...[3.99, 0, -70, 2000.01, 1e300, '70', true, [70], {}].map((value): [string, Record<string, unknown>] => [`a cell size of ${JSON.stringify(value)}`, { ...good, imageCellSize: value }]),
    ...[-1, 70, 1e300, '26', null, false, [26], {}].map((value): [string, Record<string, unknown>] => [`an offset of ${JSON.stringify(value)}`, { ...good, imageOffsetY: value }]),
    ['an offset that rounds to the cell size', { ...good, imageOffsetX: 69.996 }],
    ['an offset past a cell on a map of squares', { ...good, imageOffsetY: 121 }],
    ['an offset past a cell on the shorter side of a hex map', { ...good, gridType: 'hex-rows', imageOffsetX: 71 }],
    ['an offset of the whole repeat of a hex map', { ...good, gridType: 'hex-columns', imageOffsetX: 121.25 }],
    ['an offset with no cell size', { imageOffsetX: 26 }],
    ['an offset beside a cell size of null', { ...good, imageCellSize: null }],
    ['three bad values', { imageCellSize: 'a', imageOffsetX: 'b', imageOffsetY: 'c' }],
  ])('is stretched with %s, and the import says so once', async (_what, fields) => {
    expect(await placedBy(fields)).toEqual({
      stored: stretched,
      warnings: ['Map "Cellar": came in with its picture stretched across it, as the way its picture was lined up is not one CozyVTT can store.'],
    });
  });

  // The squares revealed were over other parts of the picture than the ones
  // under them once it is stretched, so a player would see what the GM hid.
  it('takes its fog with it, and the import says so', async () => {
    const fogData = { fogCols: 10, fogRows: 10, cellPx: 50, revealed: Array.from({ length: 100 }, (_, cell) => cell < 10) };
    const said = (result: { warnings: string[] }) => result.warnings.map((line) => line.replace('Map "Cellar": ', ''));
    const kept = await importCampaign(await archive([map({ ...good, fogData })]), userId);
    expect([(await importedMaps(kept.campaignId))[0].fogData, said(kept)]).toEqual([fogData, []]);

    const dropped = await importCampaign(await archive([map({ ...good, imageOffsetX: 70, fogData })]), userId);
    expect([(await importedMaps(dropped.campaignId))[0].fogData, said(dropped)]).toEqual([null, [
      'came in with its picture stretched across it, as the way its picture was lined up is not one CozyVTT can store.',
      'reset its fog, as its picture lies another way under it; every square starts hidden.',
    ]]);
  });

  // JSON.stringify writes no such number, but a map file can hold it.
  it.each(['imageCellSize', 'imageOffsetX'])('is stretched where %s is a number too large to be one', async (field) => {
    const data = JSON.stringify(map({ ...good, [field]: 'HUGE' })).replace('"HUGE"', '1e999');
    const result = await importCampaign(await archive([data]), userId);
    expect(result.warnings).toEqual([expect.stringContaining('its picture stretched across it')]);
    expect(await importedMaps(result.campaignId)).toEqual([expect.objectContaining(stretched)]);
  });
});

describe('a map with more tokens than a map can hold', () => {
  it('keeps the first 1,000 and lists the rest', async () => {
    const tokens = Array.from({ length: 1003 }, (_, i) => token({ name: `T${i}`, position: { x: i % 40, y: Math.floor(i / 40) } }));
    const result = await importCampaign(await archive([map({ width: 40, height: 30, tokens })]), userId);

    expect(result.tokenCount).toBe(1000);
    const [stored] = await importedMaps(result.campaignId);
    expect((stored.tokens as unknown as StoredToken[]).at(-1)?.name).toBe('T999');
    expect(result.skipped).toEqual([
      { kind: 'token', name: '3 tokens on "Cellar"', reason: 'A map can hold 1,000 tokens. These were the last in its list.' },
    ]);
  });
});

describe('a map whose tokens hold more than those of one map can together', () => {
  it('keeps the first that fit and lists the rest', async () => {
    const tokens = Array.from({ length: 450 }, (_, i) => token({ name: `T${i}`, notes: 'w'.repeat(5000), position: { x: i % 40, y: Math.floor(i / 40) } }));
    const result = await importCampaign(await archive([map({ width: 40, height: 30, tokens })]), userId);

    const [stored] = await importedMaps(result.campaignId);
    const kept = readTokens(stored.tokens);
    expect(bytesOnceStored(stored.tokens)).toBeLessThanOrEqual(MAX_TOKENS_BYTES);
    expect(bytesOnceStored([...kept, kept[0]])).toBeGreaterThan(MAX_TOKENS_BYTES);
    expect(kept.map(({ name }) => name)).toEqual(tokens.slice(0, kept.length).map(({ name }) => name));
    expect(result.tokenCount).toBe(kept.length);
    expect(result.skipped).toEqual([{
      kind: 'token', name: `${450 - kept.length} tokens on "Cellar"`,
      reason: 'With their notes and stat blocks, these are more than the tokens of one map can hold together. They were the last in its list.',
    }]);
  });
});

describe('walls and lights', () => {
  it('get new ids, so two that shared one stay two', async () => {
    const shared = 'not-a-uuid';
    const result = await importCampaign(
      await archive([map({
        wallSegments: [
          { id: shared, x1: 0, y1: 0, x2: 100, y2: 0, type: 'wall' },
          { id: shared, x1: 0, y1: 50, x2: 100, y2: 50, type: 'door-closed' },
        ],
        lights: [
          { id: shared, x: 10, y: 10, brightRadius: 1, dimRadius: 2, color: '#ffcc66', enabled: true },
          { id: shared, x: 20, y: 20, brightRadius: 1, dimRadius: 2, color: '#ffcc66', enabled: false },
        ],
      })]),
      userId
    );

    const [stored] = await importedMaps(result.campaignId);
    const ids = [...(stored.wallSegments as unknown as StoredWall[]), ...(stored.lights as unknown as StoredLight[])].map((x) => x.id);
    expect(ids).toHaveLength(4);
    expect(new Set(ids).size).toBe(4);
    for (const id of ids) expect(id).toMatch(UUID);
  });

  it('are left out one at a time when the app cannot store them, keeping the map', async () => {
    const result = await importCampaign(
      await archive([map({
        wallSegments: [
          { id: 'a', x1: 0, y1: 0, x2: 100, y2: 0, type: 'wall' },
          { id: 'b', x1: 0, y1: 0, x2: 1e7, y2: 0, type: 'wall' },
          { id: 'c', x1: 0, y1: 0, x2: 500 + 25000 + 50, y2: 0, type: 'wall' },
          { id: 'd', x1: 0, y1: 0, x2: 100, y2: 100, type: 'portcullis' },
        ],
        lights: [
          { id: 'e', x: 10, y: 10, brightRadius: 3, dimRadius: 2, color: '#ffcc66', enabled: true },
          { id: 'f', x: 10, y: 10, brightRadius: 1, dimRadius: 2, color: '#ffcc66', enabled: true },
        ],
      })]),
      userId
    );

    expect(result.mapCount).toBe(1);
    const [stored] = await importedMaps(result.campaignId);
    expect((stored.wallSegments as unknown as StoredWall[]).map((w) => w.x2)).toEqual([100]);
    expect(stored.lights).toHaveLength(1);
    expect(result.warnings).toEqual([
      'Map "Cellar": left out 2 walls or doors the app cannot store.',
      'Map "Cellar": left out 1 wall or door more than 500 squares outside the map.',
      'Map "Cellar": left out 1 light the app cannot store.',
    ]);
  });

  // A wall left out of the copy would let its players see through there.
  describe('stored as text or null', () => {
    const color = '#ffcc66';
    const held = {
      wallSegments: [
        { id: 'a', x1: '250', y1: null, x2: '250', y2: 500, type: 'wall' },
        null,
        { id: 'b', x1: 100, y1: 400, x2: '150.5', y2: '400', type: 'door-locked' },
        { id: 'c', x1: 'left', y1: 0, x2: 100, y2: 0, type: 'wall' },
      ],
      lights: [
        { id: 'd', x: '100', y: null, brightRadius: '1', dimRadius: '8', color, enabled: true },
        'lamp',
        { id: 'e', x: 100, y: 450, brightRadius: 4, color, enabled: true },
        { id: 'f', x: {}, y: 450, brightRadius: 1, dimRadius: 2, color, enabled: true },
        { id: 'g', x: 50, y: 50, brightRadius: 1, dimRadius: 2, color, enabled: 'false' },
      ],
    };
    const read = {
      wallSegments: [{ x1: 250, y1: 0, x2: 250, y2: 500, type: 'wall' }, { x1: 100, y1: 400, x2: 150.5, y2: 400, type: 'door-locked' }],
      lights: [{ x: 100, y: 0, brightRadius: 1, dimRadius: 8, color, enabled: true }, { x: 100, y: 450, brightRadius: 4, dimRadius: 4, color, enabled: true },
        { x: 50, y: 50, brightRadius: 1, dimRadius: 2, color, enabled: false }],
    };
    const warnings = (name: string) => [
      `Map "${name}": left out 2 walls or doors the app cannot store.`,
      `Map "${name}": left out 2 lights the app cannot store.`,
    ];
    const withoutIds = (list: unknown) => readJsonArray(list).map((entry) => {
      const { id, ...rest } = z.looseObject({ id: z.string() }).parse(entry);
      expect(id).toMatch(UUID);
      return rest;
    });

    it('come in from an archive as the numbers they are read as', async () => {
      const result = await importCampaign(await archive([map(held)]), userId);
      const [stored] = await importedMaps(result.campaignId);
      expect({ wallSegments: withoutIds(stored.wallSegments), lights: withoutIds(stored.lights) }).toEqual(read);
      expect(result.warnings).toEqual(warnings('Cellar'));
    });

    it('fog comes back with its squares, its sizes held as text', async () => {
      const revealed = Array.from({ length: 100 }, (_, cell): unknown => cell < 10 || (cell === 10 ? 'yes' : cell === 11 ? 1 : cell === 12 ? 'true' : false));
      const fogData = { fogCols: 10, fogRows: 10, cellPx: 50, revealed: Array.from({ length: 100 }, (_, cell) => cell < 10 || cell === 11 || cell === 12) };
      const source = await createTestCampaign(userId, { name: 'Fog held as text' });
      await prisma.campaignMembership.create({ data: { userId, campaignId: source.id, role: 'GM', characterIds: [] } });
      await prisma.map.create({
        data: {
          campaignId: source.id, name: 'Marsh', imageUrl: '', baseLayerUrl: '', width: 10, height: 10, gridSize: 50, tokens: [], annotations: [],
          fogData: toJson({ fogCols: '10', fogRows: '10', cellPx: '50', revealed }),
        },
      });
      const file = path.join(SCRATCH, 'fog-held-as-text.cozyvtt');
      await (await prepareCampaignExport(source.id, { userId, isAdmin: false })).writeTo(fs.createWriteStream(file));
      const written = (await readZip(file)).find((entry) => entry.path === 'maps/map-0.json');
      expect(JSON.parse(written?.data.toString('utf8') ?? 'null')).toMatchObject({ fogData });

      for (const from of [file, await archive([map({ fogData: { fogCols: '10', fogRows: '10', cellPx: '50', revealed } })])]) {
        const result = await importCampaign(from, userId);
        expect((await importedMaps(result.campaignId))[0].fogData).toEqual(fogData);
        expect(result.warnings).toEqual([]);
      }
    });

    it('go into an archive as those numbers, with the entries that give none as they are stored', async () => {
      const source = await createTestCampaign(userId, { name: 'Held as text' });
      await prisma.campaignMembership.create({ data: { userId, campaignId: source.id, role: 'GM', characterIds: [] } });
      await prisma.map.create({
        data: {
          campaignId: source.id, name: 'Vault', imageUrl: '', baseLayerUrl: '', width: 10, height: 10, gridSize: 50, tokens: [], annotations: [],
          wallSegments: toJson(held.wallSegments), lights: toJson(held.lights),
        },
      });
      const file = path.join(SCRATCH, 'held-as-text.cozyvtt');
      await (await prepareCampaignExport(source.id, { userId, isAdmin: false })).writeTo(fs.createWriteStream(file));

      const written = (await readZip(file)).find((entry) => entry.path === 'maps/map-0.json');
      expect(JSON.parse(written?.data.toString('utf8') ?? 'null')).toMatchObject({
        wallSegments: [{ id: 'a', ...read.wallSegments[0] }, null, { id: 'b', ...read.wallSegments[1] }, held.wallSegments[3]],
        lights: [{ id: 'd', ...read.lights[0] }, 'lamp', { id: 'e', ...read.lights[1] }, held.lights[3], { id: 'g', ...read.lights[2] }],
      });
      const result = await importCampaign(file, userId);
      const [stored] = await importedMaps(result.campaignId);
      expect({ wallSegments: withoutIds(stored.wallSegments), lights: withoutIds(stored.lights) }).toEqual(read);
      expect(result.warnings).toEqual(warnings('Vault'));
    });
  });
});

describe('a map the app could not hold', () => {
  it('is listed with the reason, and only the maps made are counted', async () => {
    const result = await importCampaign(await archive([map({ name: 'Vast', width: 600 }), map({ name: 'Hall' })]), userId);

    expect(result.mapCount).toBe(1);
    expect((await importedMaps(result.campaignId)).map((m) => m.name)).toEqual(['Hall']);
    expect(result.skipped).toEqual([
      { kind: 'map', name: 'Vast', reason: 'Map width must be a whole number from 1 to 500 squares' },
    ]);
  });

  it('is listed when its file is missing from the archive', async () => {
    const manifest = path.join(SCRATCH, `${randomUUID()}.cozyvtt`);
    // An archive claiming a second map it does not carry.
    await writeZip(manifest, [
      { name: 'manifest.json', data: JSON.stringify({ formatVersion: 1, exportedAt: 'x', exportedFrom: 'x', campaignName: 'x', gameSystem: 'NONE', mapCount: 2, tokenCount: 0, creatureCount: 0, tokenTemplateCount: 0, assetCount: 0, includesAudio: false, totalSizeBytes: 0 }) },
      { name: 'campaign.json', data: JSON.stringify({ name: 'Missing' }) },
      { name: 'maps/map-0.json', data: JSON.stringify(map({ name: 'Hall' })) },
    ]);

    const result = await importCampaign(manifest, userId);

    expect(result.mapCount).toBe(1);
    expect(result.skipped).toEqual([{ kind: 'map', name: 'Map 2', reason: 'Its file is missing from the archive.' }]);
  });
});

describe('a map name over 200 characters', () => {
  it('is cut down, and the map imported', async () => {
    const result = await importCampaign(await archive([map({ name: 'M'.repeat(250) })]), userId);

    const [stored] = await importedMaps(result.campaignId);
    expect(stored.name).toBe('M'.repeat(200));
    expect(result.warnings).toEqual([`Map "${'M'.repeat(80)}…": shortened its name to 200 characters.`]);
  });
});

// The upload refuses it (audioUploadLayers.e2e.test.ts): it is audio/mpeg to
// file-type, like an MP3, but would be stored as .mp2, which the audio route
// does not serve.
describe('MPEG layer 2 audio in an archive', () => {
  it('is left out with the reason, as an upload refuses it', async () => {
    const frame = () => Buffer.from([0xff, 0xfd, 0x90, 0x04, ...new Array(414).fill(0)]);
    const result = await importCampaign(
      await archive([], {
        '99999999-9999-4999-8999-999999999999': {
          info: { originalName: 'fanfare.mp3', mimeType: 'audio/mpeg', type: 'AUDIO', fileSize: 1254 },
          entry: { name: 'assets/99999999-9999-4999-8999-999999999999.mp3', data: Buffer.concat([frame(), frame(), frame()]) },
        },
      }),
      userId
    );

    expect(result.skipped).toEqual([
      { kind: 'asset', name: 'fanfare.mp3', reason: 'Its content is not a format a sound file can be (.mp3, .ogg, .wav).' },
    ]);
    expect(await prisma.asset.count({ where: { campaignId: result.campaignId } })).toBe(0);
  });
});

describe('an asset the import leaves out', () => {
  it('is listed with the reason, and what used it arrives without it', async () => {
    const result = await importCampaign(
      await archive([map({ imageAssetRef: PICTURE_ID })], {
        [PICTURE_ID]: {
          info: { originalName: 'cave.png', mimeType: 'image/png', type: 'MAP', fileSize: 10 },
          entry: { name: `assets/${PICTURE_ID}.png`, data: Buffer.from('not a picture at all') },
        },
        '77777777-7777-4777-8777-777777777777': { info: { originalName: 'gone.png', mimeType: 'image/png', type: 'TOKEN', fileSize: 10 } },
        '88888888-8888-4888-8888-888888888888': { info: { originalName: 'rules.pdf', mimeType: 'application/pdf', type: 'DOCUMENT', fileSize: 10 } },
      }),
      userId
    );

    expect(result.mapCount).toBe(1);
    expect(result.skipped).toEqual([
      { kind: 'asset', name: 'cave.png', reason: 'Its content is not a format a map picture can be (.png, .jpg, .jpeg, .webp).' },
      { kind: 'asset', name: 'gone.png', reason: 'Its file is missing from the archive.' },
      { kind: 'asset', name: 'rules.pdf', reason: 'A campaign archive carries map pictures, token pictures and audio, and this is none of them.' },
    ]);
  });
});

describe('a map whose picture is not a map picture', () => {
  // A map's picture and spirit layer can only be map pictures. An archive
  // naming a token picture or a sound for either keeps the picture as a
  // token picture or sound in the campaign's library, and the map arrives
  // without it.
  it('arrives without it, and says so', async () => {
    const TOKEN_ID = '99999999-9999-4999-8999-999999999999';
    const result = await importCampaign(
      await archive([map({ imageAssetRef: TOKEN_ID, spiritLayerAssetRef: TOKEN_ID })], {
        [TOKEN_ID]: {
          info: { originalName: 'goblin.png', mimeType: 'image/png', type: 'TOKEN', fileSize: PNG.length },
          entry: { name: `assets/${TOKEN_ID}.png`, data: PNG },
        },
      }),
      userId
    );

    expect(result.mapCount).toBe(1);
    const [stored] = await importedMaps(result.campaignId);
    expect(stored.imageUrl).toBe('');
    expect(stored.baseLayerUrl).toBe('');
    expect(stored.spiritLayerUrl).toBeNull();
    expect(result.warnings).toEqual([
      'Map "Cellar": left out its picture, which was not uploaded as a map picture.',
      'Map "Cellar": left out its spirit layer picture, which was not uploaded as a map picture.',
    ]);
    const kept = await prisma.asset.findMany({ where: { campaignId: result.campaignId }, select: { type: true } });
    expect(kept).toEqual([{ type: 'TOKEN' }]);
  });
});

describe('a token, creature or template whose picture is not a token picture', () => {
  // A token's picture can only be a token picture, as on the token,
  // creature and template routes. An archive naming a map picture for one
  // keeps the picture as a map picture in the campaign's library, and the
  // token, creature or template arrives without it.
  it('arrives without it, and says so', async () => {
    const MAP_ID = '77777777-7777-4777-8777-777777777777';
    const TOKEN_ID = '88888888-8888-4888-8888-888888888888';
    const statBlock = { ac: 10, hpMax: 4, speed: '30 ft.', abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 } };
    const result = await importCampaign(
      await archive(
        [map({ tokens: [token({ name: 'Drawn', imageUrl: MAP_ID }), token({ name: 'Also drawn', imageUrl: MAP_ID }), token({ name: 'Kept', imageUrl: TOKEN_ID })] })],
        {
          [MAP_ID]: {
            info: { originalName: 'cellar.png', mimeType: 'image/png', type: 'MAP', fileSize: PNG.length },
            entry: { name: `assets/${MAP_ID}.png`, data: PNG },
          },
          [TOKEN_ID]: {
            info: { originalName: 'goblin.png', mimeType: 'image/png', type: 'TOKEN', fileSize: PNG.length },
            entry: { name: `assets/${TOKEN_ID}.png`, data: PNG },
          },
        },
        [
          { name: 'creatures/creatures.json', data: JSON.stringify([{ name: 'Imp', imageAssetRef: MAP_ID, statBlock }, { name: 'Goblin', imageAssetRef: TOKEN_ID, statBlock }]) },
          { name: 'token-templates/templates.json', data: JSON.stringify([{ name: 'Statue', imageAssetRef: MAP_ID }, { name: 'Guard', imageAssetRef: TOKEN_ID }]) },
        ]
      ),
      userId
    );

    expect(result.mapCount).toBe(1);
    const [stored] = await importedMaps(result.campaignId);
    const tokens = stored.tokens as unknown as StoredToken[];
    const tokenPicture = (await prisma.asset.findFirstOrThrow({ where: { campaignId: result.campaignId, type: 'TOKEN' } })).id;
    expect(tokens.map((t) => [t.name, t.imageUrl])).toEqual([['Drawn', ''], ['Also drawn', ''], ['Kept', `/api/assets/tokens/${tokenPicture}`]]);
    const creatures = await prisma.creatureTemplate.findMany({ where: { campaignId: result.campaignId }, orderBy: { name: 'asc' }, select: { name: true, imageUrl: true } });
    expect(creatures).toEqual([{ name: 'Goblin', imageUrl: `/api/assets/tokens/${tokenPicture}` }, { name: 'Imp', imageUrl: null }]);
    const templates = await prisma.tokenTemplate.findMany({ where: { campaignId: result.campaignId }, orderBy: { name: 'asc' }, select: { name: true, imageUrl: true } });
    expect(templates).toEqual([{ name: 'Guard', imageUrl: `/api/assets/tokens/${tokenPicture}` }, { name: 'Statue', imageUrl: null }]);
    expect(result.warnings).toEqual([
      'Map "Cellar": left out the pictures of 2 tokens, which were not uploaded as token pictures.',
      'Creature "Imp": left out its picture, which was not uploaded as a token picture.',
      'Token template "Statue": left out its picture, which was not uploaded as a token picture.',
    ]);
    const kept = await prisma.asset.findMany({ where: { campaignId: result.campaignId }, select: { type: true }, orderBy: { type: 'asc' } });
    expect(kept).toEqual([{ type: 'MAP' }, { type: 'TOKEN' }]);
  });
});

// ── Order ───────────────────────────────────────────────────────────────────

describe('the order of an imported campaign\'s maps and pictures', () => {
  it('follows the original: the Map Library lists the maps as it did, and no two share a time', async () => {
    const source = await createTestCampaign(userId, { name: 'In order' });
    await prisma.campaignMembership.create({ data: { userId, campaignId: source.id, role: 'GM', characterIds: [] } });
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    const made = Date.parse('2026-01-01T00:00:00.000Z');
    const maps = [];
    for (const [i, name] of ['Act I', 'Act II', 'Act III'].entries()) {
      const file = path.join(UPLOAD_DIR, `order-${i}.png`);
      fs.writeFileSync(file, PNG);
      const picture = await prisma.asset.create({
        data: {
          type: 'MAP', scope: 'CAMPAIGN', campaignId: source.id, uploadedById: userId, filename: `order-${i}.png`,
          originalName: `${name}.png`, mimeType: 'image/png', fileSize: PNG.length, filePath: file, name, createdAt: new Date(made + i * 1000),
        },
      });
      maps.push(await prisma.map.create({
        data: {
          campaignId: source.id, name, imageUrl: `/api/assets/maps/${picture.id}`, baseLayerUrl: `/api/assets/maps/${picture.id}`,
          width: 10, height: 10, tokens: [], annotations: [], createdAt: new Date(made + i * 1000),
        },
      }));
    }
    // Editing the first map moves its row to the end of the table.
    await prisma.map.update({ where: { id: maps[0].id }, data: { name: 'Act I' } });

    const file = path.join(SCRATCH, 'order.cozyvtt');
    await (await prepareCampaignExport(source.id, { userId, isAdmin: false })).writeTo(fs.createWriteStream(file));
    const result = await importCampaign(file, userId);

    const imported = await prisma.map.findMany({ where: { campaignId: result.campaignId }, orderBy: { createdAt: 'desc' } });
    expect(imported.map((m) => m.name)).toEqual(['Act III', 'Act II', 'Act I']);
    expect(new Set(imported.map((m) => m.createdAt.getTime())).size).toBe(3);
    const campaign = await prisma.campaign.findUniqueOrThrow({ where: { id: result.campaignId } });
    expect(campaign.currentMapId).toBe(imported[2].id);
    const pictures = await prisma.asset.findMany({ where: { campaignId: result.campaignId } });
    expect(new Set(pictures.map((a) => a.createdAt.getTime())).size).toBe(3);
  });
});
