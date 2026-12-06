/**
 * Personal API keys — End-to-End Tests
 *
 * Managing keys (/api/api-keys) and calling the API with one (X-API-Key):
 * who may hold keys, what a key reaches, that it never rides or leaves a
 * session, and what only a signed-in person may change.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, cleanupUsers, cleanupCampaigns, testEmail, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { hashApiKey } from '../../services/apiKeys';
import { KEY_ROUTE_REFUSED, SESSION_ONLY_MESSAGE, authenticateApiKey } from '../../middleware/apiKeys';
import type { NextFunction, Request, Response } from 'express';

const app = createTestApp();

const created: string[] = [];
const campaigns: string[] = [];

async function login(email: string) {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ email, password: TEST_PASSWORD });
  expect(res.status).toBe(200);
  return agent;
}

async function account(opts: { role?: 'ADMIN' | 'USER'; apiKeysEnabled?: boolean } = {}) {
  const email = testEmail('apikey');
  const user = await createTestUser({ email, role: opts.role ?? 'USER' });
  created.push(user.id);
  if (opts.apiKeysEnabled) await prisma.user.update({ where: { id: user.id }, data: { apiKeysEnabled: true } });
  return { user, email, agent: await login(email) };
}

type Agent = Awaited<ReturnType<typeof login>>;

async function makeKey(agent: Agent, permissions: Record<string, string>, extra: Record<string, unknown> = {}) {
  const res = await agent.post('/api/api-keys').send({ name: 'Integration', permissions, currentPassword: TEST_PASSWORD, ...extra });
  expect(res.status).toBe(201);
  return { key: res.body.key as string, id: res.body.apiKey.id as string };
}

const withKey = (key: string) => ({ 'X-API-Key': key });

// API keys start turned off for the instance; these suites need them on. No
// suite running beside them turns them off: that is
// apiKeysInstanceSwitch.e2e.test.ts, on a schema of its own.
beforeAll(async () => {
  await prisma.systemSettings.updateMany({ data: { apiKeysEnabled: true } });
});

afterAll(async () => {
  await cleanupCampaigns(campaigns);
  await cleanupUsers(created);
});

// Turning keys off for the instance is apiKeysInstanceSwitch.e2e.test.ts, on a
// schema of its own: the switch would refuse the keys of the suites running
// beside it.

describe('who may hold keys', () => {
  it('refuses an account an administrator has not given keys, and lets an administrator', async () => {
    const plain = await account();
    expect((await plain.agent.get('/api/api-keys/permissions')).status).toBe(403);
    expect((await plain.agent.post('/api/api-keys').send({ name: 'x', currentPassword: TEST_PASSWORD })).status).toBe(403);
    // Its own list answers, and is empty.
    expect((await plain.agent.get('/api/api-keys')).body.apiKeys).toEqual([]);
    expect((await plain.agent.get('/api/auth/me')).body.user.apiKeysAllowed).toBe(false);

    const admin = await account({ role: 'ADMIN' });
    expect((await admin.agent.get('/api/api-keys')).status).toBe(200);
    expect((await admin.agent.get('/api/auth/me')).body.user.apiKeysAllowed).toBe(true);
  });

  it('lets an administrator give and take away keys, which stops them working at once', async () => {
    const admin = await account({ role: 'ADMIN' });
    const user = await account();
    const grant = await admin.agent.put(`/api/users/${user.user.id}`).send({ apiKeysEnabled: true });
    expect(grant.status).toBe(200);
    expect(grant.body.user.apiKeysEnabled).toBe(true);

    const { key } = await makeKey(user.agent, { campaigns: 'read' });
    expect((await request(app).get('/api/campaigns').set(withKey(key))).status).toBe(200);

    expect((await admin.agent.put(`/api/users/${user.user.id}`).send({ apiKeysEnabled: false })).status).toBe(200);
    const refused = await request(app).get('/api/campaigns').set(withKey(key));
    expect(refused.status).toBe(403);
    expect(refused.body.message).toBe('API keys are not enabled for your account');
    // The owner can no longer make or change keys, but still sees and revokes
    // the ones it holds.
    const [row] = await prisma.apiKey.findMany({ where: { userId: user.user.id } });
    expect((await user.agent.patch(`/api/api-keys/${row.id}`).send({ name: 'Renamed' })).status).toBe(403);
    expect((await user.agent.get('/api/api-keys')).body.apiKeys.map((k: { id: string }) => k.id)).toEqual([row.id]);
    expect((await user.agent.delete(`/api/api-keys/${row.id}`)).status).toBe(204);
    expect(await prisma.apiKey.count({ where: { id: row.id } })).toBe(0);
  });

  it('does not let a user give themselves keys', async () => {
    const user = await account();
    expect((await user.agent.put(`/api/users/${user.user.id}`).send({ apiKeysEnabled: true })).status).toBe(403);
  });
});

describe('making and managing keys', () => {
  it('answers the key once, keeps only its hash, and never lists it', async () => {
    const { agent, user } = await account({ apiKeysEnabled: true });
    const res = await agent.post('/api/api-keys').send({ name: '  Map importer  ', permissions: { maps: 'read' }, currentPassword: TEST_PASSWORD });
    expect(res.status).toBe(201);
    expect(res.body.key).toMatch(/^cozy_/);
    expect(res.body.apiKey).toMatchObject({ name: 'Map importer', prefix: res.body.key.slice(0, 12), permissions: { maps: 'read' } });

    const row = await prisma.apiKey.findUniqueOrThrow({ where: { id: res.body.apiKey.id } });
    expect(row.keyHash).toBe(hashApiKey(res.body.key));
    expect(row.userId).toBe(user.id);

    const listed = await agent.get('/api/api-keys');
    expect(listed.status).toBe(200);
    const text = JSON.stringify(listed.body);
    expect(text).not.toContain(res.body.key);
    expect(text).not.toContain(row.keyHash);
    expect(listed.body.apiKeys[0]).not.toHaveProperty('key');
    expect(listed.body.apiKeys[0]).not.toHaveProperty('keyHash');
  });

  it('refuses a blank or long name, and permissions or levels the account is not offered', async () => {
    const { agent } = await account({ apiKeysEnabled: true });
    expect((await agent.post('/api/api-keys').send({ name: '   ', currentPassword: TEST_PASSWORD })).status).toBe(400);
    expect((await agent.post('/api/api-keys').send({ name: 'x'.repeat(101), currentPassword: TEST_PASSWORD })).status).toBe(400);
    for (const permissions of [{ wizardry: 'read' }, { 'admin-overview': 'read' }, { maps: 'admin' }, { '*': 'owner' }, ['maps']]) {
      const res = await agent.post('/api/api-keys').send({ name: 'x', permissions, currentPassword: TEST_PASSWORD });
      expect([JSON.stringify(permissions), res.status]).toEqual([JSON.stringify(permissions), 400]);
    }
    expect((await agent.post('/api/api-keys').send({ name: 'x', permissions: { '*': 'write' }, currentPassword: TEST_PASSWORD })).status).toBe(201);
  });

  it('offers the administration permissions to administrators only, and Read alone where nothing writes', async () => {
    const user = await account({ apiKeysEnabled: true });
    const admin = await account({ role: 'ADMIN' });
    const ids = (body: { permissions: Array<{ id: string }> }) => body.permissions.map((p) => p.id);
    const userOffer = (await user.agent.get('/api/api-keys/permissions')).body;
    const adminOffer = (await admin.agent.get('/api/api-keys/permissions')).body;
    expect(ids(userOffer)).toContain('maps');
    expect(ids(userOffer).filter((id: string) => id.startsWith('admin-'))).toEqual([]);
    expect(ids(adminOffer)).toEqual(expect.arrayContaining(['admin-overview', 'admin-backups']));
    expect(adminOffer.permissions.find((p: { id: string }) => p.id === 'admin-overview').levels).toEqual(['none', 'read']);
    // Each says whether "Everything" raises it: never an administration one.
    const raised = (body: { permissions: Array<{ id: string; inEverything: boolean }> }) =>
      body.permissions.filter((p) => p.inEverything).map((p) => p.id);
    expect(raised(adminOffer)).toEqual(raised(userOffer));
    expect(raised(userOffer)).toContain('maps');
  });

  it('refuses an expiry in the past, keeps one left out of a change, and clears it with null', async () => {
    const { agent } = await account({ apiKeysEnabled: true });
    expect((await agent.post('/api/api-keys').send({ name: 'x', expiresAt: '2001-01-01T00:00:00Z', currentPassword: TEST_PASSWORD })).status).toBe(400);
    expect((await agent.post('/api/api-keys').send({ name: 'x', expiresAt: 'tomorrow', currentPassword: TEST_PASSWORD })).status).toBe(400);
    const expiresAt = new Date(Date.now() + 86400000).toISOString();
    const { id } = await makeKey(agent, {}, { expiresAt });

    const renamed = await agent.patch(`/api/api-keys/${id}`).send({ name: 'Renamed' });
    expect(renamed.status).toBe(200);
    expect(renamed.body.apiKey).toMatchObject({ name: 'Renamed', expiresAt });
    expect((await agent.patch(`/api/api-keys/${id}`).send({ expiresAt: '2001-01-01T00:00:00Z' })).status).toBe(400);
    const cleared = await agent.patch(`/api/api-keys/${id}`).send({ expiresAt: null, currentPassword: TEST_PASSWORD });
    expect(cleared.body.apiKey.expiresAt).toBeNull();
  });

  it('will not regenerate an expired key, whose new secret could not work', async () => {
    const { agent } = await account({ apiKeysEnabled: true });
    const { id } = await makeKey(agent, {});
    await prisma.apiKey.update({ where: { id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const res = await agent.post(`/api/api-keys/${id}/regenerate`).send({ currentPassword: TEST_PASSWORD });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/expired/);
  });

  it('replaces a key\'s secret on regenerate, so the old one stops working at once', async () => {
    const { agent } = await account({ apiKeysEnabled: true });
    const { key, id } = await makeKey(agent, { campaigns: 'read' });
    const res = await agent.post(`/api/api-keys/${id}/regenerate`).send({ currentPassword: TEST_PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.key).not.toBe(key);
    expect(res.body.apiKey.permissions).toEqual({ campaigns: 'read' });
    expect((await request(app).get('/api/campaigns').set(withKey(key))).status).toBe(401);
    expect((await request(app).get('/api/campaigns').set(withKey(res.body.key))).status).toBe(200);
  });

  it('answers someone else\'s key as not found, and lets an administrator only revoke it', async () => {
    const owner = await account({ apiKeysEnabled: true });
    const other = await account({ apiKeysEnabled: true });
    const admin = await account({ role: 'ADMIN' });
    const { id } = await makeKey(owner.agent, {});
    expect((await other.agent.patch(`/api/api-keys/${id}`).send({ name: 'Mine now' })).status).toBe(404);
    expect((await other.agent.post(`/api/api-keys/${id}/regenerate`).send({ currentPassword: TEST_PASSWORD })).status).toBe(404);
    expect((await other.agent.delete(`/api/api-keys/${id}`)).status).toBe(404);
    expect((await admin.agent.patch(`/api/api-keys/${id}`).send({ name: 'Mine now' })).status).toBe(404);
    expect((await admin.agent.post(`/api/api-keys/${id}/regenerate`).send({ currentPassword: TEST_PASSWORD })).status).toBe(404);

    expect((await other.agent.get('/api/api-keys?all=true')).status).toBe(403);
    const all = await admin.agent.get('/api/api-keys?all=true');
    expect(all.body.apiKeys.find((k: { id: string }) => k.id === id)).toMatchObject({ owner: { email: owner.email } });
    expect((await admin.agent.get('/api/api-keys')).body.apiKeys.find((k: { id: string }) => k.id === id)).toBeUndefined();

    expect((await admin.agent.delete(`/api/api-keys/${id}`)).status).toBe(204);
    const logged = await prisma.systemLog.findFirst({ where: { userId: admin.user.id }, orderBy: { createdAt: 'desc' } });
    expect(logged?.message).toContain(owner.email);
  });

  it('never lets a key manage keys, whatever it holds', async () => {
    const { agent } = await account({ role: 'ADMIN' });
    const { key, id } = await makeKey(agent, { '*': 'write' });
    for (const [method, path] of [
      ['get', '/api/api-keys'],
      ['get', '/api/api-keys/permissions'],
      ['post', '/api/api-keys'],
      ['patch', `/api/api-keys/${id}`],
      ['post', `/api/api-keys/${id}/regenerate`],
      ['delete', `/api/api-keys/${id}`],
    ] as const) {
      const res = await request(app)[method](path).set(withKey(key)).send({ name: 'x' });
      // The router's own lock answers before the route gate would; either refuses.
      expect([method, path, res.status]).toEqual([method, path, 403]);
      expect([KEY_ROUTE_REFUSED, 'API keys cannot manage API keys']).toContain(res.body.message);
    }
    expect(await prisma.apiKey.count({ where: { id } })).toBe(1);
  });

  it('writes making, changing, regenerating and revoking a key to the activity log, never the key', async () => {
    const { agent, user } = await account({ apiKeysEnabled: true });
    const made = await agent.post('/api/api-keys').send({ name: 'Logged', permissions: { maps: 'read' }, currentPassword: TEST_PASSWORD });
    const id: string = made.body.apiKey.id;
    await agent.patch(`/api/api-keys/${id}`).send({ name: 'Logged again' });
    const regenerated = await agent.post(`/api/api-keys/${id}/regenerate`).send({ currentPassword: TEST_PASSWORD });
    await agent.delete(`/api/api-keys/${id}`);
    const lines = await prisma.systemLog.findMany({ where: { userId: user.id, message: { contains: 'the API key' } }, orderBy: { createdAt: 'asc' } });
    expect(lines.map((l) => l.message)).toEqual([
      `Made the API key "Logged" (${made.body.apiKey.prefix}…)`,
      `Changed the API key "Logged again" (${made.body.apiKey.prefix}…)`,
      `Regenerated the API key "Logged again" (${regenerated.body.apiKey.prefix}…)`,
      `Revoked the API key "Logged again" (${regenerated.body.apiKey.prefix}…)`,
    ]);
    expect(lines[0].context).toMatchObject({ apiKeyId: id, permissions: { maps: 'read' } });
    const text = JSON.stringify(lines);
    for (const secret of [made.body.key, regenerated.body.key, hashApiKey(made.body.key), hashApiKey(regenerated.body.key)]) {
      expect(text).not.toContain(secret);
    }
  });

  it('deletes an account\'s keys with the account', async () => {
    const { agent, user } = await account({ apiKeysEnabled: true });
    await makeKey(agent, {});
    await cleanupUsers([user.id]);
    expect(await prisma.apiKey.count({ where: { userId: user.id } })).toBe(0);
  });
});

describe('the password that making, regenerating or widening a key asks for', () => {
  it('makes no key without the account\'s current password', async () => {
    const { agent, user } = await account({ apiKeysEnabled: true });
    const missing = await agent.post('/api/api-keys').send({ name: 'x', permissions: { campaigns: 'read' } });
    expect([missing.status, missing.body.message]).toEqual([400, 'Enter your current password to make an API key']);
    const wrong = await agent.post('/api/api-keys').send({ name: 'x', permissions: { campaigns: 'read' }, currentPassword: 'not it' });
    expect([wrong.status, wrong.body.message]).toEqual([401, 'Current password is incorrect']);
    expect(await prisma.apiKey.count({ where: { userId: user.id } })).toBe(0);
  });

  it('gives no new secret without it, and the old one keeps working', async () => {
    const { agent } = await account({ apiKeysEnabled: true });
    const { key, id } = await makeKey(agent, { campaigns: 'read' });
    expect((await agent.post(`/api/api-keys/${id}/regenerate`)).status).toBe(400);
    expect((await agent.post(`/api/api-keys/${id}/regenerate`).send({ currentPassword: 'not it' })).status).toBe(401);
    expect((await request(app).get('/api/campaigns').set(withKey(key))).status).toBe(200);
  });

  it('asks for it to raise a level, the "*" floor or the expiry, and not to rename, narrow or shorten', async () => {
    const { agent } = await account({ apiKeysEnabled: true });
    const soon = new Date(Date.now() + 86400000).toISOString();
    const later = new Date(Date.now() + 2 * 86400000).toISOString();
    const { id } = await makeKey(agent, { campaigns: 'write', maps: 'read' }, { expiresAt: later });
    const stored = async () => prisma.apiKey.findUniqueOrThrow({ where: { id } });

    for (const change of [
      { permissions: { campaigns: 'write', maps: 'write' } },
      { permissions: { '*': 'read' } },
      { permissions: { maps: 'read', characters: 'read' } },
      { expiresAt: null },
      { expiresAt: new Date(Date.now() + 30 * 86400000).toISOString() },
      // The rename does not carry the widening past the check.
      { name: 'Renamed', permissions: { campaigns: 'write', maps: 'write' } },
    ]) {
      const res = await agent.patch(`/api/api-keys/${id}`).send(change);
      expect([JSON.stringify(change), res.status, res.body.message]).toEqual([JSON.stringify(change), 400, 'Enter your current password to widen an API key']);
    }
    expect(await stored()).toMatchObject({ name: 'Integration', permissions: { campaigns: 'write', maps: 'read' }, expiresAt: new Date(later) });

    for (const change of [{ name: 'Renamed' }, { permissions: { campaigns: 'read', maps: 'read' } }, { expiresAt: soon }]) {
      const res = await agent.patch(`/api/api-keys/${id}`).send(change);
      expect([JSON.stringify(change), res.status]).toEqual([JSON.stringify(change), 200]);
    }
    const widened = await agent.patch(`/api/api-keys/${id}`).send({ permissions: { '*': 'write' }, expiresAt: null, currentPassword: TEST_PASSWORD });
    expect(widened.status).toBe(200);
    expect(await stored()).toMatchObject({ name: 'Renamed', permissions: { '*': 'write' }, expiresAt: null });
  });

  it('holds wrong passwords to the account\'s allowance of ten, shared with the password change', async () => {
    const { agent } = await account({ apiKeysEnabled: true });
    const { id } = await makeKey(agent, { campaigns: 'read' });
    for (let i = 0; i < 10; i++) {
      expect((await agent.post('/api/api-keys').send({ name: 'x', currentPassword: `wrong-${i}` })).status).toBe(401);
    }
    const locked = await agent.post('/api/api-keys').send({ name: 'x', currentPassword: TEST_PASSWORD });
    expect(locked.status).toBe(429);
    expect((await agent.post(`/api/api-keys/${id}/regenerate`).send({ currentPassword: TEST_PASSWORD })).status).toBe(429);
    expect((await agent.patch(`/api/api-keys/${id}`).send({ expiresAt: null, currentPassword: TEST_PASSWORD })).status).toBe(429);
    const change = await agent.post('/api/auth/change-password').send({ currentPassword: TEST_PASSWORD, newPassword: 'Another1!Cozy' });
    expect(change.status).toBe(429);
  });
});

describe('calling the API with a key', () => {
  it('acts as the owner within the key\'s permissions, and names what is missing', async () => {
    const { agent, user } = await account({ apiKeysEnabled: true });
    const { key } = await makeKey(agent, { campaigns: 'read' });
    const read = await request(app).get('/api/campaigns').set(withKey(key));
    expect(read.status).toBe(200);
    const write = await request(app).post('/api/campaigns').set(withKey(key)).send({ name: 'Nope', gameSystem: 'GENERIC' });
    expect(write.status).toBe(403);
    expect(write.body.message).toBe('This API key needs write access to campaigns (it has read)');
    const other = await request(app).get('/api/characters').set(withKey(key));
    expect(other.body.message).toBe('This API key needs read access to characters (it has none)');

    const self = await request(app).get(`/api/users/${user.id}`).set(withKey(key));
    expect(self.status).toBe(403);
  });

  it('writes as the owner', async () => {
    const { agent, user } = await account({ apiKeysEnabled: true });
    const profile = await makeKey(agent, { profile: 'write' });
    const renamed = await request(app).put(`/api/users/${user.id}`).set(withKey(profile.key)).send({ displayName: 'Renamed by key' });
    expect(renamed.status).toBe(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).displayName).toBe('Renamed by key');
  });

  it('gives the request a session with a cookie object, as a stored one has, and stores nothing', async () => {
    const { agent } = await account({ apiKeysEnabled: true });
    const { key } = await makeKey(agent, { campaigns: 'read' });
    const req = { headers: { 'x-api-key': key } } as unknown as Request;
    const next = jest.fn() as unknown as NextFunction;
    await authenticateApiKey(req, {} as Response, next);
    expect(next).toHaveBeenCalledWith();
    expect(req.session.cookie).toBeDefined();
    expect(req.session.cookie.maxAge).toBeFalsy();
  });

  it('never loads, keeps or sets a session', async () => {
    const { agent } = await account({ apiKeysEnabled: true });
    const { key } = await makeKey(agent, { campaigns: 'read' });
    const res = await request(app).get('/api/campaigns').set(withKey(key));
    expect(res.status).toBe(200);
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('is held to its own permissions even alongside the owner\'s signed-in cookie', async () => {
    const { agent } = await account({ role: 'ADMIN' });
    const { key } = await makeKey(agent, { characters: 'read' });
    expect((await agent.get('/api/campaigns')).status).toBe(200);
    expect((await agent.get('/api/campaigns').set(withKey(key))).status).toBe(403);
    // A wrong key does not fall back to the cookie.
    expect((await agent.get('/api/campaigns').set(withKey('cozy_wrong'))).status).toBe(401);
    expect((await agent.get('/api/campaigns').set(withKey(''))).status).toBe(401);
  });

  it('refuses a key that does not exist or has expired with 401', async () => {
    const { agent } = await account({ apiKeysEnabled: true });
    const { key, id } = await makeKey(agent, { campaigns: 'read' });
    await prisma.apiKey.update({ where: { id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const expired = await request(app).get('/api/campaigns').set(withKey(key));
    expect(expired.status).toBe(401);
    expect(expired.body.message).toBe('API key has expired');
    expect((await request(app).get('/api/campaigns').set(withKey('x'.repeat(500)))).status).toBe(401);
  });

  it('uses the owner\'s role as it is now, not as it was when the key was made', async () => {
    const owner = await account({ role: 'ADMIN' });
    const admin = await account({ role: 'ADMIN' });
    const { key } = await makeKey(owner.agent, { 'admin-overview': 'read' });
    expect((await request(app).get('/api/admin/stats').set(withKey(key))).status).toBe(200);
    expect((await admin.agent.put(`/api/users/${owner.user.id}`).send({ platformRole: 'USER' })).status).toBe(200);
    // No longer an administrator, and never given keys: refused outright.
    expect((await request(app).get('/api/admin/stats').set(withKey(key))).status).toBe(403);
    await prisma.user.update({ where: { id: owner.user.id }, data: { apiKeysEnabled: true } });
    const asUser = await request(app).get('/api/admin/stats').set(withKey(key));
    expect(asUser.status).toBe(403);
    expect(asUser.body.message).toBe('You do not have permission to access this resource');
  });

  it('holds the owner to an administrator-issued password as their sign-in is', async () => {
    const { agent, user } = await account({ apiKeysEnabled: true });
    const { key } = await makeKey(agent, { campaigns: 'read' });
    await prisma.user.update({ where: { id: user.id }, data: { mustChangePassword: true } });
    const res = await request(app).get('/api/campaigns').set(withKey(key));
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('PASSWORD_CHANGE_REQUIRED');
  });

  it('records when a key was last used, at most once a minute', async () => {
    const { agent } = await account({ apiKeysEnabled: true });
    const { key, id } = await makeKey(agent, { campaigns: 'read' });
    expect((await prisma.apiKey.findUniqueOrThrow({ where: { id } })).lastUsedAt).toBeNull();
    await request(app).get('/api/campaigns').set(withKey(key));
    const first = (await prisma.apiKey.findUniqueOrThrow({ where: { id } })).lastUsedAt;
    expect(first).not.toBeNull();
    await request(app).get('/api/campaigns').set(withKey(key));
    expect((await prisma.apiKey.findUniqueOrThrow({ where: { id } })).lastUsedAt).toEqual(first);
  });

  it('gives "Everything" no administration, which is granted one by one', async () => {
    const { agent } = await account({ role: 'ADMIN' });
    const { key } = await makeKey(agent, { '*': 'write' });
    const res = await request(app).get('/api/admin/stats').set(withKey(key));
    expect(res.status).toBe(403);
    expect(res.body.message).toBe('This API key needs read access to admin-overview (it has none)');
    expect((await request(app).get('/api/campaigns').set(withKey(key))).status).toBe(200);
  });

  it('never downloads a backup, which holds every password hash', async () => {
    const { agent } = await account({ role: 'ADMIN' });
    const { key } = await makeKey(agent, { 'admin-backups': 'read' });
    expect((await request(app).get('/api/admin/backups').set(withKey(key))).status).toBe(200);
    const res = await request(app).get('/api/admin/backups/any.zip/download').set(withKey(key));
    expect([res.status, res.body.message]).toEqual([403, KEY_ROUTE_REFUSED]);
  });

  it('only reads the administration areas: no settings, backups, file clean-up or account deletion', async () => {
    const admin = await account({ role: 'ADMIN' });
    const target = await account();
    const adminIds = ['admin-overview', 'admin-users', 'admin-settings', 'admin-backups'];
    const offer = (await admin.agent.get('/api/api-keys/permissions')).body.permissions as Array<{ id: string; levels: string[] }>;
    expect(offer.filter((p) => adminIds.includes(p.id)).map((p) => [p.id, p.levels])).toEqual(adminIds.map((id) => [id, ['none', 'read']]));
    for (const id of adminIds) {
      const res = await admin.agent.post('/api/api-keys').send({ name: 'x', permissions: { [id]: 'write' }, currentPassword: TEST_PASSWORD });
      expect([id, res.status]).toEqual([id, 400]);
    }

    const { key } = await makeKey(admin.agent, Object.fromEntries(adminIds.map((id) => [id, 'read'])));
    expect((await request(app).get('/api/users').set(withKey(key))).status).toBe(200);
    expect((await request(app).get('/api/admin/settings').set(withKey(key))).status).toBe(200);
    for (const [method, path] of [
      ['put', '/api/admin/settings'],
      ['post', '/api/admin/smtp/test'],
      ['post', '/api/admin/backups'],
      ['delete', '/api/admin/backups/any.zip'],
      ['delete', '/api/admin/orphaned-files'],
      ['delete', `/api/users/${target.user.id}`],
    ] as const) {
      const res = await request(app)[method](path).set(withKey(key)).send({ instanceName: 'Renamed by a key' });
      expect([method, path, res.status, res.body.message]).toEqual([method, path, 403, KEY_ROUTE_REFUSED]);
    }
    expect(await prisma.user.count({ where: { id: target.user.id } })).toBe(1);
  });

  it('refuses sign-in and account routes, and routes outside /api', async () => {
    const { agent } = await account({ role: 'ADMIN' });
    const { key } = await makeKey(agent, { '*': 'write' });
    for (const [method, path] of [
      ['get', '/api/auth/me'],
      ['post', '/api/auth/change-password'],
      ['delete', '/api/auth/account'],
      ['post', '/api/auth/mfa/setup'],
      ['post', '/api/admin/users'],
      ['post', '/api/admin/backups/restore'],
      ['get', '/health'],
    ] as const) {
      const res = await request(app)[method](path).set(withKey(key)).send({});
      expect([method, path, res.status, res.body.message]).toEqual([method, path, 403, KEY_ROUTE_REFUSED]);
    }
  });
});

describe('the account grants a key carries', () => {
  it('lets a key use its owner\'s Template Editor and Global Assets grants, given after the key was made', async () => {
    const owner = await account({ apiKeysEnabled: true });
    const author = await account();
    const { key } = await makeKey(owner.agent, { characters: 'write', documents: 'write' });
    const template = await prisma.characterTemplate.create({
      data: { name: 'Shared template', gameSystem: null, data: { sections: [] }, createdById: author.user.id },
    });
    const rename = () =>
      request(app).put(`/api/character-templates/${template.id}`).set(withKey(key)).send({ name: 'Renamed by a key' });
    const globalDoc = () =>
      request(app).post('/api/assets/documents').set(withKey(key)).send({ name: 'Table rules', format: 'md', content: 'Shared', scope: 'GLOBAL' });

    // Without the grants, neither.
    expect((await rename()).status).toBe(403);
    expect((await globalDoc()).status).toBe(403);

    // The grants reach the key already made, at once.
    await prisma.user.update({ where: { id: owner.user.id }, data: { templateEditor: true, globalAssetManager: true } });
    const renamed = await rename();
    expect(renamed.status).toBe(200);
    expect((await prisma.characterTemplate.findUniqueOrThrow({ where: { id: template.id } })).name).toBe('Renamed by a key');
    const doc = await globalDoc();
    expect(doc.status).toBe(201);
    expect(doc.body.asset.scope).toBe('GLOBAL');

    await prisma.asset.deleteMany({ where: { id: doc.body.asset.id } });
    await prisma.characterTemplate.deleteMany({ where: { id: template.id } });
  });
});

describe('what only a signed-in person may do with a campaign', () => {
  it('refuses a key deleting a campaign, previewing what goes with it, or handing it to another GM', async () => {
    const gm = await account({ apiKeysEnabled: true });
    const player = await account();
    const made = await gm.agent.post('/api/campaigns').send({ name: 'Kept by its GM', gameSystem: 'FIFTH_EDITION' });
    expect(made.status).toBe(201);
    const campaignId: string = made.body.campaign.id;
    campaigns.push(campaignId);
    await prisma.campaignMembership.create({ data: { campaignId, userId: player.user.id, role: 'PLAYER' } });
    const { key } = await makeKey(gm.agent, { '*': 'write' });

    for (const [method, path, body] of [
      ['delete', `/api/campaigns/${campaignId}`, {}],
      ['get', `/api/campaigns/${campaignId}/deletion-files`, {}],
      ['put', `/api/campaigns/${campaignId}/gm`, { userId: player.user.id }],
      ['put', `/api/campaigns/${campaignId}/dm`, { userId: player.user.id }],
    ] as const) {
      const res = await request(app)[method](path).set(withKey(key)).send(body);
      expect([method, path, res.status, res.body.message]).toEqual([method, path, 403, KEY_ROUTE_REFUSED]);
    }
    const kept = await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } });
    expect(kept.ownerId).toBe(gm.user.id);

    // Removing a member stays a key's, being undone by inviting them again.
    expect((await request(app).delete(`/api/campaigns/${campaignId}/members/${player.user.id}`).set(withKey(key))).status).toBe(200);
  });
});

describe('what only a signed-in person may change', () => {
  it('refuses a key changing an email address, a role or a permission, and allows sending them unchanged', async () => {
    const admin = await account({ role: 'ADMIN' });
    const own = await makeKey(admin.agent, { profile: 'write' });
    const stored = await prisma.user.findUniqueOrThrow({ where: { id: admin.user.id } });
    for (const change of [
      { email: testEmail('moved') },
      { platformRole: 'USER' },
      { globalAssetManager: true },
      { templateEditor: true },
      { apiKeysEnabled: true },
    ]) {
      const res = await request(app).put(`/api/users/${admin.user.id}`).set(withKey(own.key)).send(change);
      expect([Object.keys(change)[0], res.status, res.body.message]).toEqual([Object.keys(change)[0], 403, SESSION_ONLY_MESSAGE]);
    }
    const same = await request(app)
      .put(`/api/users/${admin.user.id}`)
      .set(withKey(own.key))
      .send({ email: stored.email.toUpperCase(), displayName: 'Still fine' });
    expect(same.status).toBe(200);
    // Outside the administration areas the key is an ordinary user's, and an
    // ordinary user may not send a role or a flag at all.
    expect((await request(app).put(`/api/users/${admin.user.id}`).set(withKey(own.key)).send({ platformRole: 'ADMIN' })).status).toBe(403);
  });
});

describe('an administrator\'s key outside the administration areas', () => {
  it('reaches only what the administrator\'s own account holds, as an ordinary user\'s would', async () => {
    const admin = await account({ role: 'ADMIN' });
    const target = await account();
    const { key } = await makeKey(admin.agent, { '*': 'write', 'admin-overview': 'read' });
    const doc = await target.agent.post('/api/assets/documents').send({ name: 'Private notes', format: 'md', content: 'Mine', scope: 'USER' });
    expect(doc.status).toBe(201);
    const docId: string = doc.body.asset.id;

    // The administrator's own sign-in reaches all of these.
    expect((await admin.agent.get(`/api/users/${target.user.id}`)).status).toBe(200);
    expect((await admin.agent.get(`/api/assets/documents/${docId}`)).status).toBe(200);

    // The key does not.
    expect((await request(app).get(`/api/users/${target.user.id}`).set(withKey(key))).status).toBe(403);
    const renamed = await request(app).put(`/api/users/${target.user.id}`).set(withKey(key)).send({ displayName: 'Renamed by a key' });
    expect(renamed.status).toBe(403);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: target.user.id } })).displayName).not.toBe('Renamed by a key');
    expect([403, 404]).toContain((await request(app).get(`/api/assets/documents/${docId}`).set(withKey(key))).status);
    const global = await request(app)
      .post('/api/assets/documents')
      .set(withKey(key))
      .send({ name: 'Instance rules', format: 'md', content: 'Everyone', scope: 'GLOBAL' });
    expect(global.status).toBe(403);

    // Its own account, and the administration area it holds, still answer.
    expect((await request(app).get(`/api/users/${admin.user.id}`).set(withKey(key))).status).toBe(200);
    expect((await request(app).get('/api/campaigns/admin/all').set(withKey(key))).status).toBe(200);
  });
});

describe('wrong keys from one address', () => {
  it('are refused with 429 past the limit, while a correct key from there still works', async () => {
    const { agent } = await account({ apiKeysEnabled: true });
    const { key } = await makeKey(agent, { campaigns: 'read' });
    const from = { 'X-Forwarded-For': '203.0.113.77' };
    const statuses: number[] = [];
    for (let i = 0; i < 21; i++) {
      statuses.push((await request(app).get('/api/campaigns').set({ ...from, ...withKey(`cozy_wrong_${i}`) })).status);
    }
    expect(statuses.slice(0, 20).every((s) => s === 401)).toBe(true);
    expect(statuses[20]).toBe(429);
    expect((await request(app).get('/api/campaigns').set({ ...from, ...withKey(key) })).status).toBe(200);
    // Another address is not held to this one's count.
    expect((await request(app).get('/api/campaigns').set({ 'X-Forwarded-For': '203.0.113.78', ...withKey('cozy_wrong') })).status).toBe(401);
  });

  it('write a warning naming the address, never a key, when an address reaches the limit', async () => {
    const from = { 'X-Forwarded-For': '203.0.113.79' };
    // Only this run's lines: the shared test database keeps earlier runs'.
    const since = new Date();
    for (let i = 0; i < 20; i++) {
      await request(app).get('/api/campaigns').set({ ...from, ...withKey(`cozy_logged_wrong_${i}`) });
    }
    const find = () => prisma.systemLog.findMany({ where: { message: { contains: '203.0.113.79' }, createdAt: { gte: since } } });
    let lines = await find();
    for (let tries = 0; lines.length === 0 && tries < 50; tries++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      lines = await find();
    }
    expect(lines.map((l) => [l.level, l.message])).toEqual([
      ['WARNING', 'API keys refused from 203.0.113.79: 20 wrong keys within 15 minutes'],
    ]);
    expect(JSON.stringify(lines)).not.toContain('cozy_logged_wrong');
  });
});
