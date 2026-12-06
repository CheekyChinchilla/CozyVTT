/**
 * A campaign archive holding creatures of an installed game system package:
 * a creature, a token template and a token whose stat block names the
 * package. Imported where the package is installed and its values fit,
 * each keeps its label and values, and the creature keeps the package as
 * its game system in a campaign on it. Where some fit, those stay and the
 * rest are written into its notes. Otherwise it arrives with no game
 * system, its values written into its stat block's notes, and a line in
 * the report: by the labels of the package the archive carries for its
 * campaign, and as each stored key and value without one. A campaign on a
 * package that is not installed is refused whole
 * (campaignArchivePackage.test.ts). A stat block from before values were
 * kept imports as it always has.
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
import { MAX_STAT_BLOCK_LENGTH } from '../../validators/statBlock';
import { toJson } from '../../utils/prisma-json';
import { valuesMovedLine } from '../../game-systems/creatureValues';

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
  it('keeps each stat block\'s label and values, and the creature its game system in the campaign on it', async () => {
    const { result, creature, template, token: placed, creatureSystem } = await imported();
    const kept = { gameSystem: PACKAGE, values: { grit: 60, knack: 40, knacks: [{ id: 'row-a', knack_name: 'Climb rigging', value: 70 }] }, notes: 'Lurks under the pier.' };
    expect(creature).toMatchObject(kept);
    expect(template).toMatchObject(kept);
    expect(placed).toMatchObject(kept);
    expect(result.skipped).toEqual([]);
    expect(creatureSystem).toBe(PACKAGE);
    expect(result.warnings).toEqual([]);
  });

  it('names no package on a creature of a campaign imported on another system, and says so', () => {
    const report = new ImportReport();
    const row = prepareCreature(
      { name: 'Harbour eel', gameSystem: PACKAGE, statBlock: eelBlock() },
      { remapAsset: () => null, isTokenPicture: () => false, report, campaignSystem: 'FIFTH_EDITION' },
    );
    expect(row?.gameSystem).toBeNull();
    expect(row?.statBlock).not.toHaveProperty('gameSystem');
    expect(row?.statBlock).toMatchObject({ notes: expect.stringContaining('grit: 60') });
    expect(report.result().warnings).toEqual([
      `Creature "Harbour eel": "${PACKAGE}", the game system its stat block names, is not this campaign's, so its stat block names none and its values were written into its notes.`,
      `Creature "Harbour eel": its game system "${PACKAGE}" is not this campaign's, so it was imported with none.`,
    ]);
  });
});

describe('a stat block naming a package other than the campaign\'s', () => {
  const OTHER = 'pkg-archive-creatures-other';
  const DISABLED = 'pkg-archive-creatures-disabled';
  beforeAll(async () => {
    await installPackage(OTHER);
    await installPackage(DISABLED, { enabled: false });
  });
  afterAll(async () => {
    await uninstallPackage(OTHER);
    await uninstallPackage(DISABLED);
  });

  /** What a creature, a token template and a token labelled `label` import as in a campaign on PACKAGE, and what the report says. */
  function importedIn(label: string): { statBlocks: unknown[]; warnings: string[] } {
    const report = new ImportReport();
    const context = { remapAsset: () => null, isTokenPicture: () => false, report, campaignSystem: PACKAGE };
    const statBlock = eelBlock({ gameSystem: label, values: { grit: 60 } });
    const { values: _values, ...noValues } = statBlock;
    const creature = prepareCreature({ name: 'Harbour eel', statBlock }, context)?.statBlock;
    const template = prepareTokenTemplate({ name: 'Harbour eel', type: 'npc', statBlock }, context)?.statBlock;
    const map = prepareMap(
      { name: 'Quay', width: 20, height: 20, gridSize: 50, feetPerSquare: 5, tokens: [token(statBlock), token(noValues)] },
      { index: 0, importTokens: true, remapAsset: () => null, isMapPicture: () => true, isTokenPicture: () => true, report, campaignSystem: PACKAGE },
    );
    const tokens = (map?.data.tokens as { statBlock: unknown }[]).map((placed) => placed.statBlock);
    return { statBlocks: [creature, template, ...tokens], warnings: report.result().warnings.map((line) => line.replaceAll(label, '<label>')) };
  }

  it('as a creature\'s own game system, is imported as none, said in the same words for a package installed, disabled or never installed', () => {
    const said = (gameSystem: string) => {
      const report = new ImportReport();
      const row = prepareCreature(
        { name: 'Harbour eel', gameSystem, statBlock: { ac: 12, speed: '30 ft.', abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 } } },
        { remapAsset: () => null, isTokenPicture: () => false, report, campaignSystem: PACKAGE },
      );
      expect(row?.gameSystem).toBeNull();
      return report.result().warnings.map((line) => line.replaceAll(gameSystem, '<id>'));
    };
    const unknown = said('pkg-never-installed-here');
    expect(unknown).toContain('Creature "Harbour eel": its game system "<id>" is not this campaign\'s, so it was imported with none.');
    expect(said(OTHER)).toEqual(unknown);
    expect(said(DISABLED)).toEqual(unknown);
  });

  it('arrives naming none, its values in its notes, and is said in the same words for a package installed, disabled or never installed', () => {
    const unknown = importedIn('pkg-never-installed-here');
    const [creature, template, placed, withoutValues] = unknown.statBlocks;
    for (const statBlock of [creature, template, placed]) {
      expect(statBlock).toMatchObject({ notes: 'Lurks under the pier.\n\ngrit: 60', ac: 0, hpMax: 11 });
      expect(statBlock).not.toHaveProperty('gameSystem');
      expect(statBlock).not.toHaveProperty('values');
    }
    expect(withoutValues).toMatchObject({ notes: 'Lurks under the pier.', ac: 0 });
    expect(withoutValues).not.toHaveProperty('gameSystem');
    expect(unknown.warnings).toEqual([
      'Creature "Harbour eel": "<label>", the game system its stat block names, is not this campaign\'s, so its stat block names none and its values were written into its notes.',
      'Token template "Harbour eel": "<label>", the game system its stat block names, is not this campaign\'s, so its stat block names none and its values were written into its notes.',
      'Map "Quay": wrote the values of 1 token into its stat block\'s notes, as its game system is not this campaign\'s, is not installed here, or the values do not fit it; that stat block names no game system.',
    ]);
    for (const label of [OTHER, DISABLED]) expect(importedIn(label)).toEqual(unknown);
  });
});

