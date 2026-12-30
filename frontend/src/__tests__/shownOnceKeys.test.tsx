/**
 * Every secret shown once has the keyboard on the button that copies it as it
 * comes, and a press meant for the button that asked for it never puts it
 * away. A new API key had the keyboard on Done, so a second Enter closed the
 * window, and the key was gone.
 *
 * The files that show one are found in the source: a file with a button that
 * copies text, or that asks before a secret is lost, has its secrets in
 * SECRETS here or is listed with its reason.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { BrowserRouter } from 'react-router';
import { aMomentLater, historySettles, onAPageWithOneBefore, reloadAsks } from '@/test/leavingAPage';
import AdminPage from '@/pages/AdminPage';
import MFASetupPage from '@/pages/MFASetupPage';
import ProfilePage from '@/pages/ProfilePage';

const layout = vi.hoisted(() => ({ compact: false }));
vi.mock('@/contexts/LayoutContext', () => ({ useCompactLayout: () => layout.compact }));
const account = vi.hoisted(() => ({ mfaEnabled: true }));
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'me', email: 'root@example.test', displayName: 'Root', platformRole: 'ADMIN', mfaEnabled: account.mfaEnabled, apiKeysAllowed: true, avatarUrl: null },
    authenticated: true, loading: false, logout: vi.fn(), refreshUser: vi.fn(async () => undefined), changePassword: vi.fn(), dismissBackupCodesLeft: vi.fn(),
    setupMFA: async () => ({ qrCodeUrl: 'data:image/png;base64,AA', secret: 'TYPEDKEY' }),
    completeMFASetup: async () => ({ backupCodes: ['SHOWN-ONCE'] }),
  }),
}));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('@/contexts/ThemeContext', () => ({ useTheme: () => ({ appearance: null, applyUserPreferences: vi.fn(), refreshAppearance: vi.fn() }) }));
vi.mock('@/hooks/queries', () => ({ useServerConfigQuery: () => ({ data: { apiKeysEnabled: true } }) }));
vi.mock('@/services/liveConnectionCheck', () => ({ checkLiveConnection: () => () => undefined }));
vi.mock('@/services/api', () => {
  const key = {
    id: 'k1', userId: 'me', name: 'Party dashboard', prefix: 'cozy_abc1234', permissions: { campaigns: 'read' },
    createdAt: '2026-11-01T10:00:00.000Z', lastUsedAt: null, expiresAt: null, expired: false,
  };
  const api = {
    listAssets: vi.fn(async () => ({ assets: [], pagination: { total: 0 } })),
    listApiKeys: vi.fn(async () => ({ apiKeys: [key] })),
    listApiKeyPermissions: vi.fn(async () => ({ permissions: [] })),
    createApiKey: vi.fn(async () => ({ key: 'SHOWN-ONCE', apiKey: { ...key, id: 'k2', name: 'Importer' } })),
    regenerateApiKey: vi.fn(async () => ({ key: 'SHOWN-ONCE', apiKey: key })),
    mfaRegenerateBackupCodes: vi.fn(async () => ({ message: 'ok', backupCodes: ['SHOWN-ONCE'] })),
  };
  return { api, default: api };
});
vi.mock('@/services/admin.service', () => {
  const kim = {
    id: 'u-2', email: 'kim@example.test', displayName: 'Kim', platformRole: 'USER', isApproved: true, mfaEnabled: true,
    createdAt: '2026-01-01T00:00:00.000Z', lastLoginAt: '2026-01-02T00:00:00.000Z', hasPassword: true,
  };
  return {
    adminService: {
      getStats: vi.fn(async () => ({ assetBreakdown: [], totalStorageBytes: 0 })),
      getUsers: vi.fn(async () => [kim]),
      getConfig: vi.fn(async () => ({ smtp: { configured: false } })),
      createUser: vi.fn(async () => ({ user: { ...kim, id: 'u-9', displayName: 'New' }, emailSent: false, temporaryPassword: 'SHOWN-ONCE' })),
      resetUserPassword: vi.fn(async () => 'SHOWN-ONCE'),
    },
  };
});

beforeEach(() => {
  account.mfaEnabled = true;
  onAPageWithOneBefore('/here');
});
afterEach(async () => {
  cleanup();
  await act(historySettles);
});

const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (box: HTMLElement, value: string) => fireEvent.change(box, { target: { value } });
const toUsers = async () => {
  fireEvent.click(screen.getByRole('tab', { name: 'Users' }));
  await screen.findByText('Kim');
};

interface Secret {
  what: string;
  /** The file that draws it and its Copy button. */
  file: string;
  Page: () => React.ReactNode;
  copy: string | RegExp;
  done: string | RegExp;
  /** What has to be answered before it can be put away. */
  first?: () => void;
  ask: () => Promise<void>;
}

