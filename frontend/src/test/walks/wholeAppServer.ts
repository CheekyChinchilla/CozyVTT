/**
 * What answers the whole app in a test: a server that keeps what it holds, and
 * the live connection. Every list has two rows of one name, a third where a
 * list is read in parts, so a page drawn over it shows what the person meets
 * with rows alike.
 *
 * Nothing of the app is imported here, so that a test can hand `answer` to the
 * client the app is made with.
 */
import type { AxiosAdapter, InternalAxiosRequestConfig } from 'axios';

const WHEN = '2026-01-01T00:00:00.000Z';
type Row = { id: string } & Record<string, unknown>;

const ME = {
  id: 'me', email: 'root@example.test', displayName: 'Root', platformRole: 'ADMIN', mfaEnabled: true, isApproved: true, avatarUrl: null,
  apiKeysAllowed: true, createdAt: WHEN, lastLoginAt: null, adminMfaDeadline: null, mustChangePassword: false,
};
const kim = (id: string) => ({ ...ME, id, email: `${id}@example.test`, displayName: 'Kim', platformRole: 'USER', mfaEnabled: false });
/** The same row twice, by its two ids. */
const twice = (id: string, row: Record<string, unknown>): Row[] => [`${id}-1`, `${id}-2`].map((own) => ({ id: own, createdAt: WHEN, updatedAt: WHEN, ...row }));

const statBlock = { hp: { current: 7, max: 7, temp: 0 }, ac: 12, abilities: {}, traits: [], actions: [{ name: 'Bite', description: '1d6' }] };
const token = (id: string, name = 'Goblin'): Row => ({
  id, characterId: null, name, imageUrl: '', position: { x: 1, y: 1 }, size: { width: 1, height: 1 }, layer: 'token', visible: true, controlledBy: null,
  rotation: 0, conditions: [], metadata: {}, type: 'npc', disposition: 'hostile', hp: { current: 7, max: 7, temp: 0 }, showHpBar: true, notes: '', initiative: null,
  statBlock, obscured: false,
});
const map = (id: string): Row => ({
  id, campaignId: 'c-1', name: 'Cellar', imageUrl: '/api/assets/maps/as-1', baseLayerUrl: '/api/assets/maps/as-1', spiritLayerUrl: null, width: 20, height: 20, gridSize: 50,
  imageCellSize: null, imageOffsetX: 0, imageOffsetY: 0, gridType: 'square', distanceUnit: 'ft', distancePerCell: null, feetPerSquare: 5, diagonalRule: 'flat', drawnBackground: null,
  tokens: [token('t-1'), token('t-2')], annotations: [], wallSegments: [], lights: [], fogData: null, lightingEnabled: false, fogEnabled: true, globalIllumination: true,
  explorationEnabled: true, createdAt: WHEN, updatedAt: WHEN,
});

