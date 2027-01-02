/**
 * The notice telling an administrator to turn on two-factor authentication
 * goes once it is on. The page kept the date it had been given at sign-in, so
 * every page went on showing the notice until a reload.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import ProtectedRoute from '@/components/ProtectedRoute';
import { PlatformRole, type User } from '@/types/user.types';
import { AuthProvider, useAuth } from '../AuthContext';

const getCurrentUser = vi.fn<() => Promise<User>>();
const completeMFASetup = vi.fn<(token: string) => Promise<{ message: string; backupCodes: string[] }>>();

vi.mock('@/services/auth.service', () => ({
  authService: {
    getCurrentUser: () => getCurrentUser(),
    completeMFASetup: (token: string) => completeMFASetup(token),
  },
}));

const admin: User = {
  id: 'admin-1', email: 'admin@example.test', displayName: 'Root', platformRole: PlatformRole.ADMIN, globalAssetManager: false,
  templateEditor: false, mfaEnabled: false, adminMfaDeadline: '2027-01-01T00:00:00.000Z', mustChangePassword: false, avatarUrl: null,
  bio: null, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', lastLoginAt: null,
};
const codes = { message: 'ok', backupCodes: ['ABCD-EFGH', 'JKLM-NPQR'] };

let auth: ReturnType<typeof useAuth>;
function Probe() {
  auth = useAuth();
  return <p>{auth.user?.displayName}</p>;
}

/** Sign the administrator in, on a page that shows the notice. */
async function signedIn() {
  render(<MemoryRouter><AuthProvider><ProtectedRoute><Probe /></ProtectedRoute></AuthProvider></MemoryRouter>);
  await screen.findByRole('link', { name: 'Set it up now' });
}
const notice = () => screen.queryByRole('link', { name: 'Set it up now' });

beforeEach(() => {
  getCurrentUser.mockReset().mockResolvedValueOnce(admin);
  completeMFASetup.mockReset().mockResolvedValue(codes);
});
afterEach(() => vi.restoreAllMocks());

describe('finishing two-factor set-up', () => {
  it('takes the notice away at once and hands over the backup codes, before the account is read again', async () => {
    await signedIn();
    getCurrentUser.mockReturnValue(new Promise(() => undefined));
    await act(async () => { expect(await auth.completeMFASetup('123456')).toEqual(codes); });
    expect(notice()).toBeNull();
    expect(auth.user).toMatchObject({ mfaEnabled: true, adminMfaDeadline: null, mfaBackupCodesRemaining: 2 });
  });

  it('reads the account again', async () => {
    await signedIn();
    getCurrentUser.mockResolvedValue({ ...admin, displayName: 'Root as stored', mfaEnabled: true, adminMfaDeadline: null });
    await act(async () => { await auth.completeMFASetup('123456'); });
    await waitFor(() => expect(screen.getByText('Root as stored')).toBeInTheDocument());
    expect(notice()).toBeNull();
  });

  it('stays finished, with its codes, where the account cannot be read', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await signedIn();
    getCurrentUser.mockRejectedValue(new Error('no answer'));
    await act(async () => { expect(await auth.completeMFASetup('123456')).toEqual(codes); });
    await waitFor(() => expect(said).toHaveBeenCalled());
    expect(auth.user?.mfaEnabled).toBe(true);
    expect(notice()).toBeNull();
  });

  it('leaves the notice where the code is refused', async () => {
    await signedIn();
    completeMFASetup.mockRejectedValue(new Error('refused'));
    await act(async () => { await expect(auth.completeMFASetup('000000')).rejects.toThrow('refused'); });
    expect(notice()).not.toBeNull();
    expect(getCurrentUser).toHaveBeenCalledTimes(1);
  });
});
