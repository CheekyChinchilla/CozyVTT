/**
 * A campaign archive exported before an update of its package and imported
 * after it: the creatures it carries meet the new version as the stored
 * ones met it in the update, by the one split both use
 * (game-systems/creatureValues.ts), so each arrives as the update left the
 * creature it was exported from: the values that fit kept, the rest written
 * into its notes under the labels of the version the archive carries, after
 * the same line saying where they come from.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), 'cozyvtt-archive-across-update-'));
process.env.UPLOAD_DIR = path.join(SCRATCH, 'uploads');

import { importCampaign } from '../campaignImporter';
import { prepareCampaignExport } from '../campaignExporter';
import { prisma, createTestUser, cleanupUsers } from '../../__tests__/helpers/db';
import { installPackage, uninstallPackage } from '../../__tests__/helpers/installedPackage';
import { CREATURE_VALUES, creatureField, creatureSection, valuesLost, withCreature } from '../../__tests__/helpers/creaturePackage';
import { askedBy } from '../../__tests__/helpers/signedIn';
import { readPackageFile, updateGameSystem } from '../installedGameSystems';
import { bytesOf, exampleCopy, push, put } from '../../validators/systemPackage/__fixtures__/refused/cases';
import type { JsonValue } from '../../validators/systemPackage/canonical';
import { toJson } from '../../utils/prisma-json';
import { valuesMovedLine } from '../../game-systems/creatureValues';

jest.setTimeout(60_000);

type Json = { [key: string]: JsonValue };
type StatBlock = Record<string, unknown>;

const PACKAGE = 'pkg-archive-across-update';

let userId: string;
let sourceId: string;
/** Who updates the packages. */
let adminId: string;

const statBlock = (): StatBlock => ({
  gameSystem: PACKAGE, ac: 0, speed: '', abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, hpMax: 34,
  notes: 'Lurks under the pier.', values: CREATURE_VALUES(),
});

/** The three stat blocks of a campaign: its creature's, its token template's and its token's. */
async function statBlocksOf(campaignId: string): Promise<StatBlock[]> {
  const [creature] = await prisma.creatureTemplate.findMany({ where: { campaignId } });
  const [template] = await prisma.tokenTemplate.findMany({ where: { campaignId } });
  const [map] = await prisma.map.findMany({ where: { campaignId } });
  return [creature.statBlock as StatBlock, template.statBlock as StatBlock, (map.tokens as { statBlock: StatBlock }[])[0].statBlock];
}

beforeAll(async () => {
  await uninstallPackage(PACKAGE);
  await installPackage(PACKAGE, { change: withCreature() });
  userId = (await createTestUser({ displayName: 'Archive Across Update' })).id;
  adminId = (await createTestUser({ displayName: 'Keeper', role: 'ADMIN' })).id;
  const source = await prisma.campaign.create({ data: { name: 'Tide Flats', ownerId: userId, gameSystem: PACKAGE, vibeSettings: {} } });
  sourceId = source.id;
  await prisma.campaignMembership.create({ data: { userId, campaignId: source.id, role: 'GM', characterIds: [] } });
  await prisma.creatureTemplate.create({
    data: { name: 'Harbour eel', gameSystem: PACKAGE, source: 'custom', statBlock: toJson(statBlock()), campaignId: source.id, createdById: userId },
  });
  await prisma.tokenTemplate.create({ data: { name: 'Harbour eel', type: 'npc', statBlock: toJson(statBlock()), campaignId: source.id, createdById: userId } });
  await prisma.map.create({
    data: {
      campaignId: source.id, name: 'Quay', imageUrl: '', baseLayerUrl: '', width: 20, height: 20, gridSize: 50, annotations: [], wallSegments: [],
      tokens: toJson([{
        id: randomUUID(), name: 'Harbour eel', imageUrl: '', position: { x: 2, y: 2 }, size: { width: 1, height: 1 },
        layer: 'token', visible: true, type: 'npc', displayMode: 'pog', statBlock: statBlock(),
      }]),
    },
  });
});

afterAll(async () => {
  await prisma.campaign.deleteMany({ where: { ownerId: userId } });
  await uninstallPackage(PACKAGE);
  await cleanupUsers([userId, adminId]);
  await prisma.$disconnect();
  fs.rmSync(SCRATCH, { recursive: true, force: true });
});

