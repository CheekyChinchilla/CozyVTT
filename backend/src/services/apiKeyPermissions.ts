/**
 * What a personal API key may reach: its permissions, and which permission
 * each route falls under.
 *
 * A key acts as its owner, and the owner's own guards and checks still run on
 * every request, so a key never does more than its owner could. This file only
 * narrows that: it decides which parts of the API a key may touch at all.
 *
 * - The route's full Express path (as written in the code, parameters and all)
 *   picks the permission, through ROUTE_RULES. The first rule that matches
 *   wins. Every route a key may use is named there one by one, and a route no
 *   rule names is refused, so a new route fails closed until someone places
 *   it. apiKeyRoutes.e2e.test.ts pins every route's place and fails until
 *   they do.
 * - The method picks the level: GET and HEAD need Read, anything else Read and
 *   Write. A rule marked `readOnly` counts its other methods as Read too, for
 *   a POST that only carries a body and changes nothing.
 * - EXCLUDED routes are never reachable with a key, whatever it holds: sign-in
 *   and the account's credentials, setup, key management itself, and the
 *   admin routes that set or send credentials. Inside reachable routes, the
 *   few changes that only a signed-in person may make (an email address, a
 *   role or permission, the sign-in settings) are refused by the route itself
 *   (assertSignedInSession in middleware/apiKeys.ts).
 * - ALL_PERMISSIONS ("*") in a key's permissions raises to at least its
 *   level every permission marked `inEverything`, and no other: the
 *   administration ones are granted one by one, and a permission added later
 *   reaches existing "*" keys only if it is marked so, a choice made when it
 *   is added.
 * - Credential-bearing data is never a key's to read: a backup holds every
 *   password hash and MFA secret, so its download is EXCLUDED.
 */

export const LEVEL_NONE = 'none';
export const LEVEL_READ = 'read';
export const LEVEL_WRITE = 'write';
export type Level = typeof LEVEL_NONE | typeof LEVEL_READ | typeof LEVEL_WRITE;
export const LEVELS: readonly Level[] = [LEVEL_NONE, LEVEL_READ, LEVEL_WRITE];
const RANK: Record<Level, number> = { none: 0, read: 1, write: 2 };

export function isLevel(value: unknown): value is Level {
  return typeof value === 'string' && (LEVELS as readonly string[]).includes(value);
}

export const ALL_PERMISSIONS = '*';

/** Sections of the key editor, in the order it shows them. */
export const PERMISSION_GROUPS = ['campaigns', 'personal', 'admin'] as const;
export type PermissionGroup = (typeof PERMISSION_GROUPS)[number];

export interface PermissionSpec {
  /** Its name in the key editor. */
  name: string;
  /** What it covers, in a line under the name. */
  description: string;
  group: PermissionGroup;
  /**
   * Offered to administrators only: every route under it is an admin's. A key
   * only ever reads these; a route that changes anything here is excluded.
   */
  adminOnly?: boolean;
  /**
   * Raised by "Everything" (ALL_PERMISSIONS). Every key already holding "*"
   * gains a permission marked so, so mark a new one only if that is wanted;
   * never an administration one.
   */
  inEverything?: boolean;
}

