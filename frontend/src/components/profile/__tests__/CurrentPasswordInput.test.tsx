/**
 * Confirming a change: with the password, or for an account with none by
 * signing in again at the provider in another tab.
 */

import { useState } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import ConfirmedPage from '@/pages/auth/ConfirmedPage';
import CurrentPasswordInput from '../CurrentPasswordInput';
import CurrentPasswordLabel from '../CurrentPasswordLabel';

const auth = vi.hoisted(() => ({ user: { hasPassword: true } }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }));

/** One browser's channels, delivering to every other one of the same name. */
class Channel {
  static all = new Set<Channel>();
  onmessage: ((event: { data: unknown }) => void) | null = null;
  constructor(readonly name: string) {
    Channel.all.add(this);
  }
  postMessage(data: unknown) {
    for (const other of Channel.all) if (other !== this && other.name === this.name) other.onmessage?.({ data });
  }
  close() {
    Channel.all.delete(this);
  }
}

function Form() {
  const [value, setValue] = useState('');
  return (
    <>
      <CurrentPasswordInput aria-label="Current password" value={value} onValue={setValue} />
      <button disabled={value === ''}>Go on</button>
    </>
  );
}

beforeEach(() => {
  vi.stubGlobal('BroadcastChannel', Channel);
  vi.spyOn(window, 'close').mockImplementation(() => undefined);
  Channel.all.clear();
});

it('is a password field for an account that has one', () => {
  auth.user.hasPassword = true;
  render(<Form />);
  fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'secret' } });
  expect(screen.getByRole('button')).toBeEnabled();
});

it('waits for the tab that signed in again, and not for one that failed', () => {
  auth.user.hasPassword = false;
  render(<Form />);
  const link = screen.getByRole('link', { name: /Sign in again/ });
  expect(link).toHaveAttribute('target', '_blank');
  fireEvent.click(link);

  const tab = (address: string) =>
    render(
      <MemoryRouter initialEntries={[address]}>
        <ConfirmedPage />
      </MemoryRouter>
    );
  tab('/auth/confirmed?openid_error=not_confirmed');
  expect(screen.getByRole('button')).toBeDisabled();
  tab('/auth/confirmed');
  expect(screen.getByRole('button')).toBeEnabled();
});

it('says in the tab that asked when the other tab was not confirmed, and takes a second try', () => {
  auth.user.hasPassword = false;
  render(<Form />);
  fireEvent.click(screen.getByRole('link', { name: /Sign in again/ }));
  const tab = (address: string) =>
    render(
      <MemoryRouter initialEntries={[address]}>
        <ConfirmedPage />
      </MemoryRouter>
    );
  tab('/auth/confirmed?openid_error=not_confirmed');
  expect(screen.getAllByRole('status')[0]).toHaveTextContent('Not confirmed. The other tab says why. Use the link to try again.');
  expect(screen.getByRole('button')).toBeDisabled();
  fireEvent.click(screen.getByRole('link', { name: /Sign in again/ }));
  expect(screen.getAllByRole('status')[0]).toHaveTextContent('');
  tab('/auth/confirmed');
  expect(screen.getAllByRole('status')[0]).toHaveTextContent('Confirmed for one change');
});

it('names the step for what it asks: a password, or confirming with the provider', () => {
  auth.user.hasPassword = true;
  const { unmount } = render(<CurrentPasswordLabel htmlFor="x">Current password</CurrentPasswordLabel>);
  expect(screen.getByText('Current password')).toBeInTheDocument();
  unmount();
  auth.user.hasPassword = false;
  render(<CurrentPasswordLabel htmlFor="x">Current password</CurrentPasswordLabel>);
  expect(screen.getByText('Confirm it is you')).toBeInTheDocument();
  expect(screen.queryByText('Current password')).not.toBeInTheDocument();
});
