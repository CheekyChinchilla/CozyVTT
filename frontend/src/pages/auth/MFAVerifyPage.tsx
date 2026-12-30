// ============================================
// MFA Verify Page
// Handles MFA verification during login
// Supports both TOTP tokens and backup codes
// ============================================

import { useState, FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { useAuth } from '@/contexts/AuthContext';
import Button from '@/components/ui/Button';
import { apiErrorMessage, apiErrorStatus, apiErrorText, errorSummary } from '@/utils/errors';
import { AFTER_SIGN_IN, keepingReturnPath, returnPathFrom } from '@/utils/returnTo';
import { unlessBusy } from '@/utils/unlessBusy';

export default function MFAVerifyPage() {
  const navigate = useNavigate();
  // The page that started the sign-in, to go back to once the code is accepted.
  const { search } = useLocation();
  const { verifyMFA, verifyMFAWithBackupCode, cancelMFA, mfaPending, authenticated } =
    useAuth();

  // Form state
  const [token, setToken] = useState('');
  const [backupCode, setBackupCode] = useState('');
  const [useBackupCode, setUseBackupCode] = useState(false);

  // UI state
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Redirect if authenticated (check this first!). <Navigate>, since a
  // navigate() during the first render is ignored and left a blank page.
  if (authenticated) {
    return <Navigate to={returnPathFrom(search) ?? AFTER_SIGN_IN} replace />;
  }

  // Redirect if not in MFA flow
  if (!mfaPending) {
    return <Navigate to={keepingReturnPath('/auth/login', search)} replace />;
  }

  /**
   * Handle TOTP token verification
   */
  const handleTokenSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);

    if (!token) {
      setError('Please enter your authentication code');
      return;
    }

    if (token.length !== 6) {
      setError('Authentication code must be 6 digits');
      return;
    }

    try {
      setLoading(true);
      await verifyMFA(token);

      // On success, user is logged in and will be redirected
    } catch (err) {
      console.error('MFA verification error:', errorSummary(err));

      // The reply's sentence (`message`) is for the person, such as the one
      // for a code step that timed out; its `error` is a short label, shown
      // only when there is no sentence. The same in the backup-code handler.
      const serverError = apiErrorMessage(err) || apiErrorText(err);
      if (serverError) {
        setError(serverError);
      } else if (apiErrorStatus(err) === 401) {
        setError('Invalid authentication code. Please try again.');
      } else if (apiErrorStatus(err) === 429) {
        setError('Too many attempts. Please try again later.');
      } else {
        setError('An error occurred during verification. Please try again.');
      }
    } finally {
      setLoading(false);
    }
  };

  /**
   * Handle backup code verification
   */
  const handleBackupCodeSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);

    if (!backupCode) {
      setError('Please enter your backup code');
      return;
    }

    // Remove any dashes or spaces from backup code
    const cleanedCode = backupCode.replace(/[-\s]/g, '');

    if (cleanedCode.length !== 8) {
      setError('Backup code must be 8 characters');
      return;
    }

    try {
      setLoading(true);
      await verifyMFAWithBackupCode(cleanedCode);

      // On success, user is logged in and will be redirected
    } catch (err) {
      console.error('Backup code verification error:', errorSummary(err));

      const serverError = apiErrorMessage(err) || apiErrorText(err);
      if (serverError) {
        setError(serverError);
      } else if (apiErrorStatus(err) === 401) {
        setError('Invalid backup code. Please try again.');
      } else if (apiErrorStatus(err) === 429) {
        setError('Too many attempts. Please try again later.');
      } else {
        setError('An error occurred during verification. Please try again.');
      }
    } finally {
      setLoading(false);
    }
  };

  /**
   * Toggle between token and backup code input
   */
  const toggleInputMode = () => {
    setUseBackupCode(!useBackupCode);
    setToken('');
    setBackupCode('');
    setError(null);
  };

  return (
    <div className="min-h-page flex items-center justify-center bg-linear-to-br/srgb from-soft-cream via-parchment to-warm-amber/20 px-4">
      <main id="main-content" className="glass-panel max-w-md w-full p-8 space-y-6">
        {/* Header */}
        <div className="text-center">
          <div className="flex justify-center mb-4">
            <div className="bg-moss-green/10 rounded-full p-3">
              <svg
                className="w-8 h-8 text-brand-ink"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"
                />
              </svg>
            </div>
          </div>
          <h1 className="text-3xl font-bold text-brand-ink font-heading">
            Two-Factor Authentication
          </h1>
          <p className="mt-2 text-sm text-warm-gray">
            {useBackupCode
              ? 'Enter one of your backup codes'
              : 'Enter the 6-digit code from your authenticator app'}
          </p>
        </div>

        {/* Error Alert */}
        {error && (
          <div role="alert" className="bg-spirit-red/10 border border-spirit-red/30 rounded-lg p-4">
            <p className="text-sm text-danger-ink font-medium">{error}</p>
          </div>
        )}

        {/* TOTP Token Form */}
        {!useBackupCode && (
          <form onSubmit={handleTokenSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="token"
                className="block text-sm font-medium text-brand-ink mb-1"
              >
                Authentication Code
              </label>
              <input
                // No shared limit: it is a code of six digits.
                id="token"
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={6}
                value={token}
                onChange={(e) => {
                  // Only allow numbers
                  const value = e.target.value.replace(/[^0-9]/g, '');
                  setToken(value);
                  setError(null);
                }}
                className="input-cozy w-full text-center text-2xl tracking-widest font-mono"
                placeholder="000000"
                disabled={loading}
                autoFocus
              />
              <p className="mt-1 text-xs text-warm-gray text-center">
                Enter the 6-digit code from your authenticator app
              </p>
            </div>

            <Button
              type="submit"
              busy={loading}
              disabled={token.length !== 6}
              className="w-full"
            >
              {loading ? (
                <span className="flex items-center justify-center">
                  <svg
                    className="animate-spin -ml-1 mr-3 h-5 w-5 text-white"
                    xmlns="http://www.w3.org/2000/svg"
                    fill="none"
                    viewBox="0 0 24 24"
                  >
                    <circle
                      className="opacity-25"
                      cx="12"
                      cy="12"
                      r="10"
                      stroke="currentColor"
                      strokeWidth="4"
                    ></circle>
                    <path
                      className="opacity-75"
                      fill="currentColor"
                      d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                    ></path>
                  </svg>
                  Verifying...
                </span>
              ) : (
                'Verify Code'
              )}
            </Button>
          </form>
        )}

        {/* Backup Code Form */}
        {useBackupCode && (
          <form onSubmit={handleBackupCodeSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="backupCode"
                className="block text-sm font-medium text-brand-ink mb-1"
              >
                Backup Code
              </label>
              <input
                // No shared limit: it is a backup code.
                id="backupCode"
                type="text"
                maxLength={9} // 8 chars + 1 dash
                value={backupCode}
                onChange={(e) => {
                  // Allow alphanumeric and dashes
                  let value = e.target.value.replace(/[^a-zA-Z0-9-]/g, '');

                  // The dash goes in once a fifth character is typed. Adding
                  // it at four put it back as soon as Backspace removed it.
                  if (value.length > 4 && !value.includes('-')) {
                    value = `${value.slice(0, 4)}-${value.slice(4)}`;
                  }

                  setBackupCode(value);
                  setError(null);
                }}
                className="input-cozy w-full text-center text-xl tracking-wider font-mono"
                placeholder="XXXX-XXXX"
                disabled={loading}
                autoFocus
              />
              <p className="mt-1 text-xs text-warm-gray text-center">
                Enter one of your 8-character backup codes
              </p>
            </div>

            <Button
              type="submit"
              busy={loading}
              disabled={backupCode.replace(/[-\s]/g, '').length !== 8}
              className="w-full"
            >
              {loading ? (
                <span className="flex items-center justify-center">
                  <svg
                    className="animate-spin -ml-1 mr-3 h-5 w-5 text-white"
                    xmlns="http://www.w3.org/2000/svg"
                    fill="none"
                    viewBox="0 0 24 24"
                  >
                    <circle
                      className="opacity-25"
                      cx="12"
                      cy="12"
                      r="10"
                      stroke="currentColor"
                      strokeWidth="4"
                    ></circle>
                    <path
                      className="opacity-75"
                      fill="currentColor"
                      d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                    ></path>
                  </svg>
                  Verifying...
                </span>
              ) : (
                'Verify Backup Code'
              )}
            </Button>
          </form>
        )}

        {/* Toggle Input Mode */}
        <div className="text-center">
          <button
            onClick={toggleInputMode}
            className="text-sm text-brand-ink hover:text-ink transition-colors"
            disabled={loading}
          >
            {useBackupCode
              ? 'Use authenticator app instead'
              : "Can't access your app? Use a backup code"}
          </button>
        </div>

        {/* Back to Login */}
        <div className="text-center pt-4 border-t border-warm-gray/20">
          {/* The waiting sign-in is ended first: while it is set, the
             sign-in page sends the user straight back here. */}
          <button
            onClick={unlessBusy(loading, async () => {
              setLoading(true);
              await cancelMFA();
              navigate(keepingReturnPath('/auth/login', search), { replace: true });
            })}
            className="text-sm text-warm-gray hover:text-brand-ink transition-colors"
            aria-disabled={loading}
          >
            Back to login
          </button>
        </div>
      </main>
    </div>
  );
}
