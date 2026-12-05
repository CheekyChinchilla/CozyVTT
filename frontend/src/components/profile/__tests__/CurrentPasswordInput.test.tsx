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

const auth = vi.hoisted(() => ({ user: { hasPassword: true } }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }));

/** One browser's channels, delivering to every other one of the same name. */
class Channel {
  static all = new Set<Channel>();
  onmessage: (() => void) | null = null;
  constructor(readonly name: string) {
    Channel.all.add(this);
  }
  postMessage() {
    for (const other of Channel.all) if (other !== this && other.name === this.name) other.onmessage?.();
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