describe('package creatures in a campaign imported on another system, where the package is not installed', () => {
  beforeAll(() => holdPackage(PACKAGE, null));
  afterAll(async () => { await reloadInstalledSystem(PACKAGE); });

  it('arrive with no game system, their values written into their notes as stored, with a line in the report', () => {
    const report = new ImportReport();
    const context = { remapAsset: () => null, isTokenPicture: () => false, report, campaignSystem: 'FIFTH_EDITION' };
    // As the database keeps an object's keys, shorter first.
    const stored = { ...eelBlock(), values: { grit: 60, knack: 40, knacks: [{ value: 70, id: 'row-a', knack_name: 'Climb rigging' }] } };
    const creature = prepareCreature({ name: 'Harbour eel', statBlock: stored }, context)?.statBlock;
    const template = prepareTokenTemplate({ name: 'Harbour eel', type: 'npc', statBlock: stored }, context)?.statBlock;
    const map = prepareMap(
      { name: 'Quay', width: 20, height: 20, gridSize: 50, feetPerSquare: 5, tokens: [token(stored)] },
      { index: 0, importTokens: true, remapAsset: () => null, isMapPicture: () => true, isTokenPicture: () => true, report, campaignSystem: 'FIFTH_EDITION' },
    );
    const placed = (map?.data.tokens as { statBlock: unknown }[])[0].statBlock;
    const notes = 'Lurks under the pier.\n\ngrit: 60\nknack: 40\nknacks: value 70, knack_name Climb rigging';
    for (const statBlock of [creature, template, placed]) {
      expect(statBlock).toMatchObject({ notes, ac: 0, hpMax: 11 });
      expect(statBlock).not.toHaveProperty('values');
      expect(statBlock).not.toHaveProperty('gameSystem');
    }
    const said = `"${PACKAGE}", the game system its stat block names, is not this campaign's, so its stat block names none and its values were written into its notes.`;
    expect(report.result().warnings).toEqual(expect.arrayContaining([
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

  it('keeps the values that fit, and writes the one that does not into its notes under the labels of the package the archive carries', async () => {
    const { result, creature } = await imported();
    expect(creature).toMatchObject({
      gameSystem: PACKAGE,
      values: { knack: 40, knacks: [{ id: 'row-a', knack_name: 'Climb rigging', value: 70 }] },
      // The archive's version and the one installed here have one number, which goes unsaid.
      notes: `Lurks under the pier.\n\n${valuesMovedLine(null, '1.0.0', new Date().toISOString())}\nGrit: 60`,
    });
    expect(result.warnings).toContain(
      `Creature "Harbour eel": "${PACKAGE}" as it is installed here has no place for some of its values, so those were written into its notes; the rest were kept.`,
    );
  });
});

describe('values written into notes', () => {
  const context = (report: ImportReport) => ({ remapAsset: () => null, isTokenPicture: () => false, report, campaignSystem: null });

  it('go on into further traits past the notes, held to what a stat block holds, however many the archive holds, and the report says so', async () => {
    holdPackage(PACKAGE, null);
    try {
      const values = Object.fromEntries(Array.from({ length: 20_000 }, (_, n) => [`part_${n}`, 'x'.repeat(40)]));
      const report = new ImportReport();
      const row = prepareCreature({ name: 'Harbour eel', statBlock: eelBlock({ values }) }, context(report));
      const kept = row?.statBlock as { notes: string; traits: { name: string }[] };
      expect(kept.notes.length).toBeLessThanOrEqual(STAT_BLOCK_LIMITS.maxNotesLength);
      expect(kept.notes.startsWith('Lurks under the pier.\n\npart_0: ')).toBe(true);
      expect(kept.traits.length).toBeGreaterThan(5);
      expect(kept.traits[0].name).toBe('Values (part 2)');
      expect(JSON.stringify(kept).length).toBeLessThanOrEqual(MAX_STAT_BLOCK_LENGTH);
      expect(report.result().warnings.join('\n')).toContain('its values were written into its notes and traits, as far as the stat block holds them.');
    } finally {
      await reloadInstalledSystem(PACKAGE);
    }
  });
});

describe('what the report says, and what is converted', () => {
  const context = (report: ImportReport, campaignSystem: string | null = null) => ({ remapAsset: () => null, isTokenPicture: () => false, report, campaignSystem });
  const mapOf = (statBlock: unknown, report: ImportReport, campaignSystem: string | null = null) => prepareMap(
    { name: 'Den', width: 10, height: 10, gridSize: 50, feetPerSquare: 5, tokens: [token(statBlock)] },
    { index: 0, importTokens: true, remapAsset: () => null, isMapPicture: () => true, isTokenPicture: () => true, report, campaignSystem },
  );

  it('a token whose 5E stat block holds values keeps its label, and the report says the values had no place', () => {
    const report = new ImportReport();
    const map = mapOf(eelBlock({ gameSystem: 'FIFTH_EDITION', ac: 12, speed: '30 ft.' }), report);
    expect((map?.data.tokens as { statBlock: { gameSystem?: string; notes: string } }[])[0].statBlock)
      .toMatchObject({ gameSystem: 'FIFTH_EDITION', notes: expect.stringContaining('grit: 60') });
    expect(report.result().warnings).toEqual([
      'Map "Den": wrote the values of 1 token into its stat block\'s notes, as its game system has no place for them.',
    ]);
  });

  it('a creature of the campaign\'s own package keeps it as its game system, on its row and its stat block, when none of its values fit, with one line', async () => {
    await installPackage(PACKAGE, {
      change: (pkg) => {
        const creatures = pkg.creatures as { sections: { fields?: { id: string; max?: number }[] }[] };
        const grit = creatures.sections[0].fields?.find((field) => field.id === 'grit');
        if (grit) grit.max = 50;
      },
    });
    try {
      const report = new ImportReport();
      const row = prepareCreature({ name: 'Harbour eel', gameSystem: PACKAGE, statBlock: eelBlock({ values: { grit: 60 } }) }, context(report, PACKAGE));
      expect(row?.gameSystem).toBe(PACKAGE);
      // As an update leaves such a creature: still the package's, so its editor opens it, with no values and every one in its notes.
      expect(row?.statBlock).toMatchObject({ gameSystem: PACKAGE, notes: expect.stringMatching(/has no place for \(\d{4}-\d{2}-\d{2}\):\n(Grit|grit): 60$/) });
      expect(row?.statBlock).not.toHaveProperty('values');
      expect(report.result().warnings).toEqual([
        `Creature "Harbour eel": "${PACKAGE}" as it is installed here has no place for any of its values, so they were written into its notes; its stat block still names it.`,
      ]);
    } finally {
      await installPackage(PACKAGE);
    }
  });

  it('a stat block that fails for anything but its values is left off as before, its values kept out of its notes', () => {
    // Values that fit, and a stat block over 64 KB with them and under it without.
    const knacks = Array.from({ length: 50 }, (_, n) => ({ id: `row-${n}`, knack_name: 'k'.repeat(1000), value: 70 }));
    const actions = Array.from({ length: 3 }, () => ({ name: 'Hook', description: 'h'.repeat(5000) }));
    const statBlock = eelBlock({ values: { grit: 40, knacks }, actions });
    expect(JSON.stringify(statBlock).length).toBeGreaterThan(64 * 1024);
    const report = new ImportReport();
    expect(prepareCreature({ name: 'Harbour eel', statBlock }, context(report, PACKAGE))).toBeNull();
    expect(report.result().skipped).toEqual([{ kind: 'creature', name: 'Harbour eel', reason: expect.stringMatching(/^Stat block is too large/) }]);
    const tokens = mapOf(statBlock, report, PACKAGE)?.data.tokens as { statBlock: unknown }[];
    expect(tokens[0].statBlock).toBeNull();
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
        { index: 0, importTokens: true, remapAsset: () => null, isMapPicture: () => true, isTokenPicture: () => true, report: said, campaignSystem: null },
      );
      expect((map?.data.tokens as { statBlock: unknown }[])[0].statBlock).toEqual(statBlock);
      expect(said.result()).toEqual({ warnings: [], skipped: [] });
    },
  );
});
