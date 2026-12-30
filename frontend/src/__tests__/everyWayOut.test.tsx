/**
 * Every way out of a page asks whatever holds work on it.
 *
 * The questions were put on one link at a time, and a link nobody had
 * thought of lost what they guard: the notice that sends an administrator to
 * set up two-factor authentication, and Sign Out. The app itself is drawn
 * here, in its own router and with its own sign-in, and every link, button
 * and menu row on its pages is pressed with a guard up.
 */

import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import App from '@/App';
import AppRouter from '@/AppRouter';
import { queryClient } from '@/lib/queryClient';
import { api } from '@/services/api';
import { registerLeaveGuard } from '@/services/pageLeave';
import { aMomentLater, historySettles, reloadAsks } from '@/test/leavingAPage';
import { onSheetEntry } from '@/components/campaign/compact/sheetHistory';

const server = vi.hoisted(() => {
  const root = {
    id: 'me', email: 'root@example.test', displayName: 'Root', platformRole: 'ADMIN', mfaEnabled: false, isApproved: true, avatarUrl: null,
    apiKeysAllowed: false, createdAt: '2026-01-01T00:00:00.000Z', lastLoginAt: null, adminMfaDeadline: '2027-01-01T00:00:00.000Z' as string | null,
  };
  // `endsAfter` is the request the sign-in ends with, once it is answered;
  // `refused` is one the server answers with this status and code; `held` is
  // one it answers only once `answer` is called.
  const state = { user: root, signedIn: true, endsAfter: '', refused: { request: '', status: 0, code: '' }, held: '', answer: () => undefined as void };
  const kim = { ...root, id: 'u-2', email: 'kim@example.test', displayName: 'Kim', platformRole: 'USER', adminMfaDeadline: null };
  const campaign = {
    id: 'c-1', name: 'The Long Road', description: null, status: 'ACTIVE', ownerId: 'me', gmId: 'me', gameSystem: null, currentSession: null,
    memberships: [{ userId: 'me', role: 'DM', user: root }], lastSessionAt: null, createdAt: '2026-01-01T00:00:00.000Z',
  };
  const character = { id: 'ch-1', name: 'Maren', userId: 'me', campaignId: null, gameSystem: null, imageUrl: null, updatedAt: '2026-01-01T00:00:00.000Z', createdAt: '2026-01-01T00:00:00.000Z' };
  const none = { page: 1, limit: 50, total: 0, totalPages: 1 };
  const when = '2026-01-01T00:00:00.000Z';
  const settings = {
    id: 's-1', instanceName: 'The Table', allowRegistration: false, requireAdminApproval: false, apiKeysEnabled: true, themeId: 'cozy', customThemeColors: null,
    fontId: 'default', customLogoUrl: null, customFaviconUrl: null, customMascotUrl: null,
  };
  const provider = {
    passwordSignIn: true, openidEnabled: false, issuerUrl: '', tokenIssuer: '', authorizationEndpoint: '', tokenEndpoint: '', userinfoEndpoint: '', jwksUri: '',
    clientId: '', groupsClaim: '', adminGroup: '', userGroup: '', permissionsClaim: '', matchBy: 'none', autoRegister: false, autoLaunch: false,
  };
  const activity = {
    recentUsers: [kim], onlineUsers: [{ ...kim, sessionExpiry: null }],
    recentSessions: [{ id: 'gs-1', sessionNumber: 3, startedAt: when, endedAt: null, campaign: { id: 'c-1', name: campaign.name } }],
    recentLogs: [{ id: 'l-1', level: 'INFO', message: 'A user was approved', userId: 'me', actor: root, context: { target: 'u-2' }, createdAt: when }],
  };
  const system = {
    id: 'harbour-d6', builtIn: false, enabled: true, name: 'Harbour Dice', version: '1.0.0', authors: ['Sam'], licenceName: 'CC0', description: 'Six-sided dice.',
    checksum: 'c0', importedBy: null, importedAt: when, updatedAt: when, counts: { campaigns: 0, characters: 0, characterTemplates: 0, creatures: 0 }, previousVersion: null,
  };
  const answers = (): Record<string, unknown> => ({
    'get /api/auth/me': { user: state.user },
    'post /api/auth/logout': { message: 'ok' },
    'get /api/setup/status': { needsSetup: false },
    'get /api/auth/registration-status': { allowRegistration: false },
    'get /api/auth/openid': { openid: null },
    'get /api/config': {},
    'get /api/game-systems': { systems: [] },
    'get /api/campaigns': { campaigns: [campaign] },
    'get /api/campaigns/left': { campaigns: [] },
    'get /api/characters': { characters: [character] },
    'get /api/invitations': [],
    'get /api/assets': { assets: [], pagination: none },
    'get /api/character-templates': { templates: [], pagination: none },
    'get /api/users': { users: [state.user, kim] },
    'get /api/api-keys': { apiKeys: [] },
    'get /api/api-keys/permissions': { permissions: [] },
    'post /api/api-keys': { key: 'SHOWN-ONCE', apiKey: { id: 'k-1', userId: 'me', name: 'Importer', prefix: 'cozy_abc1234', permissions: {}, createdAt: when, lastUsedAt: null, expiresAt: null, expired: false } },
    'post /api/admin/users': { user: { ...kim, id: 'u-9', email: 'new@example.test', displayName: 'New' }, emailSent: false, temporaryPassword: 'SHOWN-ONCE' },
    'get /api/admin/stats': { assetBreakdown: [{ type: 'MAP', count: 1, sizeBytes: 1024 }], totalStorageBytes: 0 },
    'get /api/admin/health': { status: 'healthy', services: { api: 'ok', database: 'ok', websocket: 'ok' }, connections: 1 },
    'get /api/admin/config': { smtp: { configured: true, host: 'mail.example.test', port: 587, user: null, secure: false }, uploadLimits: { map: 1024 }, sessionTimeoutMs: 1000, rememberMeTimeoutMs: 1000 },
    'get /api/admin/settings': { settings },
    'get /api/admin/sign-in': { settings: provider, clientSecretSet: false, openidReady: false, passwordSignIn: true, canTurnOffPasswordSignIn: false, redirectUri: 'https://table.example.test/callback', pinned: [] },
    'get /api/admin/backups': { backups: [{ filename: 'backup-1.zip', sizeBytes: 1024, createdAt: when }] },
    'get /api/admin/activity': activity,
    'get /api/admin/game-systems': { systems: [system] },
    'post /api/users/u-2/reset-password': { temporaryPassword: 'SHOWN-ONCE' },
    'post /api/auth/mfa/backup-codes': { message: 'ok', backupCodes: ['SHOWN-ONCE'] },
    'post /api/auth/mfa/setup': { qrCodeUrl: 'data:image/png;base64,AA', secret: 'TYPEDKEY' },
    'post /api/auth/mfa/verify': { message: 'ok', backupCodes: ['SHOWN-ONCE'] },
  });
  return { root, state, answers, asked: [] as string[] };
});

