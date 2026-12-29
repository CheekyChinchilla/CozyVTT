/**
 * A request that has no connection to the database in time is told that the
 * server is busy and that nothing was done, with 503 and Retry-After, where
 * that is so. It was answered 500, as if something were broken.
 *
 * Each request here is sent again and again, each time with one connection more
 * to be had before there are none, until it goes through. So it fails at every
 * place that it can, and each time what is in the database is compared: an
 * answer that says nothing was done is one after which nothing is changed.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import { Pool } from 'pg';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { cleanupCampaigns, cleanupUsers, createTestCampaign, createTestUser, prisma, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { installPackage, uninstallPackage } from '../../__tests__/helpers/installedPackage';
import { mountedRoutes } from '../../__tests__/helpers/routeInventory';
import { signedIn } from '../../__tests__/helpers/signedIn';
import { prisma as appPrisma } from '../../config/database';
import { SharedPool } from '../../config/sharedPool';
import { NO_TURN } from '../../middleware/oneAfterAnother';
import { changeThatWaits, NOT_MADE, notMade, notMadeAnswer, RowHeld } from '../../services/changeThatWaits';
import { REPLACING_TRANSACTION } from '../../services/installedGameSystems';
import { asWorkOf, connectionsAsked } from '../../utils/whoseWork';

jest.setTimeout(60_000);

const app = createTestApp();
type Agent = ReturnType<typeof request.agent>;
let gm: { id: string; email: string };
let [campaignId, characterId, mapId] = ['', '', ''];
let agent: Agent;

/** How many connections a request may still have, how many it asked for in all, and what one it may not have fails with: nothing, while `held`, where the client gives up first. */
const connections = { left: Infinity, asked: 0, held: false };

beforeAll(async () => {
  gm = await createTestUser({ displayName: 'Busy Hour', role: 'ADMIN' });
  campaignId = (await createTestCampaign(gm.id, { name: 'The Long Queue' })).id;
  await prisma.campaignMembership.create({ data: { userId: gm.id, campaignId, role: 'GM', characterIds: [] } });
  mapId = (await prisma.map.create({ data: { campaignId, name: 'Hall', imageUrl: '', baseLayerUrl: '', width: 10, height: 10, gridSize: 50, tokens: [], annotations: [] } })).id;
  ({ agent } = await signedIn(app, gm.email));
  characterId = (await prisma.character.create({ data: { userId: gm.id, name: 'Waiting', gameSystem: 'FIFTH_EDITION', data: { name: 'Waiting' } } })).id;

  const real = Pool.prototype.connect;
  jest.spyOn(Pool.prototype, 'connect').mockImplementation(function (this: Pool, ...args: unknown[]) {
    // What a request asks for, and nothing of this file's own.
    if (this instanceof SharedPool && connectionsAsked()) {
      connections.asked += 1;
      connections.left -= 1;
      // The pool's own words for it.
      if (connections.left < 0 && connections.held) return new Promise((resolve) => { setTimeout(resolve, 2_500); }).then(() => Reflect.apply(real, this, args) as unknown);
      if (connections.left < 0) return Promise.reject(new Error('timeout exceeded when trying to connect'));
    }
    return Reflect.apply(real, this, args) as unknown;
  } as never);
});
beforeEach(() => { Object.assign(connections, { left: Infinity, held: false }); });
afterAll(async () => {
  connections.left = Infinity;
  jest.restoreAllMocks();
  await prisma.character.deleteMany({ where: { userId: gm.id } });
  await cleanupCampaigns((await prisma.campaign.findMany({ where: { ownerId: gm.id }, select: { id: true } })).map(({ id }) => id));
  await cleanupUsers([gm.id]);
  await prisma.$disconnect();
});

/** What is stored of this person and all that is theirs. */
const stored = async (): Promise<unknown> => JSON.stringify(await Promise.all([
  prisma.user.findUnique({ where: { id: gm.id } }),
  prisma.campaign.findMany({ where: { ownerId: gm.id }, orderBy: { id: 'asc' }, include: { memberships: true, maps: true } }),
  prisma.character.findMany({ where: { userId: gm.id }, orderBy: { id: 'asc' } }),
  prisma.personalNote.findMany({ where: { userId: gm.id }, orderBy: { id: 'asc' } }),
  prisma.diceMacro.findMany({ where: { userId: gm.id }, orderBy: { id: 'asc' } }),
  prisma.apiKey.findMany({ where: { userId: gm.id }, orderBy: { id: 'asc' } }),
]), (_key, value: unknown) => (typeof value === 'bigint' ? String(value) : value));

/** Send the request with none to be had, then with one, and so on until it goes through: what became of each that did not. */
async function becameOf(send: () => request.Test): Promise<('busy' | 'failed part-way' | 'failed with nothing done')[]> {
  const became: Awaited<ReturnType<typeof becameOf>> = [];
  for (let some = 0; some < 40; some += 1) {
    const before = await stored();
    connections.left = some;
    const answer = await send();
    connections.left = Infinity;
    if (answer.status < 500) {
      expect(answer.status).toBeLessThan(300);
      return became;
    }
    const isAsItWas = (await stored()) === before;
    if (answer.status === 503) {
      expect([NO_TURN.message, NOT_MADE.noConnection]).toContain((answer.body as { message: string }).message);
      expect(answer.headers['retry-after']).toBe('5');
      expect(isAsItWas).toBe(true);
      became.push('busy');
    } else became.push(isAsItWas ? 'failed with nothing done' : 'failed part-way');
  }
  throw new Error('It never went through');
}

