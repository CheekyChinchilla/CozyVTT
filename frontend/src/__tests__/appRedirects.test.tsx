/**
 * Every redirect the app makes itself, from every way of coming to it.
 *
 * Back led to the dashboard twice, and the keyboard was on nothing, for an
 * address typed over the dashboard that sent the person back to it: what the
 * app knew of the tab's history, and of the page before, was what it had
 * drawn itself. So the app is drawn here with its own router, and each place
 * in the code that sends a person on is listed with the addresses that reach
 * it. A new one has to be listed too. A campaign that ends for a person who
 * has it open is in campaignGone.test.tsx.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useNavigate } from 'react-router';
import App from '@/App';
import AppRouter from '@/AppRouter';
import { COMPACT_LAYOUT_QUERY } from '@/constants/layout';
import { queryClient } from '@/lib/queryClient';
import { api } from '@/services/api';
import { forgetGonePages } from '@/services/gonePage';
import { browserPage } from '@/services/pageLoad';
import { openTab, type BrowserTab } from '@/test/browserTab';

const server = vi.hoisted(() => {
  const me = {
    id: 'me', email: 'me@example.test', displayName: 'Robin', platformRole: 'USER', mfaEnabled: false, isApproved: true, avatarUrl: null,
    apiKeysAllowed: false, createdAt: '2026-01-01T00:00:00.000Z', lastLoginAt: null, adminMfaDeadline: null, mustChangePassword: false,
  };
  const start = { user: me, signedIn: true, needsSetup: false, autoLaunch: false, mfa: false, campaign: 404 };
  return { me, start, state: { ...start } };
});
let tab: BrowserTab;
vi.mock('axios', async (importOriginal) => {
  const original = await importOriginal<typeof import('axios')>();
  const { state, me } = server;
  const none = { page: 1, limit: 50, total: 0, totalPages: 1 };
  const signIn = (user: typeof me) => { state.signedIn = true; return { message: 'ok', user }; };
  const open: Partial<Record<string, () => unknown>> = {
    'get /api/setup/status': () => ({ needsSetup: state.needsSetup }),
    'post /api/setup/init': () => { state.needsSetup = false; return signIn(me); },
    'get /api/auth/registration-status': () => ({ allowRegistration: true }),
    'get /api/auth/openid': () => ({ passwordSignIn: true, openid: state.autoLaunch ? { autoLaunch: true, buttonText: 'Sign in' } : null }),
    'get /api/config': () => ({}),
    'post /api/auth/login': () => (state.mfa ? { mfaRequired: true, message: 'code' } : signIn(state.user)),
    'post /api/auth/mfa/verify-login': () => signIn(state.user),
    'post /api/auth/logout': () => { state.signedIn = false; return { message: 'ok' }; },
  };
  const signedIn: Partial<Record<string, () => unknown>> = {
    'get /api/auth/me': () => ({ user: state.user }),
    'post /api/auth/change-password': () => { state.user = me; return { message: 'ok' }; },
    'get /api/game-systems': () => ({ systems: [] }),
    'get /api/campaigns': () => ({ campaigns: [] }),
    'get /api/campaigns/left': () => ({ campaigns: [] }),
    'get /api/characters': () => ({ characters: [] }),
    'get /api/invitations': () => [],
    'get /api/assets': () => ({ assets: [], pagination: none }),
    'get /api/api-keys': () => ({ apiKeys: [] }),
  };
  original.default.defaults.adapter = async (config) => {
    const request = `${config.method} ${config.url}`;
    const answer = open[request] ?? (state.signedIn ? signedIn[request] : undefined);
    const status = answer ? 200 : !state.signedIn ? 401 : request.startsWith('get /api/campaigns/') ? state.campaign : 404;
    const response = { data: answer?.() ?? { error: 'Refused', message: 'Refused by the server' }, status, statusText: '', headers: {}, config };
    if (status !== 200) throw new original.AxiosError('refused', 'ERR', config, undefined, response);
    return response;
  };
  return original;
});
vi.mock('@/services/liveConnectionCheck', () => ({ checkLiveConnection: () => () => undefined }));
vi.mock('@/services/socket', () => ({ default: new Proxy({}, { get: (_, name) => (name === 'getSocket' ? () => null : () => () => undefined) }) }));

let go: ReturnType<typeof useNavigate>;
function Go() {
  go = useNavigate();
  return null;
}
const settle = () => act(() => new Promise<void>((resolve) => { setTimeout(resolve, 20); }));
const press = async (name: string | RegExp) => {
  fireEvent.click(await screen.findByRole('button', { name }));
  await settle();
};
const fill = async (label: string | RegExp, value: string) => fireEvent.change(await screen.findByLabelText(label), { target: { value } });
const signIn = async () => {
  await fill('Email', 'me@example.test');
  await fill('Password', 'MyPassword123!');
  await press('Sign In');
};
const PASSWORD = 'AnotherPassword456!';

interface Redirect {
  /** What the server is, as the person comes. */
  state?: Partial<typeof server.state>;
  /** The address that sends them on, and what they do on the way. */
  address: string;
  does?: () => Promise<void>;
  /** The page they are on after, by its title. */
  to: string;
  title: string | RegExp;
}
const DASHBOARD = { to: '/dashboard', title: 'CozyVTT' };
const SIGNED_OUT = { signedIn: false };
const SIGN_IN = { to: '/auth/login', title: 'Welcome Back' };
/** The files that send a person on, how many times each does, and what reaches those. */
const REDIRECTS: Record<string, { times: number; cases: Record<string, Redirect> }> = {
  'App.tsx': {
    times: 4,
    cases: {
      'an address the app has not got': { address: '/nowhere', ...DASHBOARD },
      'the first page, signed in': { address: '/', ...DASHBOARD },
      'the first page of a new install': { state: { ...SIGNED_OUT, needsSetup: true }, address: '/', to: '/setup', title: /./ },
    },
  },
  'components/ProtectedRoute.tsx': {
    times: 2,
    cases: {
      'a page that needs a sign-in': { state: SIGNED_OUT, address: '/profile', ...SIGN_IN, to: '/auth/login?next=%2Fprofile' },
      'a password an administrator made': { state: { user: { ...server.me, mustChangePassword: true } }, address: '/profile', to: '/auth/change-password', title: 'Choose your password' },
    },
  },
  'pages/SetupWizardPage.tsx': {
    times: 2,
    cases: {
      'the set-up of an install that has one': { address: '/setup', ...DASHBOARD },
      'the set-up, finished': {
        state: { ...SIGNED_OUT, needsSetup: true }, address: '/setup', ...DASHBOARD,
        does: async () => {
          await press(/Next/);
          await fill(/Setup token/i, 'token');
          await fill(/Display Name/i, 'Robin');
          await fill('Email Address', 'me@example.test');
          await fill('Password', PASSWORD);
          await fill('Confirm Password', PASSWORD);
          await press(/Next/);
          await press(/Next/);
          await press(/Complete Setup/);
        },
      },
    },
  },
  'pages/auth/LoginPage.tsx': {
    times: 3,
    cases: {
      'the sign-in page, signed in': { address: '/auth/login', ...DASHBOARD },
      'signing in': { state: SIGNED_OUT, address: '/auth/login', does: signIn, ...DASHBOARD },
      'signing in, for the page asked for': { state: SIGNED_OUT, address: '/characters', does: signIn, to: '/characters', title: 'My Characters' },
      'signing in, with a code to give': { state: { ...SIGNED_OUT, mfa: true }, address: '/auth/login', does: signIn, to: '/auth/mfa-verify', title: /./ },
    },
  },
  'pages/auth/MFAVerifyPage.tsx': {
    times: 3,
    cases: {
      'the code page, signed in': { address: '/auth/mfa-verify', ...DASHBOARD },
      'the code page with no sign-in waiting': { state: SIGNED_OUT, address: '/auth/mfa-verify', ...SIGN_IN },
      'the code page, given up on': {
        state: { ...SIGNED_OUT, mfa: true }, address: '/auth/login', ...SIGN_IN,
        does: async () => { await signIn(); await press(/Back to/); },
      },
    },
  },
  'pages/auth/RegisterPage.tsx': { times: 1, cases: { 'the registration page, signed in': { address: '/auth/register', ...DASHBOARD } } },
  'pages/auth/ForgotPasswordPage.tsx': { times: 1, cases: { 'the forgotten password page, signed in': { address: '/auth/forgot-password', ...DASHBOARD } } },
  'pages/auth/ChangePasswordPage.tsx': {
    times: 2,
    cases: {
      'a new password chosen': {
        state: { user: { ...server.me, mustChangePassword: true } }, address: '/auth/change-password', ...DASHBOARD,
        does: async () => {
          await fill('Temporary password', 'MyPassword123!');
          await fill('New password', PASSWORD);
          await fill('Confirm new password', PASSWORD);
          await press(/Save|Set|Change|Continue/);
        },
      },
      'signed out with a password to choose': {
        state: { user: { ...server.me, mustChangePassword: true } }, address: '/auth/change-password', ...SIGN_IN,
        does: () => press(/Sign out/i),
      },
    },
  },
  'pages/MFASetupPage.tsx': {
    times: 2,
    cases: {
      'the two-factor set-up, signed out': { state: SIGNED_OUT, address: '/auth/mfa-setup', ...SIGN_IN },
      'the two-factor set-up, given up on': { address: '/auth/mfa-setup', does: () => press(/Cancel|Back/), to: '/profile', title: 'Profile & Settings' },
    },
  },
  'pages/ProfilePage.tsx': {
    times: 2,
    cases: { 'signing out on the profile': { address: '/profile', does: () => press('Sign Out'), ...SIGN_IN } },
  },
  'contexts/CampaignContext.tsx': {
    times: 2,
    cases: {
      'a campaign the person is not in': { state: { campaign: 403 }, address: '/campaigns/c1', ...DASHBOARD },
      'a campaign that is no more': { state: { campaign: 404 }, address: '/campaigns/c1', ...DASHBOARD },
    },
  },
  'services/api.ts': {
    times: 4,
    cases: {
      'a sign-in that ended meanwhile, signed in again': {
        address: '/profile', to: '/profile', title: 'Profile & Settings',
        does: async () => {
          await screen.findByRole('heading', { name: 'Profile & Settings' });
          server.state.signedIn = false;
          await act(async () => { await api.listCampaigns().catch(() => undefined); });
          await settle();
          await signIn();
        },
      },
    },
  },
  // Loads the page of another site, which comes back to one of the app's.
  'components/profile/ProviderSection.tsx': { times: 1, cases: {} },
  // In campaignGone.test.tsx, and as api.ts for a sign-in that ended.
  'hooks/useAccessRevoked.ts': { times: 2, cases: {} },
  // Sign in, pressed in a notice: to the sign-in page as api.ts goes.
  'services/pageLeave.ts': { times: 1, cases: {} },
};
const CASES = Object.values(REDIRECTS).flatMap(({ cases }) => Object.entries(cases));

