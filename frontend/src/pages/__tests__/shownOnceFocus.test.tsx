/**
 * Where the keyboard is as a secret shown once comes on the page: on the
 * button that copies it. The form that asked for it goes, and the keyboard was
 * then on nothing. Back on the profile, it is on the part of it that sent the
 * user to set up two-factor authentication.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import MFASection from '@/components/profile/MFASection';
import AdminPage from '../AdminPage';
import MFASetupPage from '../MFASetupPage';
import { aMomentLater } from '@/test/leavingAPage';

const auth = vi.hoisted(() => ({ mfaEnabled: false }));
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'me', displayName: 'Root', platformRole: 'ADMIN', mfaEnabled: auth.mfaEnabled }, authenticated: true, loading: false, refreshUser: vi.fn(async () => undefined), dismissBackupCodesLeft: vi.fn(),
    setupMFA: async () => ({ qrCodeUrl: 'data:image/png;base64,AA', secret: 'SECRETKEY' }),
    completeMFASetup: async () => { auth.mfaEnabled = true; return { backupCodes: ['ABCD-EFGH'] }; },
  }),
}));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('@/contexts/ThemeContext', () => ({ useTheme: () => ({ refreshAppearance: vi.fn() }) }));
vi.mock('@/services/liveConnectionCheck', () => ({ checkLiveConnection: () => () => undefined }));
vi.mock('@/services/api', () => ({ api: {}, default: {} }));
const adminService = vi.hoisted(() => ({ getStats: vi.fn(), getUsers: vi.fn(), getConfig: vi.fn(), createUser: vi.fn(), inviteUser: vi.fn() }));
vi.mock('@/services/admin.service', () => ({ adminService }));

const USER = { id: 'u-9', email: 'new@example.test', displayName: 'New', platformRole: 'USER' };
beforeEach(() => {
  auth.mfaEnabled = false;
  adminService.getStats.mockResolvedValue({ assetBreakdown: [], totalStorageBytes: 0 });
  adminService.getUsers.mockResolvedValue([]);
  adminService.getConfig.mockResolvedValue({ smtp: { configured: true } });
  adminService.createUser.mockResolvedValue({ user: USER, emailSent: false, temporaryPassword: 'SHOWN-ONCE' });
  adminService.inviteUser.mockResolvedValue({ user: USER, expiresInDays: 7 });
});

/** Presses a button with the keyboard on it. */
const press = (button: HTMLElement) => { act(() => button.focus()); fireEvent.click(button); };

/**
 * The page moves the keyboard in an effect, which React runs just after it has
 * drawn the control: a test that finds the control by itself can look between
 * the two.
 */
const reaches = (control: () => HTMLElement) => waitFor(() => expect(control()).toHaveFocus());

describe('creating a user', () => {
  async function create(open: string, send: string) {
    render(<MemoryRouter><AdminPage /></MemoryRouter>);
    fireEvent.click(screen.getByRole('tab', { name: /Users/ }));
    press(await screen.findByRole('button', { name: open }));
    const dialog = await screen.findByRole('dialog', { name: open });
    await waitFor(() => expect(within(dialog).getByLabelText(/Email/)).toHaveFocus());
    fireEvent.change(within(dialog).getByLabelText(/Email/), { target: { value: 'new@example.test' } });
    press(within(dialog).getByRole('button', { name: send }));
    return within(dialog);
  }

  it('puts the keyboard on Copy as the temporary password shows', async () => {
    const dialog = await create('Create User', 'Create User');
    await dialog.findByText('SHOWN-ONCE');
    await reaches(() => dialog.getByRole('button', { name: 'Copy' }));
  });

  it('puts the keyboard on Done where there is no password to copy', async () => {
    const dialog = await create('Invite User', 'Send Invitation');
    await dialog.findByText(/^Invitation sent to/);
    await reaches(() => dialog.getByRole('button', { name: 'Done' }));
  });
});

describe('setting up two-factor authentication', () => {
  const setUp = () => render(
    <MemoryRouter initialEntries={['/set-up']}>
      <Routes>
        <Route path="/set-up" element={<MFASetupPage />} />
        <Route path="/profile" element={<MFASection />} />
      </Routes>
    </MemoryRouter>,
  );

  it('puts the keyboard on Copy all as the backup codes show, and after Done on Backup Codes', async () => {
    setUp();
    fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'MyPassword123!' } });
    press(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.change(await screen.findByPlaceholderText('000000'), { target: { value: '123456' } });
    press(screen.getByRole('button', { name: 'Verify & Enable' }));
    await screen.findByText('ABCD-EFGH');
    await reaches(() => screen.getByRole('button', { name: 'Copy all' }));

    fireEvent.click(screen.getByRole('checkbox'));
    aMomentLater(() => press(screen.getByRole('button', { name: /^Done/ })));
    await reaches(() => screen.getByRole('button', { name: 'Backup Codes' }));
  });

  it('puts the keyboard on Enable after Cancel, and leaves it alone on a visit from elsewhere', async () => {
    const { unmount } = setUp();
    press(screen.getByRole('button', { name: 'Cancel' }));
    await reaches(() => screen.getByRole('button', { name: 'Enable' }));
    unmount();
    render(<MemoryRouter><MFASection /></MemoryRouter>);
    expect(document.body).toHaveFocus();
  });
});
