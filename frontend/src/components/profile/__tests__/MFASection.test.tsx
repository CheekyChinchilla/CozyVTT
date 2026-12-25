/**
 * Regenerated backup codes are shown as the server sends them.
 *
 * The server sends each code already split, as ABCD-EFGH. The profile split
 * it again, so it showed ABCD--EFGH, which the sign-in box refused.
 */
import { it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

const disableMFA = vi.fn();
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'me', mfaEnabled: true }, disableMFA: (...a: unknown[]) => disableMFA(...a) }),
}));
const mfaRegenerateBackupCodes = vi.fn().mockResolvedValue({ message: 'ok', backupCodes: ['ABCD-EFGH', 'JKLM-NPQR'] });
vi.mock('@/services/api', () => {
  const client = { mfaRegenerateBackupCodes: (...a: unknown[]) => mfaRegenerateBackupCodes(...a) };
  return { api: client, default: client };
});

import MFASection from '../MFASection';
import { expectFolds } from '@/test/foldingHeading';

it('shows each regenerated code as the server sends it', async () => {
  render(<MemoryRouter><MFASection /></MemoryRouter>);
  fireEvent.click(screen.getByText('Backup Codes'));
  fireEvent.change(screen.getByPlaceholderText('Enter your password'), { target: { value: 'MyPassword123!' } });
  fireEvent.click(screen.getByRole('button', { name: 'Regenerate' }));

  expect(await screen.findByText('ABCD-EFGH')).toBeInTheDocument();
  expect(screen.getByText('JKLM-NPQR')).toBeInTheDocument();
  expect(screen.queryByText(/--/)).not.toBeInTheDocument();
});

it('names the boxes of Disable and of Backup Codes by their labels', () => {
  render(<MemoryRouter><MFASection /></MemoryRouter>);

  fireEvent.click(screen.getByRole('button', { name: 'Disable' }));
  expect(screen.getByLabelText('Current Password')).toHaveAttribute('type', 'password');
  expect(screen.getByRole('textbox', { name: 'Authentication Code' })).toHaveValue('');

  fireEvent.click(screen.getByRole('button', { name: 'Backup Codes' }));
  expect(screen.getByLabelText('Current Password')).toHaveAttribute('type', 'password');
});

it.each(['Backup Codes', 'Disable'])('tells a screen reader whether %s is open', async (name) => {
  render(<MemoryRouter><MFASection /></MemoryRouter>);
  await expectFolds(name, () => screen.getByLabelText('Current Password'), false);
});

it.each([
  ['Disable', 'Disable MFA'],
  ['Backup Codes', 'Regenerate'],
])('has what %s refuses read out', async (name, submit) => {
  mfaRegenerateBackupCodes.mockRejectedValueOnce(new Error('refused'));
  disableMFA.mockRejectedValueOnce(new Error('refused'));
  render(<MemoryRouter><MFASection /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name }));
  fireEvent.change(screen.getByLabelText('Current Password'), { target: { value: 'MyPassword123!' } });
  const code = screen.queryByRole('textbox', { name: 'Authentication Code' });
  if (code) fireEvent.change(code, { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: submit }));

  expect(await screen.findByRole('alert')).toBeInTheDocument();
});
