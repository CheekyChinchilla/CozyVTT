/**
 * Leaving the page with a secret on it that is shown once: a new API key,
 * regenerated backup codes, a user's temporary password. The browser's Back,
 * a reload and the page's own way back lost each without a word, and so did
 * the page's buttons that close what it is shown in. Leaving while the server
 * was still making one lost it too.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { BrowserRouter, Route, Routes } from 'react-router';
import { api } from '@/services/api';
import { aMomentLater, goBack, historySettles, onAPageWithOneBefore, reloadAsks } from '@/test/leavingAPage';
import AdminPage from '../AdminPage';
import ProfilePage from '../ProfilePage';

const account = vi.hoisted(() => ({ role: 'ADMIN' }));
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'me', email: 'root@example.test', displayName: 'Root', platformRole: account.role, mfaEnabled: true, apiKeysAllowed: true, avatarUrl: null },
    logout: vi.fn(), refreshUser: vi.fn(async () => undefined), changePassword: vi.fn(), dismissBackupCodesLeft: vi.fn(),
  }),
}));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('@/contexts/ThemeContext', () => ({ useTheme: () => ({ appearance: null, applyUserPreferences: vi.fn(), refreshAppearance: vi.fn() }) }));
vi.mock('@/hooks/queries', () => ({ useServerConfigQuery: () => ({ data: { apiKeysEnabled: true } }) }));
vi.mock('@/services/liveConnectionCheck', () => ({ checkLiveConnection: () => () => undefined }));

const KEY = {
  id: 'k1', userId: 'me', name: 'Party dashboard', prefix: 'cozy_abc1234', permissions: { campaigns: 'read' },
  createdAt: '2026-11-01T10:00:00.000Z', lastUsedAt: null, expiresAt: null, expired: false,
};
vi.mock('@/services/api', () => {
  const api = {
    listAssets: vi.fn(async () => ({ assets: [], pagination: { total: 0 } })),
    listApiKeys: vi.fn(async () => ({ apiKeys: [KEY] })),
    listApiKeyPermissions: vi.fn(async () => ({ permissions: [] })),
    regenerateApiKey: vi.fn(async () => ({ key: 'SHOWN-ONCE', apiKey: KEY })),
    mfaRegenerateBackupCodes: vi.fn(async () => ({ message: 'ok', backupCodes: ['SHOWN-ONCE'] })),
  };
  return { api, default: api };
});
const adminService = vi.hoisted(() => ({
  getStats: vi.fn(), getUsers: vi.fn(), getConfig: vi.fn(), createUser: vi.fn(), resetUserPassword: vi.fn(),
}));
vi.mock('@/services/admin.service', () => ({ adminService }));

beforeEach(() => {
  account.role = 'ADMIN';
  adminService.getStats.mockResolvedValue({ assetBreakdown: [], totalStorageBytes: 0 });
  adminService.getUsers.mockResolvedValue([{
    id: 'u-2', email: 'kim@example.test', displayName: 'Kim', platformRole: 'USER', isApproved: true, mfaEnabled: true,
    createdAt: '2026-01-01T00:00:00.000Z', lastLoginAt: '2026-01-02T00:00:00.000Z', hasPassword: true,
  }, {
    id: 'u-3', email: 'ola@example.test', displayName: 'Ola', platformRole: 'USER', isApproved: true, mfaEnabled: true,
    createdAt: '2026-01-01T00:00:00.000Z', lastLoginAt: '2026-01-02T00:00:00.000Z', hasPassword: true,
  }]);
  adminService.getConfig.mockResolvedValue({ smtp: { configured: false } });
  adminService.createUser.mockResolvedValue({ user: { id: 'u-9', email: 'new@example.test', displayName: 'New', platformRole: 'USER' }, emailSent: false, temporaryPassword: 'SHOWN-ONCE' });
  adminService.resetUserPassword.mockResolvedValue('SHOWN-ONCE');
  onAPageWithOneBefore('/here');
});
afterEach(async () => {
  cleanup();
  await act(historySettles);
});

const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const toUsers = async () => {
  fireEvent.click(screen.getByRole('tab', { name: 'Users' }));
  await screen.findByText('Kim');
};

/** The secret on the page. */
const shown = () => screen.queryByText('SHOWN-ONCE') ?? screen.queryByDisplayValue('SHOWN-ONCE');
const isShown = () => waitFor(() => expect(shown()).toBeInTheDocument());

