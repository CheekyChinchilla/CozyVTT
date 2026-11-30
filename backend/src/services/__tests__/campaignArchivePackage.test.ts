/**
 * A campaign on a game system package, exported and imported. The archive
 * carries the package's stored definition as system-package.json, which an
 * import only reads: for the version and checksum it was exported with, and
 * for the labels of creature values the installed version has no place for.
 * The campaign keeps its package where the same package is installed and
 * enabled here, and is refused before anything is written where it is not
 * installed or is disabled. A GM's import never installs the archive's
 * package, however the file is made.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), 'cozyvtt-archive-package-'));
const UPLOAD_DIR = path.join(SCRATCH, 'uploads');
process.env.UPLOAD_DIR = UPLOAD_DIR;

import { importCampaign, packageFileOfArchive } from '../campaignImporter';
import { ImportReport, prepareMap } from '../campaignImportContent';
import { prepareCampaignExport } from '../campaignExporter';
import { readPackageFile } from '../installedGameSystems';
import { prisma, createTestUser, cleanupUsers } from '../../__tests__/helpers/db';
import { installPackage, packageOf, uninstallPackage, type PackageFile } from '../../__tests__/helpers/installedPackage';
import { readZip, writeZip, type FixtureEntry } from '../../__tests__/helpers/zipFixtures';
import { heldPackage, holdPackage } from '../../game-systems/registry';
import { reloadInstalledSystem } from '../loadedGameSystems';
import { toJson } from '../../utils/prisma-json';
import { PACKAGE_MAX_BYTES } from '../../validators/game-systems/sheetLimits';
import { numberPackageFile } from '../../validators/systemPackage/__fixtures__/largePackage';
import { readSystemPackage } from '../../validators/systemPackage/read';
import { valuesMovedLine } from '../../game-systems/creatureValues';

/** The line an import writes before the values it moves into a creature's notes, today: from the archive's version, where it carries one, to the installed 1.1.0. */
const movedLine = (archived: string | null): string => valuesMovedLine(archived, '1.1.0', new Date().toISOString());

jest.setTimeout(60_000);

const PACKAGE = 'pkg-archive-carried';
const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex'
);

let userId: string;
let sourceId: string;
/** The package campaign's archive, exported at version 1.0.0. */
let archive: string;

const values = { grit: 60, knack: 40, knacks: [{ id: 'row-a', knack_name: 'Climb rigging', value: 70 }] };
const eelBlock = () => ({
  gameSystem: PACKAGE,
  ac: 0,
  speed: '',
  abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
  hpMax: 11,
  notes: 'Lurks under the pier.',
  values,
});

/** Version 1.1.0: Grit tops out at 50, and the creature's Knacks table is gone. */
const tightened = (pkg: PackageFile) => {
  pkg.version = '1.1.0';
  const creatures = pkg.creatures as { sections: { id: string; fields?: { id: string; max?: number }[] }[] };
  const grit = creatures.sections[0].fields?.find((field) => field.id === 'grit');
  if (grit) grit.max = 50;
  creatures.sections = creatures.sections.filter((section) => section.id !== 'knacks');
};

/** Every file under a folder, by its path. */
function filesUnder(folder: string): string[] {
  if (!fs.existsSync(folder)) return [];
  return fs.readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .sort();
}

/** What an import by this test's user could leave behind: campaigns, assets, creatures, token templates, files and package rows. */
async function everything() {
  return {
    campaigns: await prisma.campaign.count({ where: { ownerId: userId } }),
    assets: await prisma.asset.count({ where: { uploadedById: userId } }),
    creatures: await prisma.creatureTemplate.count({ where: { createdById: userId } }),
    tokenTemplates: await prisma.tokenTemplate.count({ where: { createdById: userId } }),
    systems: await prisma.installedGameSystem.findMany({ where: { id: { in: [PACKAGE, 'pkg-someone-else', 'pkg-never-installed'] } }, orderBy: { id: 'asc' } }),
    files: filesUnder(UPLOAD_DIR),
  };
}

