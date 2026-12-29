/**
 * A creature of a campaign on an installed game system package: it may name
 * the campaign's own package, a disabled one included, and no other; and
 * its stat block keeps values for the package's creatures, held to them;
 * and the Creature Library's list filters by the campaign's own package.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, cleanupUsers, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { installPackage, storePackageRow, uninstallPackage } from '../../__tests__/helpers/installedPackage';
import { GAME_SYSTEM_NOT_SUPPORTED } from '../../game-systems';
import { STAT_BLOCK_VALUES_REFUSED } from '../../validators/statBlock';
import { toJson } from '../../utils/prisma-json';

jest.setTimeout(30000);

const OWN = 'pkg-creature-own';
const OTHER = 'pkg-creature-other';
const DISABLED = 'pkg-creature-disabled';
const NOT_LOADED = 'pkg-creature-not-loaded';
const SYSTEMS = [OWN, OTHER, DISABLED, NOT_LOADED];
const app = createTestApp();

const NOT_SUPPORTED = { error: 'Validation Error', message: `Game system: ${GAME_SYSTEM_NOT_SUPPORTED}` };

let gmId: string;
let gm: ReturnType<typeof request.agent>;

async function campaignOn(gameSystem: string | null): Promise<string> {
  const campaign = await prisma.campaign.create({ data: { name: 'Tide Flats', ownerId: gmId, gameSystem, vibeSettings: {} } });
  await prisma.campaignMembership.create({ data: { userId: gmId, campaignId: campaign.id, role: 'GM', characterIds: [] } });
  return campaign.id;
}

/** A package creature's stat block: the envelope's neutral values, labelled with `gameSystem`, and `more`. */
const statBlockOf = (gameSystem: string, more: Record<string, unknown> = {}) => ({
  gameSystem,
  ac: 0,
  speed: '',
  abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
  hpMax: 10,
  ...more,
});

const creatureOf = (gameSystem: string | null, statBlock: Record<string, unknown>) => ({ name: 'Harbour eel', gameSystem, statBlock });

const creaturesIn = (campaignId: string) => prisma.creatureTemplate.count({ where: { campaignId } });