/** The state the person can stay on `page` in: the server's own as they left it there, before `state`. */
const whileAt = (page: string, state: Redirect['state']) => ({
  ...server.start,
  signedIn: !page.startsWith('/auth/login') && page !== '/setup',
  needsSetup: page === '/setup',
  user: page === '/auth/change-password' ? { ...server.me, mustChangePassword: true } : server.me,
  mfa: state?.mfa ?? false,
});
type Come = (address: string, to: string, state: Redirect['state']) => Promise<void>;
/** Every way to come to an address: by the app's own moves, and by each kind of page load. A new kind has to be added here. */
const ARRIVALS: Record<NavigationTimingType | 'the app', Record<string, Come>> = {
  'the app': {
    'by a link': async (address) => {
      await screen.findByRole('heading', { level: 1 });
      act(() => { void go(address); });
      await settle();
    },
  },
  navigate: {
    'typed over another page': (address) => tab.type(address),
    'typed over the page it leads to': async (address, to, state) => {
      Object.assign(server.state, whileAt(to, state));
      await tab.type(to);
      Object.assign(server.state, server.start, state);
      await tab.type(address);
    },
  },
  reload: {
    'by a reload': async (address) => {
      tab.wasAt(address);
      await tab.reload();
    },
  },
  back_forward: {
    'by Back': async (address) => {
      tab.wasAt(address);
      await tab.type('/reset-password');
      await tab.back();
    },
  },
};
const WAYS = Object.fromEntries(Object.values(ARRIVALS).flatMap((ways) => Object.entries(ways)));