const SECRETS: Secret[] = [
  {
    what: 'a new API key', file: '/src/components/profile/ApiKeyReveal.tsx', Page: ProfilePage, copy: 'Copy', done: 'Done',
    ask: async () => {
      const add = await screen.findByRole('button', { name: 'New key' });
      await waitFor(() => expect(add).toBeEnabled());
      fireEvent.click(add);
      const dialog = await screen.findByRole('dialog', { name: 'New API key' });
      type(within(dialog).getByLabelText('Name'), 'Importer');
      type(within(dialog).getByLabelText('Current password'), 'MyPassword123!');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Create key' }));
    },
  },
  {
    what: 'a regenerated API key', file: '/src/components/profile/ApiKeyReveal.tsx', Page: ProfilePage, copy: 'Copy', done: 'Done',
    ask: async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Regenerate Party dashboard' }));
      const ask = await screen.findByRole('dialog', { name: 'Regenerate this key?' });
      type(within(ask).getByLabelText('Current password'), 'MyPassword123!');
      fireEvent.click(within(ask).getByRole('button', { name: 'Regenerate' }));
    },
  },
  {
    what: 'new backup codes', file: '/src/components/profile/MFASection.tsx', Page: ProfilePage, copy: 'Copy all', done: 'Done',
    ask: async () => {
      press('Backup Codes');
      type(screen.getByPlaceholderText('Enter your password'), 'MyPassword123!');
      press('Regenerate');
    },
  },
  {
    what: 'the codes of a new set-up', file: '/src/pages/MFASetupPage.tsx', Page: MFASetupPage, copy: 'Copy all', done: /^Done/,
    first: () => fireEvent.click(screen.getByRole('checkbox')),
    ask: async () => {
      type(screen.getByLabelText('Current password'), 'MyPassword123!');
      press('Continue');
      type(await screen.findByLabelText('Verification Code'), '123456');
      press(/Verify/);
    },
  },
  {
    what: 'a temporary password', file: '/src/components/admin/TemporaryPassword.tsx', Page: AdminPage,
    copy: 'Copy, temporary password: Kim', done: 'Close, temporary password: Kim',
    ask: async () => {
      await toUsers();
      press('Pwd, reset password: Kim');
      press('Generate Temporary Password');
    },
  },
  {
    what: "a new user's password", file: '/src/pages/AdminPage.tsx', Page: AdminPage, copy: 'Copy', done: 'Done',
    ask: async () => {
      await toUsers();
      press('Create User');
      const dialog = await screen.findByRole('dialog', { name: 'Create User' });
      type(within(dialog).getByLabelText(/Email/), 'new@example.test');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Create User' }));
    },
  },
];

const shown = () => screen.queryByText('SHOWN-ONCE') ?? screen.queryByDisplayValue('SHOWN-ONCE');
const appears = () => waitFor(() => expect(shown()).toBeInTheDocument());

