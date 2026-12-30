/**
 * Every route the server answers is placed for API keys, and the route gate
 * holds each of them to its place.
 *
 * The route list is read from the app (routeInventory), and PLACEMENTS below
 * pins what each route needs from a key: its permission and level, or
 * excluded. A new route fails here until someone adds its rule in
 * services/apiKeyPermissions.ts and its line below, and a changed placement
 * fails until the line is changed too, so each one is a decision a reviewer
 * sees. A route no rule names is refused at run time as well.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { mountedRoutes, routeKey } from '../../__tests__/helpers/routeInventory';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, cleanupUsers, TEST_PASSWORD } from '../../__tests__/helpers/db';
import {
  EXCLUDED,
  PERMISSIONS,
  PERMISSION_IDS,
  ROUTE_RULES,
  namesManyRoutes,
  routeAccess,
  ruleFor,
  type PermissionSpec,
} from '../../services/apiKeyPermissions';
import { requireAdmin, requireAuth } from '../../middleware/auth';
import { keysOnInstance, signedInSessionOnly } from '../apiKeys';
import { KEY_ROUTE_REFUSED, apiKeyRouteGateInstalled, apiKeyRouteList } from '../../middleware/apiKeys';

const app = createTestApp();
const routes = mountedRoutes(app).filter((route) => route.method !== 'ALL');

/**
 * What every route needs from a key: `<permission> read`, `<permission>
 * write`, or `excluded` for a route no key may use whatever it holds. Sorted.
 * Excluded are sign-in and credentials, key management, whole-instance
 * changes, and anything that converts stored data.
 */