/** Everything the server holds, made afresh for each test. */
function held() {
  const members = [
    { id: 'm-0', userId: 'me', campaignId: 'c-1', role: 'GM', characterIds: ['ch-1', 'ch-2'], joinedAt: WHEN, user: ME },
    ...['u-1', 'u-2'].map((id) => ({ id: `m-${id}`, userId: id, campaignId: 'c-1', role: 'PLAYER', characterIds: [], joinedAt: WHEN, user: kim(id) })),
  ];
  const campaign = {
    name: 'The Long Road', description: 'A walk', status: 'ACTIVE', ownerId: 'me', gmId: 'me', gameSystem: null, currentMapId: 'map-1', vibeSettings: { periods: [] }, currentVibe: null,
    spiritLayerEnabled: false, spiritLayerStyle: 'ethereal', chatCooldownEnabled: false, chatCooldownSeconds: 0, playersMayDraw: true, lastPlayedAt: null, lastSessionAt: null,
    memberships: members, userRole: 'GM', currentSession: null, activeSession: null, characters: [],
  };
  const character = { name: 'Maren', userId: 'me', campaignId: 'c-1', gameSystem: null, imageUrl: null, tokenImageUrl: null, data: { sections: [] } };
  const asset = (type: string, name: string, mimeType: string) => ({
    type, scope: 'USER', uploadedById: 'me', campaignId: null, filename: `${name}.bin`, originalName: name, mimeType, fileSize: 1024, name, description: null, tags: [],
    uploadedBy: { id: 'me', displayName: 'Root' }, campaign: null, canChange: true,
  });
  const assets: Row[] = [
    ...twice('as', asset('MAP', 'Cellar', 'image/png')), ...twice('tk', asset('TOKEN', 'Goblin', 'image/png')), ...twice('doc', { ...asset('DOCUMENT', 'Handout', 'text/markdown'), filename: 'handout.md' }),
  ];
  return {
    campaigns: twice('c', campaign),
    characters: twice('ch', character),
    maps: [map('map-1'), map('map-2')],
    assets,
    shared: assets.filter(({ id }) => id.startsWith('doc')).map((document): Row => ({ ...document, linkedAt: WHEN, linkedBy: { id: 'me', displayName: 'Root' }, shared: true, canEdit: true })),
    creatures: [...twice('cr', {}), ...twice('cs', {})].map((row): Row => ({
      ...row, name: 'Goblin', gameSystem: null, source: 'HOMEBREW', challengeRating: '1/4', creatureType: 'humanoid', alignment: null, imageUrl: null, statBlock, size: { width: 1, height: 1 },
      disposition: 'hostile', displayMode: 'pog', createdById: 'me', campaignId: 'c-1',
    })),
    tokenTemplates: twice('tt', {
      name: 'Goblin', imageUrl: null, type: 'npc', disposition: 'hostile', displayMode: 'pog', size: { width: 1, height: 1 }, notes: null, hp: { current: 7, max: 7, temp: 0 }, showHpBar: true,
      statBlock, sightRadius: null, campaignId: 'c-1', createdById: 'me',
    }),
    templates: twice('ct', { name: 'Guard', description: 'A guard', gameSystem: null, tokenImageUrl: null, createdById: 'me', createdBy: { id: 'me', displayName: 'Root' }, data: { sections: [] } }),
    sessions: twice('s', { campaignId: 'c-1', startedAt: WHEN, endedAt: '2026-01-01T03:00:00.000Z', notes: 'We walked.' }).map((row, index): Row => ({ ...row, sessionNumber: 2 - index })),
    notes: twice('n', { title: 'Clues', content: 'The door' }),
    macros: twice('dm', { userId: 'me', campaignId: 'c-1', name: 'Bow', expression: '1d6', characterName: null, purpose: null }),
    messages: Array.from({ length: 6 }, (_, index): Row => ({
      id: `msg-${index}`, campaignId: 'c-1', userId: 'u-1', user: { id: 'u-1', displayName: 'Kim', avatarUrl: null }, type: 'PLAYER', content: 'Hello', metadata: null, createdAt: `2026-01-01T00:0${index}:00.000Z`,
    })),
    invited: twice('inv', { userId: 'u-3', expiresAt: null, user: { displayName: 'Kim' } }),
    invitations: twice('iv', { campaignId: 'c-9', userId: 'me', status: 'PENDING', expiresAt: null, campaign: { id: 'c-9', name: 'The Short Road', description: null, gameSystem: null, status: 'ACTIVE', owner: { displayName: 'Kim' }, gm: { displayName: 'Kim' } } }),
    left: twice('lc', { name: 'The Old Road', notes: twice('ln', { title: 'Clues' }), macros: [] }),
    users: [ME, kim('u-1'), kim('u-2')] as Row[],
    keys: twice('k', { userId: 'me', name: 'Importer', prefix: 'cozy_abc1234', permissions: {}, lastUsedAt: null, expiresAt: null, expired: false }),
    backups: ['backup-1.zip', 'backup-2.zip'].map((filename): Row => ({ id: filename, filename, sizeBytes: 1024, createdAt: WHEN })),
    systems: twice('harbour', {
      builtIn: false, enabled: true, name: 'Harbour Dice', version: '1.0.0', authors: ['Sam'], licenceName: 'CC0', description: 'Six-sided dice.', checksum: 'c0', importedBy: null, importedAt: WHEN,
      counts: { campaigns: 0, characters: 0, characterTemplates: 0, creatures: 0 }, previousVersion: null,
    }),
  };
}