describe.each(['computer', 'phone'])('on the %s layout', (size) => {
  beforeEach(() => { layout.compact = size === 'phone'; });

  describe.each(SECRETS)('$what', ({ Page, copy, done, first, ask }) => {
    const open = async () => {
      account.mfaEnabled = Page !== MFASetupPage;
      render(<BrowserRouter><Page /></BrowserRouter>);
      await ask();
      await appears();
    };

    it('has the keyboard on its Copy as it comes, and more presses of Enter keep it', async () => {
      await open();
      const button = screen.getByRole('button', { name: copy });
      await waitFor(() => expect(button).toHaveFocus());
      await act(async () => { button.click(); button.click(); });
      expect(shown()).toBeInTheDocument();
    });

    it('is not put away by a press that comes with it, and is by one after it', async () => {
      await open();
      await waitFor(() => expect(reloadAsks()).toBe(true));
      first?.();
      press(done);
      await act(historySettles);
      expect(shown()).toBeInTheDocument();
      // A window takes a moment to go, with the secret still in it. A tick
      // that says the codes are saved ends the question by itself.
      if (!first) expect(reloadAsks()).toBe(true);
      expect(window.location.pathname).toBe('/here');
      aMomentLater(() => press(done));
      // The page after the set-up is not drawn here; leaving it is enough.
      if (Page === MFASetupPage) await waitFor(() => expect(window.location.pathname).toBe('/profile'));
      else await waitFor(() => expect(shown()).toBeNull());
    });
  });
});

// The window asked in closes as the key shows, and gives the keyboard back to
// the button it came from until the key's own window takes it.
it.each(SECRETS.slice(0, 2))('$what opens no window over itself by a press where the keyboard was before', async ({ ask }) => {
  const asking = () => screen.queryByRole('dialog', { name: /^(?:New API key|(?:Regenerate|Revoke) this key)/ });
  render(<BrowserRouter><ProfilePage /></BrowserRouter>);
  await ask();
  await appears();
  await waitFor(() => expect(asking()).toBeNull());
  for (const name of ['New key', 'Regenerate Party dashboard', 'Revoke Party dashboard']) {
    fireEvent.click(screen.getByRole('button', { name, hidden: true }));
    expect(asking(), name).toBeNull();
  }
  expect(shown()).toBeInTheDocument();
});

const sources = import.meta.glob<string>(['/src/**/*.tsx', '!/src/**/__tests__/**', '!/src/test/**'], { query: '?raw', import: 'default', eager: true });
const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');

/** Copy buttons, by file, whose text can be shown again, or that make a second one of what they are on. */
const NOT_ONCE: Record<string, { buttons: number; why: string }> = {
  '/src/pages/MFASetupPage.tsx': { buttons: 1, why: 'the key of the set-up, which starting again makes anew' },
  '/src/pages/CharacterTemplatesPage.tsx': { buttons: 1, why: 'makes a second template' },
  '/src/components/character/CharacterCard.tsx': { buttons: 1, why: 'makes a second character' },
  '/src/components/campaign/TokenRoster.tsx': { buttons: 1, why: 'makes a second token' },
  '/src/components/campaign/TokenTemplateLibrary.tsx': { buttons: 1, why: 'makes a second template' },
  '/src/components/campaign/CreatureLibrary.tsx': { buttons: 1, why: 'makes a second creature' },
};
/** Files that hold the page for a secret another file draws, or draw the question itself. */
const DRAWN_ELSEWHERE: Record<string, string> = {
  '/src/components/common/ShownOnceGuard.tsx': 'the question',
};

describe('the secrets above', () => {
  it('are in every file with a button that copies, one for each', () => {
    const buttons = Object.fromEntries(Object.entries(sources)
      .map(([file, source]): [string, number] => [file, (code(source).match(/<(?:Clipboard)?Copy\b/g) ?? []).length - (NOT_ONCE[file]?.buttons ?? 0)])
      .filter(([, count]) => count !== 0));
    // A new key and a regenerated one are shown by the same window.
    expect(buttons).toEqual(Object.fromEntries(SECRETS.map(({ file }) => [file, 1])));
  });

  it('are in every file that copies text or asks before one is lost', () => {
    const files = Object.entries(sources)
      .filter(([file, source]) => /\bcopyText\(|\bclipboard\.writeText\(|<ShownOnceGuard\b|\buseShownOnce\(/.test(code(source)) && !(file in DRAWN_ELSEWHERE))
      .map(([file]) => file);
    expect(files.filter((file) => !SECRETS.some((secret) => secret.file === file))).toEqual([]);
  });

  it('are each put away through useOnceSeen', () => {
    expect([...new Set(SECRETS.map(({ file }) => file))].filter((file) => !/\buseOnceSeen\(/.test(code(sources[file])))).toEqual([]);
  });
});
