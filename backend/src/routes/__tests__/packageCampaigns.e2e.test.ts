/**
 * A campaign on an installed game system package: made only on an enabled
 * one, never changed to or from one afterwards, and its settings sent to the
 * table with the package's id.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import request from 'supertest';
import type { Socket as ClientSocket } from 'socket.io-client';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { createWsTestServer, waitForEvent, type WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { prisma, createTestUser, cleanupUsers, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { installPackage, storePackageRow, uninstallPackage } from '../../__tests__/helpers/installedPackage';
import { GAME_SYSTEM_NOT_SUPPORTED } from '../../game-systems';

jest.setTimeout(30000);

const ENABLED = 'pkg-camp-enabled';
const OTHER = 'pkg-camp-other';
const DISABLED = 'pkg-camp-disabled';
const NOT_LOADED = 'pkg-camp-not-loaded';
const SYSTEMS = [ENABLED, OTHER, DISABLED, NOT_LOADED];
const app = createTestApp();

const NOT_SUPPORTED = { error: 'Validation Error', message: GAME_SYSTEM_NOT_SUPPORTED };
const FIXED = {
  error: 'Validation Error',
  message: 'A campaign cannot be changed to or from a game system an administrator installed. Make a new campaign instead.',
};

let server: WsTestServer;
let gmId: string;
let gm: ReturnType<typeof request.agent>;

async function campaignOn(gameSystem: string | null): Promise<string> {
  const campaign = await prisma.campaign.create({ data: { name: 'Tide Flats', ownerId: gmId, gameSystem, vibeSettings: {} } });
  await prisma.campaignMembership.create({ data: { userId: gmId, campaignId: campaign.id, role: 'GM', characterIds: [] } });
  return campaign.id;
}

const systemOf = async (id: string) => (await prisma.campaign.findUniqueOrThrow({ where: { id } })).gameSystem;

beforeAll(async () => {
  for (const id of SYSTEMS) await uninstallPackage(id);
  await installPackage(ENABLED);
  await installPackage(OTHER);
  await installPackage(DISABLED, { enabled: false });
  // Installed, and not in the registry: a row that could not be loaded.
  await storePackageRow(NOT_LOADED);
  const user = await createTestUser({ displayName: 'GM' });
  gmId = user.id;
  gm = request.agent(app);
  expect((await gm.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
  server = await createWsTestServer();
});

afterAll(async () => {
  await server.close();
  await prisma.campaign.deleteMany({ where: { ownerId: gmId } });
  for (const id of SYSTEMS) await uninstallPackage(id);
  await cleanupUsers([gmId]);
  await prisma.$disconnect();
});

describe('a new campaign', () => {
  it('takes an enabled package', async () => {
    const res = await gm.post('/api/campaigns').send({ name: 'Tide Flats', gameSystem: ENABLED });
    expect(res.status).toBe(201);
    expect(res.body.campaign.gameSystem).toBe(ENABLED);
    expect(await systemOf(res.body.campaign.id as string)).toBe(ENABLED);
  });

  it.each([
    ['a disabled package', DISABLED],
    ['a package that is not loaded', NOT_LOADED],
    ['a package that is not installed', 'not-installed-here'],
    ['a member of every object', 'constructor'],
    ['__proto__', '__proto__'],
    ['a number', 3],
    ['an object', { id: ENABLED }],
    ['a list', [ENABLED]],
    ['a long text', 'p'.repeat(500_000)],
  ])('is refused with 400 on %s, and nothing is made', async (_name, gameSystem) => {
    const count = await prisma.campaign.count({ where: { ownerId: gmId } });
    const res = await gm.post('/api/campaigns').send({ name: 'Tide Flats', gameSystem });
    expect(res.status).toBe(400);
    expect(res.body).toEqual(NOT_SUPPORTED);
    expect(await prisma.campaign.count({ where: { ownerId: gmId } })).toBe(count);
  });
});

describe('a campaign\'s game system, once it is made', () => {
  it.each([
    ['from a built-in system to a package', 'FIFTH_EDITION', ENABLED],
    ['from no system to a package', null, ENABLED],
    ['from a package to a built-in system', ENABLED, 'HORROR_D100'],
    ['from a package to none', ENABLED, null],
    ['from a package to another', ENABLED, OTHER],
    ['from a disabled package to a built-in system', DISABLED, 'FIFTH_EDITION'],
    ['from a package that is not loaded to none', NOT_LOADED, null],
  ])('is not changed %s', async (_name, from, to) => {
    const id = await campaignOn(from);
    const res = await gm.put(`/api/campaigns/${id}`).send({ gameSystem: to, name: 'Renamed' });
    expect(res.status).toBe(400);
    expect(res.body).toEqual(FIXED);
    const row = await prisma.campaign.findUniqueOrThrow({ where: { id } });
    expect(row.gameSystem).toBe(from);
    expect(row.name).toBe('Tide Flats');
  });

  it('is not changed to a package that is not offered, which is answered as one that is not installed', async () => {
    const id = await campaignOn('FIFTH_EDITION');
    for (const gameSystem of [DISABLED, NOT_LOADED, 'not-installed-here', 'toString']) {
      const res = await gm.put(`/api/campaigns/${id}`).send({ gameSystem });
      expect(res.status).toBe(400);
      expect(res.body).toEqual(NOT_SUPPORTED);
    }
    expect(await systemOf(id)).toBe('FIFTH_EDITION');
  });

  it('may be sent back as it is, for an enabled package and a disabled one', async () => {
    for (const system of [ENABLED, DISABLED]) {
      const id = await campaignOn(system);
      const res = await gm.put(`/api/campaigns/${id}`).send({ gameSystem: system, name: 'Renamed' });
      expect(res.status).toBe(200);
      expect(res.body.campaign.gameSystem).toBe(system);
      expect(res.body.campaign.name).toBe('Renamed');
    }
  });

  it('still changes between the systems CozyVTT ships and none', async () => {
    const id = await campaignOn('FIFTH_EDITION');
    expect((await gm.put(`/api/campaigns/${id}`).send({ gameSystem: 'FANTASY_D20' })).status).toBe(200);
    expect(await systemOf(id)).toBe('FANTASY_D20');
    expect((await gm.put(`/api/campaigns/${id}`).send({ gameSystem: null })).status).toBe(200);
    expect(await systemOf(id)).toBeNull();
  });
});

describe('campaign.settings.updated', () => {
  let member: ClientSocket;

  afterEach(() => member?.disconnect());

  it.each([ENABLED, DISABLED, NOT_LOADED])('carries the id of the campaign\'s package: %s', async (system) => {
    const id = await campaignOn(system);
    member = await server.connectAndAuth(await server.loginAs(gmId), id);
    const saved = waitForEvent<{ campaignId: string; gameSystem: string | null; name: string }>(member, 'campaign.settings.updated');
    expect((await gm.put(`/api/campaigns/${id}`).send({ name: 'The Drowned Bell' })).status).toBe(200);
    expect(await saved).toMatchObject({ campaignId: id, gameSystem: system, name: 'The Drowned Bell' });
  });

  it('carries a built-in system and none as before', async () => {
    for (const system of ['HORROR_D100', null]) {
      const id = await campaignOn(system);
      member = await server.connectAndAuth(await server.loginAs(gmId), id);
      const saved = waitForEvent<{ gameSystem: string | null }>(member, 'campaign.settings.updated');
      expect((await gm.put(`/api/campaigns/${id}`).send({ name: 'The Drowned Bell' })).status).toBe(200);
      expect((await saved).gameSystem).toBe(system);
      member.disconnect();
    }
  });
});