vi.mock('axios', async (importOriginal) => {
  const original = await importOriginal<typeof import('axios')>();
  original.default.defaults.adapter = async (config) => {
    const request = `${config.method} ${config.url}`;
    server.asked.push(request);
    if (request === 'post /api/auth/logout') server.state.signedIn = false;
    const data = server.answers()[request];
    const { refused } = server.state;
    const status = request === refused.request ? refused.status
      : !server.state.signedIn && request !== 'post /api/auth/logout' && !request.startsWith('get /api/auth/openid') ? 401 : data === undefined ? 404 : 200;
    if (request === server.state.held) await new Promise<void>((resolve) => { server.state.answer = resolve; });
    if (request === server.state.endsAfter) server.state.signedIn = false;
    const why = request === refused.request ? { error: 'Refused', message: 'Refused by the server', code: refused.code }
      : status === 401 ? { error: 'Unauthorized', message: 'You must be logged in to access this resource' } : { error: 'Not Found', message: 'Not here' };
    const response = { data: status === 200 ? data : why, status, statusText: '', headers: {}, config };
    if (status !== 200) throw new original.AxiosError('refused', 'ERR', config, undefined, response);
    return response;
  };
  return original;
});
// Both would open a real socket.
vi.mock('@/services/liveConnectionCheck', () => ({ checkLiveConnection: () => () => undefined }));
/** Where the page was sent with a full load, as a refused request sends it. */
const loaded = vi.hoisted(() => [] as string[]);
/** What stood in the way of each as it went: the browser's own question, and a history entry about to come off. */
const inTheWay = vi.hoisted(() => [] as string[]);
vi.mock('@/services/pageLoad', async (original) => ({
  ...await original<typeof import('@/services/pageLoad')>(),
  loadPage: (url: string) => {
    loaded.push(url);
    if (reloadAsks()) inTheWay.push('the question');
    if (onSheetEntry()) inTheWay.push('the entry');
  },
}));