const settings = {
  id: 's-1', instanceName: 'The Table', allowRegistration: false, requireAdminApproval: false, apiKeysEnabled: true, themeId: 'cozy', customThemeColors: null,
  fontId: 'default', customLogoUrl: null, customFaviconUrl: null, customMascotUrl: null,
};
const signIn = {
  settings: {
    passwordSignIn: true, openidEnabled: false, issuerUrl: '', tokenIssuer: '', authorizationEndpoint: '', tokenEndpoint: '', userinfoEndpoint: '', jwksUri: '',
    clientId: '', groupsClaim: '', adminGroup: '', userGroup: '', permissionsClaim: '', matchBy: 'none', autoRegister: false, autoLaunch: false,
  },
  clientSecretSet: false, openidReady: false, passwordSignIn: true, canTurnOffPasswordSignIn: false, redirectUri: 'https://table.example.test/callback', pinned: [],
};
/** The answers that no list is behind. */
const FIXED: Record<string, unknown> = {
  'get /api/setup/status': { needsSetup: false },
  'get /api/auth/registration-status': { allowRegistration: false },
  'get /api/auth/openid': { passwordSignIn: true, openid: null },
  'get /api/auth/me': { user: ME },
  'get /api/auth/ping': {},
  'get /api/config': { uploadLimits: { map: 1024 }, maxUploadBytes: 1024, smtp: { configured: true } },
  'get /api/api-keys/permissions': { permissions: [] },
  'get /api/admin/stats': { assetBreakdown: [{ type: 'MAP', count: 1, sizeBytes: 1024 }], totalStorageBytes: 0 },
  'get /api/admin/health': { status: 'healthy', services: { api: 'ok', database: 'ok', websocket: 'ok' }, connections: 1 },
  'get /api/admin/config': { smtp: { configured: true, host: 'mail.example.test', port: 587, user: null, secure: false }, uploadLimits: { map: 1024 }, sessionTimeoutMs: 1000, rememberMeTimeoutMs: 1000 },
  'get /api/admin/settings': { settings },
  'get /api/admin/sign-in': signIn,
  'get /api/admin/orphaned-files': { files: ['maps/a.png', 'maps/b.png'].map((path) => ({ path, size: 1024, modifiedAt: WHEN })), total: 2, totalBytes: 2048, recent: 0, minimumAgeMinutes: 60 },
};

