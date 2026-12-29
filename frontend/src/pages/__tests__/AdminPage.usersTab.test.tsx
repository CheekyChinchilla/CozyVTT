/**
 * The Users tab offers Invite, an emailed link to set a password, for an
 * account nobody has signed in to yet. An account the sign-in provider
 * made has no password to set, so it is not offered there.
 *
 * Each permission badge in a row is named for its account and says whether
 * it is on, so a screen reader tells one row's badge from another's.
 *
 * Every button in a row is big enough for a finger on a touch screen.
 */
import { it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import type { AdminListedUser } from '@/types';
import { PlatformRole } from '@/types';
import { watchRowDraws } from '@/test/rowDraws';
import AdminPage from '../AdminPage';

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'admin-1', displayName: 'Root', platformRole: 'ADMIN' } }),
}));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('@/contexts/ThemeContext', () => ({ useTheme: () => ({ refreshAppearance: vi.fn() }) }));

const never = (id: string, displayName: string, hasPassword: boolean) =>
  ({
    id, email: `${id}@example.test`, displayName, platformRole: PlatformRole.USER,
    isApproved: false, mfaEnabled: false, createdAt: '2026-01-01T00:00:00.000Z', lastLoginAt: null, hasPassword,
  }) as unknown as AdminListedUser;

const adminService = vi.hoisted(() => ({ getStats: vi.fn(), getUsers: vi.fn(), getConfig: vi.fn() }));
vi.mock('@/services/admin.service', () => ({ adminService }));
vi.mock('@/services/liveConnectionCheck', () => ({ checkLiveConnection: () => () => undefined }));
vi.mock('@/services/api', () => {
  const api = { listAssets: vi.fn().mockResolvedValue({ assets: [], pagination: { total: 0 } }) };
  return { api, default: api };
});

beforeEach(() => {
  vi.clearAllMocks();
  adminService.getStats.mockResolvedValue({ assetBreakdown: [], totalStorageBytes: 0 });
  adminService.getUsers.mockResolvedValue([never('u-2', 'Sam Invited', true), never('u-3', 'Wren Provider', false)]);
  adminService.getConfig.mockResolvedValue({ smtp: { configured: true } });
});

it('offers Invite for an account with a password to set, and not for one the provider made', async () => {
  render(
    <MemoryRouter>
      <AdminPage />
    </MemoryRouter>
  );
  await userEvent.click(screen.getByRole('tab', { name: 'Users' }));
  const row = async (name: string) => (await screen.findByText(name)).closest('tr')!;
  expect(within(await row('Sam Invited')).getByRole('button', { name: 'Invite Sam Invited again' })).toBeInTheDocument();
  expect(within(await row('Wren Provider')).queryByRole('button', { name: 'Invite Wren Provider again' })).not.toBeInTheDocument();
});

it('names each permission badge for its account, and says whether it is on', async () => {
  adminService.getUsers.mockResolvedValue([{ ...never('u-2', 'Sam Invited', true), globalAssetManager: true, templateEditor: false, apiKeysEnabled: true }]);
  render(
    <MemoryRouter>
      <AdminPage />
    </MemoryRouter>
  );
  await userEvent.click(screen.getByRole('tab', { name: 'Users' }));
  expect(await screen.findByRole('button', { name: 'Global Assets, Sam Invited' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: 'Templates, Sam Invited' })).toHaveAttribute('aria-pressed', 'false');
  expect(screen.getByRole('button', { name: 'API Keys, Sam Invited' })).toHaveAttribute('aria-pressed', 'true');
});

it('makes every button in a row big enough for a finger', async () => {
  adminService.getUsers.mockResolvedValue([
    { ...never('u-2', 'Sam Invited', true), mfaEnabled: true, signInLockedUntil: '2026-01-02T00:00:00.000Z' },
  ]);
  render(
    <MemoryRouter>
      <AdminPage />
    </MemoryRouter>
  );
  await userEvent.click(screen.getByRole('tab', { name: 'Users' }));
  const row = (await screen.findByText('Sam Invited')).closest('tr')!;
  const buttons = within(row).getAllByRole('button');
  expect(buttons).toHaveLength(10);
  for (const button of buttons) expect(button, button.textContent ?? '').toHaveClass('touch-target');
  // Four badges at that size, one under another, would make a row five times as tall: they keep one line.
  expect(within(row).getByRole('button', { name: 'Global Assets, Sam Invited' }).parentElement).toHaveClass('pointer-coarse:flex-nowrap');
});

// The badge does nothing in your own row, and at six tenths its word was 2.45:1.
it('shows your own role as plainly as anyone else\'s, and does not offer to change it', async () => {
  adminService.getUsers.mockResolvedValue([
    { ...never('admin-1', 'Root', true), platformRole: PlatformRole.ADMIN },
    { ...never('u-4', 'Ash Second', true), platformRole: PlatformRole.ADMIN },
  ]);
  render(
    <MemoryRouter>
      <AdminPage />
    </MemoryRouter>
  );
  await userEvent.click(screen.getByRole('tab', { name: 'Users' }));
  const own = await screen.findByRole('button', { name: 'Change role of Root (currently ADMIN)' });
  const others = screen.getByRole('button', { name: 'Change role of Ash Second (currently ADMIN)' });
  const look = (badge: HTMLElement) => [...badge.classList].filter((name) => !name.startsWith('cursor-'));
  expect(own).toBeDisabled();
  expect(look(own)).toEqual(look(others));
  expect(own.className).not.toMatch(/\bopacity-/);
});

// A panel opened under one row, or one badge pressed, drew every account.
it('draws no account again but the one that is acted on', async () => {
  const many = Array.from({ length: 30 }, (_, i) => never(`u-${i}`, `Sam ${i}`, true));
  const drawn = watchRowDraws(many, 'createdAt');
  adminService.getUsers.mockResolvedValue(many);
  render(
    <MemoryRouter>
      <AdminPage />
    </MemoryRouter>
  );
  fireEvent.click(screen.getByRole('tab', { name: 'Users' }));
  await screen.findByText('Sam 29');
  drawn();

  fireEvent.click(screen.getByRole('button', { name: /reset password: Sam 7$/ }));
  await screen.findByText(/Reset password for/i);
  expect(drawn()).toBe(0);
});

// The list is every account on the instance, and all of them were drawn again at each letter.
it('draws no account again for a letter in the search box or in the email that confirms a delete', async () => {
  const many = Array.from({ length: 30 }, (_, i) => never(`u-${i}`, `Sam ${i}`, true));
  const drawn = watchRowDraws(many, 'createdAt');
  adminService.getUsers.mockResolvedValue(many);
  render(
    <MemoryRouter>
      <AdminPage />
    </MemoryRouter>
  );
  fireEvent.click(screen.getByRole('tab', { name: 'Users' }));
  await screen.findByText('Sam 29');
  fireEvent.click(screen.getByRole('button', { name: /^Delete.*Sam 7$/ }));
  const confirm = await screen.findByPlaceholderText('u-7@example.test');
  drawn();

  fireEvent.change(confirm, { target: { value: 'u-7@example' } });
  expect(drawn()).toBe(0);

  const search = screen.getByPlaceholderText('Search by name or email...');
  fireEvent.change(search, { target: { value: 'Sam 1' } });
  expect(drawn()).toBe(0);
  await waitFor(() => expect(screen.queryByText('Sam 2')).toBeNull());
  expect(screen.getByText('Sam 12')).toBeInTheDocument();
});