/** The archive at `from`, with each named entry replaced, or left out where given null, written to a new file. */
async function rewritten(from: string, change: Record<string, string | Buffer | null>): Promise<string> {
  const entries: FixtureEntry[] = (await readZip(from))
    .filter((entry) => change[entry.path] !== null)
    .map((entry) => ({ name: entry.path, data: change[entry.path] ?? entry.data }));
  for (const [name, data] of Object.entries(change)) {
    if (data !== null && !entries.some((entry) => entry.name === name)) entries.push({ name, data });
  }
  const to = path.join(SCRATCH, `${randomUUID()}.cozyvtt`);
  await writeZip(to, entries);
  return to;
}

async function exportOf(campaignId: string): Promise<string> {
  const file = path.join(SCRATCH, `${randomUUID()}.cozyvtt`);
  const prepared = await prepareCampaignExport(campaignId, { userId, isAdmin: false });
  await prepared.writeTo(fs.createWriteStream(file));
  return file;
}

/** What one import of `file` made: the campaign, and its creature's, token template's and token's stat blocks. */
async function imported(file: string) {
  const result = await importCampaign(file, userId);
  const campaign = await prisma.campaign.findUniqueOrThrow({ where: { id: result.campaignId } });
  const [creature] = await prisma.creatureTemplate.findMany({ where: { campaignId: result.campaignId } });
  const [template] = await prisma.tokenTemplate.findMany({ where: { campaignId: result.campaignId } });
  const [map] = await prisma.map.findMany({ where: { campaignId: result.campaignId } });
  return {
    result,
    campaign,
    creatureSystem: creature.gameSystem,
    creature: creature.statBlock,
    template: template.statBlock,
    token: (map.tokens as { statBlock: unknown }[])[0].statBlock,
  };
}

beforeAll(async () => {
  await uninstallPackage(PACKAGE);
  await installPackage(PACKAGE);
  userId = (await createTestUser({ displayName: 'Archive Package' })).id;
  const source = await prisma.campaign.create({ data: { name: 'Tide Flats', ownerId: userId, gameSystem: PACKAGE, vibeSettings: {} } });
  sourceId = source.id;
  await prisma.campaignMembership.create({ data: { userId, campaignId: source.id, role: 'GM', characterIds: [] } });
  await prisma.creatureTemplate.create({
    data: { name: 'Harbour eel', gameSystem: PACKAGE, source: 'custom', statBlock: toJson(eelBlock()), campaignId: source.id, createdById: userId },
  });
  await prisma.tokenTemplate.create({ data: { name: 'Harbour eel', type: 'npc', statBlock: toJson(eelBlock()), campaignId: source.id, createdById: userId } });
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  const picture = path.join(UPLOAD_DIR, 'quay.png');
  fs.writeFileSync(picture, PNG);
  const asset = await prisma.asset.create({
    data: {
      type: 'MAP', scope: 'CAMPAIGN', campaignId: source.id, uploadedById: userId, filename: 'quay.png',
      originalName: 'Quay.png', mimeType: 'image/png', fileSize: PNG.length, filePath: picture, name: 'Quay',
    },
  });
  await prisma.map.create({
    data: {
      campaignId: source.id, name: 'Quay', imageUrl: `/api/assets/maps/${asset.id}`, baseLayerUrl: `/api/assets/maps/${asset.id}`,
      width: 20, height: 20, gridSize: 50, annotations: [], wallSegments: [],
      tokens: toJson([{
        id: randomUUID(), name: 'Harbour eel', imageUrl: '', position: { x: 2, y: 2 }, size: { width: 1, height: 1 },
        layer: 'token', visible: true, type: 'npc', displayMode: 'pog', statBlock: eelBlock(),
      }]),
    },
  });
  archive = await exportOf(source.id);
});

afterAll(async () => {
  await prisma.asset.deleteMany({ where: { uploadedById: userId } });
  await prisma.campaign.deleteMany({ where: { ownerId: userId } });
  await uninstallPackage(PACKAGE);
  await cleanupUsers([userId]);
  await prisma.$disconnect();
  fs.rmSync(SCRATCH, { recursive: true, force: true });
});

