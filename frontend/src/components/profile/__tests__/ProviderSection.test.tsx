/**
 * Connecting an account to the sign-in provider: who is offered it, and what
 * a refusal says.
 */

import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

const auth = vi.hoisted(() => ({ user: {} as { hasPassword: boolean; providerConnected: boolean } }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }));
const api = vi.hoisted(() => ({ getSignInOptions: vi.fn(), connectProvider: vi.fn() }));
vi.mock('@/services/api', () => ({ api }));
const loadPage = vi.fn();
vi.mock('@/services/pageLoad', async (original) => ({
  ...await original<typeof import('@/services/pageLoad')>(),
  loadPage: (url: string) => loadPage(url),
}));

import ProviderSection from '../ProviderSection';

const open = (address = '/profile') => render(<MemoryRouter initialEntries={[address]}><ProviderSection /></MemoryRouter>);

beforeEach(() => {
  vi.clearAllMocks();
  auth.user = { hasPassword: true, providerConnected: false };
  api.getSignInOptions.mockResolvedValue({ passwordSignIn: true, openid: { autoLaunch: false, buttonText: '' } });
});

it('goes to the provider once the password is right', async () => {
  api.connectProvider.mockRejectedValueOnce({ response: { status: 401, data: { message: 'Current password is incorrect' } } });
  api.connectProvider.mockResolvedValueOnce('https://id.example.com/authorize');
  open();
  fireEvent.change(await screen.findByLabelText(/^Current Password/), { target: { value: 'secret' } });
  fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Current password is incorrect');
  expect(loadPage).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
  await waitFor(() => expect(loadPage).toHaveBeenCalledWith('https://id.example.com/authorize'));
  expect(api.connectProvider).toHaveBeenCalledWith('secret');
});

it('says when it is connected, and why connecting failed', async () => {
  auth.user.providerConnected = true;
  open('/profile?openid_error=connected_elsewhere');
  expect(await screen.findByText(/^Connected\./)).toBeInTheDocument();
  expect(screen.getByRole('alert')).toHaveTextContent('already signs in to another account');
});

it('is not shown without a provider', async () => {
  api.getSignInOptions.mockResolvedValue({ passwordSignIn: true, openid: null });
  const page = open();
  await waitFor(() => expect(api.getSignInOptions).toHaveBeenCalled());
  expect(page.container).toBeEmptyDOMElement();
});

it('says so when it cannot be told whether there is one, and asks again', async () => {
  api.getSignInOptions.mockRejectedValueOnce(new Error('no answer'));
  open();
  expect(await screen.findByRole('alert')).toHaveTextContent('Whether this server has a sign-in provider could not be read.');
  fireEvent.click(screen.getByRole('button', { name: /^Try again/ }));
  expect(await screen.findByRole('button', { name: 'Connect' })).toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});
