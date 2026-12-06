/**
 * The Users tab offers Invite, an emailed link to set a password, for an
 * account nobody has signed in to yet. An account the sign-in provider
 * made has no password to set, so it is not offered there.
 *
 * Each permission badge in a row is named for its account and says whether
 * it is on, so a screen reader tells one row's badge from another's.
 */
import { it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import type { AdminListedUser } from '@/types';
import { PlatformRole } from '@/types';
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
  const api = { listAssets: vi.fn() };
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
  expect(within(await row('Sam Invited')).getByRole('button', { name: 'Invite' })).toBeInTheDocument();
  expect(within(await row('Wren Provider')).queryByRole('button', { name: 'Invite' })).not.toBeInTheDocument();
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