type Held = ReturnType<typeof held>;
type ListName = keyof Held;
/** Where each list is read, and what its answer calls it. */
const LISTS: [url: RegExp, list: ListName, called: string][] = [
  [/^\/api\/campaigns$/, 'campaigns', 'campaigns'], [/^\/api\/campaigns\/left$/, 'left', 'campaigns'], [/^\/api\/characters$/, 'characters', 'characters'],
  [/^\/api\/assets$/, 'assets', 'assets'], [/^\/api\/character-templates$/, 'templates', 'templates'], [/^\/api\/users$/, 'users', 'users'],
  [/^\/api\/api-keys$/, 'keys', 'apiKeys'], [/^\/api\/admin\/backups$/, 'backups', 'backups'], [/^\/api\/admin\/game-systems$/, 'systems', 'systems'],
  [/^\/api\/game-systems$/, 'systems', 'systems'], [/^\/api\/campaigns\/c-\d\/maps$/, 'maps', 'maps'], [/^\/api\/campaigns\/c-\d\/documents$/, 'shared', 'documents'],
  [/^\/api\/campaigns\/c-\d\/creatures$/, 'creatures', 'creatures'], [/^\/api\/campaigns\/c-\d\/token-templates$/, 'tokenTemplates', 'templates'],
  [/^\/api\/campaigns\/c-\d\/sessions$/, 'sessions', 'sessions'], [/^\/api\/campaigns\/c-\d\/notes$/, 'notes', 'notes'], [/^\/api\/campaigns\/c-\d\/macros$/, 'macros', 'macros'],
  [/^\/api\/campaigns\/c-\d\/messages$/, 'messages', 'messages'], [/^\/api\/campaigns\/c-\d\/invitations$/, 'invited', 'invitations'],
];
/** Where one row of a list is read, changed and deleted, and what its answer calls it. */
const ROWS: [url: RegExp, list: ListName, called: string][] = [
  [/^\/api\/campaigns\/(c-\d)$/, 'campaigns', 'campaign'], [/^\/api\/characters\/([^/]+)$/, 'characters', 'character'], [/^\/api\/assets\/([^/]+)$/, 'assets', 'asset'],
  [/^\/api\/character-templates\/([^/]+)$/, 'templates', ''], [/^\/api\/users\/([^/]+)$/, 'users', 'user'], [/^\/api\/api-keys\/([^/]+)$/, 'keys', 'apiKey'],
  [/^\/api\/admin\/backups\/([^/]+)$/, 'backups', 'backup'], [/^\/api\/campaigns\/c-\d\/maps\/([^/]+)$/, 'maps', 'map'], [/^\/api\/campaigns\/c-\d\/documents\/([^/]+)$/, 'shared', 'document'],
  [/^\/api\/campaigns\/c-\d\/creatures\/([^/]+)$/, 'creatures', ''], [/^\/api\/campaigns\/c-\d\/token-templates\/([^/]+)$/, 'tokenTemplates', ''],
  [/^\/api\/campaigns\/c-\d\/sessions\/([^/]+)$/, 'sessions', 'session'], [/^\/api\/campaigns\/c-\d\/notes\/([^/]+)$/, 'notes', 'note'],
  [/^\/api\/campaigns\/c-\d\/macros\/([^/]+)$/, 'macros', 'macro'], [/^\/api\/campaigns\/c-\d\/invitations\/([^/]+)$/, 'invited', 'invitation'],
];