describe('exporting a campaign', () => {
  it('on a package writes the stored definition as system-package.json, read back as the installed package', async () => {
    const entry = (await readZip(archive)).find((each) => each.path === 'system-package.json');
    expect(entry).toBeDefined();
    const read = readPackageFile(entry!.data);
    if (!read.ok) throw new Error(JSON.stringify(read.issues));
    const row = await prisma.installedGameSystem.findUniqueOrThrow({ where: { id: PACKAGE } });
    expect(read.accepted.checksum).toBe(row.checksum);
    expect(read.accepted.definition.version).toBe('1.0.0');
    expect(entry!.data.length).toBeLessThanOrEqual(PACKAGE_MAX_BYTES);
  });

  it('on a system CozyVTT ships, or on none, writes no system-package.json', async () => {
    for (const gameSystem of ['FIFTH_EDITION', null]) {
      const campaign = await prisma.campaign.create({ data: { name: 'Plain', ownerId: userId, gameSystem, vibeSettings: {} } });
      const paths = (await readZip(await exportOf(campaign.id))).map((each) => each.path);
      expect(paths).toContain('campaign.json');
      expect(paths).not.toContain('system-package.json');
    }
  });

  it('carries no character sheet, so a GM-only value of a character in the campaign never leaves in an archive', async () => {
    const secret = 'Owes the harbour master a season of pilotage';
    const character = await prisma.character.create({
      data: { name: 'Pilot Wren', userId, campaignId: sourceId, gameSystem: PACKAGE, data: toJson({ name: 'Pilot Wren', grit: 55, gm_notes: secret }) },
    });
    try {
      const entries = await readZip(await exportOf(sourceId));
      for (const entry of entries) {
        expect(entry.data.includes(Buffer.from(secret))).toBe(false);
        expect(entry.data.includes(Buffer.from('Pilot Wren'))).toBe(false);
      }
    } finally {
      await prisma.character.delete({ where: { id: character.id } });
    }
  });
});

describe('a package file as large as a package may be, made mostly of numbers', () => {
  // Its stored definition is larger than the file: integer is written into every number, and 1e8 is written 100000000.
  const BIG = 'pkg-archive-at-the-limit';
  const file = numberPackageFile(BIG);

  afterAll(() => uninstallPackage(BIG));

  it('goes from its file to an install, an archive, a GM\'s import with it installed and an install from that archive without it', async () => {
    expect(file.length).toBe(PACKAGE_MAX_BYTES);
    const read = readSystemPackage(file);
    if (!read.ok) throw new Error(JSON.stringify(read.issues));
    expect(Buffer.byteLength(JSON.stringify(read.definition))).toBeGreaterThan(PACKAGE_MAX_BYTES);
    await uninstallPackage(BIG);
    await prisma.installedGameSystem.create({
      data: { id: BIG, builtIn: false, enabled: true, name: read.definition.name, version: read.definition.version, definition: toJson(read.definition), checksum: read.checksum },
    });
    await reloadInstalledSystem(BIG);
    const campaign = await prisma.campaign.create({ data: { name: 'At the limit', ownerId: userId, gameSystem: BIG, vibeSettings: {} } });
    await prisma.campaignMembership.create({ data: { userId, campaignId: campaign.id, role: 'GM', characterIds: [] } });

    const exported = await exportOf(campaign.id);
    const carried = (await readZip(exported)).find((each) => each.path === 'system-package.json');
    if (carried === undefined) throw new Error('the archive carries no package');
    expect(carried.data.length).toBeLessThanOrEqual(PACKAGE_MAX_BYTES);
    const again = readPackageFile(carried.data);
    if (!again.ok) throw new Error(JSON.stringify(again.issues));
    expect(again.accepted.checksum).toBe(read.checksum);

    const result = await importCampaign(exported, userId);
    expect((await prisma.campaign.findUniqueOrThrow({ where: { id: result.campaignId } })).gameSystem).toBe(BIG);

    await uninstallPackage(BIG);
    const taken = readPackageFile(await packageFileOfArchive(exported));
    if (!taken.ok) throw new Error(JSON.stringify(taken.issues));
    expect(taken.accepted.checksum).toBe(read.checksum);
  });
});

describe('importing a package campaign where the same package is installed and enabled', () => {
  it('keeps the package on the campaign, its creature and every stat block, and says nothing of it', async () => {
    const { result, campaign, creatureSystem, creature, template, token } = await imported(archive);
    expect(campaign.gameSystem).toBe(PACKAGE);
    expect(creatureSystem).toBe(PACKAGE);
    for (const statBlock of [creature, template, token]) expect(statBlock).toMatchObject({ gameSystem: PACKAGE, values });
    expect(result.warnings).toEqual([]);
    expect(result.skipped).toEqual([]);
  });

  it('reads a package the archive names without system-package.json by its id alone', async () => {
    const { result, campaign, creatureSystem } = await imported(await rewritten(archive, { 'system-package.json': null }));
    expect(campaign.gameSystem).toBe(PACKAGE);
    expect(creatureSystem).toBe(PACKAGE);
    expect(result.warnings).toEqual([]);
  });
});

