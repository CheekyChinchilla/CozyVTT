// ============================================
// MFA Setup Page
//
// Three-step flow:
//   Step 1: Confirm the current password (the server asks for it before it
//           issues a secret)
//   Step 2: Scan QR code → enter 6-digit TOTP to verify
//   Step 3: Save backup codes (shown once)
// A setup the server has ended is begun again from step 1, and somebody who
// is no longer signed in is taken to sign in.
// ============================================

import { useState, useEffect, useId, useRef } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { useAuth } from '@/contexts/AuthContext';
import ServerUnreachablePanel from '@/components/ServerUnreachablePanel';
import { Shield, Copy, CheckCircle, AlertTriangle, Loader2, ChevronRight } from 'lucide-react';
import CurrentPasswordInput from '@/components/profile/CurrentPasswordInput';
import CurrentPasswordLabel from '@/components/profile/CurrentPasswordLabel';
import Button from '@/components/ui/Button';
import ShownOnceGuard from '@/components/common/ShownOnceGuard';
import { focusOnReturnTo, useFocusNext } from '@/hooks/useFocusNext';
import { apiErrorCode, apiErrorMessage, signInHasEnded } from '@/utils/errors';
import { useOnceSeen } from '@/hooks/useOnceSeen';
import { copyText } from '@/utils/clipboard';

type Step = 'password' | 'scan' | 'backup-codes' | 'ended' | 'signed-out';

/** What the last press of a Copy button did; 'idle' once its note has gone. */
type CopyState = 'idle' | 'copied' | 'failed';

const openedFromProfile = (state: unknown): boolean =>
  typeof state === 'object' && state !== null && 'from' in state && state.from === '/profile';

