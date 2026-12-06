/**
 * The two routes the page reads game systems from: the list of systems a
 * new campaign or character may choose, and an installed package's
 * definition. Anyone signed in may read them; nobody signed out. A disabled
 * package is in no list, and its definition goes only to those whose sheets
 * need it.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, cleanupUsers, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { installPackage, storePackageRow, uninstallPackage, storeRowUnderRefusedId } from '../../__tests__/helpers/installedPackage';
import { exampleAsRead, put } from '../../validators/systemPackage/__fixtures__/refused/cases';
import example from '../../validators/systemPackage/__fixtures__/examplePackage.json';
import { BUILT_IN_SYSTEM_IDS } from '../../utils/rules/systemRules';
import { reloadInstalledSystem } from '../../services/loadedGameSystems';
import { prisma as appPrisma } from '../../config/database';

const ENABLED = 'pkg-read-enabled';
const DISABLED = 'pkg-read-disabled';
const NOT_LOADED = 'pkg-read-not-loaded';
const MEMBER_NAMED = 'prototype';
const SYSTEMS = [ENABLED, DISABLED, NOT_LOADED, MEMBER_NAMED];
const app = createTestApp();

type Agent = ReturnType<typeof request.agent>;
type Listed = { id: string; builtIn: boolean; name: string | null; checksum: string | null };

const userIds: string[] = [];
const NOT_FOUND = { error: 'Not Found', message: 'Game system not found' };

async function signedIn(displayName: string, role: 'USER' | 'ADMIN' = 'USER'): Promise<{ id: string; agent: Agent }> {
  const user = await createTestUser({ displayName, role });
  userIds.push(user.id);
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
  return { id: user.id, agent };
}

let stranger: { id: string; agent: Agent };
let checksum: string;

beforeAll(async () => {
  for (const id of SYSTEMS) await uninstallPackage(id);
  checksum = (await installPackage(ENABLED)).checksum;
  await installPackage(DISABLED, { enabled: false });
  await storePackageRow(NOT_LOADED);
  stranger = await signedIn('Stranger');
});

afterAll(async () => {
  await prisma.campaign.deleteMany({ where: { ownerId: { in: userIds } } });
  for (const id of SYSTEMS) await uninstallPackage(id);
  await cleanupUsers(userIds);
  await prisma.$disconnect();
});

describe('GET /api/game-systems', () => {
  it('is refused to someone signed out', async () => {
    const res = await request(app).get('/api/game-systems');
    expect(res.status).toBe(401);
    expect(JSON.stringify(res.body)).not.toContain(ENABLED);
  });

  it('lists the systems CozyVTT ships, then the enabled packages, to anyone signed in', async () => {
    const res = await stranger.agent.get('/api/game-systems');
    expect(res.status).toBe(200);
    const systems = res.body.systems as Listed[];
    expect(systems.slice(0, BUILT_IN_SYSTEM_IDS.length)).toEqual(BUILT_IN_SYSTEM_IDS.map((id) => ({
      id, builtIn: true, name: null, version: null, checksum: null, licence: null, description: null, tint: null,
    })));
    expect(systems.find((system) => system.id === ENABLED)).toEqual({
      id: ENABLED,
      builtIn: false,
      name: example.name,
      version: example.version,
      checksum,
      licence: { name: example.licence.name, notice: example.licence.notice },
      description: example.description,
      tint: example.tint,
    });
    const packages = systems.slice(BUILT_IN_SYSTEM_IDS.length).map((system) => system.id);
    expect(packages).toEqual([...packages].sort());
  });

  it('leaves out a disabled package and one that is not loaded, for everyone, an administrator and its campaign\'s GM included', async () => {
    const admin = await signedIn('Administrator', 'ADMIN');
    const gm = await signedIn('GM');
    await prisma.campaign.create({ data: { name: 'Tide Flats', ownerId: gm.id, gameSystem: DISABLED, vibeSettings: {} } });
    for (const reader of [stranger, admin, gm]) {
      const ids = ((await reader.agent.get('/api/game-systems')).body.systems as Listed[]).map((system) => system.id);
      expect(ids).toContain(ENABLED);
      expect(ids).not.toContain(DISABLED);
      expect(ids).not.toContain(NOT_LOADED);
    }
  });

  it('sends no definition: nothing of a sheet\'s parts or formulas', async () => {
    const text = JSON.stringify((await stranger.agent.get('/api/game-systems')).body);
    for (const inside of ['sections', 'formula', 'presets', 'gm_notes', 'lookups']) expect(text).not.toContain(inside);
  });

  it('gives a package with no notice, description or tint none', async () => {
    const BARE = 'pkg-read-bare';
    await installPackage(BARE, {
      change: (pkg) => {
        put(pkg, 'licence', { name: 'CC-BY-4.0' });
        delete pkg.description;
        delete pkg.tint;
      },
    });
    try {
      const systems = (await stranger.agent.get('/api/game-systems')).body.systems as (Listed & Record<string, unknown>)[];
      expect(systems.find((system) => system.id === BARE)).toMatchObject({
        licence: { name: 'CC-BY-4.0', notice: null }, description: null, tint: null,
      });
    } finally {
      await uninstallPackage(BARE);
    }
  });
});

describe('GET /api/game-systems/:id/definition', () => {
  it('is refused to someone signed out, whatever the id', async () => {
    for (const id of [ENABLED, DISABLED, 'not-installed-here']) {
      const res = await request(app).get(`/api/game-systems/${id}/definition`);
      expect(res.status).toBe(401);
      expect(String(res.headers.etag)).not.toContain(checksum);
    }
  });

  it('sends an enabled package\'s definition to anyone signed in, with its checksum as the ETag', async () => {
    const res = await stranger.agent.get(`/api/game-systems/${ENABLED}/definition`);
    expect(res.status).toBe(200);
    expect(res.headers.etag).toBe(`"${checksum}"`);
    expect(res.headers['cache-control']).toBe('private, no-cache');
    expect(res.body).toEqual({ id: ENABLED, checksum, definition: { ...exampleAsRead(), id: ENABLED } });
  });

  it('answers 304 with no body to a reader who holds that checksum, however the header writes it', async () => {
    for (const held of [`"${checksum}"`, `W/"${checksum}"`, `"some-other", "${checksum}"`, `"${'a'.repeat(2000)}", "${checksum}"`, '*']) {
      const res = await stranger.agent.get(`/api/game-systems/${ENABLED}/definition`).set('If-None-Match', held);
      expect(res.status).toBe(304);
      expect(res.headers.etag).toBe(`"${checksum}"`);
      expect(res.text).toBe('');
    }
    for (const other of ['"some-other"', checksum.slice(0, 10), '', `"${checksum}`, `"${'a'.repeat(2000)}"`]) {
      const res = await stranger.agent.get(`/api/game-systems/${ENABLED}/definition`).set('If-None-Match', other);
      expect(res.status).toBe(200);
    }
  });

  it('sends the new definition and a new ETag once the package is updated, to a reader holding the old one', async () => {
    const UPDATED = 'pkg-read-updated';
    const before = (await installPackage(UPDATED)).checksum;
    try {
      await storePackageRow(UPDATED, { change: (pkg) => put(pkg, 'version', '2.0.0') });
      await reloadInstalledSystem(UPDATED);
      const res = await stranger.agent.get(`/api/game-systems/${UPDATED}/definition`).set('If-None-Match', `"${before}"`);
      expect(res.status).toBe(200);
      expect(res.headers.etag).not.toBe(`"${before}"`);
      expect(res.body.definition.version).toBe('2.0.0');
      expect(res.headers.etag).toBe(`"${res.body.checksum as string}"`);
    } finally {
      await uninstallPackage(UPDATED);
    }
  });

  it.each([
    ['a system CozyVTT ships', BUILT_IN_SYSTEM_IDS[0]],
    ['a package that is not installed', 'not-installed-here'],
    ['a package that is not loaded', NOT_LOADED],
    ['a member of every object', 'constructor'],
    ['toString', 'toString'],
    ['__proto__', '__proto__'],
    ['hasOwnProperty', 'hasOwnProperty'],
    ['an id past any length a package has', 'p'.repeat(5000)],
    ['an id of other characters', '%0a..%2f..%2f'],
  ])('answers 404, the same for each, to %s', async (_name, id) => {
    const res = await stranger.agent.get(`/api/game-systems/${id}/definition`);
    expect(res.status).toBe(404);
    expect(res.body).toEqual(NOT_FOUND);
    expect(String(res.headers.etag)).not.toContain(checksum);
  });

  it('sends nothing for an id that is the name of a member every object has, even with a row stored under it', async () => {
    expect((await stranger.agent.get(`/api/game-systems/${MEMBER_NAMED}/definition`)).status).toBe(404);
    // The reader refuses such an id, so a row written under it straight into
    // the database is never loaded.
    await storeRowUnderRefusedId(MEMBER_NAMED);
    const res = await stranger.agent.get(`/api/game-systems/${MEMBER_NAMED}/definition`);
    expect(res.status).toBe(404);
    expect(res.body).toEqual(NOT_FOUND);
  });

  describe('of a disabled package', () => {
    it('is answered as one that is not installed to someone with nothing on it, with or without its checksum', async () => {
      const disabled = await stranger.agent.get(`/api/game-systems/${DISABLED}/definition`);
      expect(disabled.status).toBe(404);
      expect(disabled.body).toEqual(NOT_FOUND);
      // The same answer in every header that could tell them apart.
      const absent = await stranger.agent.get('/api/game-systems/not-installed-here/definition');
      expect(disabled.headers.etag).toBe(absent.headers.etag);
      expect(disabled.headers['cache-control']).toBe(absent.headers['cache-control']);
      expect(disabled.headers['content-length']).toBe(absent.headers['content-length']);
      // The example's checksum is no secret; holding it must not tell an installed package from none.
      const guessed = await stranger.agent.get(`/api/game-systems/${DISABLED}/definition`).set('If-None-Match', '*');
      expect(guessed.status).toBe(404);
    });

    it('takes the same reads of the database as an id nobody installed, before the same answer', async () => {
      const reads = [
        jest.spyOn(appPrisma.character, 'findFirst'),
        jest.spyOn(appPrisma.campaignMembership, 'findFirst'),
        jest.spyOn(appPrisma.campaign, 'findFirst'),
      ];
      const readsFor = async (id: string) => {
        for (const spy of reads) spy.mockClear();
        expect((await stranger.agent.get(`/api/game-systems/${id}/definition`)).status).toBe(404);
        return reads.map((spy) => spy.mock.calls.length);
      };
      try {
        const disabled = await readsFor(DISABLED);
        expect(disabled.reduce((sum, n) => sum + n, 0)).toBeGreaterThan(0);
        expect(await readsFor('not-installed-here')).toEqual(disabled);
        expect(await readsFor(NOT_LOADED)).toEqual(disabled);
      } finally {
        for (const spy of reads) spy.mockRestore();
      }
    });

    it('is sent to the owner of a character on it', async () => {
      const owner = await signedIn('Owner');
      await prisma.character.create({ data: { userId: owner.id, name: 'Maren Tolk', gameSystem: DISABLED, data: {} } });
      const res = await owner.agent.get(`/api/game-systems/${DISABLED}/definition`);
      expect(res.status).toBe(200);
      expect(res.body.id).toBe(DISABLED);
    });

    it('is sent to each member of a campaign on it, a spectator included, and to its owner', async () => {
      const gm = await signedIn('GM');
      const player = await signedIn('Player');
      const spectator = await signedIn('Spectator');
      const owner = await signedIn('Campaign Owner');
      const campaign = await prisma.campaign.create({ data: { name: 'Tide Flats', ownerId: owner.id, gameSystem: DISABLED, vibeSettings: {} } });
      await prisma.campaignMembership.createMany({
        data: [
          { userId: gm.id, campaignId: campaign.id, role: 'GM', characterIds: [] },
          { userId: player.id, campaignId: campaign.id, role: 'PLAYER', characterIds: [] },
          { userId: spectator.id, campaignId: campaign.id, role: 'SPECTATOR', characterIds: [] },
        ],
      });
      for (const reader of [gm, player, spectator, owner]) {
        expect((await reader.agent.get(`/api/game-systems/${DISABLED}/definition`)).status).toBe(200);
      }
      // Out of the campaign, with no character on it, it is not theirs to read.
      await prisma.campaignMembership.delete({ where: { userId_campaignId: { userId: player.id, campaignId: campaign.id } } });
      expect((await player.agent.get(`/api/game-systems/${DISABLED}/definition`)).status).toBe(404);
    });

    it('is sent to a platform administrator', async () => {
      const admin = await signedIn('Administrator', 'ADMIN');
      expect((await admin.agent.get(`/api/game-systems/${DISABLED}/definition`)).status).toBe(200);
    });

    it('is not sent to a member of a campaign on another system', async () => {
      const gm = await signedIn('Other GM');
      const campaign = await prisma.campaign.create({ data: { name: 'Elsewhere', ownerId: gm.id, gameSystem: ENABLED, vibeSettings: {} } });
      await prisma.campaignMembership.create({ data: { userId: gm.id, campaignId: campaign.id, role: 'GM', characterIds: [] } });
      expect((await gm.agent.get(`/api/game-systems/${DISABLED}/definition`)).status).toBe(404);
    });
  });
});