describe('importing a package campaign where another version is installed', () => {
  beforeAll(async () => { await installPackage(PACKAGE, { change: tightened }); });
  afterAll(async () => { await installPackage(PACKAGE); });

  it('keeps the package, names both versions, keeps the values that fit, and writes the rest into notes under the archive\'s labels', async () => {
    const { result, campaign, creatureSystem, creature, template, token } = await imported(archive);
    expect(campaign.gameSystem).toBe(PACKAGE);
    expect(creatureSystem).toBe(PACKAGE);
    expect(result.warnings).toContain(
      `The campaign was exported with version 1.0.0 of its game system "${PACKAGE}", and this server has version 1.1.0, so it was imported on version 1.1.0.`,
    );
    // Grit 60 is past 1.1.0's 50, and 1.1.0 has no Knacks table: both are written out under the labels the archive's version gave them.
    const notes = `Lurks under the pier.\n\n${movedLine('1.0.0')}\nGrit: 60\nKnacks: Knack Climb rigging, Value 70`;
    for (const statBlock of [creature, template, token]) {
      expect(statBlock).toMatchObject({ gameSystem: PACKAGE, values: { knack: 40 }, notes });
    }
    const said = `"${PACKAGE}" as it is installed here has no place for some of its values, so those were written into its notes; the rest were kept.`;
    expect(result.warnings).toEqual(expect.arrayContaining([
      `Creature "Harbour eel": ${said}`,
      `Token template "Harbour eel": ${said}`,
      'Map "Quay": kept the values of 1 token that its game system as installed here takes, and wrote the rest into its stat block\'s notes.',
    ]));
    expect(result.skipped).toEqual([]);
  });

  it('writes the rest as the archive stored them when it carries no system-package.json, so nothing is lost', async () => {
    const { result, creature } = await imported(await rewritten(archive, { 'system-package.json': null }));
    expect(creature).toMatchObject({ gameSystem: PACKAGE, values: { knack: 40 }, notes: `Lurks under the pier.\n\n${movedLine(null)}\ngrit: 60\nknacks: value 70, knack_name Climb rigging` });
    expect(result.warnings.some((line) => line.startsWith('The campaign was exported with'))).toBe(false);
  });

  it('writes out a part the installed version took away when every other value fits, never dropping it', async () => {
    await installPackage(PACKAGE, { change: (pkg) => {
      pkg.version = '1.1.0';
      const creatures = pkg.creatures as { sections: { id: string }[] };
      creatures.sections = creatures.sections.filter((section) => section.id !== 'knacks');
    } });
    try {
      const { result, creature, template, token } = await imported(archive);
      for (const statBlock of [creature, template, token]) {
        expect(statBlock).toMatchObject({ gameSystem: PACKAGE, values: { grit: 60, knack: 40 }, notes: `Lurks under the pier.\n\n${movedLine('1.0.0')}\nKnacks: Knack Climb rigging, Value 70` });
      }
      expect(result.warnings).toContain(`Creature "Harbour eel": "${PACKAGE}" as it is installed here has no place for some of its values, so those were written into its notes; the rest were kept.`);
    } finally {
      await installPackage(PACKAGE, { change: tightened });
    }
  });

  it('writes out a column the installed version took away from a table, keeping the rest of each row', async () => {
    await installPackage(PACKAGE, { change: (pkg) => {
      pkg.version = '1.1.0';
      const creatures = pkg.creatures as { sections: { id: string; columns?: { id: string }[]; rowRoll?: unknown }[] };
      const knacks = creatures.sections.find((section) => section.id === 'knacks');
      if (knacks) {
        knacks.columns = knacks.columns?.filter((column) => column.id !== 'value');
        delete knacks.rowRoll;
      }
    } });
    try {
      const { creature } = await imported(archive);
      expect(creature).toMatchObject({
        gameSystem: PACKAGE,
        values: { grit: 60, knack: 40, knacks: [{ id: 'row-a', knack_name: 'Climb rigging' }] },
        // The cell is written after the text its row is known by, which stays.
        notes: `Lurks under the pier.\n\n${movedLine('1.0.0')}\nKnacks, Climb rigging: Value 70`,
      });
    } finally {
      await installPackage(PACKAGE, { change: tightened });
    }
  });

  it('says a different copy of the same version is one', async () => {
    await installPackage(PACKAGE, { change: (pkg) => { pkg.description = 'Another copy of the same version.'; } });
    try {
      const { result, campaign } = await imported(archive);
      expect(campaign.gameSystem).toBe(PACKAGE);
      expect(result.warnings).toContain(
        `The campaign was exported with a different copy of version 1.0.0 of its game system "${PACKAGE}" than this server has, so it was imported on this server's copy.`,
      );
    } finally {
      await installPackage(PACKAGE, { change: tightened });
    }
  });
});

