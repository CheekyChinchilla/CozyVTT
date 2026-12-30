/**
 * After a restore, Go to Login opens the sign-in page. It sent the admin to
 * /login, which is not a page, so they landed on the welcome page and had to
 * find the sign-in link.
 *
 * A refused restore says so where it was asked for, with the file still
 * chosen.
 */
import { it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import AdminPage from '../AdminPage';

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'admin-1', displayName: 'Root', platformRole: 'ADMIN' } }),
}));
vi.mock('@/contexts/ToastContext', () => ({
  useToast: () => ({ showToast: vi.fn() }),
}));
vi.mock('@/contexts/ThemeContext', () => ({
  useTheme: () => ({ refreshAppearance: vi.fn() }),
}));

const adminService = vi.hoisted(() => ({
  getStats: vi.fn(),
  listBackups: vi.fn(),
  restoreBackup: vi.fn(),
}));
vi.mock('@/services/admin.service', () => ({ adminService }));
// The status card's check of live connections would open a real socket.
vi.mock('@/services/liveConnectionCheck', () => ({ checkLiveConnection: () => () => undefined }));
vi.mock('@/services/api', () => ({ api: {}, default: {} }));

beforeEach(() => {
  vi.clearAllMocks();
  adminService.getStats.mockResolvedValue({ assetBreakdown: [], totalStorageBytes: 0 });
  adminService.listBackups.mockResolvedValue([]);
  adminService.restoreBackup.mockResolvedValue({
    message: 'Restore complete.',
    safetyBackup: 'backup-2026-10-10T12-00-00.zip',
    apiKeys: 'API keys are as the backup held them. Review API keys on this instance in the Settings tab.',
  });
});

/** Choose a backup in the Backups tab and restore it. */
async function restoreABackup(): Promise<void> {
  render(
    <MemoryRouter>
      <AdminPage />
    </MemoryRouter>
  );
  await userEvent.click(screen.getByRole('tab', { name: /Backups/ }));
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  expect(input).not.toBeNull();
  fireEvent.change(input!, { target: { files: [new File(['zip'], 'backup.zip', { type: 'application/zip' })] } });
  await userEvent.click(await screen.findByRole('button', { name: /Restore Instance/ }));
  await userEvent.click(await screen.findByRole('button', { name: 'Restore Backup' }));
}

it('points Go to Login at the sign-in page', async () => {
  await restoreABackup();

  const login = await screen.findByRole('link', { name: 'Go to Login' });
  expect(login).toHaveAttribute('href', '/auth/login');
  // The backup's API keys came back with it; the page says to review them.
  expect(screen.getByText(/Review API keys on this instance in the Settings tab/)).toBeInTheDocument();
  expect(screen.getByText('Your session has ended. Sign in again.')).toBeInTheDocument();
});

const refusedWith = (status: number, data: { code?: string; message: string }) => Object.assign(new Error('Refused'), { response: { status, data } });

it('says a restore refused because the sign-in ended restored nothing, with a way to sign in and the file kept', async () => {
  const message = 'Your sign-in ended before the database was replaced, so nothing was restored. Sign in again, then restore the backup.';
  adminService.restoreBackup.mockRejectedValueOnce(refusedWith(401, { code: 'NOT_SIGNED_IN', message }));
  await restoreABackup();

  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent(message);
  const signIn = within(alert).getByRole('link', { name: 'Open the sign-in page in a new tab' });
  expect(signIn).toHaveAttribute('href', '/auth/login');
  expect(signIn).toHaveAttribute('target', '_blank');
  expect(screen.getByText(/backup\.zip/)).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Go to Login' })).not.toBeInTheDocument();

  // Signed in again in the other tab, the same file goes through.
  await userEvent.click(screen.getByRole('button', { name: /Restore Instance/ }));
  await userEvent.click(await screen.findByRole('button', { name: 'Restore Backup' }));
  expect(await screen.findByRole('link', { name: 'Go to Login' })).toBeInTheDocument();
  expect(adminService.restoreBackup).toHaveBeenCalledTimes(2);
});

it('offers no sign-in where the restore was refused for another reason', async () => {
  adminService.restoreBackup.mockRejectedValueOnce(refusedWith(403, { message: 'You are no longer an administrator, so nothing was restored.' }));
  await restoreABackup();

  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('nothing was restored');
  expect(within(alert).queryByRole('link')).not.toBeInTheDocument();
});
