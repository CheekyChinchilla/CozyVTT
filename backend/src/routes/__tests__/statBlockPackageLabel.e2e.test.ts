/**
 * The package a creature's stat block may name: its campaign's own, a
 * disabled one included, and no other. Any other package id is answered as
 * an id nobody installed, on every route that writes a stat block, so the
 * answer tells nothing of which packages are installed: values under it are
 * refused, and a stat block without values is stored naming no package. The
 * systems CozyVTT ships may be named in any campaign. A copy into a
 * campaign not on the package, and the next write of a stat block stored
 * with another package's label before this rule, take the label away and
 * write its values into the notes, as a removal and an archive import do.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, cleanupUsers, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { installPackage, storePackageRow, uninstallPackage } from '../../__tests__/helpers/installedPackage';
import { STAT_BLOCK_VALUES_REFUSED } from '../../validators/statBlock';
import { readTokens, toJson } from '../../utils/prisma-json';

jest.setTimeout(60000);

const OWN = 'pkg-label-own';
const OTHER = 'pkg-label-other';
const DISABLED = 'pkg-label-disabled';
const NOT_LOADED = 'pkg-label-not-loaded';
const UNKNOWN = 'pkg-label-never-installed';
const INSTALLED = [OWN, OTHER, DISABLED, NOT_LOADED];
const app = createTestApp();

let gmId: string;
let gm: ReturnType<typeof request.agent>;

type Block = Record<string, unknown>;

/** A creature's stat block, labelled with `gameSystem` where one is given. */
const blockOf = (gameSystem: string | undefined, more: Block = {}): Block => ({
  ...(gameSystem === undefined ? {} : { gameSystem }),
  ac: 0,
  speed: '',
  abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
  hpMax: 10,
  notes: 'Lurks under the pier.',
  ...more,
});

async function campaignOn(gameSystem: string | null): Promise<string> {
  const campaign = await prisma.campaign.create({ data: { name: 'Tide Flats', ownerId: gmId, gameSystem, vibeSettings: {} } });
  await prisma.campaignMembership.create({ data: { userId: gmId, campaignId: campaign.id, role: 'GM', characterIds: [] } });
  return campaign.id;
}

async function mapIn(campaignId: string, tokens: unknown[] = []): Promise<string> {
  const map = await prisma.map.create({
    data: {
      campaignId, name: 'Quay', imageUrl: '/api/assets/maps/placeholder', baseLayerUrl: '/api/assets/maps/placeholder',
      width: 30, height: 30, gridSize: 50, annotations: toJson([]), wallSegments: toJson([]), tokens: toJson(tokens),
    },
  });
  return map.id;
}

const tokenOf = (id: string, statBlock: Block | null) => ({
  id, name: 'Harbour eel', imageUrl: '', position: { x: 2, y: 2 }, size: { width: 1, height: 1 }, layer: 'token',
  visible: true, rotation: 0, conditions: [], metadata: {}, type: 'npc', controlledBy: null, characterId: null, statBlock,
});

/** The stat block a map keeps on its one token. */
async function tokenBlock(mapId: string): Promise<unknown> {
  const map = await prisma.map.findUniqueOrThrow({ where: { id: mapId }, select: { tokens: true } });
  return readTokens(map.tokens)[0]?.statBlock ?? null;
}

interface Written {
  status: number;
  body: unknown;
  /** The stat block stored by the write, or what is stored where it was refused; undefined where nothing is. */
  stored: () => Promise<unknown>;
}