const PLACEMENTS: Record<string, string> = {
  'DELETE /api/admin/backups/:filename': 'excluded',
  'DELETE /api/admin/game-systems/:id': 'excluded',
  'DELETE /api/admin/orphaned-files': 'excluded',
  'DELETE /api/admin/users/:id/sign-in-lock': 'excluded',
  'DELETE /api/api-keys/:id': 'excluded',
  'DELETE /api/assets/:id': 'assets write',
  'DELETE /api/auth/account': 'excluded',
  'DELETE /api/campaigns/:campaignId': 'excluded',
  'DELETE /api/campaigns/:campaignId/creatures/:creatureId': 'creatures write',
  'DELETE /api/campaigns/:campaignId/documents/:assetId': 'documents write',
  'DELETE /api/campaigns/:campaignId/invitations/:invitationId': 'campaigns write',
  'DELETE /api/campaigns/:campaignId/macros/:macroId': 'campaigns write',
  'DELETE /api/campaigns/:campaignId/maps/:id': 'maps write',
  'DELETE /api/campaigns/:campaignId/maps/:id/lights/:lightId': 'maps write',
  'DELETE /api/campaigns/:campaignId/maps/:id/tokens/:tokenId': 'maps write',
  'DELETE /api/campaigns/:campaignId/maps/:id/walls/:sid': 'maps write',
  'DELETE /api/campaigns/:campaignId/members/:userId': 'campaigns write',
  'DELETE /api/campaigns/:campaignId/messages/join-leave': 'campaigns write',
  'DELETE /api/campaigns/:campaignId/notes/:noteId': 'notes write',
  'DELETE /api/campaigns/:campaignId/token-templates/:id': 'creatures write',
  'DELETE /api/character-templates/:id': 'characters write',
  'DELETE /api/character-templates/:id/retired/:partId': 'excluded',
  'DELETE /api/characters/:id': 'characters write',
  'DELETE /api/characters/:id/retired/:partId': 'excluded',
  'DELETE /api/users/:id': 'excluded',
  'GET /api/admin/activity': 'admin-overview read',
  'GET /api/admin/backups': 'admin-backups read',
  'GET /api/admin/backups/:filename/download': 'excluded',
  'GET /api/admin/config': 'admin-overview read',
  'GET /api/admin/game-systems': 'excluded',
  'GET /api/admin/game-systems/:id/removal': 'excluded',
  'GET /api/admin/game-systems/:id/restore': 'excluded',
  'GET /api/admin/health': 'admin-overview read',
  'GET /api/admin/orphaned-files': 'admin-backups read',
  'GET /api/admin/settings': 'admin-settings read',
  'GET /api/admin/sign-in': 'excluded',
  'GET /api/admin/stats': 'admin-overview read',
  'GET /api/api-keys': 'excluded',
  'GET /api/api-keys/permissions': 'excluded',
  'GET /api/assets': 'assets read',
  'GET /api/assets/:id': 'assets read',
  'GET /api/assets/:id/download': 'assets read',
  'GET /api/assets/audio/:id': 'assets read',
  'GET /api/assets/avatars/:userId': 'assets read',
  'GET /api/assets/documents/:id': 'documents read',
  'GET /api/assets/maps/:id': 'assets read',
  'GET /api/assets/maps/:id/thumbnail': 'assets read',
  'GET /api/assets/tokens/:id': 'assets read',
  'GET /api/assets/tokens/:id/thumbnail': 'assets read',
  'GET /api/auth/appearance': 'excluded',
  'GET /api/auth/me': 'excluded',
  'GET /api/auth/openid': 'excluded',
  'GET /api/auth/openid/callback': 'excluded',
  'GET /api/auth/openid/confirm': 'excluded',
  'GET /api/auth/openid/login': 'excluded',
  'GET /api/auth/ping': 'excluded',
  'GET /api/auth/registration-status': 'excluded',
  'GET /api/campaigns': 'campaigns read',
  'GET /api/campaigns/:campaignId': 'campaigns read',
  'GET /api/campaigns/:campaignId/characters': 'characters read',
  'GET /api/campaigns/:campaignId/creatures': 'creatures read',
  'GET /api/campaigns/:campaignId/creatures/:creatureId': 'creatures read',
  'GET /api/campaigns/:campaignId/creatures/favorites/list': 'creatures read',
  'GET /api/campaigns/:campaignId/creatures/seed/status': 'creatures read',
  'GET /api/campaigns/:campaignId/deletion-files': 'excluded',
  'GET /api/campaigns/:campaignId/dice-rolls': 'campaigns read',
  'GET /api/campaigns/:campaignId/documents': 'documents read',
  'GET /api/campaigns/:campaignId/export': 'campaign-archives read',
  'GET /api/campaigns/:campaignId/invitable-users': 'campaigns read',
  'GET /api/campaigns/:campaignId/invitations': 'campaigns read',
  'GET /api/campaigns/:campaignId/macros': 'campaigns read',
  'GET /api/campaigns/:campaignId/macros/:macroId': 'campaigns read',
  'GET /api/campaigns/:campaignId/maps': 'maps read',
  'GET /api/campaigns/:campaignId/maps/:id': 'maps read',
  'GET /api/campaigns/:campaignId/maps/:id/drawings': 'maps read',
  'GET /api/campaigns/:campaignId/maps/:id/export-uvtt': 'maps read',
  'GET /api/campaigns/:campaignId/maps/:id/fog': 'maps read',
  'GET /api/campaigns/:campaignId/maps/:id/lights': 'maps read',
  'GET /api/campaigns/:campaignId/maps/:id/walls': 'maps read',
  'GET /api/campaigns/:campaignId/messages': 'campaigns read',
  'GET /api/campaigns/:campaignId/notes': 'notes read',
  'GET /api/campaigns/:campaignId/notes/:noteId': 'notes read',
  'GET /api/campaigns/:campaignId/sessions': 'campaigns read',
  'GET /api/campaigns/:campaignId/token-templates': 'creatures read',
  'GET /api/campaigns/:campaignId/token-templates/:id': 'creatures read',
  'GET /api/campaigns/admin/all': 'admin-overview read',
  'GET /api/campaigns/left': 'campaigns read',
  'GET /api/campaigns/left/:campaignId': 'campaigns read',
  'GET /api/campaigns/left/:campaignId/notes': 'notes read',
  'GET /api/campaigns/left/:campaignId/notes/:noteId': 'notes read',
  'GET /api/character-templates': 'characters read',
  'GET /api/character-templates/:id': 'characters read',
  'GET /api/characters': 'characters read',
  'GET /api/characters/:id': 'characters read',
  'GET /api/characters/:id/validate': 'characters read',
  'GET /api/characters/templates/:gameSystem/:templateName': 'characters read',
  'GET /api/config': 'excluded',
  'GET /api/game-systems': 'characters read',
  'GET /api/game-systems/:id/definition': 'characters read',
  'GET /api/invitations': 'campaigns read',
  'GET /api/setup/status': 'excluded',
  'GET /api/users': 'admin-users read',
  'GET /api/users/:id': 'profile read',
  'GET /api/users/:id/preferences': 'profile read',
  'GET /health': 'excluded',
  'PATCH /api/admin/game-systems/:id': 'excluded',
  'PATCH /api/api-keys/:id': 'excluded',
  'PATCH /api/assets/:id/scope': 'assets write',
  'PATCH /api/campaigns/:campaignId/maps/:id/lights/:lightId': 'maps write',
  'PATCH /api/campaigns/:campaignId/maps/:id/walls/:sid': 'maps write',
  'POST /api/admin/backups': 'excluded',
  'POST /api/admin/backups/restore': 'excluded',
  'POST /api/admin/game-systems': 'excluded',
  'POST /api/admin/game-systems/:id/restore': 'excluded',
  'POST /api/admin/game-systems/preview': 'excluded',
  'POST /api/admin/sign-in/discover': 'excluded',
  'POST /api/admin/smtp/test': 'excluded',
  'POST /api/admin/users': 'excluded',
  'POST /api/admin/users/:id/approve': 'excluded',
  'POST /api/admin/users/:id/resend-invite': 'excluded',
  'POST /api/admin/users/:id/reset-mfa': 'excluded',
  'POST /api/admin/users/invite': 'excluded',
  'POST /api/api-keys': 'excluded',
  'POST /api/api-keys/:id/regenerate': 'excluded',
  'POST /api/assets/documents': 'documents write',
  'POST /api/assets/upload': 'assets write',
  'POST /api/auth/change-password': 'excluded',
  'POST /api/auth/forgot-password': 'excluded',
  'POST /api/auth/login': 'excluded',
  'POST /api/auth/logout': 'excluded',
  'POST /api/auth/mfa/backup-codes': 'excluded',
  'POST /api/auth/mfa/disable': 'excluded',
  'POST /api/auth/mfa/setup': 'excluded',
  'POST /api/auth/mfa/verify': 'excluded',
  'POST /api/auth/mfa/verify-login': 'excluded',
  'POST /api/auth/openid/connect': 'excluded',
  'POST /api/auth/register': 'excluded',
  'POST /api/auth/reset-password': 'excluded',
  'POST /api/campaigns': 'campaigns write',
  'POST /api/campaigns/:campaignId/creatures': 'creatures write',
  'POST /api/campaigns/:campaignId/creatures/:creatureId/duplicate': 'creatures write',
  'POST /api/campaigns/:campaignId/creatures/:creatureId/favorite': 'creatures write',
  'POST /api/campaigns/:campaignId/creatures/seed': 'creatures write',
  'POST /api/campaigns/:campaignId/documents': 'documents write',
  'POST /api/campaigns/:campaignId/invite': 'campaigns write',
  'POST /api/campaigns/:campaignId/leave': 'campaigns write',
  'POST /api/campaigns/:campaignId/macros': 'campaigns write',
  'POST /api/campaigns/:campaignId/maps': 'maps write',
  'POST /api/campaigns/:campaignId/maps/:id/fog/operation': 'maps write',
  'POST /api/campaigns/:campaignId/maps/:id/lights': 'maps write',
  'POST /api/campaigns/:campaignId/maps/:id/tokens': 'maps write',
  'POST /api/campaigns/:campaignId/maps/:id/tokens/move': 'maps write',
  'POST /api/campaigns/:campaignId/maps/:id/walls': 'maps write',
  'POST /api/campaigns/:campaignId/maps/:id/walls/batch': 'maps write',
  'POST /api/campaigns/:campaignId/maps/import-uvtt': 'maps write',
  'POST /api/campaigns/:campaignId/notes': 'notes write',
  'POST /api/campaigns/:campaignId/sessions': 'campaigns write',
  'POST /api/campaigns/:campaignId/token-templates': 'creatures write',
  'POST /api/campaigns/:campaignId/token-templates/:id/copy-to/:targetCampaignId': 'creatures write',
  'POST /api/campaigns/:campaignId/token-templates/from-token': 'creatures write',
  'POST /api/campaigns/import': 'campaign-archives write',
  'POST /api/campaigns/import/game-system': 'excluded',
  'POST /api/campaigns/import/preview': 'campaign-archives read',
  'POST /api/campaigns/import/system-check': 'campaign-archives read',
  'POST /api/character-templates': 'characters write',
  'POST /api/characters': 'characters write',
  'POST /api/characters/:id/assign': 'characters write',
  'POST /api/characters/:id/copy': 'characters write',
  'POST /api/invitations/:id/accept': 'campaigns write',
  'POST /api/invitations/:id/decline': 'campaigns write',
  'POST /api/setup/init': 'excluded',
  'POST /api/users/:id/reset-password': 'excluded',
  'POST /api/users/:id/send-reset-link': 'excluded',
  'PUT /api/admin/game-systems/:id': 'excluded',
  'PUT /api/admin/settings': 'excluded',
  'PUT /api/admin/sign-in': 'excluded',
  'PUT /api/assets/:id/picture': 'assets write',
  'PUT /api/assets/documents/:id/content': 'documents write',
  'PUT /api/campaigns/:campaignId': 'campaigns write',
  'PUT /api/campaigns/:campaignId/creatures/:creatureId': 'creatures write',
  'PUT /api/campaigns/:campaignId/dm': 'excluded',
  'PUT /api/campaigns/:campaignId/gm': 'excluded',
  'PUT /api/campaigns/:campaignId/macros/:macroId': 'campaigns write',
  'PUT /api/campaigns/:campaignId/maps/:id': 'maps write',
  'PUT /api/campaigns/:campaignId/maps/:id/lighting': 'maps write',
  'PUT /api/campaigns/:campaignId/maps/:id/lights': 'maps write',
  'PUT /api/campaigns/:campaignId/maps/:id/set-current': 'maps write',
  'PUT /api/campaigns/:campaignId/maps/:id/tokens/:tokenId': 'maps write',
  'PUT /api/campaigns/:campaignId/maps/:id/walls': 'maps write',
  'PUT /api/campaigns/:campaignId/members/:userId/role': 'campaigns write',
  'PUT /api/campaigns/:campaignId/notes/:noteId': 'notes write',
  'PUT /api/campaigns/:campaignId/resume': 'campaigns write',
  'PUT /api/campaigns/:campaignId/sessions/:sessionId/end': 'campaigns write',
  'PUT /api/campaigns/:campaignId/sessions/:sessionId/notes': 'campaigns write',
  'PUT /api/campaigns/:campaignId/sessions/:sessionId/pause': 'campaigns write',
  'PUT /api/campaigns/:campaignId/token-templates/:id': 'creatures write',
  'PUT /api/campaigns/:campaignId/vibe': 'campaigns write',
  'PUT /api/character-templates/:id': 'characters write',
  'PUT /api/characters/:id': 'characters write',
  'PUT /api/users/:id': 'profile write',
  'PUT /api/users/:id/preferences': 'profile write',
};

