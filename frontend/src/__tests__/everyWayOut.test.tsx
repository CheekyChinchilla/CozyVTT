/**
 * A secret shown once is asked about on the ways out of its page, and stays
 * there with the sign-in over. The app itself is drawn here, in its own router
 * and with its own sign-in. Every other way out is pressed with work held by
 * npm run test:walks.
 */

import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import App from '@/App';
import AppRouter from '@/AppRouter';
import { queryClient } from '@/lib/queryClient';
import { api } from '@/services/api';
import { aMomentLater, historySettles, reloadAsks } from '@/test/leavingAPage';
import { onSheetEntry } from '@/components/campaign/compact/sheetHistory';

const server = vi.hoisted(() => {
  const root = {
    id: 'me', email: 'root@example.test', displayName: 'Root', platformRole: 'ADMIN', mfaEnabled: false, isApproved: true, avatarUrl: null,
    apiKeysAllowed: false, createdAt: '2026-01-01T00:00:00.000Z', lastLoginAt: null, adminMfaDeadline: '2027-01-01T00:00:00.000Z' as string | null,
  };
  // `endsAfter` is the request the sign-in ends with, once it is answered;
  // `refused` is one the server answers with this status.
  const state = { user: root, signedIn: true, endsAfter: '', refused: { request: '', status: 0 } };
  const kim = { ...root, id: 'u-2', email: 'kim@example.test', displayName: 'Kim', platformRole: 'USER', adminMfaDeadline: null };
  const campaign = {
    id: 'c-1', name: 'The Long Road', description: null, status: 'ACTIVE', ownerId: 'me', gmId: 'me', gameSystem: null, currentSession: null,
    memberships: [{ userId: 'me', role: 'GM', user: root }], lastSessionAt: null, createdAt: '2026-01-01T00:00:00.000Z',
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
    if (request === server.state.endsAfter) server.state.signedIn = false;
    const why = request === refused.request ? { error: 'Refused', message: 'Refused by the server' }
      : status === 401 ? { error: 'Unauthorized', code: 'NOT_SIGNED_IN', message: 'You must be logged in to access this resource' } : { error: 'Not Found', message: 'Not here' };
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
  server.state.refused = { request: '', status: 0 };
  inTheWay.length = 0;
  server.asked.length = 0;
  loaded.length = 0;
});
afterEach(async () => {
  cleanup();
  queryClient.clear();
  await act(historySettles);
});

/** Does `then` in the tick the secret is drawn. Call it before asking for the secret, and what it returns once that is there. */
function asDrawn(then: () => unknown): () => Promise<void> {
  const done = new Promise<void>((resolve) => {
    const observer = new MutationObserver(() => {
      if (!document.body.innerHTML.includes('SHOWN-ONCE')) return;
      observer.disconnect();
      void Promise.resolve(then()).then(() => resolve());
    });
    observer.observe(document.body, { childList: true, subtree: true });
  });
  return () => act(() => done);
}

describe('a secret shown once, and the ways out that used to lose it', () => {
  const question = (what: string) => screen.queryByRole('dialog', { name: `Leave without ${what}?` });
  const answer = async (what: string, name: string) => {
    await act(async () => { fireEvent.click(within(question(what)!).getByRole('button', { name })); });
  };

  it('asks before the notice for administrators takes a temporary password away', async () => {
    await open('/admin', 'Admin Panel');
    fireEvent.click(screen.getByRole('tab', { name: 'Users' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Pwd, reset password: Kim' }));
    const pressed = asDrawn(() => fireEvent.click(screen.getByRole('link', { name: 'Set it up now' })));
    press('Generate Temporary Password');
    await screen.findByText('SHOWN-ONCE');

    await pressed();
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
    const pressed = asDrawn(() => press('Sign Out'));
    press('Regenerate');
    await screen.findByText('SHOWN-ONCE');

    await pressed();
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

const typePassword = (box: HTMLElement) => fireEvent.change(box, { target: { value: 'MyPassword123!' } });
/** Asks for each secret on the page it is made on. */
const askFor = {
  apiKey: async () => {
    const add = await screen.findByRole('button', { name: 'New key' });
    await waitFor(() => expect(add).toBeEnabled());
    fireEvent.click(add);
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Importer' } });
    typePassword(within(dialog).getByLabelText('Current password'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create key' }));
  },
  temporaryPassword: async () => {
    fireEvent.click(screen.getByRole('tab', { name: 'Users' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Pwd, reset password: Kim' }));
    press('Generate Temporary Password');
  },
};

describe('a secret shown once, with the sign-in over', () => {
  /** What the page does with any request once the sign-in is over: it goes to sign in. */
  const refusedRequest = () => act(async () => { await api.listCampaigns().catch(() => undefined); });
  /** The same, sent in the tick the secret is drawn. */
  const refusedAsDrawn = () => asDrawn(() => api.listCampaigns().catch(() => undefined));

  // The account is read again as the codes come, and that was refused.
  it('keeps the codes of a new set-up until they are put away', async () => {
    server.state.endsAfter = 'post /api/auth/mfa/verify';
    await open('/auth/mfa-setup', 'Set Up Two-Factor Authentication');
    fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'MyPassword123!' } });
    press('Continue');
    fireEvent.change(await screen.findByLabelText('Verification Code'), { target: { value: '123456' } });
    const refused = refusedAsDrawn();
    press(/Verify/);
    await screen.findByText('SHOWN-ONCE');

    await refused();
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
    const refused = refusedAsDrawn();
    press('Regenerate');
    await screen.findByText('SHOWN-ONCE');

    await refused();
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
    const refused = refusedAsDrawn();
    await askFor.apiKey();
    await screen.findByDisplayValue('SHOWN-ONCE');

    await refused();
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
    const refused = refusedAsDrawn();
    press('Generate Temporary Password');
    await screen.findByText('SHOWN-ONCE');

    await refused();
    expect(screen.getByText('SHOWN-ONCE')).toBeInTheDocument();
    expect(loaded).toEqual([]);
  });
});

describe('a page that stays with the sign-in over', () => {
  const REFUSED = /You must be logged in to access this resource/;
  const signIn = () => screen.getAllByRole('button', { name: 'Sign in' })[0];
  /** Asks for a password of one's own, on a page that keeps no typed work. */
  const choosePassword = async () => {
    await open('/auth/change-password', 'Choose your password');
    typePassword(screen.getByLabelText('Temporary password'));
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'Lantern-Quay-41!' } });
    fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: 'Lantern-Quay-41!' } });
  };
  const send = () => fireEvent.submit(screen.getByLabelText('New password'));

  it('offers the way to sign in beside the refusal', async () => {
    await choosePassword();
    server.state.signedIn = false;
    send();
    const refusal = await screen.findByText(REFUSED);
    expect(loaded).toEqual([]);

    fireEvent.click(within(refusal).getByRole('button', { name: 'Sign in' }));
    // Open to anyone, so the sign-in has no page to come back to.
    await waitFor(() => expect(loaded).toEqual(['/auth/login']));
    expect(inTheWay).toEqual([]);
  });

  it('leaves it to the notice of a form that holds something typed', async () => {
    server.state.user = { ...server.root, apiKeysAllowed: true };
    await open('/profile', 'Profile & Settings');
    server.state.signedIn = false;
    await askFor.apiKey();
    expect(await screen.findByRole('link', { name: 'Sign in in a new tab' })).toBeInTheDocument();
    expect(screen.queryByText(REFUSED)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Sign in' })).toBeNull();
    expect(loaded).toEqual([]);
  });

  it('offers no way to sign in for a wrong password, and takes it away once signed in again', async () => {
    server.state.refused = { request: 'post /api/auth/change-password', status: 401 };
    await choosePassword();
    send();
    await screen.findByText(/Refused by the server/);
    expect(screen.queryByRole('button', { name: 'Sign in' })).toBeNull();

    server.state.refused.request = '';
    server.state.signedIn = false;
    send();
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
    await askFor.temporaryPassword();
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