describe('what the report says of a token whose values went into its traits', () => {
  beforeAll(async () => { await installPackage(PACKAGE, { change: tightened }); });
  afterAll(async () => { await installPackage(PACKAGE); });

  const carried = () => packageOf(PACKAGE).definition;
  const rows = Array.from({ length: 50 }, (_, n) => ({ id: `row-${n}`, knack_name: `${'k'.repeat(150)} ${n}`, value: 70 }));
  const tokenOf = (statBlock: unknown) => ({
    id: randomUUID(), name: 'Harbour eel', imageUrl: '', position: { x: 2, y: 2 }, size: { width: 1, height: 1 },
    layer: 'token', visible: true, type: 'npc', displayMode: 'pog', statBlock,
  });
  const mapWith = (statBlock: unknown, report: ImportReport) => prepareMap(
    { name: 'Quay', width: 20, height: 20, gridSize: 50, feetPerSquare: 5, tokens: [tokenOf(statBlock)] },
    { index: 0, importTokens: true, remapAsset: () => null, isMapPicture: () => true, isTokenPicture: () => true, report, carriedPackage: carried(), campaignSystem: PACKAGE },
  );

  it('says the rest went into its notes and traits', () => {
    const report = new ImportReport();
    const map = mapWith({ ...eelBlock(), values: { knack: 40, knacks: rows } }, report);
    const statBlock = (map?.data.tokens as { statBlock: { traits?: unknown[]; values?: unknown } }[])[0].statBlock;
    expect(statBlock.values).toEqual({ knack: 40 });
    expect(statBlock.traits?.length).toBeGreaterThan(0);
    expect(report.result().warnings).toContain(
      'Map "Quay": kept the values of 1 token that its game system as installed here takes, and wrote the rest into its stat block\'s notes and traits.',
    );
  });

  it('says so when the stat block could not hold them all', () => {
    const report = new ImportReport();
    const traits = Array.from({ length: 50 }, (_, n) => ({ name: `Habit ${n}`, description: 'Hums.' }));
    mapWith({ ...eelBlock(), traits, values: { knack: 40, knacks: rows } }, report);
    expect(report.result().warnings).toContain(
      'Map "Quay": kept the values of 1 token that its game system as installed here takes, and wrote the rest into its stat block\'s notes, as far as the stat block holds them.',
    );
  });
});

describe('importing a package campaign where the package is not installed or is disabled', () => {
  afterEach(async () => { await installPackage(PACKAGE); });

  it('refuses one that is not installed before anything is written, naming the package and its version', async () => {
    // The source campaign keeps the row; this server holds no package under the id.
    holdPackage(PACKAGE, null);
    const before = await everything();
    await expect(importCampaign(archive, userId)).rejects.toThrow(
      `This campaign is for the game system package "${PACKAGE}", version 1.0.0, which is not installed on this server or is disabled, so nothing was imported. ` +
        'An administrator can install it from this archive in the Admin Panel\'s Game Systems tab, or enable it there.',
    );
    expect(await everything()).toEqual(before);
  });

  it('refuses one that is disabled, with nothing written', async () => {
    await installPackage(PACKAGE, { enabled: false });
    const before = await everything();
    await expect(importCampaign(archive, userId)).rejects.toThrow(/^This campaign is for the game system package "pkg-archive-carried", version 1\.0\.0, which is not installed on this server or is disabled/);
    expect(await everything()).toEqual(before);
  });

  it('names no version, and no archive to install from, when the archive carries no package file', async () => {
    holdPackage(PACKAGE, null);
    await expect(importCampaign(await rewritten(archive, { 'system-package.json': null }), userId)).rejects.toThrow(
      `This campaign is for the game system package "${PACKAGE}", which is not installed on this server or is disabled, so nothing was imported. ` +
        'An administrator can install or enable it in the Admin Panel\'s Game Systems tab.',
    );
  });
});

