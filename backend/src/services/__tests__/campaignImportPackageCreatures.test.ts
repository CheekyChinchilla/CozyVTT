/**
 * A campaign archive holding creatures of an installed game system package:
 * a creature, a token template and a token whose stat block names the
 * package. Imported where the package is installed and its values fit,
 * each keeps its label and values. Otherwise it arrives with no game
 * system, its values written into its stat block's notes, and a line in
 * the report: by the package's labels where the package is installed here,
 * and as each stored key and value where it is not. A stat block from
 * before values were kept imports as it always has.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), 'cozyvtt-import-package-creatures-'));
process.env.UPLOAD_DIR = path.join(SCRATCH, 'uploads');

import { importCampaign } from '../campaignImporter';
import { prepareCampaignExport } from '../campaignExporter';
import { ImportReport, prepareCreature, prepareMap, prepareTokenTemplate } from '../campaignImportContent';
import { prisma, createTestUser, cleanupUsers } from '../../__tests__/helpers/db';
import { installPackage, uninstallPackage } from '../../__tests__/helpers/installedPackage';
import { holdPackage } from '../../game-systems/registry';
import { reloadInstalledSystem } from '../loadedGameSystems';
import { STAT_BLOCK_LIMITS } from '../../validators/statBlockLimits';
import { toJson } from '../../utils/prisma-json';

jest.setTimeout(60_000);

const PACKAGE = 'pkg-archive-creatures';

let userId: string;
let archive: string;

/** A package creature's stat block, its notes and values as given. */
const eelBlock = (more: Record<string, unknown> = {}) => ({
  gameSystem: PACKAGE,
  ac: 0,
  speed: '',
  abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
  hpMax: 11,
  notes: 'Lurks under the pier.',
  values: { grit: 60, knack: 40, knacks: [{ id: 'row-a', knack_name: 'Climb rigging', value: 70 }] },
  ...more,
});

const token = (statBlock: unknown) => ({
  id: randomUUID(), name: 'Harbour eel', imageUrl: '', position: { x: 2, y: 2 }, size: { width: 1, height: 1 },
  layer: 'token', visible: true, type: 'npc', displayMode: 'pog', statBlock,
});

/** What the archive's three items arrived as. */
async function imported(): Promise<{ result: Awaited<ReturnType<typeof importCampaign>>; creature: unknown; template: unknown; token: unknown; creatureSystem: string | null }> {
  const result = await importCampaign(archive, userId);
  const [creature] = await prisma.creatureTemplate.findMany({ where: { campaignId: result.campaignId } });
  const [template] = await prisma.tokenTemplate.findMany({ where: { campaignId: result.campaignId } });
  const [map] = await prisma.map.findMany({ where: { campaignId: result.campaignId } });
  return {
    result,
    creature: creature.statBlock,
    template: template.statBlock,
    token: (map.tokens as { statBlock: unknown }[])[0].statBlock,
    creatureSystem: creature.gameSystem,
  };
}

beforeAll(async () => {
  await uninstallPackage(PACKAGE);
  await installPackage(PACKAGE);
  userId = (await createTestUser({ displayName: 'Archive Creatures' })).id;
  const source = await prisma.campaign.create({ data: { name: 'Tide Flats', ownerId: userId, gameSystem: PACKAGE, vibeSettings: {} } });
  await prisma.campaignMembership.create({ data: { userId, campaignId: source.id, role: 'GM', characterIds: [] } });
  await prisma.creatureTemplate.create({
    data: { name: 'Harbour eel', gameSystem: PACKAGE, source: 'custom', statBlock: toJson(eelBlock()), campaignId: source.id, createdById: userId },
  });
  await prisma.tokenTemplate.create({ data: { name: 'Harbour eel', type: 'npc', statBlock: toJson(eelBlock()), campaignId: source.id, createdById: userId } });
  await prisma.map.create({
    data: {
      campaignId: source.id, name: 'Quay', imageUrl: '', baseLayerUrl: '', width: 20, height: 20, gridSize: 50,
      annotations: [], wallSegments: [], tokens: toJson([token(eelBlock())]),
    },
  });
  archive = path.join(SCRATCH, 'tide-flats.cozyvtt');
  const prepared = await prepareCampaignExport(source.id, { userId, isAdmin: false });
  await prepared.writeTo(fs.createWriteStream(archive));
});

afterAll(async () => {
  await prisma.campaign.deleteMany({ where: { ownerId: userId } });
  await uninstallPackage(PACKAGE);
  await cleanupUsers([userId]);
  await prisma.$disconnect();
  fs.rmSync(SCRATCH, { recursive: true, force: true });
});

describe('a campaign archive with package creatures, imported where the package is installed', () => {
  it('keeps each stat block\'s label and values', async () => {
    const { result, creature, template, token: placed, creatureSystem } = await imported();
    const kept = { gameSystem: PACKAGE, values: { grit: 60, knack: 40, knacks: [{ id: 'row-a', knack_name: 'Climb rigging', value: 70 }] }, notes: 'Lurks under the pier.' };
    expect(creature).toMatchObject(kept);
    expect(template).toMatchObject(kept);
    expect(placed).toMatchObject(kept);
    expect(result.skipped).toEqual([]);
    // A creature names a package only in a campaign on it, and the campaign imports with none.
    expect(creatureSystem).toBeNull();
    expect(result.warnings).toContain(
      `Creature "Harbour eel": its game system "${PACKAGE}" is a creature's only in a campaign on it, so it was imported with none.`,
    );
  });
});

