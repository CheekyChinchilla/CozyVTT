/**
 * The boxes on the Profile page are named by the labels over them.
 *
 * The labels were only text, so a screen reader read the boxes by the
 * examples in them, and a click on a label did nothing.
 */
import { it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import ProfilePage from '../ProfilePage';

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'u-1', email: 'sam@example.test', displayName: 'Sam', bio: 'Plays on Fridays', platformRole: 'USER', mfaEnabled: false, avatarUrl: null },
    logout: vi.fn(),
    refreshUser: vi.fn(),
    changePassword: vi.fn(),
  }),
}));
vi.mock('@/contexts/ThemeContext', () => ({ useTheme: () => ({ appearance: null, applyUserPreferences: vi.fn() }) }));
vi.mock('@/hooks/queries', () => ({ useServerConfigQuery: () => ({ data: undefined }) }));
vi.mock('@/components/profile/MFASection', () => ({ default: () => null }));
vi.mock('@/components/profile/ApiKeysSection', () => ({ default: () => null }));

const open = () => render(<MemoryRouter initialEntries={['/profile']}><ProfilePage /></MemoryRouter>);

it('names the Bio box and the three boxes of Change Password', async () => {
  open();
  await userEvent.click(screen.getByRole('button', { name: 'Edit' }));

  expect(screen.getByRole('textbox', { name: 'Bio (optional)' })).toHaveValue('Plays on Fridays');
  expect(screen.getByLabelText('Current Password')).toHaveAttribute('autocomplete', 'current-password');
  expect(screen.getByLabelText('New Password')).toHaveAttribute('autocomplete', 'new-password');
  expect(screen.getByLabelText('Confirm New Password')).toHaveAttribute('autocomplete', 'new-password');
});

it('ties the two labels of Delete Account to their boxes', async () => {
  open();
  await userEvent.click(screen.getByRole('button', { name: 'Delete Account' }));

  expect(screen.getByLabelText('Your Password')).toHaveAttribute('type', 'password');
  await userEvent.click(screen.getByText('Type to confirm'));
  expect(screen.getByRole('textbox', { name: 'Type DELETE to confirm' })).toHaveFocus();
});

// A label over a value that is only shown names no box.
it('has no label without a box, whether the profile is shown or being edited', async () => {
  open();
  const withoutABox = () => [...document.querySelectorAll('label')].filter((label) => !label.control).map((label) => label.textContent);
  expect(withoutABox()).toEqual([]);

  await userEvent.click(screen.getByRole('button', { name: 'Edit' }));

  expect(withoutABox()).toEqual([]);
});
