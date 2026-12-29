/**
 * A request made with an API key that has waited for the one before it is
 * held to the key as it is by then: one taken away, or given less, answers as
 * it would have, and an administrator's key is an ordinary user's still. The
 * key's own check and the route gate decide, on a route of the API's address.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import express from 'express';
import request from 'supertest';
import type { ApiKey, User } from '@prisma/client';
import { cleanupUsers, createTestUser, prisma } from '../../__tests__/helpers/db';
import { issueApiKey } from '../../services/apiKeys';
import { getSystemSettings } from '../../services/systemSettings';
import { authenticateApiKey, installApiKeyRouteGate, registerApiKeyRoutes } from '../apiKeys';
import { oneAfterAnother } from '../oneAfterAnother';

/** The platform role each request had as its handler ran, and what ends the first. */
const ran: Array<string | undefined> = [];
/** How many requests the key and the gate have let through to the route. */
let arrived = 0;
let endFirst = () => { /* set as it runs */ };
let owner: User;
let row: ApiKey;
let key: string;

const app = express();
app.use('/api', authenticateApiKey);
app.put('/api/campaigns/:campaignId/maps/:id/tokens/:tokenId', (_req, _res, next) => { arrived += 1; next(); }, oneAfterAnother('signedIn', async (req, res) => {
  ran.push(req.session.platformRole);
  if (ran.length === 1) await new Promise<void>((resolve) => { endFirst = resolve; });
  res.json({ ok: true });
}));
installApiKeyRouteGate();
registerApiKeyRoutes(app, []);

beforeAll(async () => {
  await getSystemSettings();
  await prisma.systemSettings.updateMany({ data: { apiKeysEnabled: true } });
  owner = await createTestUser({ role: 'ADMIN' });
});
afterAll(async () => { await cleanupUsers([owner.id]); });
beforeEach(async () => {
  ran.length = 0;
  arrived = 0;
  const issued = issueApiKey();
  key = issued.key;
  row = await prisma.apiKey.create({
    data: { userId: owner.id, name: 'Table lights', keyHash: issued.keyHash, prefix: issued.prefix, permissions: { maps: 'write' }, lastUsedAt: new Date() },
  });
});

const soon = () => new Promise((resolve) => { setTimeout(resolve, 5); });

/** Send a change, which waits for one under way, make `meanwhile` so, and answer with what became of it. */
async function afterWaiting(meanwhile: () => Promise<unknown>): Promise<request.Response> {
  const change = () => request(app).put('/api/campaigns/table/maps/cellar/tokens/scout').set('X-API-Key', key).then((res) => res);
  const first = change();
  while (ran.length === 0) await soon();
  const second = change();
  while (arrived < 2) await soon();
  await meanwhile();
  endFirst();
  expect((await first).status).toBe(200);
  return second;
}

it('is made as an ordinary user’s, though the key’s owner is an administrator', async () => {
  const second = await afterWaiting(async () => { /* nothing changes */ });
  expect(second.status).toBe(200);
  expect(ran).toEqual(['USER', 'USER']);
});

it.each<[string, () => Promise<unknown>, number, string]>([
  ['may only read by then', () => prisma.apiKey.update({ where: { id: row.id }, data: { permissions: { maps: 'read' } } }), 403, 'This API key needs write access to maps (it has read)'],
  ['is taken away by then', () => prisma.apiKey.delete({ where: { id: row.id } }), 401, 'Invalid API key'],
  ['is past its last day by then', () => prisma.apiKey.update({ where: { id: row.id }, data: { expiresAt: new Date(Date.now() - 1000) } }), 401, 'API key has expired'],
])('is not made with a key that %s', async (_what, meanwhile, status, message) => {
  const second = await afterWaiting(meanwhile);
  expect([second.status, second.body.message]).toEqual([status, message]);
  expect(ran).toEqual(['USER']);
});