/** Each route that writes a stat block a request sends, in a campaign on `campaignId`. */
const WRITERS: [string, (campaignId: string, statBlock: Block) => Promise<Written>][] = [
  ['creature create', async (campaignId, statBlock) => {
    const res = await gm.post(`/api/campaigns/${campaignId}/creatures`).send({ name: 'Harbour eel', gameSystem: null, statBlock });
    const id = (res.body as { id?: string }).id;
    return { status: res.status, body: res.body, stored: async () => (id ? (await prisma.creatureTemplate.findUniqueOrThrow({ where: { id } })).statBlock : undefined) };
  }],
  ['creature update', async (campaignId, statBlock) => {
    const row = await prisma.creatureTemplate.create({ data: { name: 'Harbour eel', source: 'custom', statBlock: toJson(blockOf(undefined)), campaignId, createdById: gmId } });
    const res = await gm.put(`/api/campaigns/${campaignId}/creatures/${row.id}`).send({ statBlock });
    return { status: res.status, body: res.body, stored: async () => (await prisma.creatureTemplate.findUniqueOrThrow({ where: { id: row.id } })).statBlock };
  }],
  ['token template create', async (campaignId, statBlock) => {
    const res = await gm.post(`/api/campaigns/${campaignId}/token-templates`).send({ name: 'Harbour eel', type: 'npc', statBlock });
    const id = (res.body as { id?: string }).id;
    return { status: res.status, body: res.body, stored: async () => (id ? (await prisma.tokenTemplate.findUniqueOrThrow({ where: { id } })).statBlock : undefined) };
  }],
  ['token template update', async (campaignId, statBlock) => {
    const row = await prisma.tokenTemplate.create({ data: { name: 'Harbour eel', type: 'npc', statBlock: toJson(blockOf(undefined)), campaignId, createdById: gmId } });
    const res = await gm.put(`/api/campaigns/${campaignId}/token-templates/${row.id}`).send({ statBlock });
    return { status: res.status, body: res.body, stored: async () => (await prisma.tokenTemplate.findUniqueOrThrow({ where: { id: row.id } })).statBlock };
  }],
  ['token template from a token', async (campaignId, statBlock) => {
    const res = await gm.post(`/api/campaigns/${campaignId}/token-templates/from-token`).send({ name: 'Harbour eel', type: 'npc', statBlock });
    const id = (res.body as { id?: string }).id;
    return { status: res.status, body: res.body, stored: async () => (id ? (await prisma.tokenTemplate.findUniqueOrThrow({ where: { id } })).statBlock : undefined) };
  }],
  ['token create', async (campaignId, statBlock) => {
    const mapId = await mapIn(campaignId);
    const res = await gm.post(`/api/campaigns/${campaignId}/maps/${mapId}/tokens`).send({ name: 'Harbour eel', imageUrl: '', position: { x: 2, y: 2 }, type: 'npc', statBlock });
    return { status: res.status, body: (res.body as { token?: unknown }).token ?? res.body, stored: () => tokenBlock(mapId) };
  }],
  ['token update', async (campaignId, statBlock) => {
    const mapId = await mapIn(campaignId, [tokenOf('eel-1', blockOf(undefined))]);
    const res = await gm.put(`/api/campaigns/${campaignId}/maps/${mapId}/tokens/eel-1`).send({ statBlock });
    return { status: res.status, body: (res.body as { token?: unknown }).token ?? res.body, stored: () => tokenBlock(mapId) };
  }],
];

/** What an answer holds but for what differs from one write to the next: ids and times. */
function answerShape(body: unknown): unknown {
  if (typeof body !== 'object' || body === null) return body;
  const { id: _id, createdAt: _createdAt, updatedAt: _updatedAt, ...rest } = body as Record<string, unknown>;
  return rest;
}