const SECRETS = [
  {
    what: 'the API key', Page: ProfilePage, back: 'Back to dashboard', done: 'Done',
    ask: async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Regenerate Party dashboard' }));
      const ask = await screen.findByRole('dialog', { name: 'Regenerate this key?' });
      fireEvent.change(within(ask).getByLabelText('Current password'), { target: { value: 'MyPassword123!' } });
      fireEvent.click(within(ask).getByRole('button', { name: 'Regenerate' }));
    },
  },
  {
    what: 'your backup codes', Page: ProfilePage, back: 'Back to dashboard', done: 'Done',
    ask: async () => {
      press('Backup Codes');
      fireEvent.change(screen.getByPlaceholderText('Enter your password'), { target: { value: 'MyPassword123!' } });
      press('Regenerate');
    },
  },
  {
    what: 'the temporary password', Page: AdminPage, back: 'Back to Dashboard', done: 'Close, temporary password: Kim',
    ask: async () => {
      await toUsers();
      press('Pwd, reset password: Kim');
      press('Generate Temporary Password');
    },
  },
  {
    what: 'the temporary password', Page: AdminPage, back: 'Back to Dashboard', done: 'Done',
    ask: async () => {
      await toUsers();
      press('Create User');
      const dialog = await screen.findByRole('dialog', { name: 'Create User' });
      fireEvent.change(within(dialog).getByLabelText(/Email/), { target: { value: 'new@example.test' } });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Create User' }));
    },
  },
];

