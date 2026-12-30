/**
 * What somebody typed about accounts, invitations, uploads and imports stays
 * when they turn out to be signed out, as a sheet, a note or a map does
 * (signedOutKeepsText.test.tsx, and signedOutKeepsForms.test.tsx beside the
 * campaign's components).
 *
 * The page went to sign-in and took the form with it. A form that asks for
 * the current password stayed, and said only that one must be logged in.
 */
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expectOnlyTheNotice, wordsOnScreen } from '@/test/onlyTheNotice';
import { standInServer, type Asked, type ServerStandIn } from '@/test/serverStandIn';
import { api } from '@/services/api';
import { isSignedOut } from '@/services/signInEnded';
import { hasUnsavedWork } from '@/services/unsavedWork';
import SignInPanel from '@/components/admin/SignInPanel';
import AssetUploadModal from '@/components/assets/AssetUploadModal';
import CampaignImportDialog from '@/components/campaign/CampaignImportDialog';
import InvitePlayerModal from '@/components/campaign/InvitePlayerModal';
import ImportCharacterModal from '@/components/character/ImportCharacterModal';
import ApiKeysSection from '@/components/profile/ApiKeysSection';
import AdminPage from '@/pages/AdminPage';
import ProfilePage from '@/pages/ProfilePage';
import { AssetType, type AdminSignIn, type ApiKey, type User } from '@/types';
import type { AdminGameSystem, RemovalPreview } from '@/types/adminGameSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID } from '@/test/examplePackage';

const loadPage = vi.fn();
vi.mock('@/services/pageLoad', () => ({ loadPage: (url: string) => loadPage(url) }));

const account = {
  id: 'u-1', email: 'sam@example.test', displayName: 'Sam', bio: '', platformRole: 'USER', mfaEnabled: true, hasPassword: true,
  apiKeysAllowed: true, avatarUrl: null, mayChangeOwnEmail: true,
};
const auth = {
  user: account as unknown as User, authenticated: true, logout: vi.fn(), refreshUser: vi.fn().mockResolvedValue(undefined),
  changePassword: (currentPassword: string, newPassword: string) => api.changePassword({ currentPassword, newPassword }),
  disableMFA: (password: string, token: string) => api.mfaDisable(password, token),
};
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }));
const theme = { appearance: null, applyUserPreferences: vi.fn(), refreshAppearance: vi.fn() };
vi.mock('@/contexts/ThemeContext', () => ({ useTheme: () => theme }));
const toasts = { showToast: vi.fn() };
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => toasts }));
vi.mock('@/services/liveConnectionCheck', () => ({ checkLiveConnection: () => () => undefined }));

const at = '2026-01-01T00:00:00.000Z';
const key: ApiKey = { id: 'key-1', name: 'Dice bot', prefix: 'cvtt_1', permissions: { campaigns: 'read' }, expiresAt: null, lastUsedAt: null, createdAt: at, expired: false } as unknown as ApiKey;
const signIn: AdminSignIn = {
  settings: {
    passwordSignIn: true, openidEnabled: true, issuerUrl: 'https://id.example.com', tokenIssuer: '', authorizationEndpoint: '', tokenEndpoint: '',
    userinfoEndpoint: '', jwksUri: '', clientId: 'cozy', groupsClaim: '', adminGroup: '', userGroup: '', permissionsClaim: '', matchBy: 'none',
    autoRegister: false, autoLaunch: false, skipTwoFactor: false, buttonText: '',
  },
  clientSecretSet: false, openidReady: true, passwordSignIn: true, canTurnOffPasswordSignIn: false,
  redirectUri: 'https://vtt.example.com/api/auth/openid/callback', pinned: [],
};
const settings = { id: 's', instanceName: 'CozyVTT', allowRegistration: false, requireAdminApproval: true, apiKeysEnabled: true, themeId: 'cozy-default', fontId: 'default', customThemeColors: null };
const listed = { ...account, id: 'u-2', email: 'rowan@example.test', displayName: 'Rowan', createdAt: at, isApproved: true, pending: false, lastLoginAt: at };
const system: AdminGameSystem = {
  id: EXAMPLE_ID, builtIn: false, enabled: true, name: 'Brine', version: '1.0.0', authors: [], licenceName: 'CC0', description: null, checksum: EXAMPLE_CHECKSUM,
  importedBy: { id: 'u-1', displayName: 'Sam' }, importedAt: at, updatedAt: at, counts: { campaigns: 1, characters: 0, characterTemplates: 0, creatures: 0 }, previousVersion: null,
};
const onIt: RemovalPreview = {
  counts: {
    campaigns: 1, characters: 0, characterTemplates: 0, creatureTemplates: 0, tokenTemplates: 0, tokens: 0, gmOnlyToNotes: 0, gmOnlyDropped: 0, creatureValuesCut: 0,
    restToGmNotes: 0, restToFurtherSheets: 0, everyValueToGmNotes: 0, notesCreated: 0, furtherCharactersCreated: 0, furtherTemplatesCreated: 0,
  },
  inUse: true, unreadable: false,
};
const archive = {
  campaignName: 'The salt road', exportedFrom: '1.9.0', exportedAt: at, gameSystem: null, mapCount: 1, tokenCount: 0, creatureCount: 0, tokenTemplateCount: 0,
  assetCount: 0, includesAudio: false, totalSizeBytes: 10,
};

