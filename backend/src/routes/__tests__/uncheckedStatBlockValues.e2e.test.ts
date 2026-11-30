/**
 * A stat block's `values` the server cannot check: those of the campaign's
 * own package while the server has not loaded it, and a key named `values`
 * kept beside a 5E stat block by an older version, which kept up to 20
 * keys it did not name. A copy keeps them exactly as stored, and a save
 * that sends them back unchanged keeps them; a save that changes them is
 * refused, as values nothing can check always are.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, cleanupUsers, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { storePackageRow, uninstallPackage } from '../../__tests__/helpers/installedPackage';
import { STAT_BLOCK_VALUES_REFUSED } from '../../validators/statBlock';
import { readTokens, toJson } from '../../utils/prisma-json';

jest.setTimeout(60000);

const NOT_LOADED = 'pkg-unchecked-not-loaded';
const app = createTestApp();

let gmId: string;
let gm: ReturnType<typeof request.agent>;

type Block = Record<string, unknown>;

const blockOf = (gameSystem: string, values: unknown): Block => ({
  gameSystem, ac: 0, speed: '', abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, hpMax: 10, values,
});

/** Values as a package that is not loaded keeps them, a key the reader would drop among them, and as an older version kept them. */
const CASES: [string, string | null, Block][] = [
  ['the campaign\'s own package while it is not loaded', NOT_LOADED, blockOf(NOT_LOADED, { grit: 60, knacks: [{ id: 'row-a', knack_name: 'Climb', value: 70 }], heft: 'lots' })],
  ['a key named values beside a 5E stat block, from an older version', 'FIFTH_EDITION', blockOf('FIFTH_EDITION', 'kept by 1.7.0')],
];

async function campaignOn(gameSystem: string | null): Promise<string> {
  const campaign = await prisma.campaign.create({ data: { name: 'Tide Flats', ownerId: gmId, gameSystem, vibeSettings: {} } });
  await prisma.campaignMembership.create({ data: { userId: gmId, campaignId: campaign.id, role: 'GM', characterIds: [] } });
  return campaign.id;
}

async function mapWith(campaignId: string, statBlock: Block): Promise<string> {
  const map = await prisma.map.create({
    data: {
      campaignId, name: 'Quay', imageUrl: '/api/assets/maps/placeholder', baseLayerUrl: '/api/assets/maps/placeholder',
      width: 30, height: 30, gridSize: 50, annotations: toJson([]), wallSegments: toJson([]),
      tokens: toJson([{
        id: 'eel-1', name: 'Harbour eel', imageUrl: '', position: { x: 2, y: 2 }, size: { width: 1, height: 1 }, layer: 'token',
        visible: true, rotation: 0, conditions: [], metadata: {}, type: 'npc', controlledBy: null, characterId: null, statBlock,
      }]),
    },
  });
  return map.id;
}

const tokenBlock = async (mapId: string): Promise<unknown> =>
  readTokens((await prisma.map.findUniqueOrThrow({ where: { id: mapId }, select: { tokens: true } })).tokens)[0]?.statBlock;