beforeAll(async () => {
  for (const id of SYSTEMS) await uninstallPackage(id);
  await installPackage(OWN);
  await installPackage(OTHER);
  await installPackage(DISABLED, { enabled: false });
  // Installed, and not in the registry: a row that could not be loaded.
  await storePackageRow(NOT_LOADED);
  const user = await createTestUser({ displayName: 'GM' });
  gmId = user.id;
  gm = request.agent(app);
  expect((await gm.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
});

afterAll(async () => {
  await prisma.creatureTemplate.deleteMany({ where: { createdById: gmId } });
  await prisma.tokenTemplate.deleteMany({ where: { createdById: gmId } });
  await prisma.campaign.deleteMany({ where: { ownerId: gmId } });
  for (const id of SYSTEMS) await uninstallPackage(id);
  await cleanupUsers([gmId]);
  await prisma.$disconnect();
});

describe('a creature of a package campaign', () => {
  it('names the campaign\'s own package, and keeps a value of 60 where the creatures block allows 300', async () => {
    const campaignId = await campaignOn(OWN);
    const res = await gm.post(`/api/campaigns/${campaignId}/creatures`).send(creatureOf(OWN, statBlockOf(OWN, { values: { grit: 60, knack_tens: 6 } })));
    expect(res.status).toBe(201);
    expect(res.body.gameSystem).toBe(OWN);
    const row = await prisma.creatureTemplate.findUniqueOrThrow({ where: { id: res.body.id as string } });
    expect(row.gameSystem).toBe(OWN);
    // The computed field is worked out, and never stored.
    expect((row.statBlock as { values: unknown }).values).toEqual({ grit: 60 });
  });

  it('names the campaign\'s own package when an administrator has disabled it', async () => {
    const campaignId = await campaignOn(DISABLED);
    const res = await gm.post(`/api/campaigns/${campaignId}/creatures`).send(creatureOf(DISABLED, statBlockOf(DISABLED, { values: { grit: 60 } })));
    expect(res.status).toBe(201);
    expect(res.body.gameSystem).toBe(DISABLED);
    const update = await gm.put(`/api/campaigns/${campaignId}/creatures/${res.body.id as string}`).send({ gameSystem: DISABLED, name: 'Old eel' });
    expect(update.status).toBe(200);
  });

  it('names a built-in system or none, as before', async () => {
    const campaignId = await campaignOn(OWN);
    for (const gameSystem of ['FIFTH_EDITION', null]) {
      const res = await gm.post(`/api/campaigns/${campaignId}/creatures`).send(creatureOf(gameSystem, statBlockOf('FIFTH_EDITION')));
      expect(res.status).toBe(201);
      expect(res.body.gameSystem).toBe(gameSystem);
    }
  });

  it('is refused with 400 for another package, on create and on update, as an unknown system is, and nothing is made or changed', async () => {
    const campaignId = await campaignOn(OWN);
    const before = await creaturesIn(campaignId);
    const made = await gm.post(`/api/campaigns/${campaignId}/creatures`).send(creatureOf(OTHER, statBlockOf(OTHER)));
    expect(made.status).toBe(400);
    expect(made.body).toEqual(NOT_SUPPORTED);
    expect(await creaturesIn(campaignId)).toBe(before);

    const own = await gm.post(`/api/campaigns/${campaignId}/creatures`).send(creatureOf(OWN, statBlockOf(OWN)));
    expect(own.status).toBe(201);
    const changed = await gm.put(`/api/campaigns/${campaignId}/creatures/${own.body.id as string}`).send({ gameSystem: OTHER, name: 'Renamed' });
    expect(changed.status).toBe(400);
    expect(changed.body).toEqual(NOT_SUPPORTED);
    const row = await prisma.creatureTemplate.findUniqueOrThrow({ where: { id: own.body.id as string } });
    expect([row.gameSystem, row.name]).toEqual([OWN, 'Harbour eel']);
  });

  it('is refused with 400 for a package in a campaign of a built-in system or of none', async () => {
    for (const system of ['FIFTH_EDITION', null]) {
      const campaignId = await campaignOn(system);
      const res = await gm.post(`/api/campaigns/${campaignId}/creatures`).send(creatureOf(OWN, statBlockOf('FIFTH_EDITION')));
      expect(res.status).toBe(400);
      expect(res.body).toEqual(NOT_SUPPORTED);
      expect(await creaturesIn(campaignId)).toBe(0);
    }
  });

  it.each([
    ['a package that is not loaded', NOT_LOADED],
    ['a package that is not installed', 'not-installed-here'],
    ['a member of every object', 'constructor'],
  ])('is refused with 400 on %s, as any unknown system is', async (_name, gameSystem) => {
    const campaignId = await campaignOn(OWN);
    const res = await gm.post(`/api/campaigns/${campaignId}/creatures`).send(creatureOf(gameSystem, statBlockOf('FIFTH_EDITION')));
    expect(res.status).toBe(400);
    expect(res.body).toEqual(NOT_SUPPORTED);
  });
});

// What a GM of a campaign of their own learns by naming a package as a
// creature's game system: nothing. An installed, a disabled and a never
// installed id are answered alike, on every route that takes one.
describe('a creature naming a package that is not its campaign\'s, from a GM of another campaign', () => {
  const ids: [string, string][] = [['an installed package', OTHER], ['a disabled package', DISABLED], ['a package never installed', 'pkg-creature-never-installed']];
  const answers = async (send: (campaignId: string, gameSystem: string) => Promise<request.Response>) => {
    const campaignId = await campaignOn('FIFTH_EDITION');
    const seen: unknown[] = [];
    for (const [, gameSystem] of ids) {
      const res = await send(campaignId, gameSystem);
      seen.push({ status: res.status, body: res.body as unknown });
    }
    return seen;
  };

  it('is answered alike on create, with nothing made', async () => {
    const seen = await answers((campaignId, gameSystem) => gm.post(`/api/campaigns/${campaignId}/creatures`).send({ ...creatureOf(gameSystem, statBlockOf('FIFTH_EDITION')), name: '' }));
    expect(new Set(seen.map((answer) => JSON.stringify(answer))).size).toBe(1);
    const alone = await answers((campaignId, gameSystem) => gm.post(`/api/campaigns/${campaignId}/creatures`).send(creatureOf(gameSystem, statBlockOf('FIFTH_EDITION'))));
    expect(alone).toEqual(ids.map(() => ({ status: 400, body: NOT_SUPPORTED })));
  });

  it('is answered alike on update, with nothing changed', async () => {
    const seen = await answers(async (campaignId, gameSystem) => {
      const row = await prisma.creatureTemplate.create({ data: { name: 'Harbour eel', source: 'custom', statBlock: toJson(statBlockOf('FIFTH_EDITION')), campaignId, createdById: gmId } });
      return gm.put(`/api/campaigns/${campaignId}/creatures/${row.id}`).send({ gameSystem, name: 'Renamed' });
    });
    expect(seen).toEqual(ids.map(() => ({ status: 400, body: NOT_SUPPORTED })));
  });

  it('is answered alike by the list\'s filter', async () => {
    const seen = await answers((campaignId, gameSystem) => gm.get(`/api/campaigns/${campaignId}/creatures`).query({ gameSystem }));
    expect(seen).toEqual(ids.map(() => ({ status: 400, body: { error: 'Validation Error', message: GAME_SYSTEM_NOT_SUPPORTED } })));
  });

  it('is copied naming no game system when a creature stored with it is duplicated', async () => {
    const campaignId = await campaignOn('FIFTH_EDITION');
    for (const [, gameSystem] of ids.slice(0, 2)) {
      const row = await prisma.creatureTemplate.create({ data: { name: 'Harbour eel', gameSystem, source: 'custom', statBlock: toJson(statBlockOf('FIFTH_EDITION')), campaignId, createdById: gmId } });
      const res = await gm.post(`/api/campaigns/${campaignId}/creatures/${row.id}/duplicate`);
      expect(res.status).toBe(201);
      expect((res.body as { gameSystem: unknown }).gameSystem).toBeNull();
    }
  });
});

describe('the Creature Library\'s list in a package campaign', () => {
  const listed = (campaignId: string, gameSystem: string) =>
    gm.get(`/api/campaigns/${campaignId}/creatures`).query({ gameSystem });
  const REFUSED = { error: 'Validation Error', message: GAME_SYSTEM_NOT_SUPPORTED };

  it('filters by the campaign\'s own package: its creatures and those of no system, none of another', async () => {
    const campaignId = await campaignOn(OWN);
    // Asked for by a word of their own: the library also lists creatures of
    // no system that belong to no campaign, which another test file running
    // beside this one may be holding.
    for (const [name, gameSystem] of [['Skerry eel', OWN], ['Skerry moth', null], ['Skerry wolf', 'FIFTH_EDITION']] as const) {
      await prisma.creatureTemplate.create({
        data: { name, gameSystem, source: 'custom', statBlock: toJson(statBlockOf(gameSystem ?? 'FIFTH_EDITION')), campaignId, createdById: gmId },
      });
    }
    const res = await gm.get(`/api/campaigns/${campaignId}/creatures`).query({ gameSystem: OWN, search: 'Skerry' });
    expect(res.status).toBe(200);
    expect((res.body.creatures as { name: string }[]).map((c) => c.name)).toEqual(['Skerry eel', 'Skerry moth']);
    expect(res.body.total).toBe(2);
  });

  it('filters by the campaign\'s own package when an administrator has disabled it', async () => {
    const campaignId = await campaignOn(DISABLED);
    expect((await listed(campaignId, DISABLED)).status).toBe(200);
  });

  it.each([
    ['another package the server holds', OTHER],
    ['a package that is not installed', 'not-installed-here'],
    ['a member of every object', 'constructor'],
  ])('refuses %s with 400, as before', async (_name, gameSystem) => {
    const campaignId = await campaignOn(OWN);
    const res = await listed(campaignId, gameSystem);
    expect(res.status).toBe(400);
    expect(res.body).toEqual(REFUSED);
  });

  it('refuses the campaign\'s own package when the server could not load it', async () => {
    const campaignId = await campaignOn(NOT_LOADED);
    const res = await listed(campaignId, NOT_LOADED);
    expect(res.status).toBe(400);
    expect(res.body).toEqual(REFUSED);
  });

  it('refuses a package in a campaign of a built-in system or of none', async () => {
    for (const system of ['FIFTH_EDITION', null]) {
      const res = await listed(await campaignOn(system), OWN);
      expect(res.status).toBe(400);
      expect(res.body).toEqual(REFUSED);
    }
  });
});

describe('a token placed in a package campaign', () => {
  it('keeps the values of the package stat block it is placed with', async () => {
    const campaignId = await campaignOn(OWN);
    const map = await prisma.map.create({
      data: {
        campaignId, name: 'Quay', imageUrl: '/api/assets/maps/placeholder', baseLayerUrl: '/api/assets/maps/placeholder',
        width: 30, height: 30, gridSize: 50, annotations: toJson([]), wallSegments: toJson([]), tokens: toJson([]),
      },
    });
    const res = await gm.post(`/api/campaigns/${campaignId}/maps/${map.id}/tokens`).send({
      name: 'Harbour eel', imageUrl: '', position: { x: 2, y: 2 }, size: { width: 1, height: 1 }, type: 'npc',
      hp: { current: 10, max: 10, temp: 0 }, statBlock: statBlockOf(OWN, { values: { grit: 60, knack_tens: 6 } }),
    });
    expect(res.status).toBe(201);
    const stored = await prisma.map.findUniqueOrThrow({ where: { id: map.id } });
    expect((stored.tokens as { statBlock: { gameSystem: string; values: unknown } }[]).map((token) => token.statBlock))
      .toEqual([expect.objectContaining({ gameSystem: OWN, values: { grit: 60 } })]);
  });
});

describe('a creature\'s values', () => {
  it('are refused past their part\'s bounds, at their place in the stat block', async () => {
    const campaignId = await campaignOn(OWN);
    const res = await gm.post(`/api/campaigns/${campaignId}/creatures`).send(creatureOf(OWN, statBlockOf(OWN, { values: { grit: 301 } })));
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/^Stat block values grit can be at most \d+$/);
  });

  it.each([
    ['a built-in system', 'FIFTH_EDITION'],
    ['a package that is not loaded', NOT_LOADED],
    ['a package that is not installed', 'not-installed-here'],
  ])('are refused with 400 on a stat block labelled with %s', async (_name, label) => {
    const campaignId = await campaignOn(OWN);
    const res = await gm.post(`/api/campaigns/${campaignId}/creatures`).send(creatureOf(null, statBlockOf(label, { values: { grit: 60 } })));
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Validation Error', message: `Stat block values: ${STAT_BLOCK_VALUES_REFUSED}` });
    expect(await creaturesIn(campaignId)).toBe(0);
  });
});

describe('a copy of a stored stat block', () => {
  // A stat block stored before values were checked kept them as a key the schema did not name, which nothing can check.
  const unchecked = statBlockOf('FIFTH_EDITION', { values: { grit: 60 } });
  // One that fails today's check elsewhere: no label, and a score over 30 (as an older Horror d100 creature saved).
  const outOfBounds = { ...statBlockOf('FIFTH_EDITION', { values: { grit: 60 } }), gameSystem: undefined, abilities: { str: 60, dex: 10, con: 10, int: 10, wis: 10, cha: 10 } };
  const asStored = (statBlock: Record<string, unknown>) => JSON.parse(JSON.stringify(statBlock)) as Record<string, unknown>;
  const withoutValues = (statBlock: Record<string, unknown>) => {
    const { values: _values, ...rest } = statBlock;
    return asStored(rest);
  };

  async function creatureStored(campaignId: string, statBlock: Record<string, unknown>, gameSystem: string | null = null): Promise<string> {
    const row = await prisma.creatureTemplate.create({
      data: { name: 'Harbour eel', gameSystem, source: 'custom', statBlock: toJson(statBlock), campaignId, createdById: gmId },
    });
    return row.id;
  }

  async function templateStored(campaignId: string, statBlock: Record<string, unknown>): Promise<string> {
    const row = await prisma.tokenTemplate.create({ data: { name: 'Harbour eel', type: 'npc', statBlock: toJson(statBlock), campaignId, createdById: gmId } });
    return row.id;
  }

  async function duplicated(statBlock: Record<string, unknown>, gameSystem: string | null = null): Promise<unknown> {
    const campaignId = await campaignOn(OWN);
    const id = await creatureStored(campaignId, statBlock, gameSystem);
    const res = await gm.post(`/api/campaigns/${campaignId}/creatures/${id}/duplicate`);
    expect(res.status).toBe(201);
    return (await prisma.creatureTemplate.findUniqueOrThrow({ where: { id: res.body.id as string } })).statBlock;
  }

  async function copied(statBlock: Record<string, unknown>): Promise<unknown> {
    const from = await campaignOn(OWN);
    const to = await campaignOn(OWN);
    const id = await templateStored(from, statBlock);
    const res = await gm.post(`/api/campaigns/${from}/token-templates/${id}/copy-to/${to}`);
    expect(res.status).toBe(201);
    return (await prisma.tokenTemplate.findUniqueOrThrow({ where: { id: res.body.id as string } })).statBlock;
  }

  it('keeps a package creature\'s values when a creature is duplicated, as the check keeps them', async () => {
    const stored = await duplicated(statBlockOf(OWN, { values: { grit: 60, heft: 4 } }), OWN);
    expect((stored as { values: unknown }).values).toEqual({ grit: 60 });
  });

  it('keeps values nothing can check exactly as stored when a creature is duplicated, and copies the rest', async () => {
    expect(await duplicated(unchecked)).toEqual(unchecked);
  });

  it('still duplicates a stat block that fails the check elsewhere, as it is stored', async () => {
    expect(await duplicated(outOfBounds)).toEqual(asStored(outOfBounds));
  });

  it('drops values the package refuses when a creature is duplicated, and copies the rest', async () => {
    expect(await duplicated(statBlockOf(OWN, { values: { grit: 301 } }), OWN)).toEqual(withoutValues(statBlockOf(OWN)));
  });

  it('keeps and copies the same way when a token template is copied to another campaign', async () => {
    expect(((await copied(statBlockOf(OWN, { values: { grit: 60, heft: 4 } }))) as { values: unknown }).values).toEqual({ grit: 60 });
    expect(await copied(unchecked)).toEqual(unchecked);
    expect(await copied(outOfBounds)).toEqual(asStored(outOfBounds));
  });
});