/** Every permission, in the order the key editor lists them. */
export const PERMISSIONS = {
  campaigns: {
    name: 'Campaigns',
    description: 'Details, members, invitations, sessions, chat and dice macros',
    group: 'campaigns',
    inEverything: true,
  },
  maps: { name: 'Maps', description: 'Maps and what is on them: tokens, walls, lights, fog, drawings', group: 'campaigns', inEverything: true },
  notes: { name: 'Notes', description: 'Your own notes in each campaign', group: 'campaigns', inEverything: true },
  documents: { name: 'Handouts', description: 'Documents shared with a campaign', group: 'campaigns', inEverything: true },
  creatures: { name: 'Creatures', description: 'Creature libraries and token templates', group: 'campaigns', inEverything: true },
  'campaign-archives': { name: 'Import & export', description: 'Whole campaigns to and from a file', group: 'campaigns', inEverything: true },
  characters: {
    name: 'Characters',
    description: 'Characters and their sheets, and character templates',
    group: 'personal',
    inEverything: true,
  },
  assets: { name: 'Asset library', description: 'Your uploaded pictures, sounds and documents', group: 'personal', inEverything: true },
  profile: { name: 'Profile', description: 'Your profile and preferences', group: 'personal', inEverything: true },
  'admin-overview': {
    name: 'Overview',
    description: 'Statistics, health, the activity log and every campaign',
    group: 'admin',
    adminOnly: true,
  },
  'admin-users': { name: 'Users', description: 'The list of accounts', group: 'admin', adminOnly: true },
  'admin-settings': {
    name: 'Settings',
    description: 'The instance settings',
    group: 'admin',
    adminOnly: true,
  },
  'admin-backups': {
    name: 'Backups & storage',
    description: 'The list of backups and of orphaned files',
    group: 'admin',
    adminOnly: true,
  },
} as const satisfies Record<string, PermissionSpec>;

export type PermissionId = keyof typeof PERMISSIONS;
export const PERMISSION_IDS = Object.keys(PERMISSIONS) as PermissionId[];

export function isPermissionId(value: unknown): value is PermissionId {
  return typeof value === 'string' && Object.hasOwn(PERMISSIONS, value);
}

export const EXCLUDED = 'excluded';

export interface RouteRule {
  /**
   * `METHOD /path` for one route. Only an exclusion may also be `/path` for
   * every method on it, or end in `/**` to cover every route below it: a
   * route a key may use is always named one by one, so a new route is
   * refused until someone places it.
   */
  match: string;
  outcome: PermissionId | typeof EXCLUDED;
  /** Every method counts as Read: a POST that changes nothing. */
  readOnly?: boolean;
}

/**
 * Route → permission, first match wins. Matched against the route's path as
 * written in the code (`/api/campaigns/:campaignId/maps/:id`), never against
 * the address a request asked for, so case and encoding cannot steer it.
 * apiKeyRoutes.e2e.test.ts holds every route the app serves to its place
 * here, and fails for a route this table does not name.
 */
