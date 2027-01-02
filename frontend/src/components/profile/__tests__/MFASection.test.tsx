/**
 * Regenerated backup codes are shown as the server sends them.
 *
 * The server sends each code already split, as ABCD-EFGH. The profile split
 * it again, so it showed ABCD--EFGH, which the sign-in box refused.
 * They show whatever was pressed while they were being made.
 */
import { describe, it, expect, vi } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

const disableMFA = vi.fn();
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'me', mfaEnabled: true }, disableMFA: (...a: unknown[]) => disableMFA(...a), refreshUser: vi.fn(async () => undefined), dismissBackupCodesLeft: vi.fn() }),
}));
const mfaRegenerateBackupCodes = vi.fn().mockResolvedValue({ message: 'ok', backupCodes: ['ABCD-EFGH', 'JKLM-NPQR'] });
vi.mock('@/services/api', () => {
  const client = { mfaRegenerateBackupCodes: (...a: unknown[]) => mfaRegenerateBackupCodes(...a) };
  return { api: client, default: client };
});

import MFASection from '../MFASection';
import { expectFolds } from '@/test/foldingHeading';
import { aMomentLater } from '@/test/leavingAPage';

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
  expect(screen.getByLabelText(/^Current Password/)).toHaveAttribute('type', 'password');
  expect(screen.getByRole('textbox', { name: 'Authentication Code' })).toHaveValue('');

  fireEvent.click(screen.getByRole('button', { name: 'Backup Codes' }));
  expect(screen.getByLabelText(/^Current Password/)).toHaveAttribute('type', 'password');
});

it.each(['Backup Codes', 'Disable'])('tells a screen reader whether %s is open', async (name) => {
  render(<MemoryRouter><MFASection /></MemoryRouter>);
  await expectFolds(name, () => screen.getByLabelText(/^Current Password/), false);
});

it.each([
  ['Disable', 'Disable MFA'],
  ['Backup Codes', 'Regenerate'],
])('has what %s refuses read out', async (name, submit) => {
  mfaRegenerateBackupCodes.mockRejectedValueOnce(new Error('refused'));
  disableMFA.mockRejectedValueOnce(new Error('refused'));
  render(<MemoryRouter><MFASection /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name }));
  fireEvent.change(screen.getByLabelText(/^Current Password/), { target: { value: 'MyPassword123!' } });
  const code = screen.queryByRole('textbox', { name: 'Authentication Code' });
  if (code) fireEvent.change(code, { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: submit }));

  expect(await screen.findByRole('alert')).toBeInTheDocument();
});