describe('a hostile system-package.json', () => {
  const otherId = () => JSON.stringify(packageOf('pkg-someone-else').definition);

  const cases: [string, () => string | Buffer, string][] = [
    ['not readable data', () => '{"id": "pkg-archive-carried", "version": ', 'is not a game system package CozyVTT can read'],
    ['larger than a package may be', () => Buffer.alloc(PACKAGE_MAX_BYTES + 10, 0x20), 'is larger than 1 MB, the most a game system package can be'],
    ['made of prototype keys', () => '{"__proto__": {"polluted": true}, "constructor": {"prototype": {"polluted": true}}, "id": "pkg-archive-carried"}', 'is not a game system package CozyVTT can read'],
    ['of another game system', otherId, 'is the game system "pkg-someone-else", not the campaign\'s'],
  ];

  it.each(cases)('%s is never installed, and the campaign keeps the installed package by its id, with a line', async (_name, data, said) => {
    const before = (await everything()).systems;
    const { result, campaign, creatureSystem } = await imported(await rewritten(archive, { 'system-package.json': data() }));
    expect(campaign.gameSystem).toBe(PACKAGE);
    expect(creatureSystem).toBe(PACKAGE);
    expect(result.warnings).toContain(`system-package.json in the archive ${said}, so it was not read; the campaign's game system was checked by its id alone.`);
    expect((await everything()).systems).toEqual(before);
    expect(heldPackage('pkg-someone-else')).toBeUndefined();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('naming a package that is not installed installs nothing, and the import is refused', async () => {
    const pkg = JSON.parse(otherId()) as Record<string, unknown>;
    const file = await rewritten(archive, {
      'system-package.json': JSON.stringify({ ...pkg, id: 'pkg-never-installed' }),
      'campaign.json': JSON.stringify({ name: 'Tide Flats', gameSystem: 'pkg-never-installed' }),
    });
    const before = await everything();
    await expect(importCampaign(file, userId)).rejects.toThrow(/game system package "pkg-never-installed", version 1\.0\.0, which is not installed/);
    expect(await everything()).toEqual(before);
    expect(heldPackage('pkg-never-installed')).toBeUndefined();
    await reloadInstalledSystem('pkg-never-installed');
    expect(heldPackage('pkg-never-installed')).toBeUndefined();
  });
});

describe('a campaign naming a game system no package can have', () => {
  it.each(['none', 'fifth-edition'])('imports "%s" with none, as an unknown system, with a line', async (named) => {
    const file = await rewritten(archive, { 'campaign.json': JSON.stringify({ name: 'Tide Flats', gameSystem: named }), 'system-package.json': null });
    const result = await importCampaign(file, userId);
    expect((await prisma.campaign.findUniqueOrThrow({ where: { id: result.campaignId } })).gameSystem).toBeNull();
    expect(result.warnings).toContain(`The campaign's game system "${named}" is not one this server knows, so it was imported with none.`);
  });
});

describe('an archive from before 1.8.0', () => {
  it('imports as it always has: a system CozyVTT ships, no package file, no line', async () => {
    const file = path.join(SCRATCH, 'older.cozyvtt');
    await writeZip(file, [
      { name: 'manifest.json', data: JSON.stringify({
        formatVersion: 1, exportedAt: '2026-10-06T00:00:00.000Z', exportedFrom: 'CozyVTT v1.7.0', campaignName: 'Old Keep', gameSystem: 'FIFTH_EDITION',
        mapCount: 0, tokenCount: 0, creatureCount: 0, tokenTemplateCount: 0, assetCount: 0, includesAudio: false, totalSizeBytes: 0,
      }) },
      { name: 'campaign.json', data: JSON.stringify({ name: 'Old Keep', gameSystem: 'FIFTH_EDITION' }) },
    ]);
    const result = await importCampaign(file, userId);
    expect(result.warnings).toEqual([]);
    expect((await prisma.campaign.findUniqueOrThrow({ where: { id: result.campaignId } })).gameSystem).toBe('FIFTH_EDITION');
  });
});
