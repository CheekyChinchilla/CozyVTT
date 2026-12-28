// ============================================
// MFA Section
//
// Embedded in ProfilePage > Security section.
// Shows MFA status and provides enable/disable/regenerate actions.
// ============================================

import { useState, useId } from 'react';
import { useNavigate } from 'react-router';
import { useAuth } from '@/contexts/AuthContext';
import {
  Shield,
  ShieldCheck,
  ShieldOff,
  RefreshCw,
  AlertTriangle,
  CheckCircle,
  Copy,
  Loader2,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import CurrentPasswordInput from '@/components/profile/CurrentPasswordInput';
import CurrentPasswordLabel from '@/components/profile/CurrentPasswordLabel';
import Button from '@/components/ui/Button';
import { useFocusNext } from '@/hooks/useFocusNext';
import { useShownOnce } from '@/components/common/ShownOnceGuard';
import { apiErrorMessage } from '@/utils/errors';
import { copyText } from '@/utils/clipboard';
import { BACKUP_CODE_COUNT } from '@/constants/accountLimits';

// ============================================
// Inline Disable Form
// ============================================

function DisableForm({ onClose }: { onClose: () => void }) {
  const { disableMFA, user } = useAuth();
  const [password, setPassword] = useState('');
  const [token, setToken] = useState('');
  // Each label names its box by an id made from this.
  const fieldId = useId();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);

  const isAdmin = user?.platformRole === 'ADMIN';

  if (isAdmin) {
    return (
      <div className="mt-4 p-4 rounded-lg bg-warm-amber/10 border border-warm-amber/30 flex gap-3">
        <AlertTriangle className="w-5 h-5 text-accent-ink shrink-0 mt-0.5" />
        <p className="text-sm text-stone-gray">
          Admin accounts are required to keep MFA enabled and cannot disable it.
        </p>
      </div>
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!password || !token) {
      setError('Password and authentication code are required');
      return;
    }
    try {
      setSubmitting(true);
      await disableMFA(password, token);
      setSuccess(true);
      setTimeout(onClose, 1500);
    } catch (err) {
      setError(apiErrorMessage(err) || 'Failed to disable MFA');
    } finally {
      setSubmitting(false);
    }
  };

  if (success) {
    return (
      <div className="mt-4 flex items-center gap-2 text-sm text-brand-ink">
        <CheckCircle className="w-4 h-4" />
        MFA disabled successfully.
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="mt-4 space-y-3 border-t border-moss-green/10 pt-4">
      {error && (
        <div role="alert" className="p-3 rounded-lg bg-danger/10 border border-danger/30 text-sm text-danger-ink">
          {error}
        </div>
      )}
      <div>
        <CurrentPasswordLabel htmlFor={`${fieldId}-password`} className="block text-xs font-medium text-stone-gray mb-1">Current Password</CurrentPasswordLabel>
        <CurrentPasswordInput
          id={`${fieldId}-password`}
          value={password}
          onValue={setPassword}
          disabled={submitting}
          className="input-cozy w-full text-sm"
          placeholder="Enter your password"
        />
      </div>
      <div>
        <label htmlFor={`${fieldId}-code`} className="block text-xs font-medium text-stone-gray mb-1">
          Authentication Code
        </label>
        <input
          id={`${fieldId}-code`}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          maxLength={6}
          value={token}
          onChange={(e) => setToken(e.target.value.replace(/[^0-9]/g, ''))}
          disabled={submitting}
          className="input-cozy w-full text-sm font-mono tracking-widest text-center"
          placeholder="000000"
          autoComplete="one-time-code"
        />
      </div>
      <div className="flex gap-2">
        <Button type="button" onClick={onClose} disabled={submitting} variant="secondary" className="flex-1 text-sm">
          Cancel
        </Button>
        <button
          type="submit"
          disabled={submitting || !password || token.length !== 6}
          className="flex-1 flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-danger-fill hover:bg-danger-fill text-white text-sm font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldOff className="w-3.5 h-3.5" />}
          {submitting ? 'Disabling...' : 'Disable MFA'}
        </button>
      </div>
    </form>
  );
}

// ============================================
// Inline Regenerate Form
// ============================================

interface RegenerateFormProps {
  submitting: boolean;
  error: string;
  onSubmit: (password: string) => void;
  onClose: () => void;
}

function RegenerateForm({ submitting, error, onSubmit, onClose }: RegenerateFormProps) {
  const [password, setPassword] = useState('');
  const passwordId = useId();
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSubmit(password);
  };

  return (
    <form onSubmit={handleSubmit} className="mt-4 space-y-3 border-t border-moss-green/10 pt-4">
      {error && (
        <div role="alert" className="p-3 rounded-lg bg-danger/10 border border-danger/30 text-sm text-danger-ink">{error}</div>
      )}
      <div>
        <CurrentPasswordLabel htmlFor={passwordId} className="block text-xs font-medium text-stone-gray mb-1">Current Password</CurrentPasswordLabel>
        <CurrentPasswordInput
          id={passwordId}
          value={password}
          onValue={setPassword}
          disabled={submitting}
          className="input-cozy w-full text-sm"
          placeholder="Enter your password"
        />
      </div>
      <div className="flex gap-2">
        <Button type="button" onClick={onClose} disabled={submitting} variant="secondary" className="flex-1 text-sm">
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={submitting || !password}
          className="flex-1 flex items-center justify-center gap-2 text-sm"
        >
          {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
          {submitting ? 'Regenerating...' : 'Regenerate'}
        </Button>
      </div>
    </form>
  );
}

/** New backup codes, shown once. */
function NewBackupCodes({ codes, copyId, onClose }: { codes: string[]; copyId: string; onClose: () => void }) {
  /** What the last press of Copy all did; a failure stays until the next press. */
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');

  const copyAll = async () => {
    const copied = await copyText(codes.join('\n'));
    setCopyState(copied ? 'copied' : 'failed');
    if (copied) setTimeout(() => setCopyState('idle'), 2000);
  };

  return (
    <div className="mt-4 space-y-4 border-t border-moss-green/10 pt-4">
      <div className="flex items-center gap-2 p-3 rounded-lg bg-warm-amber/10 border border-warm-amber/30">
        <AlertTriangle className="w-4 h-4 text-accent-ink shrink-0" />
        <p className="text-xs text-stone-gray font-medium">
          Your old codes are now invalid. Save these new codes securely.
        </p>
      </div>
      <div>
        <div className="flex items-center justify-between mb-2">
          <p className="text-xs font-semibold text-stone-gray uppercase tracking-wide">New Backup Codes</p>
          <button id={copyId} onClick={copyAll} className="flex items-center gap-1 text-xs text-brand-ink hover:text-ink">
            {copyState === 'copied' ? <CheckCircle className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            {copyState === 'copied' ? 'Copied!' : 'Copy all'}
          </button>
        </div>
        {/* It stays in the page, so that a screen reader reads what comes into it. */}
        <div role="status" className="empty:no-room">
          {copyState === 'failed' && (
            <p className="mb-2 text-xs text-danger-ink">
              Copy failed. Select the codes and copy them by hand.
            </p>
          )}
        </div>
        <div className="grid grid-cols-2 gap-1.5 p-3 rounded-lg bg-parchment/60 border border-moss-green/15">
          {codes.map((code, i) => (
            <code key={i} className="text-xs font-mono text-brand-ink text-center py-1 px-1.5 rounded-sm bg-paper/60 border border-moss-green/10">
              {code}
            </code>
          ))}
        </div>
      </div>
      <Button onClick={onClose} variant="secondary" className="w-full text-sm">Done</Button>
    </div>
  );
}

// ============================================
// MFA Section (main export)
// ============================================

export default function MFASection() {
  const navigate = useNavigate();
  const { user, refreshUser } = useAuth();
  const [activeForm, setActiveForm] = useState<'disable' | 'regenerate' | null>(null);
  // Each of the two buttons names the form it opens by an id made from this.
  const formId = useId();

  const isEnabled = user?.mfaEnabled ?? false;
  const isAdmin = user?.platformRole === 'ADMIN';

  // Kept here and not in the form: the old codes stop working once the server
  // has made new ones, so the new ones show even if the form was folded away.
  const [newCodes, setNewCodes] = useState<string[]>([]);
  const [regenerating, setRegenerating] = useState(false);
  const [regenerateError, setRegenerateError] = useState('');
  const codesShown = newCodes.length > 0;
  const { before, question } = useShownOnce({ showing: codesShown, making: regenerating, what: 'your backup codes' });
  const focusNext = useFocusNext();
  const regenerateOpen = activeForm === 'regenerate' || codesShown;

  const regenerate = async (password: string) => {
    if (!password) {
      setRegenerateError('Password is required');
      return;
    }
    setRegenerateError('');
    setRegenerating(true);
    try {
      const { api } = await import('@/services/api');
      const result = await api.mfaRegenerateBackupCodes(password);
      // The form with the keyboard in it goes as the codes come.
      focusNext(`${formId}-copy`);
      setNewCodes(result.backupCodes);
      // The count of codes left, shown beside Enabled, starts again.
      void refreshUser();
    } catch (err) {
      setRegenerateError(apiErrorMessage(err) || 'Failed to regenerate backup codes');
    } finally {
      setRegenerating(false);
    }
  };

  const closeForm = () => {
    focusNext(`${formId}-open-disable`);
    setActiveForm(null);
  };
  /** Folds away the codes and their form, and leaves the other form as it is. */
  const closeRegenerate = () => {
    setNewCodes([]);
    setRegenerateError('');
    if (activeForm === 'regenerate') setActiveForm(null);
    focusNext(`${formId}-open-regenerate`);
  };
  const toggleRegenerate = () => {
    if (regenerateOpen) closeRegenerate();
    else setActiveForm('regenerate');
  };
  const toggleDisable = () => {
    closeRegenerate();
    setActiveForm(activeForm === 'disable' ? null : 'disable');
  };

  return (
    <div className="space-y-4">
      {/* Status Row */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          {isEnabled ? (
            <ShieldCheck className="w-5 h-5 text-brand-ink" />
          ) : (
            <Shield className="w-5 h-5 text-stone-gray" />
          )}
          <div>
            <h3 className="text-sm font-semibold text-brand-ink">Two-Factor Authentication</h3>
            <p className="text-xs text-warm-gray">
              {isEnabled ? (
                <>
                  <span className="text-brand-ink font-medium">Enabled</span>
                  {typeof user?.mfaBackupCodesRemaining === 'number' && (
                    <span className={`ml-2 ${user.mfaBackupCodesRemaining <= 3 ? 'text-warning-ink font-medium' : ''}`}>
                      {user.mfaBackupCodesRemaining} of {BACKUP_CODE_COUNT} backup codes left
                    </span>
                  )}
                </>
              ) : (
                'Not enabled'
              )}
              {!isEnabled && isAdmin && (
                <span className="ml-2 text-accent-ink font-medium">Admin accounts should enable MFA</span>
              )}
            </p>
          </div>
        </div>

        {/* Action buttons */}
        <div className="flex items-center gap-2">
          {!isEnabled && (
            <Button
              onClick={() => navigate('/auth/mfa-setup')}
              className="text-sm py-1.5 px-3"
            >
              Enable
            </Button>
          )}
          {isEnabled && (
            <>
              <Button
                id={`${formId}-open-regenerate`}
                onClick={() => before(toggleRegenerate)}
                variant="secondary" className="text-sm py-1.5 px-3 flex items-center gap-1.5"
                aria-expanded={regenerateOpen}
                aria-controls={`${formId}-regenerate`}
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Backup Codes
                {regenerateOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
              </Button>
              {!isAdmin && (
                <button
                  id={`${formId}-open-disable`}
                  onClick={() => before(toggleDisable)}
                  aria-expanded={activeForm === 'disable'}
                  aria-controls={`${formId}-disable`}
                  className="text-sm py-1.5 px-3 rounded-lg border border-danger/30 text-danger-ink hover:bg-danger/10 transition-colors font-medium flex items-center gap-1.5"
                >
                  <ShieldOff className="w-3.5 h-3.5" />
                  Disable
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* Admin MFA notice */}
      {isEnabled && isAdmin && (
        <div className="flex items-start gap-2 p-3 rounded-lg bg-moss-green/5 border border-moss-green/15">
          <ShieldCheck className="w-4 h-4 text-brand-ink shrink-0 mt-0.5" />
          <p className="text-xs text-stone-gray">
            MFA is required for admin accounts and cannot be disabled.
          </p>
        </div>
      )}

      {/* Expanded forms */}
      {activeForm === 'disable' && <div id={`${formId}-disable`}><DisableForm onClose={closeForm} /></div>}
      {regenerateOpen && (
        <div id={`${formId}-regenerate`}>
          {codesShown
            ? <NewBackupCodes codes={newCodes} copyId={`${formId}-copy`} onClose={closeRegenerate} />
            : <RegenerateForm submitting={regenerating} error={regenerateError} onSubmit={regenerate} onClose={closeRegenerate} />}
        </div>
      )}
      {question}
    </div>
  );
}