beforeAll(async () => {
  await uninstallPackage(NOT_LOADED);
  // Installed, and not in the registry: a row that could not be loaded.
  await storePackageRow(NOT_LOADED);
  const user = await createTestUser({ displayName: 'Unchecked GM' });
  gmId = user.id;
  gm = request.agent(app);
  expect((await gm.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
});

afterAll(async () => {
  await prisma.creatureTemplate.deleteMany({ where: { createdById: gmId } });
  await prisma.tokenTemplate.deleteMany({ where: { createdById: gmId } });
  await prisma.campaign.deleteMany({ where: { ownerId: gmId } });
  await uninstallPackage(NOT_LOADED);
  await cleanupUsers([gmId]);
  await prisma.$disconnect();
});

describe.each(CASES)('values the server cannot check: %s', (_name, campaignSystem, stored) => {
  it('are kept exactly as stored when the creature is duplicated', async () => {
    const campaignId = await campaignOn(campaignSystem);
    const row = await prisma.creatureTemplate.create({ data: { name: 'Harbour eel', source: 'custom', statBlock: toJson(stored), campaignId, createdById: gmId } });
    const res = await gm.post(`/api/campaigns/${campaignId}/creatures/${row.id}/duplicate`);
    expect(res.status).toBe(201);
    expect((await prisma.creatureTemplate.findUniqueOrThrow({ where: { id: (res.body as { id: string }).id } })).statBlock).toEqual(stored);
  });

  it('are kept exactly as stored when a token template is copied to another campaign', async () => {
    const from = await campaignOn(campaignSystem);
    const template = await prisma.tokenTemplate.create({ data: { name: 'Harbour eel', type: 'npc', statBlock: toJson(stored), campaignId: from, createdById: gmId } });
    const res = await gm.post(`/api/campaigns/${from}/token-templates/${template.id}/copy-to/${await campaignOn(campaignSystem)}`);
    expect(res.status).toBe(201);
    expect((await prisma.tokenTemplate.findUniqueOrThrow({ where: { id: (res.body as { id: string }).id } })).statBlock).toEqual(stored);
  });

  it('are kept when a save of the creature, token template or token sends them back unchanged', async () => {
    const campaignId = await campaignOn(campaignSystem);
    const sent = { ...stored, notes: 'Lurks under the pier.' };

    const creature = await prisma.creatureTemplate.create({ data: { name: 'Harbour eel', source: 'custom', statBlock: toJson(stored), campaignId, createdById: gmId } });
    expect((await gm.put(`/api/campaigns/${campaignId}/creatures/${creature.id}`).send({ statBlock: sent })).status).toBe(200);
    expect((await prisma.creatureTemplate.findUniqueOrThrow({ where: { id: creature.id } })).statBlock).toEqual(sent);

    const template = await prisma.tokenTemplate.create({ data: { name: 'Harbour eel', type: 'npc', statBlock: toJson(stored), campaignId, createdById: gmId } });
    expect((await gm.put(`/api/campaigns/${campaignId}/token-templates/${template.id}`).send({ statBlock: sent })).status).toBe(200);
    expect((await prisma.tokenTemplate.findUniqueOrThrow({ where: { id: template.id } })).statBlock).toEqual(sent);

    const mapId = await mapWith(campaignId, stored);
    expect((await gm.put(`/api/campaigns/${campaignId}/maps/${mapId}/tokens/eel-1`).send({ statBlock: sent })).status).toBe(200);
    expect(await tokenBlock(mapId)).toEqual(sent);
  });

  it('are refused, and left as stored, when a save changes them', async () => {
    const campaignId = await campaignOn(campaignSystem);
    const creature = await prisma.creatureTemplate.create({ data: { name: 'Harbour eel', source: 'custom', statBlock: toJson(stored), campaignId, createdById: gmId } });
    const res = await gm.put(`/api/campaigns/${campaignId}/creatures/${creature.id}`).send({ statBlock: { ...stored, values: { grit: 61 } } });
    expect(res.status).toBe(400);
    expect((res.body as { message: string }).message).toContain(STAT_BLOCK_VALUES_REFUSED);
    expect((await prisma.creatureTemplate.findUniqueOrThrow({ where: { id: creature.id } })).statBlock).toEqual(stored);
  });

  it('are refused on a new stat block', async () => {
    const campaignId = await campaignOn(campaignSystem);
    const res = await gm.post(`/api/campaigns/${campaignId}/creatures`).send({ name: 'Harbour eel', gameSystem: null, statBlock: { ...stored, values: { grit: 61 } } });
    expect(res.status).toBe(400);
    expect((res.body as { message: string }).message).toContain(STAT_BLOCK_VALUES_REFUSED);
  });
});

// The creature editors name an unlabelled stat block for the campaign's
// system when it is edited, so a save sends the label it reads as.
describe('values the server cannot check on a stat block that names no system', () => {
  const unlabelled = (): Block => {
    const { gameSystem: _label, ...rest } = blockOf('FIFTH_EDITION', 'kept by 1.7.0');
    return rest;
  };

  it('are kept when a save sends them back unchanged under the label the block reads as', async () => {
    const campaignId = await campaignOn('FIFTH_EDITION');
    const creature = await prisma.creatureTemplate.create({ data: { name: 'Harbour eel', source: 'custom', statBlock: toJson(unlabelled()), campaignId, createdById: gmId } });
    const sent = { ...unlabelled(), gameSystem: 'FIFTH_EDITION', notes: 'Lurks under the pier.' };
    const res = await gm.put(`/api/campaigns/${campaignId}/creatures/${creature.id}`).send({ statBlock: sent });
    expect(res.status).toBe(200);
    expect((await prisma.creatureTemplate.findUniqueOrThrow({ where: { id: creature.id } })).statBlock).toEqual(sent);

    const mapId = await mapWith(campaignId, unlabelled());
    expect((await gm.put(`/api/campaigns/${campaignId}/maps/${mapId}/tokens/eel-1`).send({ statBlock: sent })).status).toBe(200);
    expect(await tokenBlock(mapId)).toEqual(sent);
  });

  it('are refused under a label the block does not read as', async () => {
    const campaignId = await campaignOn('FIFTH_EDITION');
    const creature = await prisma.creatureTemplate.create({ data: { name: 'Harbour eel', source: 'custom', statBlock: toJson(unlabelled()), campaignId, createdById: gmId } });
    const res = await gm.put(`/api/campaigns/${campaignId}/creatures/${creature.id}`).send({ statBlock: { ...unlabelled(), gameSystem: 'FANTASY_D20' } });
    expect(res.status).toBe(400);
  });
});