beforeAll(async () => {
  for (const id of [...INSTALLED, UNKNOWN]) await uninstallPackage(id);
  await installPackage(OWN);
  await installPackage(OTHER);
  await installPackage(DISABLED, { enabled: false });
  // Installed, and not in the registry: a row that could not be loaded.
  await storePackageRow(NOT_LOADED);
  const user = await createTestUser({ displayName: 'Label GM' });
  gmId = user.id;
  gm = request.agent(app);
  expect((await gm.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
});

afterAll(async () => {
  await prisma.creatureTemplate.deleteMany({ where: { createdById: gmId } });
  await prisma.tokenTemplate.deleteMany({ where: { createdById: gmId } });
  await prisma.campaign.deleteMany({ where: { ownerId: gmId } });
  for (const id of INSTALLED) await uninstallPackage(id);
  await cleanupUsers([gmId]);
  await prisma.$disconnect();
});

describe.each(WRITERS)('a stat block naming a package other than its campaign\'s, on %s', (_writer, write) => {
  const others: [string, string][] = [['another installed package', OTHER], ['a disabled package', DISABLED], ['a package that could not be loaded', NOT_LOADED]];

  it.each(others)('with values: refused as one naming an id nobody installed, for %s, and nothing stored', async (_name, label) => {
    const campaignId = await campaignOn(OWN);
    const unknown = await write(campaignId, blockOf(UNKNOWN, { values: { grit: 60 } }));
    expect(unknown.status).toBe(400);
    expect(JSON.stringify(unknown.body)).toContain(STAT_BLOCK_VALUES_REFUSED);
    const res = await write(campaignId, blockOf(label, { values: { grit: 60 } }));
    expect([res.status, res.body]).toEqual([unknown.status, unknown.body]);
    expect(await res.stored()).not.toEqual(expect.objectContaining({ gameSystem: label }));
  });

  it.each(others)('without values: stored naming no package, answered as for an id nobody installed, for %s', async (_name, label) => {
    const campaignId = await campaignOn(OWN);
    const unknown = await write(campaignId, blockOf(UNKNOWN));
    expect(unknown.status).toBeLessThan(300);
    expect(await unknown.stored()).toEqual(blockOf(undefined));
    const res = await write(campaignId, blockOf(label));
    expect(res.status).toBe(unknown.status);
    expect(answerShape(res.body)).toEqual(answerShape(unknown.body));
    expect(await res.stored()).toEqual(blockOf(undefined));
  });

  it('naming the campaign\'s own package, disabled or not, keeps its label and values', async () => {
    for (const own of [OWN, DISABLED]) {
      const res = await write(await campaignOn(own), blockOf(own, { values: { grit: 60 } }));
      expect(res.status).toBeLessThan(300);
      expect(await res.stored()).toMatchObject({ gameSystem: own, values: { grit: 60 } });
    }
  });

  it('naming a system CozyVTT ships keeps its label in a campaign of any system', async () => {
    for (const label of ['FIFTH_EDITION', 'HORROR_D100']) {
      const res = await write(await campaignOn(OWN), blockOf(label));
      expect(res.status).toBeLessThan(300);
      expect(await res.stored()).toMatchObject({ gameSystem: label });
    }
  });
});

describe('a token template copied to another campaign', () => {
  async function copied(statBlock: Block, from: string, to: string): Promise<unknown> {
    const template = await prisma.tokenTemplate.create({ data: { name: 'Harbour eel', type: 'npc', statBlock: toJson(statBlock), campaignId: from, createdById: gmId } });
    const res = await gm.post(`/api/campaigns/${from}/token-templates/${template.id}/copy-to/${to}`);
    expect(res.status).toBe(201);
    return (await prisma.tokenTemplate.findUniqueOrThrow({ where: { id: (res.body as { id: string }).id } })).statBlock;
  }

  it('keeps its package\'s label and values in another campaign on that package', async () => {
    const statBlock = await copied(blockOf(OWN, { values: { grit: 60 } }), await campaignOn(OWN), await campaignOn(OWN));
    expect(statBlock).toMatchObject({ gameSystem: OWN, values: { grit: 60 } });
  });

  it('names no package in a campaign of another system, its values written into its notes under their stored keys, whether the package is installed or not', async () => {
    for (const to of [await campaignOn('FIFTH_EDITION'), await campaignOn(null), await campaignOn(OTHER)]) {
      const statBlock = await copied(blockOf(OWN, { values: { grit: 60 } }), await campaignOn(OWN), to);
      expect(statBlock).not.toHaveProperty('gameSystem');
      expect(statBlock).not.toHaveProperty('values');
      expect(statBlock).toMatchObject({ notes: `Lurks under the pier.\n\nGame system: ${OWN}\ngrit: 60`, ac: 0, hpMax: 10 });
    }
  });

  it('names no package there when it keeps no values, the package it named written into its notes', async () => {
    const statBlock = await copied(blockOf(OWN), await campaignOn(OWN), await campaignOn('FIFTH_EDITION'));
    expect(statBlock).toEqual({ ...blockOf(undefined), notes: `Lurks under the pier.\n\nGame system: ${OWN}` });
  });
});

describe('a stat block stored with another package\'s label before the rule', () => {
  const stale = blockOf(OTHER, { values: { grit: 60 } });
  const converted = { notes: `Lurks under the pier.\n\nGame system: ${OTHER}\ngrit: 60`, ac: 0, hpMax: 10 };
  const expectConverted = (statBlock: unknown) => {
    expect(statBlock).toMatchObject(converted);
    expect(statBlock).not.toHaveProperty('gameSystem');
    expect(statBlock).not.toHaveProperty('values');
  };

  it('stays stored and readable as it is', async () => {
    const campaignId = await campaignOn('FIFTH_EDITION');
    const row = await prisma.creatureTemplate.create({ data: { name: 'Harbour eel', source: 'custom', statBlock: toJson(stale), campaignId, createdById: gmId } });
    const res = await gm.get(`/api/campaigns/${campaignId}/creatures/${row.id}`);
    expect(res.status).toBe(200);
    expect((res.body as { statBlock: unknown }).statBlock).toEqual(stale);
  });

  it('is converted when the creature is duplicated', async () => {
    const campaignId = await campaignOn('FIFTH_EDITION');
    const row = await prisma.creatureTemplate.create({ data: { name: 'Harbour eel', source: 'custom', statBlock: toJson(stale), campaignId, createdById: gmId } });
    const res = await gm.post(`/api/campaigns/${campaignId}/creatures/${row.id}/duplicate`);
    expect(res.status).toBe(201);
    expectConverted((await prisma.creatureTemplate.findUniqueOrThrow({ where: { id: (res.body as { id: string }).id } })).statBlock);
  });

  it('is converted when its creature, token template or token is next saved with it', async () => {
    const campaignId = await campaignOn('FIFTH_EDITION');
    const creature = await prisma.creatureTemplate.create({ data: { name: 'Harbour eel', source: 'custom', statBlock: toJson(stale), campaignId, createdById: gmId } });
    expect((await gm.put(`/api/campaigns/${campaignId}/creatures/${creature.id}`).send({ statBlock: stale })).status).toBe(200);
    expectConverted((await prisma.creatureTemplate.findUniqueOrThrow({ where: { id: creature.id } })).statBlock);

    const template = await prisma.tokenTemplate.create({ data: { name: 'Harbour eel', type: 'npc', statBlock: toJson(stale), campaignId, createdById: gmId } });
    expect((await gm.put(`/api/campaigns/${campaignId}/token-templates/${template.id}`).send({ statBlock: stale })).status).toBe(200);
    expectConverted((await prisma.tokenTemplate.findUniqueOrThrow({ where: { id: template.id } })).statBlock);

    const mapId = await mapIn(campaignId, [tokenOf('eel-1', stale)]);
    expect((await gm.put(`/api/campaigns/${campaignId}/maps/${mapId}/tokens/eel-1`).send({ statBlock: stale })).status).toBe(200);
    expectConverted(await tokenBlock(mapId));
  });

  it('is left as it is by a save that does not send the stat block', async () => {
    const campaignId = await campaignOn('FIFTH_EDITION');
    const creature = await prisma.creatureTemplate.create({ data: { name: 'Harbour eel', source: 'custom', statBlock: toJson(stale), campaignId, createdById: gmId } });
    expect((await gm.put(`/api/campaigns/${campaignId}/creatures/${creature.id}`).send({ name: 'Old eel' })).status).toBe(200);
    expect((await prisma.creatureTemplate.findUniqueOrThrow({ where: { id: creature.id } })).statBlock).toEqual(stale);
  });
});

// A label an older version kept as any text, written as a package's id.
describe('a stat block stored with a free-text label written as a package\'s id', () => {
  const homebrew = blockOf('homebrew');

  it('names no system once saved again, the label written into its notes', async () => {
    const campaignId = await campaignOn('FIFTH_EDITION');
    const creature = await prisma.creatureTemplate.create({ data: { name: 'Harbour eel', source: 'custom', statBlock: toJson(homebrew), campaignId, createdById: gmId } });
    expect((await gm.put(`/api/campaigns/${campaignId}/creatures/${creature.id}`).send({ statBlock: homebrew })).status).toBe(200);
    expect((await prisma.creatureTemplate.findUniqueOrThrow({ where: { id: creature.id } })).statBlock)
      .toEqual({ ...blockOf(undefined), notes: 'Lurks under the pier.\n\nGame system: homebrew' });
  });

  it('keeps temporary hit points on its token as an unlabelled one does', async () => {
    const campaignId = await campaignOn('FIFTH_EDITION');
    const mapId = await mapIn(campaignId, [{ ...tokenOf('eel-1', homebrew), hp: { current: 10, max: 10, temp: 0 } }]);
    expect((await gm.put(`/api/campaigns/${campaignId}/maps/${mapId}/tokens/eel-1`).send({ hp: { current: 10, max: 10, temp: 3 } })).status).toBe(200);
  });
});