export const ROUTE_RULES: readonly RouteRule[] = [
  // ── Never with a key ──
  // Health and the client configuration are public; a key adds nothing.
  { match: '/health', outcome: EXCLUDED },
  { match: '/api/config', outcome: EXCLUDED },
  // The setup wizard, and every sign-in, session and credential flow of the
  // account itself: password, email by reset link, MFA, account deletion.
  { match: '/api/setup/**', outcome: EXCLUDED },
  { match: '/api/auth/**', outcome: EXCLUDED },
  // Key management: a key must never mint, widen or read keys.
  { match: '/api/api-keys/**', outcome: EXCLUDED },
  // Admin routes that set or send someone's credentials, or let them sign
  // in: accounts made with a password, invitations, approval, the sign-in
  // lock, MFA resets, password resets and reset links.
  { match: '/api/admin/users/**', outcome: EXCLUDED },
  { match: 'POST /api/users/:id/reset-password', outcome: EXCLUDED },
  { match: 'POST /api/users/:id/send-reset-link', outcome: EXCLUDED },
  // A restore replaces the whole database, every password and key with it,
  // and a backup holds every password hash and MFA secret.
  { match: 'POST /api/admin/backups/restore', outcome: EXCLUDED },
  { match: 'GET /api/admin/backups/:filename/download', outcome: EXCLUDED },
  // Installing, updating, restoring, disabling and removing game system
  // packages, and their previews: an update or a removal converts every
  // sheet on the package, which no key decides.
  { match: '/api/admin/game-systems/**', outcome: EXCLUDED },
  // Installs the package a campaign archive carries.
  { match: 'POST /api/campaigns/import/game-system', outcome: EXCLUDED },
  // Discarding the values a package update kept for a character or template.
  { match: 'DELETE /api/characters/:id/retired/:partId', outcome: EXCLUDED },
  { match: 'DELETE /api/character-templates/:id/retired/:partId', outcome: EXCLUDED },
  // How people sign in, the provider's settings among them.
  { match: '/api/admin/sign-in/**', outcome: EXCLUDED },
  // A key only reads the administration areas: no instance setting, test
  // email, backup, orphaned-file deletion or account deletion by key.
  { match: 'PUT /api/admin/settings', outcome: EXCLUDED },
  { match: 'POST /api/admin/smtp/test', outcome: EXCLUDED },
  { match: 'POST /api/admin/backups', outcome: EXCLUDED },
  { match: 'DELETE /api/admin/backups/:filename', outcome: EXCLUDED },
  { match: 'DELETE /api/admin/orphaned-files', outcome: EXCLUDED },
  { match: 'DELETE /api/users/:id', outcome: EXCLUDED },
  // Deleting a campaign, with the preview of the files that would go with
  // it, and handing it to another GM cannot be undone by its owner: a person
  // signs in for those.
  { match: 'DELETE /api/campaigns/:campaignId', outcome: EXCLUDED },
  { match: 'GET /api/campaigns/:campaignId/deletion-files', outcome: EXCLUDED },
  { match: 'PUT /api/campaigns/:campaignId/gm', outcome: EXCLUDED },
  { match: 'PUT /api/campaigns/:campaignId/dm', outcome: EXCLUDED },

  // ── Administration ──
  { match: 'GET /api/admin/stats', outcome: 'admin-overview' },
  { match: 'GET /api/admin/health', outcome: 'admin-overview' },
  { match: 'GET /api/admin/activity', outcome: 'admin-overview' },
  { match: 'GET /api/admin/config', outcome: 'admin-overview' },
  { match: 'GET /api/campaigns/admin/all', outcome: 'admin-overview' },
  { match: 'GET /api/admin/settings', outcome: 'admin-settings' },
  { match: 'GET /api/admin/backups', outcome: 'admin-backups' },
  { match: 'GET /api/admin/orphaned-files', outcome: 'admin-backups' },
  { match: 'GET /api/users', outcome: 'admin-users' },

  // ── The account ──
  { match: 'GET /api/users/:id', outcome: 'profile' },
  { match: 'PUT /api/users/:id', outcome: 'profile' },
  { match: 'GET /api/users/:id/preferences', outcome: 'profile' },
  { match: 'PUT /api/users/:id/preferences', outcome: 'profile' },

  // ── Campaigns and play ──
  { match: 'GET /api/campaigns', outcome: 'campaigns' },
  { match: 'POST /api/campaigns', outcome: 'campaigns' },
  { match: 'GET /api/campaigns/left', outcome: 'campaigns' },
  { match: 'GET /api/campaigns/left/:campaignId', outcome: 'campaigns' },
  { match: 'GET /api/campaigns/:campaignId', outcome: 'campaigns' },
  { match: 'PUT /api/campaigns/:campaignId', outcome: 'campaigns' },
  { match: 'PUT /api/campaigns/:campaignId/vibe', outcome: 'campaigns' },
  { match: 'GET /api/campaigns/:campaignId/invitable-users', outcome: 'campaigns' },
  { match: 'POST /api/campaigns/:campaignId/invite', outcome: 'campaigns' },
  { match: 'GET /api/campaigns/:campaignId/invitations', outcome: 'campaigns' },
  { match: 'DELETE /api/campaigns/:campaignId/invitations/:invitationId', outcome: 'campaigns' },
  { match: 'DELETE /api/campaigns/:campaignId/members/:userId', outcome: 'campaigns' },
  { match: 'PUT /api/campaigns/:campaignId/members/:userId/role', outcome: 'campaigns' },
  { match: 'POST /api/campaigns/:campaignId/leave', outcome: 'campaigns' },
  { match: 'GET /api/campaigns/:campaignId/messages', outcome: 'campaigns' },
  { match: 'DELETE /api/campaigns/:campaignId/messages/join-leave', outcome: 'campaigns' },
  { match: 'GET /api/campaigns/:campaignId/dice-rolls', outcome: 'campaigns' },
  { match: 'GET /api/campaigns/:campaignId/sessions', outcome: 'campaigns' },
  { match: 'POST /api/campaigns/:campaignId/sessions', outcome: 'campaigns' },
  { match: 'PUT /api/campaigns/:campaignId/sessions/:sessionId/notes', outcome: 'campaigns' },
  { match: 'PUT /api/campaigns/:campaignId/sessions/:sessionId/pause', outcome: 'campaigns' },
  { match: 'PUT /api/campaigns/:campaignId/sessions/:sessionId/end', outcome: 'campaigns' },
  { match: 'PUT /api/campaigns/:campaignId/resume', outcome: 'campaigns' },
  { match: 'GET /api/campaigns/:campaignId/macros', outcome: 'campaigns' },
  { match: 'POST /api/campaigns/:campaignId/macros', outcome: 'campaigns' },
  { match: 'GET /api/campaigns/:campaignId/macros/:macroId', outcome: 'campaigns' },
  { match: 'PUT /api/campaigns/:campaignId/macros/:macroId', outcome: 'campaigns' },
  { match: 'DELETE /api/campaigns/:campaignId/macros/:macroId', outcome: 'campaigns' },
  { match: 'GET /api/invitations', outcome: 'campaigns' },
  { match: 'POST /api/invitations/:id/accept', outcome: 'campaigns' },
  { match: 'POST /api/invitations/:id/decline', outcome: 'campaigns' },
  // The sheets of a campaign's characters are characters, wherever listed.
  { match: 'GET /api/campaigns/:campaignId/characters', outcome: 'characters' },

  { match: 'GET /api/campaigns/:campaignId/export', outcome: 'campaign-archives' },
  // Reads an archive and says what importing it would bring; stores nothing.
  { match: 'POST /api/campaigns/import/preview', outcome: 'campaign-archives', readOnly: true },
  // Says whether an import would refuse a campaign of a game system; reads no
  // archive and stores nothing.
  { match: 'POST /api/campaigns/import/system-check', outcome: 'campaign-archives', readOnly: true },
  { match: 'POST /api/campaigns/import', outcome: 'campaign-archives' },

  { match: 'GET /api/campaigns/:campaignId/maps', outcome: 'maps' },
  { match: 'POST /api/campaigns/:campaignId/maps', outcome: 'maps' },
  { match: 'POST /api/campaigns/:campaignId/maps/import-uvtt', outcome: 'maps' },
  { match: 'GET /api/campaigns/:campaignId/maps/:id', outcome: 'maps' },
  { match: 'PUT /api/campaigns/:campaignId/maps/:id', outcome: 'maps' },
  { match: 'DELETE /api/campaigns/:campaignId/maps/:id', outcome: 'maps' },
  { match: 'GET /api/campaigns/:campaignId/maps/:id/export-uvtt', outcome: 'maps' },
  { match: 'PUT /api/campaigns/:campaignId/maps/:id/set-current', outcome: 'maps' },
  { match: 'POST /api/campaigns/:campaignId/maps/:id/tokens', outcome: 'maps' },
  { match: 'POST /api/campaigns/:campaignId/maps/:id/tokens/move', outcome: 'maps' },
  { match: 'PUT /api/campaigns/:campaignId/maps/:id/tokens/:tokenId', outcome: 'maps' },
  { match: 'DELETE /api/campaigns/:campaignId/maps/:id/tokens/:tokenId', outcome: 'maps' },
  { match: 'GET /api/campaigns/:campaignId/maps/:id/walls', outcome: 'maps' },
  { match: 'PUT /api/campaigns/:campaignId/maps/:id/walls', outcome: 'maps' },
  { match: 'POST /api/campaigns/:campaignId/maps/:id/walls', outcome: 'maps' },
  { match: 'POST /api/campaigns/:campaignId/maps/:id/walls/batch', outcome: 'maps' },
  { match: 'PATCH /api/campaigns/:campaignId/maps/:id/walls/:sid', outcome: 'maps' },
  { match: 'DELETE /api/campaigns/:campaignId/maps/:id/walls/:sid', outcome: 'maps' },
  { match: 'GET /api/campaigns/:campaignId/maps/:id/drawings', outcome: 'maps' },
  { match: 'GET /api/campaigns/:campaignId/maps/:id/lights', outcome: 'maps' },
  { match: 'PUT /api/campaigns/:campaignId/maps/:id/lights', outcome: 'maps' },
  { match: 'POST /api/campaigns/:campaignId/maps/:id/lights', outcome: 'maps' },
  { match: 'PATCH /api/campaigns/:campaignId/maps/:id/lights/:lightId', outcome: 'maps' },
  { match: 'DELETE /api/campaigns/:campaignId/maps/:id/lights/:lightId', outcome: 'maps' },
  { match: 'GET /api/campaigns/:campaignId/maps/:id/fog', outcome: 'maps' },
  { match: 'POST /api/campaigns/:campaignId/maps/:id/fog/operation', outcome: 'maps' },
  { match: 'PUT /api/campaigns/:campaignId/maps/:id/lighting', outcome: 'maps' },

  { match: 'GET /api/campaigns/:campaignId/notes', outcome: 'notes' },
  { match: 'POST /api/campaigns/:campaignId/notes', outcome: 'notes' },
  { match: 'GET /api/campaigns/:campaignId/notes/:noteId', outcome: 'notes' },
  { match: 'PUT /api/campaigns/:campaignId/notes/:noteId', outcome: 'notes' },
  { match: 'DELETE /api/campaigns/:campaignId/notes/:noteId', outcome: 'notes' },
  { match: 'GET /api/campaigns/left/:campaignId/notes', outcome: 'notes' },
  { match: 'GET /api/campaigns/left/:campaignId/notes/:noteId', outcome: 'notes' },

  { match: 'GET /api/campaigns/:campaignId/documents', outcome: 'documents' },
  { match: 'POST /api/campaigns/:campaignId/documents', outcome: 'documents' },
  { match: 'DELETE /api/campaigns/:campaignId/documents/:assetId', outcome: 'documents' },
  { match: 'POST /api/assets/documents', outcome: 'documents' },
  { match: 'GET /api/assets/documents/:id', outcome: 'documents' },
  { match: 'PUT /api/assets/documents/:id/content', outcome: 'documents' },

  { match: 'GET /api/campaigns/:campaignId/creatures', outcome: 'creatures' },
  { match: 'POST /api/campaigns/:campaignId/creatures', outcome: 'creatures' },
  { match: 'GET /api/campaigns/:campaignId/creatures/seed/status', outcome: 'creatures' },
  { match: 'POST /api/campaigns/:campaignId/creatures/seed', outcome: 'creatures' },
  { match: 'GET /api/campaigns/:campaignId/creatures/favorites/list', outcome: 'creatures' },
  { match: 'GET /api/campaigns/:campaignId/creatures/:creatureId', outcome: 'creatures' },
  { match: 'PUT /api/campaigns/:campaignId/creatures/:creatureId', outcome: 'creatures' },
  { match: 'DELETE /api/campaigns/:campaignId/creatures/:creatureId', outcome: 'creatures' },
  { match: 'POST /api/campaigns/:campaignId/creatures/:creatureId/duplicate', outcome: 'creatures' },
  { match: 'POST /api/campaigns/:campaignId/creatures/:creatureId/favorite', outcome: 'creatures' },
  { match: 'GET /api/campaigns/:campaignId/token-templates', outcome: 'creatures' },
  { match: 'POST /api/campaigns/:campaignId/token-templates', outcome: 'creatures' },
  { match: 'POST /api/campaigns/:campaignId/token-templates/from-token', outcome: 'creatures' },
  { match: 'GET /api/campaigns/:campaignId/token-templates/:id', outcome: 'creatures' },
  { match: 'PUT /api/campaigns/:campaignId/token-templates/:id', outcome: 'creatures' },
  { match: 'DELETE /api/campaigns/:campaignId/token-templates/:id', outcome: 'creatures' },
  { match: 'POST /api/campaigns/:campaignId/token-templates/:id/copy-to/:targetCampaignId', outcome: 'creatures' },

  // ── Characters ──
  { match: 'GET /api/characters', outcome: 'characters' },
  { match: 'POST /api/characters', outcome: 'characters' },
  { match: 'GET /api/characters/templates/:gameSystem/:templateName', outcome: 'characters' },
  { match: 'GET /api/characters/:id', outcome: 'characters' },
  { match: 'PUT /api/characters/:id', outcome: 'characters' },
  { match: 'DELETE /api/characters/:id', outcome: 'characters' },
  { match: 'GET /api/characters/:id/validate', outcome: 'characters' },
  { match: 'POST /api/characters/:id/assign', outcome: 'characters' },
  { match: 'POST /api/characters/:id/copy', outcome: 'characters' },
  { match: 'GET /api/character-templates', outcome: 'characters' },
  { match: 'POST /api/character-templates', outcome: 'characters' },
  { match: 'GET /api/character-templates/:id', outcome: 'characters' },
  { match: 'PUT /api/character-templates/:id', outcome: 'characters' },
  { match: 'DELETE /api/character-templates/:id', outcome: 'characters' },
  // The game systems a sheet can be on, and an installed one's definition,
  // which reading or making a character on it needs.
  { match: 'GET /api/game-systems', outcome: 'characters' },
  { match: 'GET /api/game-systems/:id/definition', outcome: 'characters' },

  // ── The asset library ──
  { match: 'GET /api/assets', outcome: 'assets' },
  { match: 'POST /api/assets/upload', outcome: 'assets' },
  { match: 'GET /api/assets/:id', outcome: 'assets' },
  { match: 'DELETE /api/assets/:id', outcome: 'assets' },
  { match: 'GET /api/assets/:id/download', outcome: 'assets' },
  { match: 'PUT /api/assets/:id/picture', outcome: 'assets' },
  { match: 'PATCH /api/assets/:id/scope', outcome: 'assets' },
  { match: 'GET /api/assets/maps/:id', outcome: 'assets' },
  { match: 'GET /api/assets/maps/:id/thumbnail', outcome: 'assets' },
  { match: 'GET /api/assets/tokens/:id', outcome: 'assets' },
  { match: 'GET /api/assets/tokens/:id/thumbnail', outcome: 'assets' },
  { match: 'GET /api/assets/audio/:id', outcome: 'assets' },
  { match: 'GET /api/assets/avatars/:userId', outcome: 'assets' },
];