/** What the server answers whoever is signed in. */
function answers({ method, path, body }: Asked): unknown {
  const given = (body ?? {}) as Record<string, unknown>;
  if (path.includes('/invitable-users')) return { users: [{ id: 'u-9', displayName: 'Ash', avatarUrl: null }], hasMore: false };
  if (path.includes('/invite')) return { emailSent: false, user: listed, expiresInDays: 7 };
  if (path.includes('/import/preview')) return { preview: archive };
  if (path.includes('/campaigns/import')) return { campaignId: 'c-2', campaignName: 'x', mapCount: 1, tokenCount: 0, creatureCount: 0, tokenTemplateCount: 0 };
  if (path.includes('/campaigns')) return { campaigns: [] };
  if (path.includes('/assets')) return { asset: { id: 'a-1' } };
  if (path.includes('/characters')) return { character: { id: 'ch-1', ...given } };
  if (path.includes('/api-keys/permissions')) return { permissions: [{ id: 'campaigns', name: 'Campaigns', description: '', group: 'play', levels: ['none', 'read', 'write'], inEverything: true }] };
  if (path.includes('/api-keys')) return method === 'GET' ? { apiKeys: [key] } : { apiKey: key, key: 'cvtt_secret' };
  if (path.includes('/admin/sign-in')) return signIn;
  // The dashboard, which the Admin Panel opens on, is not looked at.
  if (path.includes('/admin/stats') || path.includes('/admin/health')) throw new Error('not answered');
  if (path.includes('/removal')) return onIt;
  if (path.includes('/admin/game-systems')) return { systems: [system] };
  if (path.includes('/admin/settings')) return { settings: { ...settings, ...given } };
  if (path.includes('/admin/users')) return { user: listed, emailSent: true };
  if (path.includes('/admin/assets')) return { assets: [], pagination: { total: 0, limit: 50, offset: 0, hasMore: false } };
  if (path.includes('/preferences')) return { preferences: { themeId: 'custom', fontId: 'default', customThemeColors: { primary: '#4a5d4e', accent: '#d4a574', background: '#fff9e6', text: '#1f2937' }, ...given } };
  if (path.endsWith('/api/users')) return { users: [listed] };
  if (path.includes('/users/')) return { user: { ...account, ...given } };
  if (path.endsWith('/auth/openid')) return { openid: { buttonText: 'Sign in' }, passwordSignIn: true };
  if (path.includes('/openid/connect')) return { url: 'https://id.example.com/authorize' };
  if (path.includes('/mfa/backup-codes')) return { backupCodes: ['a-1'] };
  if (path.includes('/config')) return { smtp: { configured: true, host: null, port: 25, user: null, secure: false }, uploadLimits: {}, sessionTimeoutMs: 1, rememberMeTimeoutMs: 1 };
  return {};
}

let server: ServerStandIn;

beforeEach(() => {
  loadPage.mockReset();
  localStorage.clear();
  sessionStorage.clear();
  window.history.pushState({}, '', '/profile');
  server = standInServer(answers);
});

afterEach(() => {
  server.restore();
  window.history.pushState({}, '', '/');
});

