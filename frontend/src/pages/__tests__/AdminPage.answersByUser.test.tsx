/**
 * An answer from the server belongs to the user the request named, whatever
 * is pressed while it is on its way. A temporary password showed under the
 * row open when it came, so an administrator could hand it to another user,
 * and a refusal or a sent reset link was told of whoever was open too.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { BrowserRouter } from 'react-router';
import { aMomentLater, historySettles, onAPageWithOneBefore, reloadAsks } from '@/test/leavingAPage';
import AdminPage from '../AdminPage';

const showToast = vi.hoisted(() => vi.fn());
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'me', displayName: 'Root', platformRole: 'ADMIN' } }),
}));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast }) }));
vi.mock('@/contexts/ThemeContext', () => ({ useTheme: () => ({ refreshAppearance: vi.fn() }) }));
vi.mock('@/services/liveConnectionCheck', () => ({ checkLiveConnection: () => () => undefined }));

const asset = (id: string, name: string) => ({
  id, name, type: 'MAP', scope: 'USER', uploadedById: 'u-1', campaignId: null, filename: `${id}.png`, originalName: `${id}.png`,
  mimeType: 'image/png', fileSize: 1024, description: null, tags: [], createdAt: '2026-01-01T00:00:00.000Z',
  uploadedBy: { id: 'u-1', displayName: 'Uploader' }, campaign: null,
});
const api = vi.hoisted(() => ({
  listAssets: vi.fn(), adminListAllCampaigns: vi.fn(), patchAssetScope: vi.fn(),
  getAssetUrl: (id: string, dir: string) => `/api/assets/${dir}/${id}`,
}));
vi.mock('@/services/api', () => ({ api, default: api }));
const adminService = vi.hoisted(() => ({
  getStats: vi.fn(), getUsers: vi.fn(), getConfig: vi.fn(), resetUserPassword: vi.fn(), sendPasswordResetLink: vi.fn(),
  resetMfa: vi.fn(), deleteUser: vi.fn(),
}));
vi.mock('@/services/admin.service', () => ({ adminService }));

const person = (id: string, displayName: string) => ({
  id, email: `${displayName.toLowerCase()}@example.test`, displayName, platformRole: 'USER', isApproved: true, mfaEnabled: true,
  createdAt: '2026-01-01T00:00:00.000Z', lastLoginAt: '2026-01-02T00:00:00.000Z', hasPassword: true,
});

/** A request the test answers itself, once it has pressed something else. */
function held<T>() {
  let answer!: (value: T) => void;
  let refuse!: (error: unknown) => void;
  const promise = new Promise<T>((resolve, reject) => { answer = resolve; refuse = reject; });
  return {
    promise,
    answer: (value: T) => act(async () => { answer(value); }),
    refuse: (body: object) => act(async () => { refuse({ response: { data: body } }); }),
  };
}

const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
/** What shows between this user's row and the next user's. */
const under = (name: string) => {
  const row = screen.getByText(name, { selector: 'td span' }).closest('tr')!;
  let text = '';
  for (let next = row.nextElementSibling; next && !next.querySelector('td + td'); next = next.nextElementSibling) {
    text += next.textContent;
  }
  return text;
};

beforeEach(async () => {
  vi.clearAllMocks();
  adminService.getStats.mockResolvedValue({ assetBreakdown: [], totalStorageBytes: 0 });
  adminService.getUsers.mockResolvedValue([person('u-2', 'Kim'), person('u-3', 'Ola')]);
  adminService.getConfig.mockResolvedValue({ smtp: { configured: true } });
  api.listAssets.mockResolvedValue({ assets: [asset('a-1', 'gate.png'), asset('a-2', 'mill.png')], pagination: { page: 1, limit: 50, total: 2, totalPages: 1 } });
  api.adminListAllCampaigns.mockResolvedValue({ campaigns: [] });
  onAPageWithOneBefore('/here');
  render(<BrowserRouter><AdminPage /></BrowserRouter>);
  fireEvent.click(screen.getByRole('tab', { name: 'Users' }));
  await screen.findByText('Kim');
});
afterEach(async () => {
  cleanup();
  await act(historySettles);
});

