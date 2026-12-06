/**
 * With "Skip the CozyVTT sign-in page" on, the front page sends a
 * signed-out visitor on to the sign-in page, which goes to the provider.
 * Someone who has just signed out stays on the front page.
 */

import { it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import type { SignInOptions } from '@/types';

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ authenticated: false, loading: false }),
  AuthProvider: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock('@/contexts/ThemeContext', () => ({
  useTheme: () => ({ mascotUrl: '/mascot.png' }),
  ThemeProvider: ({ children }: { children: React.ReactNode }) => children,
}));
const h = vi.hoisted(() => ({ options: vi.fn<() => Promise<SignInOptions>>() }));
vi.mock('@/services/api', () => {
  const api = {
    checkSetupStatus: () => Promise.resolve({ needsSetup: false }),
    getRegistrationStatus: () => Promise.resolve({ allowRegistration: false }),
    getSignInOptions: h.options,
  };
  return { api, default: api };
});

import { WelcomePage } from '@/App';
import { rememberSignedOut } from '@/services/signedOut';

const open = () =>
  render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={<WelcomePage />} />
        <Route path="/auth/login" element={<p>Sign-in page</p>} />
      </Routes>
    </MemoryRouter>
  );

const SKIPS: SignInOptions = { passwordSignIn: true, openid: { autoLaunch: true, buttonText: 'Sign in with the guild' } };

beforeEach(() => {
  sessionStorage.clear();
  h.options.mockReset();
});

it('goes on to the sign-in page when the provider is opened directly', async () => {
  h.options.mockResolvedValue(SKIPS);
  open();
  expect(await screen.findByText('Sign-in page')).toBeInTheDocument();
});

it('stays for someone who has just signed out', async () => {
  h.options.mockResolvedValue(SKIPS);
  rememberSignedOut();
  open();
  expect(await screen.findByRole('button', { name: 'Sign In' })).toBeInTheDocument();
});

it('stays when the setting is off, and when the server could not say', async () => {
  h.options.mockResolvedValue({ passwordSignIn: true, openid: { autoLaunch: false, buttonText: 'Sign in with the guild' } });
  const first = open();
  expect(await screen.findByRole('button', { name: 'Sign In' })).toBeInTheDocument();
  first.unmount();
  h.options.mockImplementation(() => Promise.reject(new Error('offline')));
  open();
  expect(await screen.findByRole('button', { name: 'Sign In' })).toBeInTheDocument();
});
