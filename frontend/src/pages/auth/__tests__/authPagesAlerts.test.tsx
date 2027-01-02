/**
 * What the sign-up page and the two-factor code page refuse is read out, and
 * on the sign-up page the box at fault is described by it.
 */

import { it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    authenticated: false,
    loading: false,
    mfaPending: true,
    register: vi.fn(),
    verifyMFA: vi.fn(),
    verifyMFAWithBackupCode: vi.fn(),
    cancelMFA: vi.fn(),
  }),
}));
vi.mock('@/services/api', () => {
  const api = { getRegistrationStatus: vi.fn().mockResolvedValue({ allowRegistration: true }) };
  return { api, default: api };
});

import RegisterPage from '../RegisterPage';
import MFAVerifyPage from '../MFAVerifyPage';

it('ties a second password that differs to its box, and reads it out', () => {
  render(<MemoryRouter><RegisterPage /></MemoryRouter>);
  const repeat = screen.getByLabelText('Confirm Password');
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'Another1!Password' } });
  fireEvent.change(repeat, { target: { value: 'Another' } });
  fireEvent.click(screen.getByRole('button', { name: 'Create Account' }));

  expect(repeat).toHaveAttribute('aria-invalid', 'true');
  expect(repeat).toHaveAccessibleDescription('Passwords do not match');
  expect(screen.getAllByRole('alert').map((alert) => alert.textContent)).toContain('Passwords do not match');
});

it('reads out a code the two-factor page will not take', () => {
  render(<MemoryRouter><MFAVerifyPage /></MemoryRouter>);
  fireEvent.submit(screen.getByRole('button', { name: /verify/i }).closest('form') as HTMLFormElement);

  expect(screen.getByRole('alert')).toHaveTextContent('Please enter your authentication code');
});
