/**
 * Setting up MFA starts with the current password.
 *
 * The server refuses to begin enrolment without it, so the page asks first and
 * does not request a secret on load. A wrong password is shown on the page,
 * in the server's words, and the person can try again.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import MFASetupPage from '../MFASetupPage';
import type { AuthContextType } from '@/types/user.types';

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: vi.fn(),
}));

import { useAuth } from '@/contexts/AuthContext';

const mockUseAuth = useAuth as ReturnType<typeof vi.fn>;

function authState(overrides: Partial<AuthContextType> = {}): AuthContextType {
  return {
    user: null,
    loading: false,
    authenticated: true,
    mfaPending: false,
    mustChangePassword: false,
    serverUnreachable: false,
    backupCodesLeft: null,
    login: vi.fn(),
    logout: vi.fn(),
    register: vi.fn(),
    verifyMFA: vi.fn(),
    verifyMFAWithBackupCode: vi.fn(),
    cancelMFA: vi.fn(),
    setupMFA: vi.fn(),
    completeMFASetup: vi.fn(),
    disableMFA: vi.fn(),
    changePassword: vi.fn(),
    refreshUser: vi.fn(),
    adoptSession: vi.fn(),
    retryAuthCheck: vi.fn(),
    dismissBackupCodesLeft: vi.fn(),
    ...overrides,
  };
}

function renderPage() {
  return render(
    <MemoryRouter>
      <MFASetupPage />
    </MemoryRouter>
  );
}

/** An axios-shaped rejection, as the API client throws it. */
function apiError(status: number, message: string, code?: string) {
  return Object.assign(new Error(message), { response: { status, data: { message, code } } });
}

describe('MFASetupPage', () => {
  beforeEach(() => mockUseAuth.mockReset());

  it('asks for the current password and does not start enrolment on load', () => {
    const setupMFA = vi.fn();
    mockUseAuth.mockReturnValue(authState({ setupMFA }));
    renderPage();

    expect(screen.getByLabelText('Current password')).toBeInTheDocument();
    expect(setupMFA).not.toHaveBeenCalled();
  });

  it('has the main landmark the skip link goes to', () => {
    mockUseAuth.mockReturnValue(authState({ setupMFA: vi.fn() }));
    renderPage();

    expect(screen.getByRole('main')).toHaveAttribute('id', 'main-content');
  });

  it('starts enrolment with the password and shows the QR code', async () => {
    const setupMFA = vi.fn().mockResolvedValue({ message: 'ok', qrCodeUrl: 'data:image/png;base64,AA', secret: 'SECRETKEY' });
    mockUseAuth.mockReturnValue(authState({ setupMFA }));
    renderPage();

    fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'MyPassword123!' } });
    fireEvent.click(screen.getByRole('button', { name: /continue/i }));

    await waitFor(() => expect(screen.getByAltText('MFA QR Code')).toBeInTheDocument());
    expect(setupMFA).toHaveBeenCalledWith('MyPassword123!');
    expect(screen.getByText('SECRETKEY')).toBeInTheDocument();
  });

  // The server sends each backup code already split, as ABCD-EFGH. The page
  // split it again, so it showed ABCD--EFGH, which the sign-in box refused.
  it('shows each backup code as the server sends it', async () => {
    const setupMFA = vi.fn().mockResolvedValue({ message: 'ok', qrCodeUrl: 'data:image/png;base64,AA', secret: 'SECRETKEY' });
    const completeMFASetup = vi.fn().mockResolvedValue({ message: 'ok', backupCodes: ['ABCD-EFGH', 'JKLM-NPQR'] });
    mockUseAuth.mockReturnValue(authState({ setupMFA, completeMFASetup }));
    renderPage();

    fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'MyPassword123!' } });
    fireEvent.click(screen.getByRole('button', { name: /continue/i }));
    await waitFor(() => expect(screen.getByAltText('MFA QR Code')).toBeInTheDocument());
    fireEvent.change(screen.getByPlaceholderText('000000'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: /verify & enable/i }));

    expect(await screen.findByText('ABCD-EFGH')).toBeInTheDocument();
    expect(screen.getByText('JKLM-NPQR')).toBeInTheDocument();
    expect(screen.queryByText(/--/)).not.toBeInTheDocument();
  });

  it('shows the server\'s reason when the password is wrong, and lets them try again', async () => {
    const setupMFA = vi.fn().mockRejectedValueOnce(apiError(401, 'Incorrect password'));
    mockUseAuth.mockReturnValue(authState({ setupMFA }));
    renderPage();

    fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'wrong' } });
    fireEvent.click(screen.getByRole('button', { name: /continue/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Incorrect password');
    const box = screen.getByLabelText('Current password');
    expect(box).toHaveAttribute('aria-invalid', 'true');
    expect(box).toHaveAccessibleDescription('Incorrect password');
    expect(screen.queryByAltText('MFA QR Code')).not.toBeInTheDocument();
  });
});

