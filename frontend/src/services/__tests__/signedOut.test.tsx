/**
 * That someone has signed out is kept for every tab of the browser, and
 * until someone is signed in again: a sign-in page that goes straight to
 * the provider would otherwise sign the same person back in on a reload.
 */

import { it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { AuthProvider, useAuth } from '@/contexts/AuthContext';
import { hasSignedOut, rememberSignedOut } from '../signedOut';

const getCurrentUser = vi.fn();
const logout = vi.fn();
vi.mock('@/services/auth.service', () => ({
  authService: {
    getCurrentUser: (...args: never[]) => getCurrentUser(...args),
    logout: (...args: never[]) => logout(...args),
  },
}));

const USER = { id: 'u-1', email: 'wren@example.test', displayName: 'Wren', platformRole: 'USER', mfaEnabled: false, mustChangePassword: false };
const signedOutAnswer = () => Object.assign(new Error('Unauthorized'), { response: { status: 401, data: {} } });

function Page() {
  const { authenticated, loading, logout: signOut } = useAuth();
  if (loading) return <p>Checking</p>;
  return authenticated ? <button type="button" onClick={() => void signOut()}>Sign Out</button> : <p>Signed out</p>;
}
const open = () => render(<AuthProvider><Page /></AuthProvider>);

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  logout.mockResolvedValue(undefined);
});

it('is kept where every tab of the browser reads it', () => {
  rememberSignedOut();
  expect(hasSignedOut()).toBe(true);
  expect(localStorage.getItem('cozyvtt.signedOut')).not.toBeNull();
});

it('is remembered at Sign Out and stays while nobody is signed in', async () => {
  rememberSignedOut();
  getCurrentUser.mockResolvedValueOnce(USER);
  const first = open();
  const signOut = await screen.findByRole('button', { name: 'Sign Out' });
  // Being signed in clears it a moment after the page shows. Sign Out comes after that.
  await waitFor(() => expect(hasSignedOut()).toBe(false));
  fireEvent.click(signOut);
  await screen.findByText('Signed out');
  expect(hasSignedOut()).toBe(true);
  first.unmount();

  getCurrentUser.mockRejectedValue(signedOutAnswer());
  open();
  await screen.findByText('Signed out');
  expect(hasSignedOut()).toBe(true);
});

it('is forgotten once someone is signed in', async () => {
  rememberSignedOut();
  getCurrentUser.mockResolvedValue(USER);
  open();
  await screen.findByRole('button', { name: 'Sign Out' });
  await waitFor(() => expect(hasSignedOut()).toBe(false));
});