describe('a campaign archive with package creatures, imported where the package is not installed', () => {
  beforeAll(() => holdPackage(PACKAGE, null));
  afterAll(async () => { await reloadInstalledSystem(PACKAGE); });

  it('imports each with no game system, its values written into its notes as stored, with a line in the report', async () => {
    const { result, creature, template, token: placed } = await imported();
    // In the order the database keeps an object's keys, shorter first.
    const notes = 'Lurks under the pier.\n\ngrit: 60\nknack: 40\nknacks: value 70, knack_name Climb rigging';
    for (const statBlock of [creature, template, placed]) {
      expect(statBlock).toMatchObject({ notes, ac: 0, hpMax: 11 });
      expect(statBlock).not.toHaveProperty('values');
      expect(statBlock).not.toHaveProperty('gameSystem');
    }
    expect(result.skipped).toEqual([]);
    const said = `"${PACKAGE}", the game system its stat block names, is not installed here, so its stat block names none and its values were written into its notes.`;
    expect(result.warnings).toEqual(expect.arrayContaining([
      `Creature "Harbour eel": ${said}`,
      `Token template "Harbour eel": ${said}`,
      expect.stringMatching(/^Map "Quay": wrote the values of 1 token into its stat block's notes/),
    ]));
  });
});

describe('a campaign archive with package creatures whose values the installed package no longer takes', () => {
  beforeAll(async () => {
    await installPackage(PACKAGE, {
      change: (pkg) => {
        const creatures = pkg.creatures as { sections: { fields?: { id: string; max?: number }[] }[] };
        const grit = creatures.sections[0].fields?.find((field) => field.id === 'grit');
        if (grit) grit.max = 50;
      },
    });
  });
  afterAll(async () => { await installPackage(PACKAGE); });

  it('imports each with no game system, its values written into its notes under the package\'s labels', async () => {
    const { result, creature } = await imported();
    expect(creature).toMatchObject({ notes: 'Lurks under the pier.\n\nGrit: 60\nKnack: 40\nKnacks: Knack Climb rigging, Value 70' });
    expect(creature).not.toHaveProperty('gameSystem');
    expect(result.warnings).toContain(
      `Creature "Harbour eel": its values do not fit "${PACKAGE}" as it is installed here, so its stat block names no game system and its values were written into its notes.`,
    );
  });
});

describe('values written into notes', () => {
  const context = (report: ImportReport) => ({ remapAsset: () => null, isTokenPicture: () => false, report, campaignSystem: null });

  it('are held to the notes\' limit, however many the archive holds', async () => {
    holdPackage(PACKAGE, null);
    try {
      const values = Object.fromEntries(Array.from({ length: 20_000 }, (_, n) => [`part_${n}`, 'x'.repeat(40)]));
      const report = new ImportReport();
      const row = prepareCreature({ name: 'Harbour eel', statBlock: eelBlock({ values }) }, context(report));
      const notes = (row?.statBlock as { notes: string }).notes;
      expect(notes.length).toBe(STAT_BLOCK_LIMITS.maxNotesLength);
      expect(notes.startsWith('Lurks under the pier.\n\npart_0: ')).toBe(true);
    } finally {
      await reloadInstalledSystem(PACKAGE);
    }
  });
});

describe('a stat block from before values were kept', () => {
  const report = () => new ImportReport();
  const old = {
    gameSystem: 'FIFTH_EDITION', ac: 13, speed: '40 ft.', hpMax: 11, challengeRating: '1/4', notes: 'Hunts in packs.',
    abilities: { str: 12, dex: 15, con: 12, int: 3, wis: 12, cha: 6 }, actions: [{ name: 'Bite', description: 'Melee.' }],
  };
  const unlabelled = { ac: 10, speed: '30 ft.', abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 } };
  const strange = { ...unlabelled, gameSystem: 'SOMETHING_ELSE' };

  it.each([['a 5E stat block', old], ['one with no label', unlabelled], ['one with a label this server does not know', strange]])(
    'imports %s as it was, and says nothing of it', (_name, statBlock) => {
      const said = report();
      const context = { remapAsset: () => null, isTokenPicture: () => false, report: said, campaignSystem: null };
      expect(prepareCreature({ name: 'Grey wolf', statBlock }, context)?.statBlock).toEqual(statBlock);
      expect(prepareTokenTemplate({ name: 'Grey wolf', type: 'npc', statBlock }, context)?.statBlock).toEqual(statBlock);
      const map = prepareMap(
        { name: 'Den', width: 10, height: 10, gridSize: 50, feetPerSquare: 5, tokens: [token(statBlock)] },
        { index: 0, importTokens: true, remapAsset: () => null, isMapPicture: () => true, isTokenPicture: () => true, report: said },
      );
      expect((map?.data.tokens as { statBlock: unknown }[])[0].statBlock).toEqual(statBlock);
      expect(said.result()).toEqual({ warnings: [], skipped: [] });
    },
  );
});