describe('the code box of MFA setup', () => {
  it('has a refused code read out, and is described by the refusal', async () => {
    const setupMFA = vi.fn().mockResolvedValue({ message: 'ok', qrCodeUrl: 'data:image/png;base64,AA', secret: 'SECRETKEY' });
    const completeMFASetup = vi.fn().mockRejectedValue(apiError(400, 'That code is not right'));
    mockUseAuth.mockReturnValue(authState({ setupMFA, completeMFASetup }));
    renderPage();
    fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'MyPassword123!' } });
    fireEvent.click(screen.getByRole('button', { name: /continue/i }));
    const box = await screen.findByRole('textbox', { name: 'Verification Code' });
    expect(box).not.toHaveAttribute('aria-invalid', 'true');
    fireEvent.change(box, { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: /verify & enable/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent('That code is not right');
    expect(box).toHaveAttribute('aria-invalid', 'true');
    expect(box).toHaveAccessibleDescription('That code is not right');
  });

  it('is named by the label over it', async () => {
    const setupMFA = vi.fn().mockResolvedValue({ message: 'ok', qrCodeUrl: 'data:image/png;base64,AA', secret: 'SECRETKEY' });
    mockUseAuth.mockReturnValue(authState({ setupMFA }));
    renderPage();
    fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'MyPassword123!' } });
    fireEvent.click(screen.getByRole('button', { name: /continue/i }));

    expect(await screen.findByRole('textbox', { name: 'Verification Code' })).toHaveValue('');
  });
});

describe('a setup that cannot go on', () => {
  const ended = apiError(400, 'This two-factor setup has ended. Start it again.', 'MFA_SETUP_ENDED');
  const signedOut = apiError(401, 'You must be logged in to access this resource', 'NOT_SIGNED_IN');
  const setupMFA = vi.fn();
  const completeMFASetup = vi.fn();

  beforeEach(() => {
    setupMFA.mockReset().mockResolvedValue({ message: 'ok', qrCodeUrl: 'data:image/png;base64,AA', secret: 'SECRETKEY' });
    completeMFASetup.mockReset();
    mockUseAuth.mockReturnValue(authState({ setupMFA, completeMFASetup }));
    renderPage();
  });

  const confirmPassword = () => {
    fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'MyPassword123!' } });
    fireEvent.click(screen.getByRole('button', { name: /continue/i }));
  };
  const sendCode = async () => {
    fireEvent.change(await screen.findByRole('textbox', { name: 'Verification Code' }), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: /verify & enable/i }));
  };

  it('is begun again from the password once the server has ended it, with nothing of it left on the page', async () => {
    completeMFASetup.mockRejectedValue(ended);
    confirmPassword();
    await sendCode();

    expect(await screen.findByRole('alert')).toHaveTextContent('This two-factor setup has ended');
    expect(screen.queryByAltText('MFA QR Code')).not.toBeInTheDocument();
    expect(screen.queryByText('SECRETKEY')).not.toBeInTheDocument();
    const again = screen.getByRole('button', { name: 'Start again' });
    expect(again).toHaveFocus();

    setupMFA.mockResolvedValue({ message: 'ok', qrCodeUrl: 'data:image/png;base64,BB', secret: 'NEWKEY' });
    fireEvent.click(again);
    expect(screen.getByLabelText('Current password')).toHaveValue('');
    confirmPassword();

    expect(await screen.findByText('NEWKEY')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Verification Code' })).toHaveValue('');
  });

  it('has a link to sign in for somebody who is signed out before the code is sent', async () => {
    completeMFASetup.mockRejectedValue(signedOut);
    confirmPassword();
    await sendCode();

    expect(await screen.findByRole('alert')).toHaveTextContent('You are no longer signed in');
    const link = screen.getByRole('link', { name: 'Sign in' });
    expect(link).toHaveAttribute('href', '/auth/login');
    // An effect gives it the focus, which on a busy machine is after the alert is found.
    await waitFor(() => expect(link).toHaveFocus());
    expect(screen.queryByAltText('MFA QR Code')).not.toBeInTheDocument();
  });

  it('has the same link for somebody signed out before the password is sent', async () => {
    setupMFA.mockRejectedValue(signedOut);
    confirmPassword();

    expect(await screen.findByRole('link', { name: 'Sign in' })).toBeInTheDocument();
  });
});