it('imports each creature as the update left the one it was exported from', async () => {
  const archive = path.join(SCRATCH, 'tide-flats.cozyvtt');
  const prepared = await prepareCampaignExport(sourceId, { userId, isAdmin: false });
  await prepared.writeTo(fs.createWriteStream(archive));

  const pkg = exampleCopy();
  pkg.id = PACKAGE;
  pkg.version = '2.0.0';
  withCreature((creatures: Json) => {
    creatureField(creatures, 'nerve').max = 200;
    const makings = creatureSection(creatures, 'makings');
    makings.fields = (makings.fields as Json[]).filter((field) => field.id !== 'habitat');
    const knacks = creatureSection(creatures, 'knacks');
    knacks.columns = (knacks.columns as Json[]).map((column) => (column.id === 'value' ? { ...column, max: 500 } : column));
  })(pkg);
  const file = readPackageFile(bytesOf(pkg));
  if (!file.ok) throw new Error(`refused: ${JSON.stringify(file.issues)}`);
  expect(await updateGameSystem(PACKAGE, file.accepted, askedBy(adminId))).toMatchObject({ kind: 'updated' });
  const updated = await statBlocksOf(sourceId);
  const lead = valuesMovedLine('1.0.0', '2.0.0', new Date().toISOString());
  expect(updated[0].notes).toBe(`Lurks under the pier.\n\n${lead}\nNerve: 283\nHabitat: Under the pier\nKnacks, Swim: Value 906`);

  const result = await importCampaign(archive, userId);
  expect(result.skipped).toEqual([]);
  const imported = await statBlocksOf(result.campaignId);
  for (const [at, statBlock] of imported.entries()) {
    expect(statBlock).toEqual(updated[at]);
    expect(valuesLost(CREATURE_VALUES(), statBlock.values, JSON.stringify(statBlock))).toEqual([]);
  }
});

describe('a package whose creatures have a column worked out for each row', () => {
  const WORKED = 'pkg-archive-worked-column';
  const workedBlock = (): StatBlock => ({ ...statBlock(), gameSystem: WORKED });
  /** The creature's Knacks table with a worked-out Power column, and `more` made to it. */
  const withPower = (more: (creatures: Json) => void = () => {}) => withCreature((creatures: Json) => {
    push(creatures, 'sections.1.columns', { id: 'power', label: 'Power', type: 'computed', formula: 'value + grit' });
    more(creatures);
  });

  afterAll(async () => {
    await prisma.campaign.deleteMany({ where: { gameSystem: WORKED } });
    await uninstallPackage(WORKED);
  });

  it('imports its creatures with every stored cell kept, and, after an update makes a column one, as the update left them', async () => {
    await uninstallPackage(WORKED);
    await installPackage(WORKED, { change: withPower() });
    const source = await prisma.campaign.create({ data: { name: 'Worked Flats', ownerId: userId, gameSystem: WORKED, vibeSettings: {} } });
    await prisma.campaignMembership.create({ data: { userId, campaignId: source.id, role: 'GM', characterIds: [] } });
    await prisma.creatureTemplate.create({
      data: { name: 'Harbour eel', gameSystem: WORKED, source: 'custom', statBlock: toJson(workedBlock()), campaignId: source.id, createdById: userId },
    });
    await prisma.tokenTemplate.create({ data: { name: 'Harbour eel', type: 'npc', statBlock: toJson(workedBlock()), campaignId: source.id, createdById: userId } });
    await prisma.map.create({
      data: {
        campaignId: source.id, name: 'Quay', imageUrl: '', baseLayerUrl: '', width: 20, height: 20, gridSize: 50, annotations: [], wallSegments: [],
        tokens: toJson([{
          id: randomUUID(), name: 'Harbour eel', imageUrl: '', position: { x: 2, y: 2 }, size: { width: 1, height: 1 },
          layer: 'token', visible: true, type: 'npc', displayMode: 'pog', statBlock: workedBlock(),
        }]),
      },
    });
    const archive = path.join(SCRATCH, 'worked-flats.cozyvtt');
    const prepared = await prepareCampaignExport(source.id, { userId, isAdmin: false });
    await prepared.writeTo(fs.createWriteStream(archive));

    const first = await importCampaign(archive, userId);
    expect(first.skipped).toEqual([]);
    for (const imported of await statBlocksOf(first.campaignId)) expect(imported).toEqual(workedBlock());

    const pkg = exampleCopy();
    pkg.id = WORKED;
    pkg.version = '2.0.0';
    withPower((creatures) => {
      put(creatures, 'sections.1.columns.1', { id: 'value', label: 'Value', type: 'computed', formula: 'grit' });
      put(creatures, 'sections.1.columns.2.formula', 'grit * 2');
    })(pkg);
    const file = readPackageFile(bytesOf(pkg));
    if (!file.ok) throw new Error(`refused: ${JSON.stringify(file.issues)}`);
    expect(await updateGameSystem(WORKED, file.accepted, askedBy(adminId))).toMatchObject({ kind: 'updated' });
    const updated = await statBlocksOf(source.id);
    const lead = valuesMovedLine('1.0.0', '2.0.0', new Date().toISOString());
    expect(updated[0].notes).toBe(`Lurks under the pier.\n\n${lead}\nKnacks, Climb rigging: Value 75\nKnacks, Swim: Value 906`);

    const second = await importCampaign(archive, userId);
    expect(second.skipped).toEqual([]);
    for (const [at, imported] of (await statBlocksOf(second.campaignId)).entries()) {
      expect(imported).toEqual(updated[at]);
      expect(valuesLost(CREATURE_VALUES(), imported.values, JSON.stringify(imported))).toEqual([]);
    }
  });
});