const show = (page: ReactElement) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter>{page}</MemoryRouter>
  </QueryClientProvider>
);
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const write = (box: HTMLElement, value: string) => fireEvent.change(box, { target: { value } });
const nothing = () => undefined;
const chooseFile = (file: File) => {
  const picker = document.querySelector('input[type="file"]');
  if (!picker) throw new Error('no box to choose a file in');
  fireEvent.change(picker, { target: { files: [file] } });
};
/** The form a button is in, where a page has more than one with a box of the same name. */
const formOf = (button: string | RegExp): HTMLElement => {
  const form = screen.getByRole('button', { name: button }).closest('form');
  if (!form) throw new Error(`${String(button)} is in no form`);
  return form;
};
const openProfile = async () => {
  show(<ProfilePage />);
  await screen.findByRole('button', { name: 'New key' });
  await screen.findByRole('button', { name: 'Connect' });
};
const openAdmin = async (tab: string) => {
  window.history.pushState({}, '', '/admin');
  show(<AdminPage />);
  fireEvent.click(screen.getByRole('tab', { name: tab }));
};

/** One form: how it is come to and filled in, the box looked at, what is typed there, how it is sent, and its request. */
interface Kind {
  open: () => Promise<unknown>;
  box: () => HTMLElement;
  typed: string;
  save: () => void;
  saved: [method: string, path: string];
}