/** Draw the app at `path`, one Back away from another page, once its page is up. */
async function open(path: string, landmark: string) {
  window.history.pushState({}, '', '/before');
  window.history.pushState({}, '', path);
  render(<AppRouter><App /></AppRouter>);
  await screen.findByRole('heading', { name: landmark }, { timeout: 5000 });
}
const signedOut = () => server.asked.includes('post /api/auth/logout');
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

// Loaded here first, so that no test waits on an import.
beforeAll(async () => {
  await Promise.all([
    import('@/pages/DashboardPage'), import('@/pages/ProfilePage'), import('@/pages/AdminPage'), import('@/pages/CharactersPage'),
    import('@/pages/DocumentsPage'), import('@/pages/AssetLibraryPage'), import('@/pages/CharacterTemplatesPage'), import('@/pages/MFASetupPage'),
    import('@/pages/auth/LoginPage'),
  ]);
}, 60_000);

beforeEach(() => {
  server.state.user = server.root;
  server.state.signedIn = true;
  server.state.endsAfter = '';
  server.state.refused = { request: '', status: 0, code: '' };
  server.state.held = '';
  inTheWay.length = 0;
  server.asked.length = 0;
  loaded.length = 0;
});
afterEach(async () => {
  cleanup();
  queryClient.clear();
  await act(historySettles);
});

/**
 * The profile has a button for every theme and font, and each press draws the
 * whole page again, so its walk is made in parts, a test each. A control in
 * neither picker is in the last part, so a new one is always in some walk.
 */
type ProfilePart = 'the first themes' | 'the other themes' | 'the fonts' | 'everything else';
const profilePart = (element: Element): ProfilePart => {
  const section = element.closest('section');
  const heading = section?.querySelector('h2, h3')?.textContent;
  if (heading === 'Font Family') return 'the fonts';
  if (heading !== 'Color Theme') return 'everything else';
  return [...section!.querySelectorAll('button')].findIndex((button) => button === element) < 8 ? 'the first themes' : 'the other themes';
};
/** Ways out each part has to have asked about. A picker's buttons lead nowhere. */
const PROFILE: Record<ProfilePart, string[]> = {
  'everything else': ['Sign Out', 'Set it up now', 'Back to dashboard', 'Enable'],
  'the first themes': [],
  'the other themes': [],
  'the fonts': [],
};

/**
 * The Admin Panel's tabs, each with something it shows only once the server
 * has answered: a walk that did not wait for it pressed the tabs and nothing
 * in them. The first is walked with what is round the tabs.
 */
const ADMIN_TABS: Record<string, string> = {
  Dashboard: 'Asset Breakdown',
  Users: 'kim@example.test',
  Assets: 'No assets found.',
  Settings: 'Upload Size Limits',
  Appearance: 'Font Family',
  Backups: 'backup-1.zip',
  Activity: 'A user was approved',
  'Game Systems': 'Harbour Dice',
};

