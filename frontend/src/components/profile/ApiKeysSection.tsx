// ============================================
// API Keys Section
//
// Embedded in ProfilePage, under Security. Lists the account's keys by name
// and the first characters of each, never the key itself, and, for an
// account that may hold keys (user.apiKeysAllowed), makes, changes, replaces
// and revokes them. An account that may not shows only the keys it still
// holds, to revoke them, and nothing when it holds none. A new or replaced
// key is shown once (ApiKeyReveal).
// ============================================

import { useCallback, useEffect, useId, useState } from 'react';
import { Clock, KeyRound, Loader2, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import CurrentPasswordInput from '@/components/profile/CurrentPasswordInput';
import CurrentPasswordLabel from '@/components/profile/CurrentPasswordLabel';
import Button from '@/components/ui/Button';
import KeptWhileSignedOut from '@/components/common/KeptWhileSignedOut';
import ErrorLine from '@/components/common/ErrorLine';
import ConfirmDialog from '@/components/common/ConfirmDialog';
import SignInAgain from '@/components/common/SignInAgain';
import { useFocusAfterRevoke } from '@/hooks/useFocusAfterRevoke';
import { api } from '@/services/api';
import { apiErrorMessage } from '@/utils/errors';
import { saidByNotice } from '@/utils/signedOut';
import { cn } from '@/utils/cn';
import { formatDate } from '@/utils/format';
import type { ApiKey, ApiKeyPermission } from '@/types';
import ApiKeyEditor, { type ApiKeyDraft } from './ApiKeyEditor';
import ApiKeyReveal from './ApiKeyReveal';
import { expiresSoon, expiryFor, expiryText, lastUsedText, permissionSummary } from './apiKeyFormat';
import { namesApart } from '@/utils/namesApart';

type Editing = { mode: 'new' } | { mode: 'edit'; key: ApiKey } | null;
type Confirming = { action: 'regenerate' | 'revoke'; key: ApiKey } | null;

interface ApiKeysSectionProps {
  /** Whether this account may make and change keys; without, it may only revoke the ones it holds. */
  canMake?: boolean;
}

export default function ApiKeysSection({ canMake = true }: ApiKeysSectionProps) {
  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [permissions, setPermissions] = useState<ApiKeyPermission[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [editing, setEditing] = useState<Editing>(null);
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState('');
  const [confirming, setConfirming] = useState<Confirming>(null);
  const [working, setWorking] = useState(false);
  const [actionError, setActionError] = useState('');
  const [revealed, setRevealed] = useState<{ secret: string; name: string; replaced: boolean } | null>(null);
  const [regeneratePassword, setRegeneratePassword] = useState('');
  const [confirmError, setConfirmError] = useState('');
  const regeneratePasswordId = useId();
  const { panelRef, revoked } = useFocusAfterRevoke(keys);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const [list, offer] = await Promise.all([
        api.listApiKeys(),
        canMake ? api.listApiKeyPermissions() : Promise.resolve({ permissions: [] }),
      ]);
      setKeys(list.apiKeys);
      setPermissions(offer.permissions);
    } catch (err) {
      setLoadError(apiErrorMessage(err) || 'Failed to load your API keys. Reload the page to try again.');
    } finally {
      setLoading(false);
    }
  }, [canMake]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (draft: ApiKeyDraft) => {
    if (!editing) return;
    setSaving(true);
    setEditError('');
    try {
      const expiresAt = expiryFor(draft.expiry);
      if (editing.mode === 'new') {
        const made = await api.createApiKey({
          name: draft.name,
          permissions: draft.permissions,
          expiresAt: expiresAt ?? null,
          currentPassword: draft.currentPassword,
        });
        setKeys((prev) => [made.apiKey, ...prev]);
        setRevealed({ secret: made.key, name: made.apiKey.name, replaced: false });
      } else {
        const { apiKey } = await api.updateApiKey(editing.key.id, {
          name: draft.name,
          permissions: draft.permissions,
          ...(expiresAt !== undefined ? { expiresAt } : {}),
          ...(draft.currentPassword ? { currentPassword: draft.currentPassword } : {}),
        });
        setKeys((prev) => prev.map((k) => (k.id === apiKey.id ? apiKey : k)));
      }
      setEditing(null);
    } catch (err) {
      if (saidByNotice(err)) return;
      setEditError(apiErrorMessage(err) || 'Failed to save the API key. Try again.');
    } finally {
      setSaving(false);
    }
  };

  const confirm = async () => {
    if (!confirming) return;
    const { action, key } = confirming;
    if (action === 'regenerate' && !regeneratePassword) {
      setConfirmError('Enter your current password to regenerate this key.');
      return;
    }
    setWorking(true);
    setActionError('');
    setConfirmError('');
    try {
      if (action === 'revoke') {
        await api.deleteApiKey(key.id);
        revoked(key.id);
        setKeys((prev) => prev.filter((k) => k.id !== key.id));
      } else {
        const made = await api.regenerateApiKey(key.id, regeneratePassword);
        setKeys((prev) => prev.map((k) => (k.id === made.apiKey.id ? made.apiKey : k)));
        setRevealed({ secret: made.key, name: made.apiKey.name, replaced: true });
      }
      closeConfirm();
    } catch (err) {
      if (saidByNotice(err)) return;
      const message = apiErrorMessage(err) || `Failed to ${action} the API key. Try again.`;
      if (action === 'regenerate') {
        // Kept open, so a mistyped password can be typed again.
        setConfirmError(message);
      } else {
        setActionError(message);
        closeConfirm();
      }
    } finally {
      setWorking(false);
    }
  };

  const closeConfirm = () => {
    setConfirming(null);
    setRegeneratePassword('');
    setConfirmError('');
  };

  // As a new key shows, the keyboard is for a moment on the button the last
  // window came from: a held Enter there opened another window over the key.
  const openEditor = (next: Editing) => {
    if (revealed) return;
    setEditError('');
    setEditing(next);
  };

  const askAbout = (next: NonNullable<typeof confirming>) => {
    if (!revealed) setConfirming(next);
  };

  // An account that may not make keys sees the section only while it holds some.
  if (!canMake && (loading || loadError || keys.length === 0)) return null;

  const called = namesApart(keys.map((key) => key.name));

  return (
    <div ref={panelRef} className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <KeyRound className="w-5 h-5 text-brand-ink shrink-0 mt-0.5" aria-hidden="true" />
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-brand-ink">API Keys</h3>
            <p className="text-xs text-warm-gray max-w-prose">
              {canMake
                ? 'Let a script or another tool use CozyVTT as you, limited to what you allow. Keys cannot sign in, join a live table, or change your password, email or two-factor settings.'
                : 'Your account can no longer use API keys, so these do not work. Revoke any you no longer need.'}
            </p>
          </div>
        </div>
        {canMake && (
          <Button
            onClick={() => openEditor({ mode: 'new' })}
            disabled={loading || !!loadError}
            className="text-sm py-1.5 px-3 flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            New key
          </Button>
        )}
      </div>

      {actionError && (
        <ErrorLine className="p-3 rounded-lg bg-danger/10 border border-danger/30 text-sm text-danger-ink">
          {actionError}<SignInAgain />
        </ErrorLine>
      )}

      {loading ? (
        <div className="flex items-center gap-2 py-3 text-sm text-warm-gray">
          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> Loading your API keys…
        </div>
      ) : loadError ? (
        <div data-notice="" className="p-3 rounded-lg bg-danger/10 border border-danger/30 text-sm text-danger-ink flex items-center justify-between gap-3">
          <span role="alert">{loadError}<SignInAgain /></span>
          <Button variant="secondary" onClick={() => void load()} className="text-xs py-1 px-2.5">
            Try again
          </Button>
        </div>
      ) : keys.length === 0 ? (
        <p className="text-sm text-warm-gray py-2">You have no API keys yet.</p>
      ) : (
        <ul className="divide-y divide-moss-green/10 rounded-lg border border-moss-green/15" aria-label="Your API keys">
          {keys.map((key, index) => (
            <li key={key.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium text-stone-gray truncate">{key.name}</span>
                  <code className="text-xs font-mono text-brand-ink px-1.5 py-0.5 rounded-sm bg-parchment/60 border border-moss-green/10">
                    {key.prefix}…
                  </code>
                  {key.expired && (
                    <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-danger/10 text-danger-ink">Expired</span>
                  )}
                </div>
                <p className="text-xs text-warm-gray mt-0.5 flex flex-wrap gap-x-2">
                  <span>{permissionSummary(key.permissions)}</span>
                  <span aria-hidden="true">·</span>
                  <span>{lastUsedText(key)}</span>
                  <span aria-hidden="true">·</span>
                  <span className={cn('inline-flex items-center gap-1', expiresSoon(key) && 'text-warning-ink font-medium')}>
                    {expiresSoon(key) && <Clock className="w-3 h-3" aria-hidden="true" />}
                    {expiryText(key)}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>Created {formatDate(key.createdAt)}</span>
                </p>
              </div>
              {/* 44 px on a touch screen, as the level choices in the editor are; a mouse keeps them small. */}
              <div className="flex items-center gap-1">
                {canMake && (
                  <button
                    type="button"
                    onClick={() => openEditor({ mode: 'edit', key })}
                    className="touch-target inline-flex items-center justify-center p-1.5 rounded-lg text-stone-gray hover:bg-moss-green/10 hover:text-brand-ink transition-colors"
                    aria-label={`Edit ${called[index]}`}
                    title="Edit"
                  >
                    <Pencil className="w-4 h-4" aria-hidden="true" />
                  </button>
                )}
                {canMake && (
                  <button
                    type="button"
                    onClick={() => askAbout({ action: 'regenerate', key })}
                    disabled={key.expired}
                    className="touch-target inline-flex items-center justify-center p-1.5 rounded-lg text-stone-gray hover:bg-moss-green/10 hover:text-brand-ink transition-colors disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent"
                    aria-label={`Regenerate ${called[index]}`}
                    title={key.expired ? 'Expired: give it a new expiry first' : 'Regenerate'}
                  >
                    <RefreshCw className="w-4 h-4" aria-hidden="true" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => askAbout({ action: 'revoke', key })}
                  className="touch-target inline-flex items-center justify-center p-1.5 rounded-lg text-danger-ink hover:bg-danger/10 transition-colors"
                  aria-label={`Revoke ${called[index]}`}
                  title="Revoke"
                >
                  <Trash2 className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {editing && (
        <ApiKeyEditor
          key={editing.mode === 'edit' ? editing.key.id : 'new'}
          open
          editing={editing.mode === 'edit' ? editing.key : null}
          permissions={permissions}
          saving={saving}
          error={editError}
          onSave={(draft) => void save(draft)}
          onClose={() => setEditing(null)}
        />
      )}

      <ConfirmDialog
        isOpen={confirming !== null}
        title={confirming?.action === 'revoke' ? 'Revoke this key?' : 'Regenerate this key?'}
        message={
          confirming?.action === 'revoke'
            ? `"${confirming.key.name}" stops working at once, and anything still using it will be refused.`
            : `"${confirming?.key.name ?? ''}" gets a new secret with the same permissions. The current one stops working at once.`
        }
        confirmLabel={confirming?.action === 'revoke' ? 'Revoke' : 'Regenerate'}
        variant={confirming?.action === 'revoke' ? 'danger' : 'warning'}
        isLoading={working}
        onConfirm={() => void confirm()}
        onCancel={closeConfirm}
      >
        {confirming?.action === 'regenerate' && (
          // A form of one box, so Enter in it answers as the dialog's button does.
          <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void confirm(); }}>
            <KeptWhileSignedOut typed={regeneratePassword !== ''} then="then come back and press Regenerate." />
            {confirmError && (
              <ErrorLine className="text-sm text-danger-ink has-[.notice-target]:py-3">
                {confirmError}<SignInAgain />
              </ErrorLine>
            )}
            <div>
              <CurrentPasswordLabel htmlFor={regeneratePasswordId} className="block text-xs font-medium text-stone-gray mb-1">
                Current password
              </CurrentPasswordLabel>
              <CurrentPasswordInput
                // Off while the first is under way.
                id={regeneratePasswordId}
                data-autofocus
                value={regeneratePassword}
                onValue={setRegeneratePassword}
                className="input-cozy w-full text-sm"
                disabled={working}
              />
            </div>
          </form>
        )}
      </ConfirmDialog>

      <ApiKeyReveal
        secret={revealed?.secret ?? null}
        name={revealed?.name ?? ''}
        replaced={revealed?.replaced}
        onDone={() => setRevealed(null)}
      />
    </div>
  );
}