/** Whether a rule names more than one route: only an exclusion may. */
export function namesManyRoutes(rule: RouteRule): boolean {
  return !rule.match.includes(' ') || rule.match.endsWith('/**');
}

function ruleMatches(rule: RouteRule, method: string, path: string): boolean {
  let pattern = rule.match;
  const space = pattern.indexOf(' ');
  if (space !== -1) {
    if (pattern.slice(0, space) !== method) return false;
    pattern = pattern.slice(space + 1);
  }
  // A rule a key may use names its route alone (namesManyRoutes); a broader
  // one placing a route would let a new route in unseen.
  if (rule.outcome !== EXCLUDED && namesManyRoutes(rule)) return false;
  if (pattern.endsWith('/**')) {
    const base = pattern.slice(0, -3);
    return path === base || path.startsWith(`${base}/`);
  }
  return path === pattern;
}

/** HEAD is answered by the GET route; it reads like GET. */
function asRuleMethod(method: string): string {
  const upper = method.toUpperCase();
  return upper === 'HEAD' ? 'GET' : upper;
}

/** The rule that places a route, or undefined when none does (and it is refused). */
export function ruleFor(method: string, path: string): RouteRule | undefined {
  const asMethod = asRuleMethod(method);
  return ROUTE_RULES.find((r) => ruleMatches(r, asMethod, path));
}