const everything = 'everything';
const PAGES = [
  { path: '/dashboard', landmark: 'Your Campaigns', out: ['Log out of CozyVTT', 'Set it up now', 'Maren'] },
  { path: '/characters', landmark: 'My Characters', out: ['Set it up now', 'Log out of CozyVTT'] },
  { path: '/documents', landmark: 'Documents', out: ['Set it up now'] },
  { path: '/assets', landmark: 'Asset Library', out: ['Set it up now'] },
  { path: '/character-templates', landmark: 'Character Templates', out: ['Set it up now'] },
].map((page) => ({ ...page, part: everything }));
const WALKS = [
  ...PAGES,
  ...Object.keys(ADMIN_TABS).map((part) => ({ path: '/admin', landmark: 'Admin Panel', part, out: part === 'Dashboard' ? ['Set it up now', 'Back to Dashboard'] : [] })),
  ...Object.entries(PROFILE).map(([part, out]) => ({ path: '/profile', landmark: 'Profile & Settings', part, out })),
];

describe.each(WALKS)('with work held on $path, pressing $part', ({ path, landmark, part, out }) => {
  it('leaves by no link, button or menu row without asking', async () => {
    await open(path, landmark);
    if (path === '/profile') await screen.findByRole('heading', { name: 'Font Family' });
    if (path === '/admin') {
      fireEvent.click(screen.getByRole('tab', { name: part }));
      await screen.findAllByText(ADMIN_TABS[part]);
    }
    /** Whether a control is one this walk presses. The theme and font pickers are the profile's, walked there. */
    const inPart = (element: Element): boolean => {
      if (path === '/profile') return profilePart(element) === part;
      if (path !== '/admin') return true;
      if (element.closest('[role="tablist"]') || (part === 'Appearance' && profilePart(element) !== 'everything else')) return false;
      return part === 'Dashboard' || element.closest('[role="tabpanel"], [role="dialog"]') !== null;
    };
    let questions = 0;
    const release = registerLeaveGuard(async () => { questions += 1; return false; });
    const pressed = new Set<string>();
    const asked: string[] = [];
    /** What a person can press now and has not pressed: what one press opens is pressed too. The tick on a chosen theme is no part of its name. */
    const next = () => [...document.querySelectorAll<HTMLElement>('a[href], button:not(:disabled), [role="menuitem"], [role="tab"]')]
      .filter(inPart)
      .map((element) => ({ element, name: `${element.tagName} ${element.getAttribute('aria-label') ?? element.textContent}`.replace(/✓$/, '') }))
      .find(({ element, name }) => !pressed.has(name) && element.getAttribute('target') !== '_blank' && !element.getAttribute('href')?.startsWith('#'));
    for (let way = next(); way; way = next()) {
      const { element, name } = way;
      pressed.add(name);
      const before = questions;
      await act(async () => { fireEvent.click(element); });
      if (questions > before) asked.push(name.replace(/^\w+ /, ''));
      expect(window.location.pathname, name).toBe(path);
      expect(signedOut(), name).toBe(false);
    }
    release();
    // The page is still there, so the walk did not end early, and it had something to press.
    expect(screen.getByRole('heading', { name: landmark, hidden: true })).toBeInTheDocument();
    expect(pressed.size, [...pressed].join(', ')).toBeGreaterThan(path === '/admin' ? 0 : 5);
    for (const name of out) expect(asked.some((way) => way.includes(name)), `${name} in ${asked.join(', ')}`).toBe(true);
  });
});

