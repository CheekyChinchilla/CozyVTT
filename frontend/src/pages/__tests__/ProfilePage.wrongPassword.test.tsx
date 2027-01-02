/**
 * A mistyped current password on the Profile page is said on the form.
 *
 * The server answers it 401 "Current password is incorrect". The API client
 * took that for a lost sign-in and sent the page to sign in, so the user saw
 * no error, lost the form, and could not tell whether the password had
 * changed. The request here goes through the real API client and service,
 * with only the transport stubbed.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { AxiosError, type AxiosInstance, type InternalAxiosRequestConfig } from 'axios';

const handleUnauthorized = vi.fn();
vi.mock('@/services/unsavedWork', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/unsavedWork')>()),
  handleUnauthorized: (...args: unknown[]) => handleUnauthorized(...args),
}));

import { api } from '@/services/api';
import { authService } from '@/services/auth.service';
import ProfilePage from '../ProfilePage';

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'u-1', email: 'sam@example.test', displayName: 'Sam', platformRole: 'USER', mfaEnabled: false, avatarUrl: null },
    logout: vi.fn(),
    refreshUser: vi.fn(),
    changePassword: (current: string, next: string) => authService.changePassword(current, next),
  }),
}));
vi.mock('@/contexts/ThemeContext', () => ({
  useTheme: () => ({ appearance: null, applyUserPreferences: vi.fn() }),
}));
vi.mock('@/hooks/queries', () => ({
  useServerConfigQuery: () => ({ data: undefined }),
}));
vi.mock('@/components/profile/MFASection', () => ({ default: () => null }));
vi.mock('@/components/profile/ApiKeysSection', () => ({ default: () => null }));

const client = (api as unknown as { client: AxiosInstance }).client;
const originalAdapter = client.defaults.adapter;

afterEach(() => {
  client.defaults.adapter = originalAdapter;
  window.history.pushState({}, '', '/');
});

/** Fill a box in one go, as a password manager or a paste does: each letter typed would draw the whole page. */
async function fill(placeholder: string, text: string) {
  await userEvent.click(screen.getByPlaceholderText(placeholder));
  await userEvent.paste(text);
}

describe('what Change Password says', () => {
  it('ties a second password that differs to its box', async () => {
    client.defaults.adapter = async (config: InternalAxiosRequestConfig) => ({
      data: { preferences: {} }, status: 200, statusText: 'OK', headers: {}, config,
    });
    render(
      <MemoryRouter initialEntries={['/profile']}>
        <ProfilePage />
      </MemoryRouter>
    );
    const repeat = screen.getByPlaceholderText('Repeat new password');
    await fill('At least 12 characters', 'Another1!Password');
    await fill('Repeat new password', 'Another1!Passwor');

    expect(repeat).toHaveAttribute('aria-invalid', 'true');
    expect(repeat).toHaveAccessibleDescription('Passwords do not match');
    // It changes with each letter typed, so it does not interrupt.
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await userEvent.type(repeat, 'd');
    expect(repeat).toHaveValue('Another1!Password');
    expect(repeat).not.toHaveAttribute('aria-invalid', 'true');
  });

  it('says a change that went through in a region already in the page', async () => {
    client.defaults.adapter = async (config: InternalAxiosRequestConfig) => ({
      data: { preferences: {} }, status: 200, statusText: 'OK', headers: {}, config,
    });
    render(
      <MemoryRouter initialEntries={['/profile']}>
        <ProfilePage />
      </MemoryRouter>
    );
    const regions = Array.from(document.querySelectorAll('[aria-live="polite"]'));
    await fill('Current password', 'MyPassword123!');
    await fill('At least 12 characters', 'Another1!Password');
    await fill('Repeat new password', 'Another1!Password');
    await userEvent.click(screen.getByRole('button', { name: 'Change Password' }));

    const note = await screen.findByText('Password changed successfully!');
    expect(regions.some((region) => region.contains(note))).toBe(true);
  });
});

describe('Change Password with a wrong current password', () => {
  it('stays on the page and shows the server\'s message', async () => {
    window.history.pushState({}, '', '/profile');
    client.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
      if (config.url === '/api/auth/change-password') {
        throw new AxiosError('Unauthorized', 'ERR_BAD_REQUEST', config, null, {
          status: 401,
          statusText: 'Unauthorized',
          data: { error: 'Authentication Failed', message: 'Current password is incorrect' },
          headers: {},
          config,
        });
      }
      return { data: { preferences: {} }, status: 200, statusText: 'OK', headers: {}, config };
    };

    render(
      <MemoryRouter initialEntries={['/profile']}>
        <ProfilePage />
      </MemoryRouter>
    );
    await fill('Current password', 'Mistyped1!Password');
    await fill('At least 12 characters', 'Another1!Password');
    await fill('Repeat new password', 'Another1!Password');
    await userEvent.click(screen.getByRole('button', { name: 'Change Password' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Current password is incorrect');
    expect(handleUnauthorized).not.toHaveBeenCalled();
    expect(screen.getByPlaceholderText('Current password')).toHaveValue('Mistyped1!Password');
  });
});