export type RouteAccess =
  | { kind: 'excluded' }
  | { kind: 'permission'; permission: PermissionId; level: Level };

/**
 * The permission and level a route needs from a key, or excluded. `method` is
 * upper case, `path` the route's full path as written in the code. A route no
 * rule matches is excluded.
 */
export function routeAccess(method: string, path: string): RouteAccess {
  const asMethod = asRuleMethod(method);
  const rule = ruleFor(asMethod, path);
  if (!rule || rule.outcome === EXCLUDED) return { kind: 'excluded' };
  const level: Level = asMethod === 'GET' || rule.readOnly ? LEVEL_READ : LEVEL_WRITE;
  return { kind: 'permission', permission: rule.outcome, level };
}

/** A key's permissions as stored: `{ permission or "*": "read" | "write" }`. */
export type KeyPermissions = Record<string, string>;

/** Whether ALL_PERMISSIONS reaches `permission`: only one marked `inEverything`, never an unknown id. */
export function floorReaches(permission: string): boolean {
  if (!isPermissionId(permission)) return false;
  const spec: PermissionSpec = PERMISSIONS[permission];
  return spec.inEverything === true && spec.adminOnly !== true;
}

/** The level a key holds for `permission`, counting ALL_PERMISSIONS as a floor where it reaches. */
export function grantedLevel(permissions: KeyPermissions | null | undefined, permission: string): Level {
  const perms = permissions ?? {};
  const explicit = Object.hasOwn(perms, permission) ? perms[permission] : undefined;
  const floor = Object.hasOwn(perms, ALL_PERMISSIONS) && floorReaches(permission) ? perms[ALL_PERMISSIONS] : undefined;
  const a: Level = isLevel(explicit) ? explicit : LEVEL_NONE;
  const b: Level = isLevel(floor) ? floor : LEVEL_NONE;
  return RANK[a] >= RANK[b] ? a : b;
}

