/**
 * The API key settings: a person lists their keys by name and prefix, makes
 * one and sees it once, changes, replaces and revokes keys, and an editor
 * offers only the levels their account can use.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ApiKeysSection from '../ApiKeysSection';
import type { ApiKey, ApiKeyPermission } from '@/types';
import { aMomentLater } from '@/test/leavingAPage';

const listApiKeys = vi.fn();
const listApiKeyPermissions = vi.fn();
const createApiKey = vi.fn();
const updateApiKey = vi.fn();
const regenerateApiKey = vi.fn();
const deleteApiKey = vi.fn();
vi.mock('@/services/api', () => {
  const client = {
    listApiKeys: (...a: unknown[]) => listApiKeys(...a),
    listApiKeyPermissions: (...a: unknown[]) => listApiKeyPermissions(...a),
    createApiKey: (...a: unknown[]) => createApiKey(...a),
    updateApiKey: (...a: unknown[]) => updateApiKey(...a),
    regenerateApiKey: (...a: unknown[]) => regenerateApiKey(...a),
    deleteApiKey: (...a: unknown[]) => deleteApiKey(...a),
  };
  return { api: client, default: client };
});

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { hasPassword: true } }) }));

const copyText = vi.fn();
vi.mock('@/utils/clipboard', () => ({ copyText: (...a: unknown[]) => copyText(...a) }));

const PERMISSIONS: ApiKeyPermission[] = [
  { id: 'campaigns', name: 'Campaigns', description: 'Details and members', group: 'campaigns', levels: ['none', 'read', 'write'], inEverything: true },
  { id: 'maps', name: 'Maps', description: 'Maps and tokens', group: 'campaigns', levels: ['none', 'read', 'write'], inEverything: true },
  { id: 'notes', name: 'Notes', description: 'Your notes', group: 'campaigns', levels: ['none', 'read', 'write'], inEverything: false },
  { id: 'admin-overview', name: 'Overview', description: 'Statistics', group: 'admin', levels: ['none', 'read'], inEverything: false },
];

const KEY: ApiKey = {
  id: 'k1',
  userId: 'u1',
  name: 'Party dashboard',
  prefix: 'cozy_abc1234',
  permissions: { campaigns: 'read' },
  createdAt: '2026-11-01T10:00:00.000Z',
  lastUsedAt: null,
  expiresAt: null,
  expired: false,
};

beforeEach(() => {
  listApiKeys.mockReset().mockResolvedValue({ apiKeys: [KEY] });
  listApiKeyPermissions.mockReset().mockResolvedValue({ permissions: PERMISSIONS });
  createApiKey.mockReset();
  updateApiKey.mockReset();
  regenerateApiKey.mockReset();
  deleteApiKey.mockReset();
  copyText.mockReset().mockResolvedValue(true);
});

describe('ApiKeysSection', () => {
  it('lists each key by name and prefix, never the key', async () => {
    render(<ApiKeysSection />);
    const list = await screen.findByRole('list', { name: 'Your API keys' });
    expect(within(list).getByText('Party dashboard')).toBeInTheDocument();
    expect(within(list).getByText('cozy_abc1234…')).toBeInTheDocument();
    expect(within(list).getByText('1 permission')).toBeInTheDocument();
    expect(within(list).getByText('Never used')).toBeInTheDocument();
    expect(within(list).getByText('Never expires')).toBeInTheDocument();
  });

  it('says so when there are no keys, and offers to try again after a failure', async () => {
    listApiKeys.mockResolvedValueOnce({ apiKeys: [] });
    const { unmount } = render(<ApiKeysSection />);
    expect(await screen.findByText('You have no API keys yet.')).toBeInTheDocument();
    unmount();

    listApiKeys.mockRejectedValueOnce({ response: { data: { message: 'Server unreachable' } } });
    render(<ApiKeysSection />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Server unreachable');
    expect(screen.getByRole('button', { name: 'New key' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /^Try again/ }));
    expect(await screen.findByText('Party dashboard')).toBeInTheDocument();
  });

  it('makes a key with a 90-day expiry by default, and shows it once', async () => {
    createApiKey.mockResolvedValue({ apiKey: { ...KEY, id: 'k2', name: 'Importer', prefix: 'cozy_new0000' }, key: 'cozy_new0000secret' });
    render(<ApiKeysSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'New key' }));

    const dialog = await screen.findByRole('dialog', { name: 'New API key' });
    expect(within(dialog).getByLabelText('Expires')).toHaveValue('90');
    // Administration levels are offered as the server says: Read only.
    const stats = within(dialog).getByRole('radiogroup', { name: 'Overview' });
    expect(within(stats).getAllByRole('radio').map((r) => r.textContent)).toEqual(['No access', 'Read']);

    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: '  Importer ' } });
    fireEvent.click(within(within(dialog).getByRole('radiogroup', { name: 'Maps' })).getByRole('radio', { name: 'Read & write' }));
    // Making a key asks for the password first.
    expect(within(dialog).getByRole('button', { name: 'Create key' })).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Current password'), { target: { value: 'my password' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create key' }));

    await waitFor(() => expect(createApiKey).toHaveBeenCalled());
    const sent = createApiKey.mock.calls[0][0];
    expect(sent).toMatchObject({ name: 'Importer', permissions: { maps: 'write' }, currentPassword: 'my password' });
    const days = (new Date(sent.expiresAt).getTime() - Date.now()) / 86400000;
    expect(days).toBeGreaterThan(89.9);
    expect(days).toBeLessThan(90.1);

    const reveal = await screen.findByRole('dialog', { name: 'Your API key' });
    expect(within(reveal).getByLabelText('API key')).toHaveValue('cozy_new0000secret');
    // 44 px on a touch screen, as the rest of the page is.
    expect(within(reveal).getByRole('button', { name: 'Copy' }).className.split(/\s+/)).toContain('touch-target');
    fireEvent.click(within(reveal).getByRole('button', { name: 'Copy' }));
    expect(await within(reveal).findByText('Copied!')).toBeInTheDocument();
    expect(copyText).toHaveBeenCalledWith('cozy_new0000secret');

    // Escape does not throw the key away; Done does.
    fireEvent.keyDown(reveal, { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: 'Your API key' })).toBeInTheDocument();
    aMomentLater(() => fireEvent.click(within(reveal).getByRole('button', { name: 'Done' })));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Your API key' })).not.toBeInTheDocument());
    expect(screen.queryByDisplayValue('cozy_new0000secret')).not.toBeInTheDocument();
    expect(screen.getByText('Importer')).toBeInTheDocument();
  });

  it('tells the person when the copy failed', async () => {
    copyText.mockResolvedValue(false);
    regenerateApiKey.mockResolvedValue({ apiKey: KEY, key: 'cozy_replaced' });
    render(<ApiKeysSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'Regenerate Party dashboard' }));
    fireEvent.change(await screen.findByLabelText('Current password'), { target: { value: 'my password' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Regenerate' }));
    const reveal = await screen.findByRole('dialog', { name: 'Your new key' });
    expect(regenerateApiKey).toHaveBeenCalledWith('k1', 'my password');
    expect(within(reveal).getByText(/the key it replaces has stopped working/)).toBeInTheDocument();
    // On the page before it says anything, which a screen reader needs to read it.
    const places = within(reveal).getAllByRole('status');
    fireEvent.click(within(reveal).getByRole('button', { name: 'Copy' }));
    expect(await within(reveal).findByText(/Copy failed/)).toBeInTheDocument();
    expect(places.filter((at) => /^Copy failed/.test(at.textContent ?? ''))).toHaveLength(1);
  });

  it('asks for the password to regenerate, and keeps the question open after a wrong one', async () => {
    regenerateApiKey.mockRejectedValueOnce({ response: { status: 401, data: { message: 'Current password is incorrect' } } });
    regenerateApiKey.mockResolvedValueOnce({ apiKey: KEY, key: 'cozy_replaced' });
    render(<ApiKeysSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'Regenerate Party dashboard' }));
    const confirm = await screen.findByRole('dialog', { name: 'Regenerate this key?' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Regenerate' }));
    expect(await within(confirm).findByRole('alert')).toHaveTextContent('Enter your current password');
    expect(regenerateApiKey).not.toHaveBeenCalled();

    fireEvent.change(within(confirm).getByLabelText('Current password'), { target: { value: 'wrong' } });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Regenerate' }));
    expect(await within(confirm).findByText('Current password is incorrect')).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Regenerate this key?' })).toBeInTheDocument();

    fireEvent.change(within(confirm).getByLabelText('Current password'), { target: { value: 'right' } });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Regenerate' }));
    expect(await screen.findByRole('dialog', { name: 'Your new key' })).toBeInTheDocument();
    expect(regenerateApiKey).toHaveBeenLastCalledWith('k1', 'right');
  });

  it('regenerates on Enter in the password box, as its button does', async () => {
    const user = userEvent.setup();
    regenerateApiKey.mockResolvedValueOnce({ apiKey: KEY, key: 'cozy_replaced' });
    render(<ApiKeysSection />);
    await user.click(await screen.findByRole('button', { name: 'Regenerate Party dashboard' }));
    const confirm = await screen.findByRole('dialog', { name: 'Regenerate this key?' });

    await user.click(within(confirm).getByLabelText('Current password'));
    await user.keyboard('{Enter}');
    expect(await within(confirm).findByRole('alert')).toHaveTextContent('Enter your current password');
    expect(regenerateApiKey).not.toHaveBeenCalled();

    await user.keyboard('right{Enter}');
    expect(await screen.findByRole('dialog', { name: 'Your new key' })).toBeInTheDocument();
    expect(regenerateApiKey.mock.calls).toEqual([['k1', 'right']]);
  });

  it('regenerates once however often Enter is pressed meanwhile', async () => {
    const user = userEvent.setup();
    let answer: (made: unknown) => void = () => undefined;
    regenerateApiKey.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    render(<ApiKeysSection />);
    await user.click(await screen.findByRole('button', { name: 'Regenerate Party dashboard' }));
    const confirm = await screen.findByRole('dialog', { name: 'Regenerate this key?' });

    await user.click(within(confirm).getByLabelText('Current password'));
    await user.keyboard('right{Enter}{Enter}');
    expect(regenerateApiKey).toHaveBeenCalledTimes(1);

    await act(async () => { answer({ apiKey: KEY, key: 'cozy_replaced' }); });
    expect(await screen.findByRole('dialog', { name: 'Your new key' })).toBeInTheDocument();
  });

  it('sends the password with a change only when one was typed', async () => {
    updateApiKey.mockResolvedValue({ apiKey: KEY });
    render(<ApiKeysSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Party dashboard' }));
    let dialog = await screen.findByRole('dialog', { name: 'Edit API key' });
    expect(within(dialog).getByText(/Needed to give this key more access or a later expiry/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(updateApiKey).toHaveBeenCalledTimes(1));
    expect(updateApiKey.mock.calls[0][1]).not.toHaveProperty('currentPassword');

    fireEvent.click(await screen.findByRole('button', { name: 'Edit Party dashboard' }));
    dialog = await screen.findByRole('dialog', { name: 'Edit API key' });
    fireEvent.click(within(within(dialog).getByRole('radiogroup', { name: 'Maps' })).getByRole('radio', { name: 'Read' }));
    fireEvent.change(within(dialog).getByLabelText('Current password'), { target: { value: 'my password' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(updateApiKey).toHaveBeenCalledTimes(2));
    expect(updateApiKey.mock.calls[1][1]).toMatchObject({ permissions: { campaigns: 'read', maps: 'read' }, currentPassword: 'my password' });
  });

  it('makes every level choice 44 px tall on a touch screen, and leaves it as it is with a mouse', async () => {
    render(<ApiKeysSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'New key' }));
    const dialog = await screen.findByRole('dialog', { name: 'New API key' });
    const choices = within(dialog).getAllByRole('radio');
    expect(choices.length).toBeGreaterThan(0);
    for (const choice of choices) {
      const classes = choice.className.split(/\s+/);
      // touch-target is 44 by 44 where the pointer is coarse, and nothing with a mouse (index.css).
      expect(classes).toContain('touch-target');
      expect(classes).toContain('py-1');
    }
  });

  // They were 28 px on a phone, where the rest of the page keeps to 44.
  it('makes Edit, Regenerate and Revoke on a key\'s row 44 px on a touch screen, with the icon centred', async () => {
    render(<ApiKeysSection />);
    const list = await screen.findByRole('list', { name: 'Your API keys' });
    for (const name of ['Edit Party dashboard', 'Regenerate Party dashboard', 'Revoke Party dashboard']) {
      const classes = within(list).getByRole('button', { name }).className.split(/\s+/);
      expect(classes).toContain('touch-target');
      expect(classes).toEqual(expect.arrayContaining(['inline-flex', 'items-center', 'justify-center']));
    }
  });

  it('keeps Cancel and Create key in view, and scrolls only the form between them', async () => {
    render(<ApiKeysSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'New key' }));
    const dialog = await screen.findByRole('dialog', { name: 'New API key' });
    const classes = (el: Element) => el.className.split(/\s+/);
    // The window is pinned to the screen's height (Modal's fitViewport), so it never scrolls itself.
    expect(classes(dialog)).toContain('h-[90dvh]');
    expect(classes(dialog)).not.toContain('overflow-y-auto');
    // The form, the password box with it, is what scrolls.
    const password = within(dialog).getByLabelText('Current password');
    const form = password.closest('form');
    if (!form) throw new Error('the password box is not inside the form');
    expect(classes(form)).toEqual(expect.arrayContaining(['flex-1', 'min-h-0', 'overflow-y-auto']));
    // The buttons sit outside it, so scrolling never takes them out of view.
    for (const name of ['Cancel', 'Create key']) {
      expect(form.contains(within(dialog).getByRole('button', { name }))).toBe(false);
    }
  });

  it('shows the levels under "Everything" as given, and lets a permission rise above it', async () => {
    render(<ApiKeysSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'New key' }));
    const dialog = await screen.findByRole('dialog', { name: 'New API key' });
    fireEvent.click(within(within(dialog).getByRole('radiogroup', { name: 'Everything' })).getByRole('radio', { name: 'Read' }));

    const maps = within(dialog).getByRole('radiogroup', { name: 'Maps' });
    expect(within(maps).getByRole('radio', { name: 'No access' })).toBeDisabled();
    expect(within(maps).getByRole('radio', { name: 'Read' })).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(within(maps).getByRole('radio', { name: 'Read & write' }));
    expect(within(maps).getByRole('radio', { name: 'Read & write' })).toHaveAttribute('aria-checked', 'true');
  });

  it('keeps a key\'s expiry when editing unless told otherwise, and shows the server\'s refusal', async () => {
    updateApiKey.mockRejectedValueOnce({ response: { data: { message: 'Level "write" is not available for maps' } } });
    updateApiKey.mockResolvedValueOnce({ apiKey: { ...KEY, name: 'Renamed' } });
    render(<ApiKeysSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Party dashboard' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit API key' });
    expect(within(dialog).getByLabelText('Expires')).toHaveValue('keep');
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Renamed' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('not available for maps');
    expect(updateApiKey.mock.calls[0][1]).not.toHaveProperty('expiresAt');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Renamed')).toBeInTheDocument();
  });

  it('drops on save a permission the account is no longer offered, and says so', async () => {
    listApiKeys.mockResolvedValue({ apiKeys: [{ ...KEY, permissions: { campaigns: 'read', 'admin-users': 'read' } }] });
    updateApiKey.mockResolvedValue({ apiKey: KEY });
    render(<ApiKeysSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Party dashboard' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit API key' });
    expect(within(dialog).getByText(/a permission your account can no longer use/)).toBeInTheDocument();
    // There as the window opens, too late for a place that is listened at: the box the window opens in says it.
    expect(within(dialog).getByRole('textbox', { name: 'Name' })).toHaveAccessibleDescription(
      'This key holds a permission your account can no longer use. Saving removes it.'
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(updateApiKey).toHaveBeenCalled());
    expect(updateApiKey.mock.calls[0][1].permissions).toEqual({ campaigns: 'read' });
  });

  it('leaves the administration permissions alone under "Everything"', async () => {
    render(<ApiKeysSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'New key' }));
    const dialog = await screen.findByRole('dialog', { name: 'New API key' });
    fireEvent.click(within(within(dialog).getByRole('radiogroup', { name: 'Everything' })).getByRole('radio', { name: 'Read' }));
    const stats = within(dialog).getByRole('radiogroup', { name: 'Overview' });
    expect(within(stats).getByRole('radio', { name: 'No access' })).toHaveAttribute('aria-checked', 'true');
    expect(within(stats).getByRole('radio', { name: 'No access' })).toBeEnabled();
    // Nor a permission the server does not put under it.
    const notes = within(dialog).getByRole('radiogroup', { name: 'Notes' });
    expect(within(notes).getByRole('radio', { name: 'No access' })).toHaveAttribute('aria-checked', 'true');
    expect(within(notes).getByRole('radio', { name: 'No access' })).toBeEnabled();
  });

  it('will not regenerate an expired key', async () => {
    listApiKeys.mockResolvedValue({ apiKeys: [{ ...KEY, expired: true, expiresAt: '2026-11-02T12:00:00.000Z' }] });
    render(<ApiKeysSection />);
    expect(await screen.findByRole('button', { name: 'Regenerate Party dashboard' })).toBeDisabled();
  });

  it('shows an account that can no longer use keys the ones it holds, to revoke, and nothing when it holds none', async () => {
    deleteApiKey.mockResolvedValue(undefined);
    const { container, unmount } = render(<ApiKeysSection canMake={false} />);
    expect(await screen.findByText(/Your account can no longer use API keys/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New key' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit Party dashboard' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Regenerate Party dashboard' })).not.toBeInTheDocument();
    expect(listApiKeyPermissions).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Revoke Party dashboard' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke' }));
    await waitFor(() => expect(deleteApiKey).toHaveBeenCalledWith('k1'));
    await waitFor(() => expect(container).toBeEmptyDOMElement());
    unmount();

    listApiKeys.mockResolvedValue({ apiKeys: [] });
    const none = render(<ApiKeysSection canMake={false} />);
    await waitFor(() => expect(listApiKeys).toHaveBeenCalledTimes(2));
    expect(none.container).toBeEmptyDOMElement();
  });

  it('revokes a key after asking', async () => {
    deleteApiKey.mockResolvedValue(undefined);
    render(<ApiKeysSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke Party dashboard' }));
    expect(deleteApiKey).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke' }));
    await waitFor(() => expect(deleteApiKey).toHaveBeenCalledWith('k1'));
    expect(await screen.findByText('You have no API keys yet.')).toBeInTheDocument();
  });

  it('keeps the keyboard in the list after a key is revoked, and on its heading after the last', async () => {
    listApiKeys.mockResolvedValue({ apiKeys: [KEY, { ...KEY, id: 'k2', name: 'Dice log' }, { ...KEY, id: 'k3', name: 'Map backup' }] });
    deleteApiKey.mockResolvedValue(undefined);
    render(<ApiKeysSection />);
    const revoke = async (name: string) => {
      const opener = await screen.findByRole('button', { name: `Revoke ${name}` });
      opener.focus();
      fireEvent.click(opener);
      const answer = await screen.findByRole('button', { name: 'Revoke' });
      answer.focus();
      fireEvent.click(answer);
      await waitFor(() => expect(opener).not.toBeInTheDocument());
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    };
    const rowOf = (name: string) => screen.getByText(name).closest('li');
    await revoke('Dice log');
    expect(rowOf('Map backup')).toHaveFocus();
    await revoke('Map backup');
    expect(rowOf('Party dashboard')).toHaveFocus();
    await revoke('Party dashboard');
    expect(screen.getByRole('heading', { name: 'API Keys' })).toHaveFocus();
  });
});