describe('the answer to Regenerate, once its form was folded away', () => {
  // The old codes stop working as soon as the server has made the new ones.
  const regenerateHeld = async () => {
    // With the answers the tests above queued and did not use.
    mfaRegenerateBackupCodes.mockReset();
    let answer!: (value: { message: string; backupCodes: string[] }) => void;
    let refuse!: (error: Error) => void;
    mfaRegenerateBackupCodes.mockReturnValueOnce(new Promise((resolve, reject) => { answer = resolve; refuse = reject; }));
    render(<MemoryRouter><MFASection /></MemoryRouter>);
    press('Backup Codes');
    fireEvent.change(screen.getByLabelText(/^Current Password/), { target: { value: 'MyPassword123!' } });
    press('Regenerate');
    await waitFor(() => expect(mfaRegenerateBackupCodes).toHaveBeenCalled());
    return {
      answer: () => act(async () => answer({ message: 'ok', backupCodes: ['ABCD-EFGH'] })),
      refuse: () => act(async () => refuse(new Error('refused'))),
    };
  };
  const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

  it.each(['Backup Codes', 'Disable'])('shows the new codes after %s was pressed meanwhile, until Done', async (name) => {
    const request = await regenerateHeld();
    press(name);
    await request.answer();
    expect(screen.getByText('ABCD-EFGH')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Backup Codes' })).toHaveAttribute('aria-expanded', 'true');
    // What was opened meanwhile is left as it is.
    expect(screen.queryByRole('button', { name: 'Disable MFA' }) !== null).toBe(name === 'Disable');
    aMomentLater(() => press('Done'));
    expect(screen.queryByText('ABCD-EFGH')).toBeNull();
  });

  it('asks before the codes go, and then folds them away', async () => {
    const request = await regenerateHeld();
    press('Backup Codes');
    await request.answer();
    press('Backup Codes');
    fireEvent.click(await screen.findByRole('button', { name: 'Leave' }));
    await waitFor(() => expect(screen.queryByText('ABCD-EFGH')).toBeNull());
    expect(screen.getByRole('button', { name: 'Backup Codes' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('sends no second request from the form opened again while the first runs', async () => {
    await regenerateHeld();
    press('Backup Codes');
    press('Backup Codes');
    expect(screen.getByRole('button', { name: 'Regenerating...' })).toBeDisabled();
    expect(mfaRegenerateBackupCodes).toHaveBeenCalledTimes(1);
  });

  // Nothing on the page said so until its form was opened again.
  it('says it was refused as the answer comes, and in the form opened again', async () => {
    const request = await regenerateHeld();
    press('Backup Codes');
    await request.refuse();
    expect(screen.getByRole('alert')).toHaveTextContent('Could not make new backup codes. Something went wrong. Please try again.');
    press('Disable');
    expect(screen.getByRole('alert')).toHaveTextContent('Could not make new backup codes. Something went wrong. Please try again.');
    press('Backup Codes');
    expect(screen.getByRole('alert')).toHaveTextContent(/^Something went wrong\. Please try again\.$/);
    // Read once, it is gone the next time.
    press('Backup Codes');
    press('Backup Codes');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('the answer to Disable, once its form was folded away', () => {
  const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  /** Sends the form, and answers how to have the server refuse it. */
  const disableHeld = async () => {
    disableMFA.mockReset();
    let refuse!: (error: Error) => void;
    disableMFA.mockReturnValueOnce(new Promise((_resolve, reject) => { refuse = reject; }));
    render(<MemoryRouter><MFASection /></MemoryRouter>);
    press('Disable');
    fireEvent.change(screen.getByLabelText(/^Current Password/), { target: { value: 'MyPassword123!' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Authentication Code' }), { target: { value: '123456' } });
    press('Disable MFA');
    expect(disableMFA).toHaveBeenCalledExactlyOnceWith('MyPassword123!', '123456');
    return () => act(async () => refuse(new Error('refused')));
  };

  // Nothing on the page said so until its form was opened again.
  it.each(['Disable', 'Backup Codes'])('says it was refused as the answer comes, and in the form opened again, after %s', async (name) => {
    const refuse = await disableHeld();
    press(name);
    await refuse();
    expect(screen.getByRole('alert')).toHaveTextContent('Could not turn off two-factor authentication. Something went wrong. Please try again.');
    press('Disable');
    expect(screen.getByRole('alert')).toHaveTextContent(/^Something went wrong\. Please try again\.$/);
    // Read once, it is gone the next time.
    press('Disable');
    press('Disable');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('sends no second request from the form opened again while the first runs', async () => {
    await disableHeld();
    press('Disable');
    press('Disable');
    expect(screen.getByRole('button', { name: 'Disabling...' })).toBeDisabled();
  });
});

describe('the keyboard, once a form or the codes go', () => {
  /** Presses a button with the keyboard on it. */
  const press = async (name: string) => {
    const target = screen.getByRole('button', { name });
    target.focus();
    await act(async () => { fireEvent.click(target); });
  };

  it.each([['Backup Codes'], ['Disable']])('goes back to %s from its Cancel', async (name) => {
    render(<MemoryRouter><MFASection /></MemoryRouter>);
    await press(name);
    await press(name === 'Disable' ? 'Cancel disabling MFA' : 'Cancel making new backup codes');
    expect(screen.getByRole('button', { name })).toHaveFocus();
  });

  it('goes to the copy button as the codes come, and to Backup Codes from Done', async () => {
    mfaRegenerateBackupCodes.mockReset();
    mfaRegenerateBackupCodes.mockResolvedValueOnce({ message: 'ok', backupCodes: ['ABCD-EFGH'] });
    render(<MemoryRouter><MFASection /></MemoryRouter>);
    await press('Backup Codes');
    fireEvent.change(screen.getByLabelText(/^Current Password/), { target: { value: 'MyPassword123!' } });
    await press('Regenerate');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Copy all' })).toHaveFocus());
    await aMomentLater(() => press('Done'));
    expect(screen.getByRole('button', { name: 'Backup Codes' })).toHaveFocus();
  });
});
