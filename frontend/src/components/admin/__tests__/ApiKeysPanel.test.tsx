/**
 * An administrator sees every account's API keys and can revoke one, and
 * nothing else: no editing or replacing someone else's key.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import ApiKeysPanel from '../ApiKeysPanel';
import type { ApiKey } from '@/types';

const listApiKeys = vi.fn();
const deleteApiKey = vi.fn();
vi.mock('@/services/api', () => {
  const client = {
    listApiKeys: (...a: unknown[]) => listApiKeys(...a),
    deleteApiKey: (...a: unknown[]) => deleteApiKey(...a),
  };
  return { api: client, default: client };
});

const KEY: ApiKey = {
  id: 'k1',
  userId: 'u2',
  owner: { displayName: 'Robin', email: 'robin@example.test' },
  name: 'Sheet sync',
  prefix: 'cozy_zzz9999',
  permissions: { '*': 'read' },
  createdAt: '2026-11-01T10:00:00.000Z',
  lastUsedAt: null,
  expiresAt: '2026-11-02T10:00:00.000Z',
  expired: true,
};

beforeEach(() => {
  listApiKeys.mockReset().mockResolvedValue({ apiKeys: [KEY] });
  deleteApiKey.mockReset().mockResolvedValue(undefined);
});

describe('ApiKeysPanel', () => {
  it('lists every account\'s keys with their owner, and offers only Revoke', async () => {
    render(<ApiKeysPanel />);
    const list = await screen.findByRole('list', { name: 'Every API key' });
    expect(listApiKeys).toHaveBeenCalledWith(true);
    expect(within(list).getByText(/Robin \(robin@example\.test\)/)).toBeInTheDocument();
    expect(within(list).getByText(/Everything: read/)).toBeInTheDocument();
    expect(within(list).getByText('Expired')).toBeInTheDocument();
    expect(within(list).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Revoke Sheet sync']);
  });

  // It was 28 px on a phone, where Profile's Revoke is 44.
  it('makes Revoke 44 px on a touch screen, with the icon centred', async () => {
    render(<ApiKeysPanel />);
    const list = await screen.findByRole('list', { name: 'Every API key' });
    const classes = within(list).getByRole('button', { name: 'Revoke Sheet sync' }).className.split(/\s+/);
    expect(classes).toContain('touch-target');
    expect(classes).toEqual(expect.arrayContaining(['inline-flex', 'items-center', 'justify-center']));
  });

  it('revokes a key after asking', async () => {
    render(<ApiKeysPanel />);
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke Sheet sync' }));
    expect(screen.getByText(/The activity log records it/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Revoke' }));
    await waitFor(() => expect(deleteApiKey).toHaveBeenCalledWith('k1'));
    expect(await screen.findByText('No account has an API key.')).toBeInTheDocument();
  });

  it('keeps the keyboard in the list after a key is revoked, and on its heading after the last', async () => {
    listApiKeys.mockResolvedValue({ apiKeys: [KEY, { ...KEY, id: 'k2', name: 'Dice log' }, { ...KEY, id: 'k3', name: 'Map backup' }] });
    deleteApiKey.mockResolvedValue(undefined);
    render(<ApiKeysPanel />);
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
    expect(rowOf('Sheet sync')).toHaveFocus();
    await revoke('Sheet sync');
    expect(screen.getByRole('heading', { name: 'API keys on this instance' })).toHaveFocus();
  });

  it('says why the list could not be read', async () => {
    listApiKeys.mockRejectedValueOnce({ response: { data: { message: 'Admin access required' } } });
    render(<ApiKeysPanel />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Admin access required');
  });
});