describe('a temporary password that comes after something else was pressed', () => {
  const generateForKim = () => {
    const request = held<string>();
    adminService.resetUserPassword.mockReturnValueOnce(request.promise);
    press('Pwd, reset password: Kim');
    press('Generate Temporary Password');
    return request;
  };

  it('shows under the user it was made for, and the administrator is told whose it is', async () => {
    const request = generateForKim();
    press('Pwd, reset password: Ola');
    await request.answer('FOR-KIM');

    expect(adminService.resetUserPassword).toHaveBeenCalledExactlyOnceWith('u-2');
    expect(under('Ola')).not.toContain('FOR-KIM');
    expect(under('Kim')).toContain('FOR-KIM');
    expect(under('Kim')).toContain('Temporary password for Kim');
    expect(under('Ola')).toContain('Reset password for Ola');
    expect(showToast).toHaveBeenCalledExactlyOnceWith('The temporary password for Kim is ready in Users.', 'info');
    expect(showToast.mock.calls.flat().join()).not.toContain('FOR-KIM');
    await waitFor(() => expect(reloadAsks()).toBe(true));
  });

  it('is told of by no message while their own panel is open', async () => {
    await generateForKim().answer('FOR-KIM');
    expect(under('Kim')).toContain('FOR-KIM');
    expect(showToast).not.toHaveBeenCalled();
  });

  it.each(['Pwd, reset password: Kim', 'MFA, reset: Ola', 'Delete Ola', 'Cancel'])('still shows after %s', async (name) => {
    const request = generateForKim();
    await act(async () => press(name));
    await request.answer('FOR-KIM');
    expect(under('Kim')).toContain('FOR-KIM');
    expect(under('Ola')).not.toContain('FOR-KIM');
  });

  it('shows above the list, with their name, when a search has hidden their row', async () => {
    const request = generateForKim();
    fireEvent.change(screen.getByPlaceholderText('Search by name or email...'), { target: { value: 'ola' } });
    await waitFor(() => expect(screen.queryByText('kim@example.test')).toBeNull());
    await request.answer('FOR-KIM');
    expect(screen.getByText('FOR-KIM').closest('table')).toBeNull();
    expect(screen.getByText('FOR-KIM').closest('.glass-panel')).toHaveTextContent('Temporary password for Kim');
    expect(showToast).toHaveBeenCalledTimes(1);
  });

  it('waits on the Users tab when another tab is open', async () => {
    const request = generateForKim();
    fireEvent.click(screen.getByRole('tab', { name: 'Dashboard' }));
    await request.answer('FOR-KIM');
    expect(showToast).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('tab', { name: 'Users' }));
    expect(under('Kim')).toContain('FOR-KIM');
  });

  it('stays when another user is given one, and each is closed alone', async () => {
    const request = generateForKim();
    press('Pwd, reset password: Ola');
    await request.answer('FOR-KIM');
    adminService.resetUserPassword.mockResolvedValueOnce('FOR-OLA');
    press('Generate Temporary Password');
    await screen.findByText('FOR-OLA');
    expect(under('Kim')).toContain('FOR-KIM');
    expect(under('Ola')).toContain('FOR-OLA');

    aMomentLater(() => press('Close, temporary password: Ola'));
    expect(screen.queryByText('FOR-OLA')).toBeNull();
    expect(under('Kim')).toContain('FOR-KIM');
  });

  it('is kept when it comes while the page asks about another', async () => {
    const forKim = generateForKim();
    press('Pwd, reset password: Ola');
    await forKim.answer('FOR-KIM');
    const forOla = held<string>();
    adminService.resetUserPassword.mockReturnValueOnce(forOla.promise);
    press('Generate Temporary Password');
    press('MFA, reset: Ola');
    const question = screen.getByRole('dialog', { name: 'Leave without the temporary password?' });
    await forOla.answer('FOR-OLA');
    fireEvent.click(within(question).getByRole('button', { name: 'Leave' }));
    await waitFor(() => expect(screen.queryByText('FOR-KIM')).toBeNull());
    expect(under('Ola')).toContain('FOR-OLA');
  });
});