describe('a secret shown once, and the ways out that used to lose it', () => {
  const question = (what: string) => screen.queryByRole('dialog', { name: `Leave without ${what}?` });
  const answer = async (what: string, name: string) => {
    await act(async () => { fireEvent.click(within(question(what)!).getByRole('button', { name })); });
  };

  it('asks before the notice for administrators takes a temporary password away', async () => {
    await open('/admin', 'Admin Panel');
    fireEvent.click(screen.getByRole('tab', { name: 'Users' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Pwd, reset password: Kim' }));
    press('Generate Temporary Password');
    await screen.findByText('SHOWN-ONCE');

    fireEvent.click(screen.getByRole('link', { name: 'Set it up now' }));
    await waitFor(() => expect(question('the temporary password')).not.toBeNull());
    await answer('the temporary password', 'Stay');
    expect(screen.getByText('SHOWN-ONCE')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/admin');
    await waitFor(() => expect(question('the temporary password')).toBeNull());

    fireEvent.click(screen.getByRole('link', { name: 'Set it up now' }));
    await waitFor(() => expect(question('the temporary password')).not.toBeNull());
    await answer('the temporary password', 'Leave');
    await waitFor(() => expect(window.location.pathname).toBe('/auth/mfa-setup'));
    // The page's own entry was replaced: one Back is the page before.
    expect(screen.queryByText('SHOWN-ONCE')).toBeNull();
  });

  it('asks before Sign Out takes new backup codes away, and signs out on Leave', async () => {
    server.state.user = { ...server.root, mfaEnabled: true, adminMfaDeadline: null };
    await open('/profile', 'Profile & Settings');
    press('Backup Codes');
    fireEvent.change(screen.getByPlaceholderText('Enter your password'), { target: { value: 'MyPassword123!' } });
    press('Regenerate');
    await screen.findByText('SHOWN-ONCE');

    press('Sign Out');
    await waitFor(() => expect(question('your backup codes')).not.toBeNull());
    await answer('your backup codes', 'Stay');
    expect(screen.getByText('SHOWN-ONCE')).toBeInTheDocument();
    expect(signedOut()).toBe(false);
    await waitFor(() => expect(question('your backup codes')).toBeNull());

    press('Sign Out');
    await waitFor(() => expect(question('your backup codes')).not.toBeNull());
    await answer('your backup codes', 'Leave');
    await waitFor(() => expect(window.location.pathname).toBe('/auth/login'));
    await act(historySettles);
    expect(signedOut()).toBe(true);
    // Asked once, and the sign-in page was given no page to come back to.
    expect(question('your backup codes')).toBeNull();
    expect(window.location.search).toBe('');
  });

  it('signs out at once with nothing to lose', async () => {
    await open('/dashboard', 'Your Campaigns');
    press('Log out of CozyVTT');
    await waitFor(() => expect(window.location.pathname).toBe('/auth/login'));
    expect(signedOut()).toBe(true);
  });
});

/** The one-time secrets, each with the page it is made on, what asks for it, and the request that makes it. */
const typePassword = (box: HTMLElement) => fireEvent.change(box, { target: { value: 'MyPassword123!' } });
const SECRETS = {
  'an API key': {
    path: '/profile', landmark: 'Profile & Settings', request: 'post /api/api-keys',
    ask: async () => {
      const add = await screen.findByRole('button', { name: 'New key' });
      await waitFor(() => expect(add).toBeEnabled());
      fireEvent.click(add);
      const dialog = await screen.findByRole('dialog');
      fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Importer' } });
      typePassword(within(dialog).getByLabelText('Current password'));
      fireEvent.click(within(dialog).getByRole('button', { name: 'Create key' }));
    },
  },
  'backup codes': {
    path: '/profile', landmark: 'Profile & Settings', request: 'post /api/auth/mfa/backup-codes',
    ask: async () => {
      press('Backup Codes');
      typePassword(screen.getByPlaceholderText('Enter your password'));
      press('Regenerate');
    },
  },
  'the codes of a new set-up': {
    path: '/auth/mfa-setup', landmark: 'Set Up Two-Factor Authentication', request: 'post /api/auth/mfa/verify',
    ask: async () => {
      typePassword(screen.getByLabelText('Current password'));
      press('Continue');
      fireEvent.change(await screen.findByLabelText('Verification Code'), { target: { value: '123456' } });
      press(/Verify/);
    },
  },
  'a temporary password': {
    path: '/admin', landmark: 'Admin Panel', request: 'post /api/users/u-2/reset-password',
    ask: async () => {
      fireEvent.click(screen.getByRole('tab', { name: 'Users' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Pwd, reset password: Kim' }));
      press('Generate Temporary Password');
    },
  },
  "a new user's password": {
    path: '/admin', landmark: 'Admin Panel', request: 'post /api/admin/users',
    ask: async () => {
      fireEvent.click(screen.getByRole('tab', { name: 'Users' }));
      await screen.findByText('kim@example.test');
      press('Create User');
      const dialog = await screen.findByRole('dialog', { name: 'Create User' });
      fireEvent.change(within(dialog).getByLabelText(/Email/), { target: { value: 'new@example.test' } });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Create User' }));
    },
  },
};
type Secret = keyof typeof SECRETS;

describe('a secret shown once, with the sign-in over', () => {
  /** What the page does with any request once the sign-in is over: it goes to sign in. */
  const refusedRequest = () => act(async () => { await api.listCampaigns().catch(() => undefined); });

  // The account is read again as the codes come, and that was refused.
  it('keeps the codes of a new set-up until they are put away', async () => {
    server.state.endsAfter = 'post /api/auth/mfa/verify';
    await open('/auth/mfa-setup', 'Set Up Two-Factor Authentication');
    fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'MyPassword123!' } });
    press('Continue');
    fireEvent.change(await screen.findByLabelText('Verification Code'), { target: { value: '123456' } });
    press(/Verify/);
    await screen.findByText('SHOWN-ONCE');

    await refusedRequest();
    expect(screen.getByText('SHOWN-ONCE')).toBeInTheDocument();
    // Once as the app opened, and once as the codes came.
    expect(server.asked.filter((request) => request === 'get /api/auth/me')).toHaveLength(2);
    expect(window.location.pathname).toBe('/auth/mfa-setup');
    expect(loaded).toEqual([]);

    fireEvent.click(screen.getByRole('checkbox'));
    await act(historySettles);
    aMomentLater(() => press(/^Done/));
    await waitFor(() => expect(window.location.pathname).toBe('/profile'));
    await refusedRequest();
    expect(loaded).toContain('/auth/login?next=%2Fprofile');
  });

  it('keeps new backup codes until Done', async () => {
    server.state.user = { ...server.root, mfaEnabled: true, adminMfaDeadline: null };
    server.state.endsAfter = 'post /api/auth/mfa/backup-codes';
    await open('/profile', 'Profile & Settings');
    press('Backup Codes');
    fireEvent.change(screen.getByPlaceholderText('Enter your password'), { target: { value: 'MyPassword123!' } });
    press('Regenerate');
    await screen.findByText('SHOWN-ONCE');

    await refusedRequest();
    expect(screen.getByText('SHOWN-ONCE')).toBeInTheDocument();
    expect(loaded).toEqual([]);

    aMomentLater(() => press('Done'));
    await refusedRequest();
    expect(loaded).toEqual(['/auth/login?next=%2Fprofile']);
  });

  it('keeps a new API key until Done', async () => {
    server.state.user = { ...server.root, apiKeysAllowed: true };
    server.state.endsAfter = 'post /api/api-keys';
    await open('/profile', 'Profile & Settings');
    await SECRETS['an API key'].ask();
    await screen.findByDisplayValue('SHOWN-ONCE');

    await refusedRequest();
    expect(screen.getByDisplayValue('SHOWN-ONCE')).toBeInTheDocument();
    expect(loaded).toEqual([]);

    aMomentLater(() => press('Done'));
    await waitFor(() => expect(screen.queryByDisplayValue('SHOWN-ONCE')).toBeNull());
    await refusedRequest();
    expect(loaded).toEqual(['/auth/login?next=%2Fprofile']);
  });

  it('keeps a temporary password', async () => {
    server.state.endsAfter = 'post /api/users/u-2/reset-password';
    await open('/admin', 'Admin Panel');
    fireEvent.click(screen.getByRole('tab', { name: 'Users' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Pwd, reset password: Kim' }));
    press('Generate Temporary Password');
    await screen.findByText('SHOWN-ONCE');

    await refusedRequest();
    expect(screen.getByText('SHOWN-ONCE')).toBeInTheDocument();
    expect(loaded).toEqual([]);
  });
});

describe('a page that stays with the sign-in over', () => {
  const REFUSED = /You must be logged in to access this resource/;
  const signIn = () => screen.getAllByRole('button', { name: 'Sign in' })[0];
  const BACK_TO_PROFILE = '/auth/login?next=%2Fprofile';
  const FORMS: [string, string, string, () => Promise<void>, boolean, string][] = [
    ['a new API key', '/profile', 'Profile & Settings', SECRETS['an API key'].ask, false, BACK_TO_PROFILE],
    ['new backup codes', '/profile', 'Profile & Settings', SECRETS['backup codes'].ask, true, BACK_TO_PROFILE],
    // Open to anyone, so the sign-in has no page to come back to.
    ["a set-up's password", '/auth/mfa-setup', 'Set Up Two-Factor Authentication', async () => {
      typePassword(screen.getByLabelText('Current password'));
      press('Continue');
    }, false, '/auth/login'],
  ];

  it.each(FORMS)('offers the way to sign in beside the refusal of %s', async (_what, path, landmark, ask, mfaEnabled, to) => {
    server.state.user = { ...server.root, apiKeysAllowed: true, mfaEnabled };
    await open(path, landmark);
    if (path === '/profile') await waitFor(() => expect(screen.getByRole('button', { name: 'New key' })).toBeEnabled());
    server.state.signedIn = false;
    await ask();
    const refusal = await screen.findByText(REFUSED);
    expect(loaded).toEqual([]);

    fireEvent.click(within(refusal).getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(loaded).toEqual([to]));
    expect(inTheWay).toEqual([]);
  });

  it('offers no way to sign in for a wrong password, and takes it away once signed in again', async () => {
    server.state.user = { ...server.root, mfaEnabled: true };
    server.state.refused = { request: 'post /api/auth/mfa/backup-codes', status: 401, code: '' };
    await open('/profile', 'Profile & Settings');
    await SECRETS['backup codes'].ask();
    await screen.findByText(/Refused by the server/);
    expect(screen.queryByRole('button', { name: 'Sign in' })).toBeNull();

    server.state.refused.request = '';
    server.state.signedIn = false;
    press('Regenerate');
    await screen.findByText(REFUSED);
    expect(signIn()).toBeInTheDocument();

    // Signed in again in another tab.
    server.state.signedIn = true;
    await act(async () => { await api.listCampaigns(); });
    expect(screen.queryByRole('button', { name: 'Sign in' })).toBeNull();
  });

  it('says so over a temporary password, in the words of the server, and asks before the way to sign in', async () => {
    server.state.endsAfter = 'post /api/users/u-2/reset-password';
    await open('/admin', 'Admin Panel');
    await SECRETS['a temporary password'].ask();
    await screen.findByText('SHOWN-ONCE');
    expect(screen.queryByText(/You've been signed out/)).toBeNull();

    // The switch that said nothing.
    fireEvent.click(screen.getByRole('button', { name: 'API Keys, Kim' }));
    expect(await screen.findByText(REFUSED)).toBeInTheDocument();
    expect(screen.getByText(/You've been signed out/)).toContainElement(signIn());

    const question = () => screen.queryByRole('dialog', { name: 'Leave without the temporary password?' });
    fireEvent.click(signIn());
    await waitFor(() => expect(question()).not.toBeNull());
    fireEvent.click(within(question()!).getByRole('button', { name: 'Stay' }));
    await waitFor(() => expect(question()).toBeNull());
    expect(loaded).toEqual([]);
    expect(screen.getByText('SHOWN-ONCE')).toBeInTheDocument();

    fireEvent.click(signIn());
    await waitFor(() => expect(question()).not.toBeNull());
    fireEvent.click(within(question()!).getByRole('button', { name: 'Leave' }));
    await waitFor(() => expect(loaded).toEqual(['/auth/login?next=%2Fadmin']));
    // Asked once: the browser has no question of its own.
    expect(inTheWay).toEqual([]);
  });
});

describe('a secret asked for', () => {
  /** Opens the page and asks for the secret, whose request waits for `answered`. */
  const askFor = async (secret: Secret, mfaEnabled = secret === 'backup codes') => {
    server.state.user = { ...server.root, apiKeysAllowed: true, mfaEnabled };
    const { path, landmark, request, ask } = SECRETS[secret];
    server.state.held = request;
    await open(path, landmark);
    await ask();
    await waitFor(() => expect(server.asked).toContain(request));
    await waitFor(() => expect(reloadAsks()).toBe(true));
  };
  const answered = () => act(async () => { server.state.answer(); });
  const refuse = (secret: Secret, status: number, code = '') => { server.state.refused = { request: SECRETS[secret].request, status, code }; };

  // The page went to sign in while it still said a secret was on its way, so
  // the browser asked whether to leave.
  it.each<[Secret, number, string, string]>([
    ['a temporary password', 401, '', '/auth/login?next=%2Fadmin'],
    ["a new user's password", 401, '', '/auth/login?next=%2Fadmin'],
    ['an API key', 403, 'MFA_ENROLMENT_REQUIRED', '/auth/mfa-setup'],
    ['backup codes', 403, 'PASSWORD_CHANGE_REQUIRED', '/auth/change-password'],
    ['the codes of a new set-up', 403, 'PASSWORD_CHANGE_REQUIRED', '/auth/change-password'],
  ])('%s, by a %i %s: the page goes where it sends it with nothing in the way', async (secret, status, code, to) => {
    refuse(secret, status, code);
    await askFor(secret);
    await answered();
    await waitFor(() => expect(loaded).toEqual([to]));
    expect(inTheWay).toEqual([]);
  });

  // These answer 401 for a wrong password or code, so the form says it.
  it.each<[Secret, number]>([
    ['an API key', 401], ['backup codes', 401], ['the codes of a new set-up', 401],
    ['an API key', 500], ['backup codes', 500], ['the codes of a new set-up', 500], ['a temporary password', 500], ["a new user's password", 500],
  ])('%s, by a %i: the form says so, and nothing asks any more', async (secret, status) => {
    refuse(secret, status);
    await askFor(secret);
    await answered();
    expect(await screen.findByText('Refused by the server')).toBeInTheDocument();
    await waitFor(() => expect(reloadAsks()).toBe(false));
    expect(loaded).toEqual([]);
  });

  it.each<Secret>(['an API key', 'a temporary password'])('%s on its way stays guarded while another request is refused, and once it has come', async (secret) => {
    await askFor(secret);
    refuse(secret, 200);
    server.state.signedIn = false;
    await act(async () => { await api.listCampaigns().catch(() => undefined); });
    expect(loaded).toEqual([]);

    await answered();
    await waitFor(() => expect(screen.queryByText('SHOWN-ONCE') ?? screen.queryByDisplayValue('SHOWN-ONCE')).toBeInTheDocument());
    await act(() => new Promise((resolve) => { setTimeout(resolve, 560); }));
    expect(loaded).toEqual([]);
    expect(reloadAsks()).toBe(true);

    aMomentLater(() => press(secret === 'an API key' ? 'Done' : 'Close, temporary password: Kim'));
    await waitFor(() => expect(reloadAsks()).toBe(false));
    await act(async () => { await api.listCampaigns().catch(() => undefined); });
    await waitFor(() => expect(loaded).toHaveLength(1));
  });
});