const PASSWORD = 'Lantern-Quay-41!';
const KINDS: [what: string, kind: Kind][] = [
  ['an invitation', {
    open: async () => {
      show(<InvitePlayerModal campaignId="camp-1" onClose={nothing} onSuccess={nothing} />);
      write(screen.getByLabelText('Search by display name'), 'Ash');
      fireEvent.click(await screen.findByRole('radio', { name: 'Ash' }));
    },
    box: () => screen.getByLabelText('Search by display name'), typed: 'Ash', save: () => press('Send Invitation'), saved: ['POST', '/invite'],
  }],
  ['an upload', {
    open: async () => {
      show(<AssetUploadModal isOpen onClose={nothing} onSuccess={nothing} defaultType={AssetType.TOKEN} defaultCampaignId="camp-1" />);
      chooseFile(new File(['x'], 'heron.png', { type: 'image/png' }));
    },
    box: () => screen.getByLabelText(/Description/), typed: 'A heron, for the marsh', save: () => press(/^Upload/), saved: ['POST', '/assets/upload'],
  }],
  ['a character from a file', {
    open: async () => {
      show(<ImportCharacterModal onClose={nothing} onImport={(made) => api.createCharacter({ ...made })} existingCharacterNames={[]} />);
      chooseFile(new File([JSON.stringify({ cozyVttVersion: '1.0', character: { name: 'Tamsin', gameSystem: 'FIFTH_EDITION', data: { grit: 40 } } })], 'tamsin.json', { type: 'application/json' }));
      await screen.findByText('Character Loaded Successfully');
    },
    box: () => screen.getByDisplayValue(/^Tamsin/), typed: 'Tamsin Reed', save: () => press(/^Import/), saved: ['POST', '/characters'],
  }],
  ['a campaign from an archive', {
    open: async () => {
      show(<CampaignImportDialog isOpen onClose={nothing} onEnded={nothing} />);
      chooseFile(new File(['not a zip'], 'road.cozyvtt'));
      await screen.findByLabelText('Campaign Name');
    },
    box: () => screen.getByLabelText('Campaign Name'), typed: 'The far shore', save: () => press('Import Campaign'), saved: ['POST', '/campaigns/import'],
  }],
  ['the instance’s settings', {
    open: async () => { await openAdmin('Settings'); await screen.findByDisplayValue('CozyVTT'); },
    box: () => screen.getByPlaceholderText('CozyVTT'), typed: 'The Quiet Forge', save: () => press('Save Settings'), saved: ['PUT', '/admin/settings'],
  }],
  ['a new account', {
    open: async () => { await openAdmin('Users'); await screen.findAllByText('Rowan'); press('Create User'); await screen.findByRole('dialog'); write(screen.getByLabelText(/^Email/), 'ash@example.test'); },
    box: () => screen.getByLabelText(/Display Name/), typed: 'Ash', save: () => fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Create User/ })), saved: ['POST', '/admin/users'],
  }],
  ['the sign-in settings', {
    open: async () => { show(<SignInPanel />); write(await screen.findByLabelText('Client ID'), 'the-quiet-forge'); },
    box: () => screen.getByLabelText('Current password'), typed: PASSWORD, save: () => press('Save sign-in settings'), saved: ['PUT', '/admin/sign-in'],
  }],
  ['the id a game system is removed by', {
    open: async () => { await openAdmin('Game Systems'); fireEvent.click(await screen.findByRole('button', { name: 'Remove Brine' })); await screen.findByRole('dialog'); },
    box: () => within(screen.getByRole('dialog')).getByRole('textbox'), typed: EXAMPLE_ID,
    save: () => fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' })), saved: ['DELETE', `/admin/game-systems/${EXAMPLE_ID}`],
  }],
  ['a new API key', {
    open: async () => { show(<ApiKeysSection />); await screen.findByText('Dice bot'); press('New key'); write(screen.getByLabelText('Current password'), PASSWORD); },
    box: () => screen.getByLabelText('Name'), typed: 'The Quiet Forge', save: () => press('Create key'), saved: ['POST', '/api-keys'],
  }],
  ['an API key’s new name', {
    open: async () => { show(<ApiKeysSection />); await screen.findByText('Dice bot'); press('Edit Dice bot'); },
    box: () => screen.getByLabelText('Name'), typed: 'The Quiet Forge', save: () => press('Save changes'), saved: ['PATCH', '/api-keys/key-1'],
  }],
  ['the password an API key is made again with', {
    open: async () => { show(<ApiKeysSection />); await screen.findByText('Dice bot'); press('Regenerate Dice bot'); },
    box: () => screen.getByLabelText('Current password'), typed: PASSWORD, save: () => press('Regenerate'), saved: ['POST', '/regenerate'],
  }],
  ['a new email address', {
    open: async () => { await openProfile(); press(/^Change Email/i); write(within(formOf('Change Email')).getByLabelText(/^Current Password/), PASSWORD); },
    box: () => screen.getByLabelText('New Email Address'), typed: 'quiet.forge@example.test', save: () => press('Change Email'), saved: ['PUT', '/users/u-1'],
  }],
  ['the password a provider is connected with', {
    open: openProfile,
    box: () => within(formOf('Connect')).getByLabelText(/^Current Password/), typed: PASSWORD, save: () => press('Connect'), saved: ['POST', '/openid/connect'],
  }],
  ['a new password', {
    open: async () => { await openProfile(); write(screen.getByLabelText('New Password'), PASSWORD); write(screen.getByLabelText('Confirm New Password'), PASSWORD); },
    box: () => within(formOf('Change Password')).getByLabelText(/^Current Password/), typed: 'Marsh-Heron-12!', save: () => press('Change Password'), saved: ['POST', '/auth/change-password'],
  }],
  ['turning off two-factor authentication', {
    open: async () => { await openProfile(); press('Disable'); write(screen.getByLabelText('Authentication Code'), '123456'); },
    box: () => within(formOf('Disable MFA')).getByLabelText(/^Current Password/), typed: PASSWORD, save: () => press('Disable MFA'), saved: ['POST', '/mfa/disable'],
  }],
  ['new backup codes', {
    open: async () => { await openProfile(); press('Backup Codes'); },
    box: () => screen.getByPlaceholderText('Enter your password'), typed: PASSWORD, save: () => fireEvent.submit(screen.getByPlaceholderText('Enter your password')), saved: ['POST', '/mfa/backup-codes'],
  }],
  ['deleting the account', {
    open: async () => { await openProfile(); press('Delete Account'); write(screen.getByLabelText('Type DELETE to confirm'), 'DELETE'); },
    box: () => screen.getByLabelText('Your Password'), typed: PASSWORD, save: () => fireEvent.submit(screen.getByLabelText('Your Password')), saved: ['DELETE', '/auth/account'],
  }],
];

const valueOf = (box: HTMLElement) => (box as HTMLInputElement | HTMLTextAreaElement).value;
const stored = () => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]);
const signInAgain = async () => {
  server.signedIn = true;
  // The page listens for it once it has said so, which is a moment after the words are there.
  await waitFor(() => { window.dispatchEvent(new Event('focus')); expect(isSignedOut()).toBe(false); });
};