it.each<[string, () => string]>([
  ['the campaigns', () => '/api/campaigns'],
  ['a campaign', () => `/api/campaigns/${campaignId}`],
  ['a map', () => `/api/campaigns/${campaignId}/maps/${mapId}`],
  ['the maps', () => `/api/campaigns/${campaignId}/maps`],
  ['a character', () => `/api/characters/${characterId}`],
  ['the messages', () => `/api/campaigns/${campaignId}/messages`],
  ['the creatures', () => `/api/campaigns/${campaignId}/creatures`],
  ['the preferences', () => `/api/users/${gm.id}/preferences`],
  ['who is signed in', () => '/api/auth/me'],
])('answers a read of %s with 503 wherever it has none', async (_what, path) => {
  const became = await becameOf(() => agent.get(path()));
  expect(became.length).toBeGreaterThan(0);
  expect(new Set(became)).toEqual(new Set(['busy']));
});

/** Every route that reads, with this file's own campaign, map and so on named in it, and a thing there is none of where it has none. */
const pathOf = (route: string): string => route.replace(/:(\w+)/g, (_param, name: string) => {
  if (name === 'campaignId') return campaignId;
  if (name === 'mapId') return mapId;
  if (name === 'id' && route.startsWith('/api/characters')) return characterId;
  if (name === 'id' && route.startsWith('/api/users')) return gm.id;
  return '00000000-0000-4000-8000-000000000000';
});

it('answers no read as anything else where it has none', async () => {
  const odd: string[] = [];
  const reads = [...new Set(mountedRoutes(app).filter(({ method }) => method === 'GET').map(({ path }) => path))];
  for (const route of reads) {
    connections.asked = 0;
    const { status } = await agent.get(pathOf(route)).redirects(0);
    const needed = connections.asked;
    for (let some = 0; some < needed; some += 1) {
      connections.left = some;
      const answered = await agent.get(pathOf(route)).redirects(0).then((answer) => answer.status, () => 'cut off');
      connections.left = Infinity;
      // A list or an archive that is on its way has no other answer to give. It is so with one more too, and only so many archives are made in an hour.
      if (answered === 'cut off') break;
      if (answered !== status && answered !== 503) odd.push(`${route} with ${some} of ${needed}: ${answered}, not ${status}`);
    }
  }
  expect(reads.length).toBeGreaterThan(60);
  expect(odd).toEqual([]);
});

it.each<[string, () => request.Test]>([
  ['a campaign\'s name', () => agent.put(`/api/campaigns/${campaignId}`).send({ name: 'The Longer Queue' })],
  ['a map\'s name', () => agent.put(`/api/campaigns/${campaignId}/maps/${mapId}`).send({ name: 'Great Hall' })],
  ['a character', () => agent.put(`/api/characters/${characterId}`).send({ name: 'Still waiting' })],
  ['a character, new', () => agent.post('/api/characters').send({ name: 'Next in line', campaignId })],
  ['a campaign, new', () => agent.post('/api/campaigns').send({ name: 'A Second Queue', gameSystem: 'FIFTH_EDITION' })],
  ['a note, new', () => agent.post(`/api/campaigns/${campaignId}/notes`).send({ title: 'Ask later', content: 'It is busy' })],
  ['a macro, new', () => agent.post(`/api/campaigns/${campaignId}/macros`).send({ name: 'Hit', expression: '1d20' })],
  ['the preferences', () => agent.put(`/api/users/${gm.id}/preferences`).send({ fontId: 'default' })],
])('answers a change of %s with 503 where nothing of it was made, and never where something was', async (_what, send) => {
  const became = await becameOf(send);
  expect(became[0]).toBe('busy');
  expect(became).not.toContain('failed with nothing done');
});

it('answers a preview that could not begin with 503, and not as one that took too long', async () => {
  const id = `not-begun-${randomUUID().slice(0, 8)}`;
  await installPackage(id);
  // The client gives up on beginning a transaction while a connection is waited for still.
  const waits = jest.replaceProperty<{ maxWait: number }, 'maxWait'>(REPLACING_TRANSACTION, 'maxWait', 1_800);
  const real = appPrisma.$transaction.bind(appPrisma);
  const begins = jest.spyOn(appPrisma, '$transaction');
  try {
    const path = `/api/admin/game-systems/${id}/removal`;
    let before = 0;
    begins.mockImplementation(((...asked: unknown[]) => { before = connections.asked; return Reflect.apply(real, appPrisma, asked) as unknown; }) as never);
    connections.asked = 0;
    expect((await agent.get(path)).status).toBe(200);
    // None from where its transaction begins.
    Object.assign(connections, { left: before, held: true });
    const { status, body } = await agent.get(path);
    expect([status, (body as { message: string }).message]).toEqual([NO_TURN.status, NO_TURN.message]);
  } finally {
    connections.left = Infinity;
    begins.mockRestore();
    waits.restore();
    await uninstallPackage(id);
  }
});

it('says of a change that was undone for what somebody else had, and then had none, that it was not made', async () => {
  connections.left = 1;
  const error: unknown = await asWorkOf(gm.id, () => changeThatWaits(gm.id, () => Promise.reject(new RowHeld()))).catch((reason: unknown) => reason);
  expect(notMade(error)).toBe(NOT_MADE.noConnection);
  expect(notMadeAnswer(error)).toEqual({ status: 503, error: 'Service Unavailable', message: NOT_MADE.noConnection });
});

it('answers a sign-in with 503 where nothing of it was made', async () => {
  const became = await becameOf(() => request(app).post('/api/auth/login').send({ email: gm.email, password: TEST_PASSWORD }));
  expect(became.slice(0, 2)).toEqual(['busy', 'busy']);
});