describe.each(SECRETS)('$what on screen, shown once (closed with $done)', ({ what, Page, back, done, ask }) => {
  const question = () => screen.queryByRole('dialog', { name: `Leave without ${what}?` });
  const answer = (name: string) => fireEvent.click(within(screen.getByRole('dialog', { name: `Leave without ${what}?` })).getByRole('button', { name }));
  const open = async () => {
    render(
      <BrowserRouter>
        <Routes>
          <Route path="/here" element={<Page />} />
          <Route path="*" element={<p>Another page</p>} />
        </Routes>
      </BrowserRouter>
    );
    await ask();
    await isShown();
  };

  it('asks on the browser\'s Back, the page\'s own way back and a reload, and keeps the secret out of the history', async () => {
    await open();
    // The listener is added by an effect that can run after the secret shows.
    await waitFor(() => expect(reloadAsks()).toBe(true));
    expect(`${JSON.stringify(window.history.state)}${window.location.href}${JSON.stringify({ ...localStorage, ...sessionStorage })}`).not.toContain('SHOWN-ONCE');

    await act(goBack);
    expect(question()).toHaveTextContent(`If you go on, ${what} will not be shown again.`);
    answer('Stay');
    expect(shown()).toBeInTheDocument();
    expect(window.location.pathname).toBe('/here');
    await waitFor(() => expect(question()).toBeNull());

    // Behind a window it is out of reach, but for a program that presses it.
    fireEvent.click(screen.getByRole('button', { name: back, hidden: true }));
    await waitFor(() => expect(question()).not.toBeNull());
    expect(shown()).toBeInTheDocument();
    answer('Leave');
    expect(await screen.findByText('Another page')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/dashboard');
  });

  it('asks nothing once it is put away', async () => {
    await open();
    aMomentLater(() => press(done));
    await waitFor(() => expect(reloadAsks()).toBe(false));
    await act(historySettles);
    fireEvent.click(screen.getByRole('button', { name: back, hidden: true }));
    expect(await screen.findByText('Another page')).toBeInTheDocument();
  });
});

describe.each([
  { where: 'Profile', secret: SECRETS[1], buttons: ['Backup Codes', 'Disable'] },
  { where: 'the Admin Panel', secret: SECRETS[2], buttons: ['Pwd, reset password: Kim', 'Pwd, reset password: Ola', 'MFA, reset: Kim', 'MFA, reset: Ola', 'Delete Kim', 'Delete Ola'] },
])('a button on $where that closes what a secret is shown in', ({ secret: { what, Page, ask }, buttons }) => {
  const question = () => screen.queryByRole('dialog', { name: `Leave without ${what}?` });
  const answer = (name: string) => fireEvent.click(within(screen.getByRole('dialog', { name: `Leave without ${what}?` })).getByRole('button', { name }));

  it.each(buttons)('asks first on %s: Stay keeps it, and Leave goes on', async (name) => {
    // Disable is for those who need not keep two-factor authentication.
    account.role = 'USER';
    render(<BrowserRouter><Page /></BrowserRouter>);
    await ask();
    await isShown();
    await waitFor(() => expect(reloadAsks()).toBe(true));

    press(name);
    expect(question()).toHaveTextContent(`If you go on, ${what} will not be shown again.`);
    answer('Stay');
    await waitFor(() => expect(question()).toBeNull());
    expect(screen.getByText('SHOWN-ONCE')).toBeInTheDocument();

    press(name);
    answer('Leave');
    await waitFor(() => expect(screen.queryByText('SHOWN-ONCE')).toBeNull());
    expect(reloadAsks()).toBe(false);
    expect(window.location.pathname).toBe('/here');
    // Nothing is left to ask about, so the button now does its work at once.
    await waitFor(() => expect(question()).toBeNull());
    press(name);
    expect(question()).toBeNull();
  });
});

/** What makes each secret, for the test to answer or refuse once it has tried to leave. */
const MAKING = [
  { secret: SECRETS[0], request: vi.mocked(api.regenerateApiKey), answer: { key: 'SHOWN-ONCE', apiKey: KEY } },
  { secret: SECRETS[1], request: vi.mocked(api.mfaRegenerateBackupCodes), answer: { message: 'ok', backupCodes: ['SHOWN-ONCE'] } },
  { secret: SECRETS[2], request: adminService.resetUserPassword, answer: 'SHOWN-ONCE' },
  {
    secret: SECRETS[3], request: adminService.createUser,
    answer: { user: { id: 'u-9', email: 'new@example.test', displayName: 'New', platformRole: 'USER' }, emailSent: false, temporaryPassword: 'SHOWN-ONCE' },
  },
] as const;

describe.each(MAKING)('$secret.what still on its way (closed with $secret.done)', ({ secret: { what, Page, back, ask }, request, answer }) => {
  const question = () => screen.queryByRole('dialog', { name: `Leave without ${what}?` });
  const choose = (name: string) => fireEvent.click(within(question()!).getByRole('button', { name }));
  /** Asks the server for it, and answers how to have it reply. */
  const askServer = async () => {
    let reply!: (value: unknown) => void;
    let refuse!: (error: Error) => void;
    (request as ReturnType<typeof vi.fn>).mockReturnValueOnce(new Promise((resolve, reject) => { reply = resolve; refuse = reject; }));
    const before = request.mock.calls.length;
    render(
      <BrowserRouter>
        <Routes>
          <Route path="/here" element={<Page />} />
          <Route path="*" element={<p>Another page</p>} />
        </Routes>
      </BrowserRouter>
    );
    await ask();
    await waitFor(() => expect(request.mock.calls.length).toBe(before + 1));
    return { reply: () => act(async () => { reply(answer); }), refuse: () => act(async () => { refuse(new Error('refused')); }) };
  };

  it('asks before the page is left, and shows it to whoever stays', async () => {
    const { reply } = await askServer();
    await waitFor(() => expect(reloadAsks()).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: back, hidden: true }));
    await waitFor(() => expect(question()).toHaveTextContent(`The server is still making ${what}.`));
    choose('Stay');
    await waitFor(() => expect(question()).toBeNull());
    expect(window.location.pathname).toBe('/here');
    await reply();
    await isShown();
    expect(reloadAsks()).toBe(true);
  });

  it('asks nothing once the server has refused', async () => {
    const { refuse } = await askServer();
    await waitFor(() => expect(reloadAsks()).toBe(true));
    await refuse();
    await waitFor(() => expect(reloadAsks()).toBe(false));
  });
});
