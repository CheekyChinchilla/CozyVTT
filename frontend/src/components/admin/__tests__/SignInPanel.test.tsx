/**
 * The sign-in settings: only what changed is sent, with the password, and the
 * environment's fields stay.
 */

import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { AdminSignIn } from '@/types';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { hasPassword: true } }) }));
const api = vi.hoisted(() => ({ getAdminSignIn: vi.fn(), updateAdminSignIn: vi.fn(), discoverSignInProvider: vi.fn() }));
vi.mock('@/services/api', () => ({ api }));

import SignInPanel from '../SignInPanel';

const DATA: AdminSignIn = {
  settings: {
    passwordSignIn: true, openidEnabled: true, issuerUrl: 'https://id.example.com', tokenIssuer: '', authorizationEndpoint: '', tokenEndpoint: '',
    userinfoEndpoint: '', jwksUri: '', clientId: 'cozy', groupsClaim: '', adminGroup: '', userGroup: '', permissionsClaim: '', matchBy: 'none',
    autoRegister: false, autoLaunch: false, skipTwoFactor: false, buttonText: '',
  },
  clientSecretSet: true, openidReady: true, passwordSignIn: true, canTurnOffPasswordSignIn: false,
  redirectUri: 'https://vtt.example.com/api/auth/openid/callback', pinned: ['clientId'],
};

const save = () => screen.getByRole('button', { name: 'Save sign-in settings' });

beforeEach(() => {
  vi.clearAllMocks();
  api.getAdminSignIn.mockResolvedValue(DATA);
  api.updateAdminSignIn.mockResolvedValue(DATA);
});

it('sends only what changed, with the password', async () => {
  render(<SignInPanel />);
  expect(await screen.findByText(DATA.redirectUri)).toBeInTheDocument();
  expect(save()).toBeDisabled();
  expect(screen.getByLabelText('Client ID')).toBeDisabled();

  fireEvent.click(screen.getByLabelText(/Make accounts/));
  expect(save()).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'secret' } });
  // On the page before it says anything, which a screen reader needs to read it.
  const places = screen.getAllByRole('status');
  fireEvent.click(save());
  expect(await screen.findByText('Sign-in settings saved.')).toBeInTheDocument();
  expect(places.filter((at) => at.textContent === 'Sign-in settings saved.')).toHaveLength(1);
  expect(api.updateAdminSignIn).toHaveBeenCalledWith({ autoRegister: true, currentPassword: 'secret' });
});

it('lets password sign-in be turned off only once the provider is known to work', async () => {
  const page = render(<SignInPanel />);
  expect(await screen.findByLabelText(/Password sign-in/)).toBeDisabled();
  page.unmount();
  api.getAdminSignIn.mockResolvedValue({ ...DATA, canTurnOffPasswordSignIn: true });
  render(<SignInPanel />);
  expect(await screen.findByLabelText(/Password sign-in/)).toBeEnabled();
});

it('leaves password sign-in free to be turned back on', async () => {
  api.getAdminSignIn.mockResolvedValue({ ...DATA, settings: { ...DATA.settings, passwordSignIn: false } });
  render(<SignInPanel />);
  expect(await screen.findByLabelText(/Password sign-in/)).toBeEnabled();
});

it('fills in what the provider answers, and shows the server\'s refusal', async () => {
  api.discoverSignInProvider.mockResolvedValue({ tokenEndpoint: 'https://id.example.com/token' });
  api.updateAdminSignIn.mockRejectedValue({ response: { status: 409, data: { message: 'Not that way.' } } });
  render(<SignInPanel />);
  fireEvent.click(await screen.findByRole('button', { name: 'Autopopulate' }));
  expect(await screen.findByDisplayValue('https://id.example.com/token')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'secret' } });
  fireEvent.click(save());
  expect(await screen.findByRole('alert')).toHaveTextContent('Not that way.');
});

it('says, once a groups list is named, that the groups replace a role set by hand', async () => {
  const hint = /At each sign-in the groups decide the role again, replacing one set by hand in Users\./;
  render(<SignInPanel />);
  fireEvent.click(await screen.findByText('Use groups from your provider (optional)'));
  expect(screen.queryByText(hint)).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Name of the groups list'), { target: { value: 'groups' } });
  expect(screen.getByText(hint)).toBeInTheDocument();
});

it('says when leaving two-factor to the provider is safe to turn on', async () => {
  render(<SignInPanel />);
  expect(await screen.findByText(/Turn on only if the provider asks everyone it signs in for a second factor\./)).toBeInTheDocument();
});