// Not kept here: nobody is signed in here, and a refusal loads no other page (utils/publicRoutes).
export default function MFASetupPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { authenticated, loading, serverUnreachable, retryAuthCheck, setupMFA, completeMFASetup } = useAuth();

  // Setup data
  const [qrCodeUrl, setQrCodeUrl] = useState('');
  const [secret, setSecret] = useState('');
  const [backupCodes, setBackupCodes] = useState<string[]>([]);

  // UI state
  const [step, setStep] = useState<Step>('password');
  const [password, setPassword] = useState('');
  const [starting, setStarting] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const [token, setToken] = useState('');
  const codeBoxId = useId();
  const copyCodesId = useId();
  const focusNext = useFocusNext();
  const [verifying, setVerifying] = useState(false);
  const [tokenError, setTokenError] = useState('');
  const [secretCopy, setSecretCopy] = useState<CopyState>('idle');
  const [codesCopy, setCodesCopy] = useState<CopyState>('idle');
  const [codesAcknowledged, setCodesAcknowledged] = useState(false);

  // The backup codes exist only on this page once two-factor authentication
  // is on, so leaving before they are marked saved asks first.
  const codesUnsaved = step === 'backup-codes' && !codesAcknowledged;
  const onceSeen = useOnceSeen(step === 'backup-codes' ? backupCodes.join('\n') : null);

  // The form that had the focus is gone with the sign-in.
  const signInLinkRef = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (step === 'signed-out') signInLinkRef.current?.focus();
  }, [step]);

  // ============================================
  // Handlers
  // ============================================

  const handleStart = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordError('');

    if (!password) {
      setPasswordError('Enter your current password');
      return;
    }

    try {
      setStarting(true);
      const data = await setupMFA(password);
      setQrCodeUrl(data.qrCodeUrl);
      setSecret(data.secret);
      setPassword('');
      setStep('scan');
    } catch (err) {
      if (signInHasEnded(err)) setStep('signed-out');
      else setPasswordError(apiErrorMessage(err) || 'Failed to start MFA setup. Try again.');
    } finally {
      setStarting(false);
    }
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setTokenError('');

    if (token.length !== 6) {
      setTokenError('Code must be 6 digits');
      return;
    }

    try {
      setVerifying(true);
      const result = await completeMFASetup(token);
      // The form with the keyboard in it goes as the codes come.
      focusNext(copyCodesId);
      setBackupCodes(result.backupCodes);
      setStep('backup-codes');
    } catch (err) {
      if (signInHasEnded(err)) setStep('signed-out');
      else if (apiErrorCode(err) === 'MFA_SETUP_ENDED') setStep('ended');
      else setTokenError(apiErrorMessage(err) || 'Invalid code. Please try again.');
    } finally {
      setVerifying(false);
    }
  };

  /** Begin a new setup, from the password: nothing of the ended one works any more. */
  const startAgain = () => {
    setQrCodeUrl('');
    setSecret('');
    setToken('');
    setStep('password');
  };

  // A failed copy stays on screen until the next press: the codes are shown
  // once, and the person has to know to copy them by hand.
  const copySecret = async () => {
    const copied = await copyText(secret);
    setSecretCopy(copied ? 'copied' : 'failed');
    if (copied) setTimeout(() => setSecretCopy('idle'), 2000);
  };

  const copyBackupCodes = async () => {
    const copied = await copyText(backupCodes.join('\n'));
    setCodesCopy(copied ? 'copied' : 'failed');
    if (copied) setTimeout(() => setCodesCopy('idle'), 2000);
  };

  // Back from the profile goes to what was before it, and never to a set-up
  // that is over: the profile takes this page's place, unless it is the page
  // before this one, which is then gone back to.
  const backToProfile = () => {
    focusOnReturnTo('two-factor');
    if (openedFromProfile(location.state)) void navigate(-1);
    else void navigate('/profile', { replace: true });
  };

  // ============================================
  // Render
  // ============================================

  // Wait for the sign-in check a page load starts before deciding: a reload
  // during setup went to the sign-in page, and on to the dashboard, before it
  // had answered.
  if (loading && serverUnreachable) return <ServerUnreachablePanel onRetry={retryAuthCheck} />;
  if (loading) {
    return (
      <main id="main-content" className="min-h-page flex items-center justify-center bg-linear-to-br/srgb from-soft-cream via-parchment to-warm-amber/20" aria-live="polite">
        <Loader2 className="w-8 h-8 text-brand-ink animate-spin" aria-label="Loading" />
      </main>
    );
  }

  if (!authenticated) {
    return <Navigate to="/auth/login" replace />;
  }

  return (
    <div className="min-h-page flex items-center justify-center bg-linear-to-br/srgb from-soft-cream via-parchment to-warm-amber/20 px-4 py-8">
      <main id="main-content" className="glass-panel max-w-lg w-full p-8 space-y-6">
        {/* Header */}
        <div className="text-center">
          <div className="flex justify-center mb-4">
            <div className="bg-moss-green/10 rounded-full p-3">
              <Shield className="w-8 h-8 text-brand-ink" />
            </div>
          </div>
          <h1 className="text-2xl font-bold text-brand-ink font-heading">
            Set Up Two-Factor Authentication
          </h1>
          <p className="mt-1 text-sm text-warm-gray">
            {step === 'backup-codes'
              ? 'MFA enabled! Save your backup codes.'
              : 'Add an extra layer of security to your account.'}
          </p>
        </div>

        {/* ── Step 1: Confirm the password ── */}
        {step === 'password' && (
          <form onSubmit={handleStart} className="space-y-4">
            <p className="text-sm text-warm-gray">
              Confirm it is you to begin. This stops anyone else who has your
              account open from setting up an authenticator of their own.
            </p>
            <div>
              <CurrentPasswordLabel htmlFor="mfa-setup-password" className="block text-sm font-medium text-stone-gray mb-1.5">
                Current password
              </CurrentPasswordLabel>
              <CurrentPasswordInput
                id="mfa-setup-password"
                value={password}
                onValue={(value) => {
                  setPassword(value);
                  setPasswordError('');
                }}
                disabled={starting}
                className="input-cozy w-full"
                aria-invalid={!!passwordError}
                aria-describedby={passwordError ? 'mfa-setup-password-error' : undefined}
                autoFocus
              />
              {passwordError && (
                <p id="mfa-setup-password-error" role="alert" className="mt-1 text-xs text-danger-ink">{passwordError}</p>
              )}
            </div>

            <div className="flex gap-3">
              <Button
                type="button"
                onClick={backToProfile}
                disabled={starting}
                variant="secondary" className="flex-1"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                busy={starting}
                disabled={!password}
                className="flex-1 flex items-center justify-center gap-2"
              >
                {starting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Checking...
                  </>
                ) : (
                  <>
                    Continue
                    <ChevronRight className="w-4 h-4" />
                  </>
                )}
              </Button>
            </div>
          </form>
        )}

        {/* ── Step 2: Scan QR code ── */}
        {step === 'scan' && (
          <div className="space-y-6">
            {/* Instructions */}
            <ol className="text-sm text-warm-gray space-y-2 list-decimal list-inside">
              <li>Install an authenticator app (Google Authenticator, Authy, etc.)</li>
              <li>Scan the QR code below, or enter the secret key manually</li>
              <li>Enter the 6-digit code from your app to verify</li>
            </ol>

            {/* QR Code */}
            <div className="flex justify-center">
              <div className="p-3 bg-white rounded-xl border border-moss-green/20 inline-block">
                <img src={qrCodeUrl} alt="MFA QR Code" className="w-48 h-48" />
              </div>
            </div>

            {/* Manual Secret Key */}
            <div>
              <p className="text-xs font-medium text-stone-gray mb-1.5">Manual entry key</p>
              <div className="flex items-center gap-2 p-3 rounded-lg bg-parchment/60 border border-moss-green/15">
                <code className="flex-1 text-sm font-mono text-brand-ink break-all">{secret}</code>
                <button
                  onClick={copySecret}
                  className="shrink-0 p-1.5 rounded-sm hover:bg-moss-green/10 transition-colors"
                  title="Copy secret"
                >
                  {secretCopy === 'copied' ? (
                    <CheckCircle className="w-4 h-4 text-brand-ink" />
                  ) : (
                    <Copy className="w-4 h-4 text-stone-gray" />
                  )}
                </button>
              </div>
              {/* It stays in the page, so that a screen reader reads what comes into it. */}
              <div role="status" className="empty:no-room">
                {secretCopy === 'failed' && (
                  <p className="mt-1 text-xs text-danger-ink">
                    Copy failed. Select the key and copy it by hand.
                  </p>
                )}
              </div>
            </div>

            {/* Verification Form */}
            <form onSubmit={handleVerify} className="space-y-4">
              <div>
                <label htmlFor={codeBoxId} className="block text-sm font-medium text-stone-gray mb-1.5">
                  Verification Code
                </label>
                <input
                  // No shared limit: it is a code of six digits.
                  id={codeBoxId}
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={6}
                  value={token}
                  onChange={(e) => {
                    setToken(e.target.value.replace(/[^0-9]/g, ''));
                    setTokenError('');
                  }}
                  placeholder="000000"
                  className="input-cozy w-full text-center text-2xl tracking-widest font-mono"
                  autoFocus
                  autoComplete="one-time-code"
                  aria-invalid={!!tokenError}
                  aria-describedby={tokenError ? `${codeBoxId}-error` : undefined}
                />
                {tokenError && (
                  <p id={`${codeBoxId}-error`} role="alert" className="mt-1 text-xs text-danger-ink">{tokenError}</p>
                )}
              </div>

              <div className="flex gap-3">
                <Button
                  type="button"
                  onClick={backToProfile}
                  disabled={verifying}
                  variant="secondary" className="flex-1"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  busy={verifying}
                  disabled={token.length !== 6}
                  className="flex-1 flex items-center justify-center gap-2"
                >
                  {verifying ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Verifying...
                    </>
                  ) : (
                    <>
                      Verify & Enable
                      <ChevronRight className="w-4 h-4" />
                    </>
                  )}
                </Button>
              </div>
            </form>
          </div>
        )}

        {/* ── The setup has ended, as when the password was changed elsewhere ── */}
        {step === 'ended' && (
          <div className="space-y-4">
            <div role="alert" className="text-sm text-stone-gray space-y-2">
              <p className="text-danger-ink">This two-factor setup has ended, so its QR code and key no longer work.</p>
              <p>Delete the entry you made in your authenticator app, then start again.</p>
            </div>
            <div className="flex gap-3">
              <Button type="button" onClick={backToProfile} variant="secondary" className="flex-1">
                Cancel
              </Button>
              <Button type="button" onClick={startAgain} className="flex-1" autoFocus>
                Start again
              </Button>
            </div>
          </div>
        )}

        {/* ── Signed out meanwhile ── */}
        {step === 'signed-out' && (
          <div className="space-y-4 text-sm text-stone-gray">
            <p role="alert" className="text-danger-ink">
              You are no longer signed in, so two-factor authentication was not turned on.
            </p>
            {/* A page load: this one still takes them for signed in, and would leave the sign-in page at once. */}
            <p>
              <a ref={signInLinkRef} href="/auth/login" className="text-brand-ink underline font-medium">Sign in</a>
              , then set it up again from your profile.
            </p>
          </div>
        )}

        {/* ── Step 3: Backup codes ── */}
        {step === 'backup-codes' && (
          <div className="space-y-5">
            {/* Success banner */}
            <div className="flex items-center gap-3 p-4 rounded-lg bg-success/10 border border-success/30">
              <CheckCircle className="w-5 h-5 text-success-ink shrink-0" />
              <div>
                <p className="text-sm font-semibold text-success-ink">MFA Enabled Successfully</p>
                <p className="text-xs text-success-ink mt-0.5">
                  Your account is now protected with two-factor authentication.
                </p>
              </div>
            </div>

            {/* Warning */}
            <div className="flex items-start gap-3 p-4 rounded-lg bg-warm-amber/10 border border-warm-amber/30">
              <AlertTriangle className="w-5 h-5 text-accent-ink shrink-0 mt-0.5" />
              <p className="text-sm text-stone-gray">
                <span className="font-semibold">Save these backup codes now.</span> They will not
                be shown again. Each code can only be used once to access your account if you lose
                your authenticator device.
              </p>
            </div>

            {/* Backup code grid */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <p className="text-xs font-semibold text-stone-gray uppercase tracking-wide">
                  Backup Codes (10 single-use)
                </p>
                <button
                  id={copyCodesId}
                  onClick={copyBackupCodes}
                  className="flex items-center gap-1 text-xs text-brand-ink hover:text-ink transition-colors"
                >
                  {codesCopy === 'copied' ? (
                    <>
                      <CheckCircle className="w-3.5 h-3.5" />
                      Copied!
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Copy all
                    </>
                  )}
                </button>
              </div>
              {/* It stays in the page, so that a screen reader reads what comes into it. */}
              <div role="status" className="empty:no-room">
                {codesCopy === 'failed' && (
                  <p className="mb-2 text-xs text-danger-ink">
                    Copy failed. Select the codes and copy them by hand.
                  </p>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2 p-4 rounded-lg bg-parchment/60 border border-moss-green/15">
                {backupCodes.map((code, i) => (
                  <code
                    key={i}
                    className="text-sm font-mono text-brand-ink text-center py-1.5 px-2 rounded-sm bg-paper/60 border border-moss-green/10"
                  >
                    {code}
                  </code>
                ))}
              </div>
            </div>

            {/* Acknowledge + Done */}
            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={codesAcknowledged}
                onChange={(e) => setCodesAcknowledged(e.target.checked)}
                className="mt-0.5 w-4 h-4 rounded-sm border-moss-green/30 text-brand-ink"
              />
              <span className="text-sm text-stone-gray">
                I have saved my backup codes in a secure location.
              </span>
            </label>

            <Button
              onClick={() => onceSeen(backToProfile)}
              disabled={!codesAcknowledged}
              className="w-full"
            >
              Done - Return to Profile
            </Button>
          </div>
        )}
      </main>
      <ShownOnceGuard showing={codesUnsaved} what="your backup codes" />
    </div>
  );
}