export function hasLevel(permissions: KeyPermissions | null | undefined, permission: string, needed: Level): boolean {
  return RANK[grantedLevel(permissions, permission)] >= RANK[needed];
}

/**
 * The levels worth offering `isAdmin`'s owner per permission, from the routes
 * the app serves: Read and Write only where a route under it needs Write, and
 * the administration permissions to administrators only. A permission no
 * served route falls under is not offered.
 */
export function availableLevels(
  routes: ReadonlyArray<{ method: string; path: string }>,
  isAdmin: boolean
): Partial<Record<PermissionId, Level[]>> {
  const reach: Partial<Record<PermissionId, Level>> = {};
  for (const route of routes) {
    const access = routeAccess(route.method, route.path);
    if (access.kind !== 'permission') continue;
    const spec: PermissionSpec = PERMISSIONS[access.permission];
    if (spec.adminOnly && !isAdmin) continue;
    const current = reach[access.permission] ?? LEVEL_NONE;
    if (RANK[access.level] > RANK[current]) reach[access.permission] = access.level;
  }
  const out: Partial<Record<PermissionId, Level[]>> = {};
  for (const id of PERMISSION_IDS) {
    const top = reach[id];
    if (top) out[id] = LEVELS.slice(0, RANK[top] + 1);
  }
  return out;
}

/**
 * Check a `{ permission: level }` map from a client, dropping No access.
 * Throws an Error naming the first bad entry: a level the owner is not offered
 * is refused, never quietly lowered.
 */
export function normalizePermissions(
  raw: unknown,
  levels: Partial<Record<PermissionId, Level[]>>
): KeyPermissions {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('permissions must be an object of permission to level');
  }
  const out: KeyPermissions = {};
  for (const [perm, level] of Object.entries(raw)) {
    if (perm === ALL_PERMISSIONS) {
      if (!isLevel(level)) throw new Error(`Level ${JSON.stringify(level)} is not available for all permissions`);
      if (level !== LEVEL_NONE) out[perm] = level;
      continue;
    }
    if (!isPermissionId(perm)) throw new Error(`Unknown permission: ${perm}`);
    const offered = levels[perm];
    if (!offered) throw new Error(`Your account cannot use ${perm}`);
    if (!isLevel(level) || !offered.includes(level)) {
      throw new Error(`Level ${JSON.stringify(level)} is not available for ${perm}`);
    }
    if (level !== LEVEL_NONE) out[perm] = level;
  }
  return out;
}
