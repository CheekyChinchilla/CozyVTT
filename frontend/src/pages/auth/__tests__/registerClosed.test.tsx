/**
 * The sign-up page opened by its address while this server takes no
 * registrations, because they are turned off or because nobody signs in
 * with a password, says so in place of a form the server would refuse.
 */

import { it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ authenticated: false, loading: false, register: vi.fn() }) }));
const h = vi.hoisted(() => ({ status: vi.fn<() => Promise<{ allowRegistration: boolean }>>() }));
vi.mock('@/services/api', () => {
  const api = { getRegistrationStatus: h.status };
  return { api, default: api };
});

import RegisterPage from '../RegisterPage';

const open = () => render(<MemoryRouter initialEntries={['/auth/register']}><RegisterPage /></MemoryRouter>);

beforeEach(() => {
  h.status.mockReset();
});

it('says registration is closed, with the way to the sign-in page, and shows no form', async () => {
  h.status.mockResolvedValue({ allowRegistration: false });
  open();
  expect(await screen.findByRole('heading', { name: 'Registration Is Closed' })).toBeInTheDocument();
  expect(screen.getByText('This server is not taking new accounts here. Ask its administrator for one.')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Back to Login' })).toHaveAttribute('href', '/auth/login');
  expect(screen.queryByLabelText(/Email/)).not.toBeInTheDocument();
});

it('shows the form when registration is open', async () => {
  h.status.mockResolvedValue({ allowRegistration: true });
  open();
  await waitFor(() => expect(h.status).toHaveBeenCalled());
  expect(screen.getByRole('heading', { name: 'Create Account' })).toBeInTheDocument();
});

it('shows the form when the server could not say', async () => {
  let refuse: (reason: Error) => void = () => undefined;
  h.status.mockReturnValue(new Promise((_resolve, reject) => { refuse = reject; }));
  open();
  await act(async () => refuse(new Error('offline')));
  expect(screen.getByRole('heading', { name: 'Create Account' })).toBeInTheDocument();
});