describe('any other answer that comes after another row was opened', () => {
  it('tells of a refused password under no other user', async () => {
    const request = held<string>();
    adminService.resetUserPassword.mockReturnValueOnce(request.promise);
    press('Pwd, reset password: Kim');
    press('Generate Temporary Password');
    press('Pwd, reset password: Ola');
    await request.refuse({ message: 'Not this one' });
    expect(under('Ola')).not.toContain('Not this one');
    expect(showToast).toHaveBeenCalledExactlyOnceWith('Kim: Not this one', 'error');
  });

  it('says a reset link was sent to the user it was sent to alone', async () => {
    const request = held<void>();
    adminService.sendPasswordResetLink.mockReturnValueOnce(request.promise);
    press('Pwd, reset password: Kim');
    press('Send Reset Link');
    press('Pwd, reset password: Ola');
    await request.answer(undefined);
    expect(under('Ola')).not.toContain('Reset link sent');
    expect(showToast).toHaveBeenCalledExactlyOnceWith('Reset link sent to kim@example.test', 'success');
  });

  it('says nothing of a link sent to one user in the panel opened next', async () => {
    adminService.sendPasswordResetLink.mockResolvedValueOnce(undefined);
    press('Pwd, reset password: Kim');
    press('Send Reset Link');
    await screen.findByText(/Reset link sent to kim@example.test/);
    press('Pwd, reset password: Ola');
    expect(under('Ola')).toContain('Send Reset Link');
    expect(under('Ola')).not.toContain('Reset link sent');
  });

  it('leaves another user\'s two-factor question open, and tells of a refusal by name', async () => {
    const first = held<void>();
    adminService.resetMfa.mockReturnValueOnce(first.promise);
    press('MFA, reset: Kim');
    press('Confirm Reset');
    press('MFA, reset: Ola');
    await first.refuse({ message: 'Not this one' });
    expect(under('Ola')).toContain('Reset MFA for Ola?');
    expect(under('Ola')).not.toContain('Not this one');
    expect(showToast).toHaveBeenCalledExactlyOnceWith('Kim: Not this one', 'error');

    const second = held<void>();
    adminService.resetMfa.mockReturnValueOnce(second.promise);
    press('Confirm Reset');
    press('MFA, reset: Kim');
    await second.answer(undefined);
    expect(under('Kim')).toContain('Reset MFA for Kim?');
  });

  it('leaves another user\'s delete panel as it is, whether the first was deleted or refused', async () => {
    const openDelete = async (name: string) => {
      press(`Delete ${name}`);
      await waitFor(() => expect(under(name)).toContain(`Delete ${name}?`));
    };
    const confirmDelete = (email: string) => {
      fireEvent.change(screen.getByPlaceholderText(email), { target: { value: email } });
      press('Delete');
    };
    const first = held<void>();
    adminService.deleteUser.mockReturnValueOnce(first.promise);
    await openDelete('Kim');
    confirmDelete('kim@example.test');
    await openDelete('Ola');
    await first.refuse({ message: 'Runs a campaign', campaigns: [{ id: 'c-1', name: 'The Long Road', members: [] }] });
    expect(under('Ola')).not.toContain('Runs a campaign');
    expect(under('Ola')).not.toContain('The Long Road');
    expect(showToast).toHaveBeenCalledExactlyOnceWith('Kim: Runs a campaign', 'error');

    const second = held<void>();
    adminService.deleteUser.mockReturnValueOnce(second.promise);
    await openDelete('Kim');
    confirmDelete('kim@example.test');
    await openDelete('Ola');
    fireEvent.change(screen.getByPlaceholderText('ola@example.test'), { target: { value: 'ola@' } });
    await second.answer(undefined);
    expect(screen.queryByText('kim@example.test')).toBeNull();
    expect(under('Ola')).toContain('Delete Ola?');
    expect(screen.getByPlaceholderText('ola@example.test')).toHaveValue('ola@');
  });

  it.each(['Pwd, reset password: Ola', 'MFA, reset: Ola', 'Delete Ola'])('opens no delete panel for a user once %s was pressed while their files were counted', async (name) => {
    const count = held<object>();
    api.listAssets.mockReturnValueOnce(count.promise);
    press('Delete Kim');
    await act(async () => press(name));
    await count.answer({ assets: [], pagination: { total: 3 } });
    expect(under('Kim')).toBe('');
    expect(under('Ola')).not.toBe('');
    expect(screen.getByRole('button', { name: 'Delete Kim' })).toBeEnabled();
  });

  it('leaves the campaign being picked for another file alone', async () => {
    fireEvent.click(screen.getByRole('tab', { name: 'Assets' }));
    const scopeOf = async (name: string) => within((await screen.findByText(name)).closest('tr')!).getByTitle('Change scope');
    const request = held<{ asset: object }>();
    api.patchAssetScope.mockReturnValueOnce(request.promise);
    fireEvent.change(await scopeOf('gate.png'), { target: { value: 'GLOBAL' } });
    fireEvent.change(await scopeOf('mill.png'), { target: { value: 'CAMPAIGN' } });
    await request.answer({ asset: { ...asset('a-1', 'gate.png'), scope: 'GLOBAL' } });
    expect(screen.getByText('Move to campaign:')).toBeInTheDocument();
  });
});