export const server = {
  held: held(),
  /** The creatures marked as favorites. */
  favorites: new Set<string>(),
  /** Whether a request is refused, by its method and address. */
  fails: (() => false) as (request: string) => boolean,
  /** Whether a refusal comes from the network, with no answer and no words of the server's. */
  isCut: false,
  asked: [] as string[],
  /** What each request that was answered, and each word on the live connection, held. */
  sent: [] as string[],
  /** Until when every read is answered, after a press asked again for what was refused. */
  mendedUntil: 0,
  /** How many rows a list is read by, where it comes in parts. */
  part: 2,
  reset(): void {
    this.restart();
    this.fails = () => false;
    this.part = 2;
    this.isCut = false;
  },
  /** Holds again what it held first, and refuses what it did. */
  restart(): void {
    this.held = held();
    this.favorites = new Set();
    this.asked = [];
    this.sent = [];
    this.mendedUntil = 0;
  },
  mends(): void { this.mendedUntil = Date.now() + 100; },
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

function answerTo(request: string, method: string, url: string, params: Record<string, unknown>, sent: Record<string, unknown>): unknown {
  if (request in FIXED) return FIXED[request];
  const { held: all } = server;
  if (request === 'get /api/invitations') return all.invitations;
  if (/^get .*\/characters$/.test(request) && url.includes('/campaigns/')) {
    return {
      roster: all.campaigns[0].memberships instanceof Array ? all.campaigns[0].memberships.map(({ userId, role, joinedAt, user }: { userId: string; role: string; joinedAt: string; user: { displayName: string } }) => ({
        userId, role, joinedAt, userName: user.displayName, userAvatar: null,
        characters: all.characters.filter((character) => character.userId === userId).map((character) => ({ ...character, hp: { current: 7, max: 7, temp: 0 } })),
      })) : [],
    };
  }
  const list = LISTS.find(([at]) => at.test(url));
  if (list && method === 'get') {
    let rows = all[list[1]];
    if (typeof params.type === 'string') rows = rows.filter((row) => row.type === params.type);
    if (typeof params.search === 'string' && params.search) rows = rows.filter((row) => String(row.name).toLowerCase().includes(String(params.search).toLowerCase()));
    const total = rows.length;
    if (list[1] === 'messages') {
      const until = typeof params.cursor === 'string' ? Number(params.cursor) : total;
      const from = Math.max(0, until - server.part);
      // The newest first.
      return { messages: rows.slice(from, until).reverse(), pagination: { limit: server.part, hasMore: from > 0, nextCursor: from > 0 ? String(from) : null } };
    }
    const inParts = list[1] === 'creatures' || (list[1] === 'assets' && params.usable === true);
    const limit = inParts ? server.part - (list[1] === 'assets' ? 1 : 0) : 50;
    const offset = typeof params.offset === 'number' ? params.offset : ((typeof params.page === 'number' ? params.page : 1) - 1) * limit;
    return { [list[2]]: rows.slice(offset, offset + limit), total, limit, offset, pagination: { page: Math.floor(offset / limit) + 1, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) } };
  }
  const row = ROWS.find(([at]) => at.test(url));
  if (row) {
    const [at, name, called] = row;
    const id = decodeURIComponent(at.exec(url)?.[1] ?? '');
    const found = all[name].find((one) => one.id === id);
    if (!found) return undefined;
    if (method === 'delete') {
      all[name].splice(all[name].indexOf(found), 1);
      return { message: 'ok' };
    }
    if (method !== 'get') Object.assign(found, sent);
    return called === '' ? found : { ...found, [called]: found };
  }
  if (list && method === 'post') {
    const id = `new-${all[list[1]].length}`;
    const made: Row = { ...(all[list[1]][0] ?? {}), ...sent, id, ...(list[1] === 'backups' ? { filename: `${id}.zip`, sizeBytes: 1024, createdAt: WHEN } : {}), ...(list[1] === 'sessions' ? { sessionNumber: all.sessions.length + 1 } : {}) };
    all[list[1]].push(made);
    return { ...made, [list[2].replace(/s$/, '')]: made };
  }
  const tokenAt = /\/maps\/([^/]+)\/tokens(?:\/([^/]+))?$/.exec(url);
  if (tokenAt) {
    const on = all.maps.find((one) => one.id === tokenAt[1]);
    const tokens = Array.isArray(on?.tokens) ? on.tokens as Row[] : [];
    if (method === 'post') {
      const made = { ...token(`t-${tokens.length + 1}`), ...sent };
      tokens.push(made);
      return { token: made };
    }
    const found = tokens.find((one) => one.id === tokenAt[2]);
    if (!found) return undefined;
    if (method === 'delete') tokens.splice(tokens.indexOf(found), 1);
    else Object.assign(found, sent);
    return { message: 'ok', token: found };
  }
  if (/\/(accept|decline)$/.test(url)) {
    const id = url.split('/')[3];
    all.invitations.splice(all.invitations.findIndex((one) => one.id === id), 1);
    return { message: 'ok' };
  }
  const notes = /\/sessions\/([^/]+)\/notes$/.exec(url);
  if (notes) {
    const session = all.sessions.find((one) => one.id === notes[1]);
    if (session) session.notes = sent.notes;
    return { session };
  }
  if (/\/dice-rolls$/.test(url)) return { rolls: [] };
  if (/\/creatures\/seed\/status$/.test(url)) return { seeded: true, count: 0, available: 0 };
  const favorite = /\/creatures\/([^/]+)\/favorite$/.exec(url)?.[1];
  if (favorite !== undefined) {
    const favorited = !server.favorites.delete(favorite);
    if (favorited) server.favorites.add(favorite);
    return { favorited };
  }
  if (/\/creatures\/favorites\/list$/.test(url)) return { favoriteIds: [...server.favorites], creatures: server.held.creatures.filter((one) => server.favorites.has(one.id)) };
  if (/\/invitable-users$/.test(url)) return { users: [kim('u-4'), kim('u-5')], hasMore: false };
  if (/\/deletion-files$/.test(url)) return { files: [], total: 0 };
  return undefined;
}