it('names a refused field as the panel labels it', async () => {
  api.updateAdminSignIn.mockRejectedValue({ response: { status: 400, data: { message: 'Issuer URL must be an http:// or https:// address' } } });
  render(<SignInPanel />);
  fireEvent.change(await screen.findByLabelText('Issuer URL'), { target: { value: 'ftp://id.example.com' } });
  fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'secret' } });
  fireEvent.click(save());
  expect(await screen.findByRole('alert')).toHaveTextContent('Issuer URL must be an http:// or https:// address');
});

it('names a refused field whose label has other words as the panel labels it', async () => {
  api.updateAdminSignIn.mockRejectedValue({ response: { status: 400, data: { message: 'Admin group must be 200 characters or fewer' } } });
  render(<SignInPanel />);
  fireEvent.change(await screen.findByLabelText('Issuer URL'), { target: { value: 'https://other.example.com' } });
  fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'secret' } });
  fireEvent.click(save());
  expect(await screen.findByRole('alert')).toHaveTextContent("Administrators' group must be 200 characters or fewer");
});

it('says beside Autopopulate what it filled in, and opens Endpoints to show it', async () => {
  api.discoverSignInProvider.mockResolvedValue({
    issuerUrl: 'https://id.example.com',
    tokenIssuer: 'https://id.example.com/realms/cozy',
    authorizationEndpoint: 'https://id.example.com/auth',
    tokenEndpoint: 'https://id.example.com/token',
  });
  render(<SignInPanel />);
  const endpoints = (await screen.findByText('Endpoints')).closest('details');
  if (!endpoints) throw new Error('Endpoints is not a details element');
  expect(endpoints.open).toBe(false);
  // On the page before it says anything, which a screen reader needs to read it.
  const places = screen.getAllByRole('status');
  fireEvent.click(screen.getByRole('button', { name: 'Autopopulate' }));
  const said = 'Filled in from your provider: Token issuer, Authorization endpoint, Token endpoint. Check them, then save to keep them.';
  expect(await screen.findByText(said)).toBeInTheDocument();
  expect(places.filter((at) => at.textContent === said)).toHaveLength(1);
  expect(endpoints.open).toBe(true);
  expect(screen.getByLabelText('Token issuer')).toHaveValue('https://id.example.com/realms/cozy');
});

it('says so when the provider gives nothing new', async () => {
  api.discoverSignInProvider.mockResolvedValue({ issuerUrl: 'https://id.example.com' });
  render(<SignInPanel />);
  fireEvent.click(await screen.findByRole('button', { name: 'Autopopulate' }));
  const said = await screen.findByText('Your provider gave nothing that is not already filled in.');
  expect(said).toHaveAttribute('role', 'status');
});

it('shows a failed Autopopulate beside the button', async () => {
  api.discoverSignInProvider.mockRejectedValue({ response: { status: 400, data: { message: 'The provider could not be reached.' } } });
  render(<SignInPanel />);
  const button = await screen.findByRole('button', { name: 'Autopopulate' });
  fireEvent.click(button);
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('The provider could not be reached.');
  // Right after the button, not at the foot of the form by Save.
  expect(button.nextElementSibling).toBe(alert);
});

it('leaves Endpoints closed when only the issuer URL was corrected, and drops the message once saved', async () => {
  api.discoverSignInProvider.mockResolvedValue({ issuerUrl: 'https://id.example.com/realms/cozy' });
  render(<SignInPanel />);
  fireEvent.click(await screen.findByRole('button', { name: 'Autopopulate' }));
  const filled = await screen.findByText('Filled in from your provider: Issuer URL. Check them, then save to keep them.');
  expect(filled).toHaveAttribute('role', 'status');
  expect(screen.getByText('Endpoints').closest('details')?.open).toBe(false);
  fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'secret' } });
  fireEvent.click(save());
  expect(await screen.findByText('Sign-in settings saved.')).toBeInTheDocument();
  expect(screen.queryByText(/Filled in from your provider/)).not.toBeInTheDocument();
});

it('says that naming the groups list brings up the two group boxes', async () => {
  render(<SignInPanel />);
  fireEvent.click(await screen.findByText('Use groups from your provider (optional)'));
  expect(screen.queryByLabelText("Administrators' group")).not.toBeInTheDocument();
  expect(
    screen.getByText(/Once you type it, two more boxes appear below it: Administrators' group and Users' group\. Only people in one of those two groups can then sign in\./)
  ).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Name of the groups list'), { target: { value: 'groups' } });
  expect(screen.getByLabelText("Administrators' group")).toBeInTheDocument();
  expect(screen.getByLabelText("Users' group")).toBeInTheDocument();
});

it('says that a browser that signed out shows the CozyVTT page until someone signs in again', async () => {
  render(<SignInPanel />);
  expect(
    await screen.findByText(/After Sign Out, that browser shows the CozyVTT page until someone signs in again, so signing out does not sign the same person straight back in\./)
  ).toBeInTheDocument();
});
