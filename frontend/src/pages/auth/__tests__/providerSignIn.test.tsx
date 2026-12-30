/**
 * The sign-in page with an OpenID Connect provider: its button, going straight
 * to it and when not to, and what went wrong there.
 */

import { beforeEach, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { forgetSignedOut, rememberSignedOut } from '@/services/signedOut';
import type { SignInOptions } from '@/types';

const loadPage = vi.fn();
vi.mock('@/services/pageLoad', async (original) => ({
  ...await original<typeof import('@/services/pageLoad')>(),
  loadPage: (url: string) => loadPage(url),
}));
const auth = vi.hoisted(() => ({ authenticated: false, loading: false, mfaPending: false, login: vi.fn() }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }));
const api = vi.hoisted(() => ({ getRegistrationStatus: vi.fn(), getSignInOptions: vi.fn() }));
vi.mock('@/services/api', () => ({ api }));

import LoginPage from '../LoginPage';

function open(address: string, options: Partial<SignInOptions> = {}, provider = {}) {
  api.getSignInOptions.mockResolvedValue({ passwordSignIn: true, openid: { autoLaunch: false, buttonText: '', ...provider }, ...options });
  return render(
    <MemoryRouter initialEntries={[address]}>
      <LoginPage />
    </MemoryRouter>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  auth.loading = false;
  api.getRegistrationStatus.mockResolvedValue({ allowRegistration: false });
});

it('shows a button for the provider, going back to the page asked for', async () => {
  open('/auth/login?next=%2Fcampaigns%2F7');
  const button = await screen.findByRole('link', { name: 'Sign in with your provider' });
  expect(button).toHaveAttribute('href', '/api/auth/openid/login?next=%2Fcampaigns%2F7');
  expect(screen.getByLabelText('Password')).toBeInTheDocument();
  expect(loadPage).not.toHaveBeenCalled();
});

it('words the button as the administrator did', async () => {
  open('/auth/login', {}, { buttonText: 'Sign in with Hearth' });
  expect(await screen.findByRole('link', { name: 'Sign in with Hearth' })).toBeInTheDocument();
});

it('has no password form while passwords are off', async () => {
  open('/auth/login', { passwordSignIn: false });
  await screen.findByRole('link', { name: 'Sign in with your provider' });
  expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
});

it('goes straight to the provider when asked to, once it knows nobody is signed in', async () => {
  auth.loading = true;
  const page = open('/auth/login', {}, { autoLaunch: true });
  await screen.findByRole('link', { name: 'Sign in with your provider' });
  expect(loadPage).not.toHaveBeenCalled();
  auth.loading = false;
  page.rerender(
    <MemoryRouter initialEntries={['/auth/login']}>
      <LoginPage />
    </MemoryRouter>
  );
  await waitFor(() => expect(loadPage).toHaveBeenCalledWith('/api/auth/openid/login?next=%2Fdashboard'));
});

it('stays when the address says so or has an error to show', async () => {
  const stays = async (address: string) => {
    const page = open(address, {}, { autoLaunch: true });
    await screen.findByRole('link', { name: 'Sign in with your provider' });
    expect(loadPage).not.toHaveBeenCalled();
    page.unmount();
  };
  await stays('/auth/login?autoLaunch=0');
  await stays('/auth/login?openid_error=no_group');
  open('/auth/login', {}, { autoLaunch: true });
  await waitFor(() => expect(loadPage).toHaveBeenCalledTimes(1));
});

// A provider that is still signed in would sign the same person straight
// back in, so a reload after Sign Out must not go there by itself.
it('stays after signing out, on every later visit, until someone signs in', async () => {
  rememberSignedOut();
  for (let visit = 0; visit < 3; visit += 1) {
    const page = open('/auth/login', {}, { autoLaunch: true });
    await screen.findByRole('link', { name: 'Sign in with your provider' });
    expect(loadPage).not.toHaveBeenCalled();
    page.unmount();
  }
  forgetSignedOut();
  open('/auth/login', {}, { autoLaunch: true });
  await waitFor(() => expect(loadPage).toHaveBeenCalledTimes(1));
});

it('says what went wrong in its own words, never the address\'s', async () => {
  open('/auth/login?openid_error=pending').unmount();
  open('/auth/login?openid_error=Call%20this%20number');
  expect(await screen.findByRole('alert')).toHaveTextContent('The sign-in did not finish. Please try again.');
});

it('says that a backup is being restored where that ended a sign-in under way', async () => {
  open('/auth/login?openid_error=restoring');
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'The instance is being restored from a backup. Try again in a minute; everyone signs in again once it has finished.'
  );
});

// The account may have been given a new password or two-factor sign-in while its owner was at the provider.
it('names each reason a sign-in that was under way could not be finished', async () => {
  open('/auth/login?openid_error=expired');
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'That sign-in could not be finished. It took too long, was started in another browser, or your account here changed meanwhile. Please try again.'
  );
});