/** Answers the app's own client in place of the network. */
export const answer = (AxiosError: typeof import('axios').AxiosError): AxiosAdapter => async (config: InternalAxiosRequestConfig) => {
  const [method, url] = [config.method ?? 'get', config.url ?? ''];
  const request = `${method} ${url}`;
  server.asked.push(request);
  const body: unknown = typeof config.data === 'string' ? JSON.parse(config.data) : config.data;
  const refused = Date.now() > server.mendedUntil && server.fails(request);
  if (refused && server.isCut) throw new AxiosError('Network Error', 'ERR_NETWORK', config);
  const data = refused ? undefined : answerTo(request, method, url, isRecord(config.params) ? config.params : {}, isRecord(body) && !(body instanceof FormData) ? body : {});
  const status = refused ? 500 : data === undefined ? 404 : 200;
  // Copied, as what comes over a network is.
  const response = { data: status === 200 ? structuredClone(data) : { error: 'Refused', message: `Refused by the server: ${request}` }, status, statusText: '', headers: {}, config };
  if (status === 200) server.sent.push(body instanceof FormData ? JSON.stringify([...body.values()].filter((value) => typeof value === 'string')) : JSON.stringify(body ?? null));
  if (status !== 200) throw new AxiosError('refused', 'ERR', config, undefined, response);
  return response;
};

/** The live connection: joined at once, and what the server would send is sent with `tell`. */
const heard = new Map<string, Set<(sent: unknown) => void>>();
const hear = (event: string, callback: (sent: unknown) => void) => {
  heard.set(event, (heard.get(event) ?? new Set()).add(callback));
  return () => { heard.get(event)?.delete(callback); };
};
export const tell = (event: string, sent?: unknown): void => { heard.get(event)?.forEach((callback) => callback(sent)); };
/** What the page asks of the live connection, by the method's name, where a test needs another answer. */
export const live: Record<string, (...sent: unknown[]) => unknown> = {};
/** Functions are left out: what listens is no words. */
const said = (sent: unknown[]) => { server.sent.push(JSON.stringify(sent.filter((one) => typeof one !== 'function'))); };
const CHAT = { onChatMessage: 'chat.message', onChatSystem: 'chat.system', onInitiativeState: 'initiative.state', onDiceRolled: 'dice.rolled' };
export const socket: Record<string, unknown> = new Proxy({}, {
  get: (_, name) => {
    if (name === 'then' || typeof name === 'symbol') return undefined;
    if (name in live) return live[name];
    if (name === 'getSocket') return () => null;
    if (name === 'on') return hear;
    if (name === 'off') return (event: string, callback: (sent: unknown) => void) => { heard.get(event)?.delete(callback); };
    if (name === 'connect') return async () => { setTimeout(tell, 0, 'authenticated'); };
    if (name === 'rollDice') return async () => ({ ok: true });
    if (name === 'sendChatMessage') return async (...sent: unknown[]) => { said(sent); return { ok: true, id: 'sent' }; };
    const event = Object.entries(CHAT).find(([method]) => method === name)?.[1];
    if (event) return (callback: (sent: unknown) => void) => hear(event, callback);
    if (/^(?:is|has)/.test(name)) return () => name !== 'isConnectInProgress';
    return (...sent: unknown[]) => { said(sent); return () => undefined; };
  },
});