describe.each(KINDS)('%s, sent while signed out', (_what, { open, box, typed, save, saved }) => {
  it('stays on screen, and is sent as it is once signed in again', async () => {
    const sent = () => server.requests(...saved).filter(({ path }) => path.endsWith(saved[1]));
    await open();
    write(box(), typed);
    toasts.showToast.mockClear();
    const before = wordsOnScreen();
    server.signedIn = false;
    save();

    await expectOnlyTheNotice(before, toasts.showToast);
    expect(screen.getByRole('link', { name: 'Sign in in a new tab' })).toHaveAttribute('target', '_blank');
    expect(sent()).toHaveLength(1);
    expect(loadPage).not.toHaveBeenCalled();
    expect(valueOf(box())).toBe(typed);
    // A password is kept nowhere but in its box.
    expect(stored()).not.toContain(typed);
    expect(stored()).not.toContain(PASSWORD);

    await signInAgain();
    expect(screen.queryByRole('link', { name: 'Sign in in a new tab' })).toBeNull();
    expect(valueOf(box())).toBe(typed);
    save();
    await waitFor(() => expect(sent()).toHaveLength(2));
    // Connect goes on to the provider's page.
    expect(loadPage.mock.calls.flat().filter((url) => String(url).startsWith('/auth'))).toEqual([]);
  });
});

describe('a page with nothing typed on it', () => {
  it('goes to sign-in as before', async () => {
    await openProfile();
    expect(hasUnsavedWork()).toBe(false);
    server.signedIn = false;
    fireEvent.click(screen.getByRole('button', { name: 'Revoke Dice bot' }));
    fireEvent.click(screen.getByRole('button', { name: 'Revoke' }));
    await waitFor(() => expect(loadPage).toHaveBeenCalledWith(expect.stringContaining('/auth/login')));
  });

  it('shows a wrong password as one, and stays signed in', async () => {
    show(<SignInPanel />);
    write(await screen.findByLabelText('Client ID'), 'the-quiet-forge');
    write(screen.getByLabelText('Current password'), PASSWORD);
    server.refuseWith = { error: 'Authentication Failed', message: 'Current password is incorrect' };
    server.signedIn = false;
    press('Save sign-in settings');
    expect(await screen.findByText('Current password is incorrect')).toBeInTheDocument();
    expect(isSignedOut()).toBe(false);
    expect(screen.queryByRole('link', { name: 'Sign in in a new tab' })).toBeNull();
  });
});

describe('the instance’s settings, with another tab of the Admin Panel opened', () => {
  it('stay as they were typed', async () => {
    await openAdmin('Settings');
    write(await screen.findByDisplayValue('CozyVTT'), 'The Quiet Forge');
    server.signedIn = false;
    fireEvent.click(screen.getByRole('tab', { name: 'Users' }));
    expect(await screen.findByText(/signed out/i)).toBeInTheDocument();
    expect(loadPage).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('tab', { name: 'Settings' }));
    expect(screen.getByDisplayValue('The Quiet Forge')).toBeInTheDocument();
  });
});

describe('the email address typed to delete an account', () => {
  it('stays, with the panel it is in', async () => {
    await openAdmin('Users');
    fireEvent.click((await screen.findAllByRole('button', { name: /Delete/ }))[0]);
    write(await screen.findByPlaceholderText('rowan@example.test'), 'rowan@example.test');
    toasts.showToast.mockClear();
    const before = wordsOnScreen();
    server.signedIn = false;
    press('Delete');
    await expectOnlyTheNotice(before, toasts.showToast);
    expect(loadPage).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue('rowan@example.test')).toBeInTheDocument();
  });
});

describe('colours and a font, which save themselves', () => {
  const colour = () => screen.getAllByDisplayValue('#4a5d4e')[0];
  const saves = () => server.requests('PUT', '/preferences').map(({ body }) => (body as { customThemeColors?: { primary?: string } }).customThemeColors?.primary);

  it('stay on screen, and are saved by themselves once signed in again', async () => {
    await openProfile();
    await waitFor(() => expect(colour()).toBeInTheDocument());
    toasts.showToast.mockClear();
    server.signedIn = false;
    write(colour(), '#112233');
    const before = wordsOnScreen();

    await expectOnlyTheNotice(before, toasts.showToast);
    expect(saves()).toEqual(['#112233']);
    expect(loadPage).not.toHaveBeenCalled();
    expect(screen.getAllByDisplayValue('#112233').length).toBeGreaterThan(0);

    await signInAgain();
    await waitFor(() => expect(saves()).toEqual(['#112233', '#112233']));
    await waitFor(() => expect(hasUnsavedWork()).toBe(false));
    expect(screen.queryByText(/signed out/i)).toBeNull();
    expect(screen.getAllByDisplayValue('#112233').length).toBeGreaterThan(0);
  });
});