const isAdminOnly = (spec: PermissionSpec): boolean => spec.adminOnly === true;

function placementOf(method: string, path: string): string {
  const access = routeAccess(method, path);
  return access.kind === 'excluded' ? 'excluded' : `${access.permission} ${access.level}`;
}

/** Router-level middleware, which runs before the route gate: guards only. */
const ROUTER_LEVEL_ALLOWED = new Set<unknown>([requireAuth, requireAdmin, signedInSessionOnly, keysOnInstance]);

const created: string[] = [];
let key = '';

beforeAll(async () => {
  // API keys start turned off for the instance.
  await prisma.systemSettings.updateMany({ data: { apiKeysEnabled: true } });
  const admin = await createTestUser({ role: 'ADMIN' });
  created.push(admin.id);
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: admin.email, password: TEST_PASSWORD })).status).toBe(200);
  // A key with nothing: every route it may reach at all refuses it for its level.
  const res = await agent.post('/api/api-keys').send({ name: 'Nothing', permissions: {}, currentPassword: TEST_PASSWORD });
  expect(res.status).toBe(201);
  key = res.body.key;
});

afterAll(async () => {
  await cleanupUsers(created);
});

describe('the route table', () => {
  it('has the gate in place', () => {
    expect(apiKeyRouteGateInstalled()).toBe(true);
  });

  it('places every route the app serves, so the gate can find each one', () => {
    const seen = new Set(apiKeyRouteList(app).map(routeKey));
    expect(routes.map(routeKey).filter((r) => !seen.has(r))).toEqual([]);
  });

  it('names every route in a rule', () => {
    expect(routes.filter((r) => !ruleFor(r.method, r.path)).map(routeKey)).toEqual([]);
  });

  it('has no rule that names no route', () => {
    const unused = ROUTE_RULES.filter((rule) => !routes.some((r) => ruleFor(r.method, r.path) === rule));
    expect(unused.map((rule) => rule.match)).toEqual([]);
  });

  it('places a route a key may use by its own method and path, never by a catch-all', () => {
    expect(ROUTE_RULES.filter((rule) => rule.outcome !== EXCLUDED && namesManyRoutes(rule)).map((rule) => rule.match)).toEqual([]);
  });

  it('lets a key only read the administration permissions', () => {
    const writes = routes.filter((r) => {
      const access = routeAccess(r.method, r.path);
      return access.kind === 'permission' && access.level !== 'read' && isAdminOnly(PERMISSIONS[access.permission]);
    });
    expect(writes.map(routeKey)).toEqual([]);
  });

  it('puts at least one route under every permission', () => {
    const used = new Set(routes.flatMap((r) => {
      const access = routeAccess(r.method, r.path);
      return access.kind === 'permission' ? [access.permission] : [];
    }));
    expect(PERMISSION_IDS.filter((id) => !used.has(id))).toEqual([]);
  });

  it('pins every route to the permission and level in PLACEMENTS, or to excluded', () => {
    const actual = Object.fromEntries(routes.map((r) => [routeKey(r), placementOf(r.method, r.path)] as const).sort(([a], [b]) => (a < b ? -1 : 1)));
    expect(actual).toEqual(PLACEMENTS);
    expect(Object.keys(PLACEMENTS)).toEqual([...Object.keys(PLACEMENTS)].sort());
  });

  it('runs nothing but guards at router level, ahead of the gate', () => {
    const found: unknown[] = [];
    for (const layer of app.router.stack) {
      const stack = (layer.handle as { stack?: Array<{ route?: unknown; handle: unknown }> }).stack;
      if (layer.name !== 'router' || !stack) continue;
      for (const inner of stack) if (!inner.route) found.push(inner.handle);
    }
    expect(found).not.toEqual([]);
    expect(found.filter((handler) => !ROUTER_LEVEL_ALLOWED.has(handler))).toEqual([]);
  });
});

describe('the gate, on every route', () => {
  const concrete = (path: string) => path.replace(/:[A-Za-z]+/g, '00000000-0000-4000-8000-000000000000');

  it.each(routes.map((r) => [routeKey(r), r] as const))('holds %s to its place', async (_name, route) => {
    const method = route.method.toLowerCase() as 'get' | 'post' | 'put' | 'patch' | 'delete';
    const res = await request(app)[method](concrete(route.path)).set('X-API-Key', key).send({});
    const access = routeAccess(route.method, route.path);
    expect(res.status).toBe(403);
    if (access.kind === 'excluded') {
      expect([KEY_ROUTE_REFUSED, 'API keys cannot manage API keys']).toContain(res.body.message);
    } else {
      expect(res.body.message).toBe(`This API key needs ${access.level} access to ${access.permission} (it has none)`);
    }
  });
});