describe('the keyboard, once a panel under a row goes', () => {
  /** Presses a button with the keyboard on it. */
  const pressFocused = async (name: string) => {
    const target = screen.getByRole('button', { name });
    target.focus();
    await act(async () => { fireEvent.click(target); });
  };
  const focused = (name: string) => expect(screen.getByRole('button', { name })).toHaveFocus();

  it('goes to the copy button as a temporary password comes, and back to the row from its Close', async () => {
    adminService.resetUserPassword.mockResolvedValueOnce('FOR-KIM');
    await pressFocused('Pwd, reset password: Kim');
    await pressFocused('Generate Temporary Password');
    focused('Copy, temporary password: Kim');
    await aMomentLater(() => pressFocused('Close, temporary password: Kim'));
    focused('Pwd, reset password: Kim');
  });

  it('stays where it was put while the password was on its way', async () => {
    const request = held<string>();
    adminService.resetUserPassword.mockReturnValueOnce(request.promise);
    await pressFocused('Pwd, reset password: Kim');
    await pressFocused('Generate Temporary Password');
    const search = screen.getByPlaceholderText('Search by name or email...');
    search.focus();
    await request.answer('FOR-KIM');
    expect(search).toHaveFocus();
  });

  it.each(['Pwd, reset password: Kim', 'MFA, reset: Kim', 'Delete Kim'])('goes back to %s from its Cancel', async (name) => {
    await pressFocused(name);
    await pressFocused('Cancel');
    focused(name);
  });

  it('goes to the next user once one is deleted, and to the search box after the last', async () => {
    adminService.deleteUser.mockResolvedValue(undefined);
    const deleted = async (name: string) => {
      await pressFocused(`Delete ${name}`);
      const email = `${name.toLowerCase()}@example.test`;
      fireEvent.change(await screen.findByPlaceholderText(email), { target: { value: email } });
      await pressFocused('Delete');
    };
    await deleted('Kim');
    focused('Delete Ola');
    await deleted('Ola');
    expect(screen.getByPlaceholderText('Search by name or email...')).toHaveFocus();
  });

  it('goes back to a file\'s scope once its campaign was picked or Cancel pressed', async () => {
    api.adminListAllCampaigns.mockResolvedValue({ campaigns: [{ id: 'c-1', name: 'The Long Road' }] });
    fireEvent.click(screen.getByRole('tab', { name: 'Assets' }));
    const scope = () => within(screen.getByText('gate.png').closest('tr')!).getByTitle('Change scope');
    await screen.findByText('gate.png');
    fireEvent.change(scope(), { target: { value: 'CAMPAIGN' } });
    await pressFocused('Cancel');
    expect(scope()).toHaveFocus();

    api.patchAssetScope.mockResolvedValueOnce({ asset: { ...asset('a-1', 'gate.png'), scope: 'CAMPAIGN' } });
    fireEvent.change(scope(), { target: { value: 'CAMPAIGN' } });
    fireEvent.change(await screen.findByDisplayValue('- select campaign -'), { target: { value: 'c-1' } });
    await pressFocused('Move');
    expect(scope()).toHaveFocus();
  });
});