const PAGES = ['DashboardPage', 'ProfilePage', 'CharactersPage', 'CampaignPage', 'MFASetupPage', 'SetupWizardPage'];
beforeAll(async () => {
  const pages = import.meta.glob(['/src/pages/*.tsx', '/src/pages/auth/*.tsx']);
  await Promise.all(Object.entries(pages).filter(([path]) => path.includes('/auth/') || PAGES.some((page) => path.endsWith(`/${page}.tsx`))).map(([, load]) => load()));
}, 60_000);

let compact = false;
beforeEach(() => {
  Object.assign(server.state, server.start);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: compact && query === COMPACT_LAYOUT_QUERY, media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
  vi.spyOn(browserPage, 'replace').mockImplementation((url) => tab.replaceLater(url));
  // How long the refusal of a campaign stays up.
  const later = globalThis.setTimeout;
  vi.spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void, ms?: number, ...rest: []) => later(run, ms === 2000 ? 30 : ms, ...rest)) as typeof setTimeout);
});
afterEach(async () => {
  cleanup();
  queryClient.clear();
  await settle();
  tab.close();
  forgetGonePages();
  sessionStorage.clear();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe.each([['a desktop', false], ['a phone', true]] as const)('on %s', (_layout, isCompact) => describe.each(Object.keys(WAYS))('%s', (how) => {
  beforeEach(() => { compact = isCompact; });
  // The code page is only ever on the way to another, so it is never the one before.
  it.each(CASES.filter(([, { to }]) => how !== 'typed over the page it leads to' || to !== '/auth/mfa-verify'))('%s: one Back is the page before, and the keyboard is on it', async (_name, { state, address, does, to, title }) => {
    // A page anyone can open, so that nothing but what is tried sends them on.
    window.history.pushState({}, '', '/reset-password');
    tab = openTab({ draw: () => render(<AppRouter><App /><Go /></AppRouter>) });
    await tab.reload();
    Object.assign(server.state, state);
    if (state) await tab.reload();
    await WAYS[how](address, to, state);
    await does?.();

    const heading = () => screen.getByRole('heading', { level: 1, name: title });
    await waitFor(() => expect(tab.history().find((page) => page.startsWith('> '))).toBe(`> ${to}`));
    await waitFor(() => expect(heading()).toBeInTheDocument());
    // On the title, or where the page itself puts it: in its first box, or on the button come back to.
    await waitFor(() => expect(document.activeElement === heading() || document.activeElement?.matches('main input, main button')).toBe(true));
    await settle();

    // The page may be there twice, and the one Back passes over the other.
    await tab.back();
    expect(window.location.pathname, tab.history().join(' ')).toBe('/reset-password');
  });
}));

it('knows of every place in the code that sends a person on', () => {
  const sources = import.meta.glob<string>(['/src/**/*.{ts,tsx}', '!/src/**/__tests__/**', '!/src/**/*.test.{ts,tsx}', '!/src/test/**'], { query: '?raw', import: 'default', eager: true });
  const SENDS_ON = /<Navigate\b[^>]*\breplace\b|\bnavigate\([^;]*?\{ replace: true \}|(?<!function )\bloadPage\(/g;
  const found = Object.fromEntries(Object.entries(sources)
    .map(([path, source]) => [path.slice('/src/'.length), source.match(SENDS_ON)?.length ?? 0] as const)
    .filter(([, times]) => times > 0));
  expect(found).toEqual(Object.fromEntries(Object.entries(REDIRECTS).map(([file, { times }]) => [file, times])));
  // None that leaves the page it sends away from beneath.
  expect(Object.entries(sources).filter(([, source]) => /<Navigate\s(?![^>]*\breplace\b)/.test(source)).map(([path]) => path)).toEqual([]);
});

it('says once that the tab has no other page, where Back and Forward find only the same one', async () => {
  window.history.pushState({}, '', '/dashboard');
  tab = openTab({ draw: () => render(<AppRouter><App /><Go /></AppRouter>) });
  await tab.type('/dashboard');
  await screen.findByRole('heading', { level: 1, name: 'CozyVTT' });
  await tab.back();
  expect(await screen.findByText('There is no earlier page in this tab.')).toBeInTheDocument();
  await tab.forward();
  expect(await screen.findByText('There is no later page in this tab.')).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByText('There is no earlier page in this tab.')).toBeNull());
  expect(window.location.pathname).toBe('/dashboard');
});
