// ============================================
// Register Page
// Handles new user registration
// Includes password strength validation and confirmation
// ============================================

import { useEffect, useState, FormEvent } from 'react';
import { Link, Navigate } from 'react-router';
import { useAuth } from '@/contexts/AuthContext';
import { api } from '@/services/api';
import {
  isValidEmail,
  isStrongPassword,
  MAX_EMAIL_LENGTH,
  getPasswordStrength,
} from '@/utils/validation';
import Button from '@/components/ui/Button';
import PasswordStrengthIndicator from '@/components/PasswordStrengthIndicator';
import { apiErrorMessage, apiErrorStatus, apiErrorText } from '@/utils/errors';
import { DISPLAY_NAME_MIN_LENGTH, DISPLAY_NAME_MAX_LENGTH } from '@/constants/accountLimits';

export default function RegisterPage() {
  const { register, authenticated } = useAuth();

  // Form state
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  // UI state
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingApproval, setPendingApproval] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<{
    displayName?: string;
    email?: string;
    password?: string;
    confirmPassword?: string;
  }>({});

  // Whether this server takes registrations: not when they are turned off,
  // or when nobody signs in with a password. The form shows until the
  // server has said, and stays if the request fails. The server answers
  // closed when it cannot read its own settings, and refuses a registration
  // sent while closed whatever this page shows.
  const [closed, setClosed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    api.getRegistrationStatus()
      .then((data) => { if (!cancelled) setClosed(!data.allowRegistration); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  // Password strength
  const passwordStrength = password ? getPasswordStrength(password) : null;

  // Redirect if already authenticated. <Navigate>, since a navigate()
  // during the first render is ignored and left a blank page.
  if (authenticated) {
    return <Navigate to="/dashboard" replace />;
  }

  /**
   * Validate form fields
   * Returns true if valid, false otherwise
   */
  const validateForm = (): boolean => {
    const errors: {
      displayName?: string;
      email?: string;
      password?: string;
      confirmPassword?: string;
    } = {};

    // Validate display name
    if (displayName.trim().length < DISPLAY_NAME_MIN_LENGTH) {
      errors.displayName = 'Display name is required';
    } else if (displayName.trim().length > DISPLAY_NAME_MAX_LENGTH) {
      errors.displayName = `Display name must be ${DISPLAY_NAME_MAX_LENGTH} characters or fewer`;
    }

    // Validate email
    if (!email) {
      errors.email = 'Email is required';
    } else if (!isValidEmail(email)) {
      errors.email = 'Please enter a valid email address';
    }

    // Validate password
    if (!password) {
      errors.password = 'Password is required';
    } else if (!isStrongPassword(password)) {
      errors.password =
        'Password must be at least 12 characters with uppercase, lowercase, number, and special character';
    }

    // Validate confirm password
    if (!confirmPassword) {
      errors.confirmPassword = 'Please confirm your password';
    } else if (password !== confirmPassword) {
      errors.confirmPassword = 'Passwords do not match';
    }

    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  /**
   * Handle form submission
   */
  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    setFieldErrors({});

    // Validate form
    if (!validateForm()) {
      return;
    }

    try {
      setLoading(true);
      const result = await register(email, password, displayName);

      if (result.pendingApproval) {
        // Account submitted — waiting for admin approval
        setPendingApproval(true);
        return;
      }
      // On success, user is logged in and will be redirected by auth check above
    } catch (err) {
      // The reply's sentence (`message`) says why, such as an email already
      // registered; its `error` is a short label, shown only without one.
      const serverError = apiErrorMessage(err) || apiErrorText(err);
      if (apiErrorStatus(err) === 403) {
        setError(apiErrorMessage(err) || 'Registration is currently disabled.');
      } else if (apiErrorStatus(err) === 429) {
        setError(apiErrorMessage(err) || 'Too many registration attempts. Please try again later.');
      } else if (serverError) {
        setError(serverError);
      } else if (apiErrorStatus(err) === 409) {
        setError('An account with this email already exists');
      } else {
        setError('An error occurred during registration. Please try again.');
      }
    } finally {
      setLoading(false);
    }
  };

  if (pendingApproval) {
    return (
      <div className="min-h-page flex items-center justify-center bg-linear-to-br/srgb from-soft-cream via-parchment to-warm-amber/20 px-4">
        <div className="glass-panel max-w-md w-full p-8 space-y-4 text-center">
          <div className="w-16 h-16 rounded-full bg-warning/10 flex items-center justify-center mx-auto">
            <span className="text-3xl">&#9203;</span>
          </div>
          <h1 className="text-2xl font-bold text-brand-ink font-heading">Registration Submitted</h1>
          <p className="text-warm-gray text-sm">
            Your account has been created and is <strong>pending admin approval</strong>. You will be able to log in once an administrator approves your account.
          </p>
          <Link to="/auth/login" className="btn-primary inline-block">
            Back to Login
          </Link>
        </div>
      </div>
    );
  }

  if (closed) {
    return (
      <div className="min-h-page flex items-center justify-center bg-linear-to-br/srgb from-soft-cream via-parchment to-warm-amber/20 px-4">
        <main id="main-content" className="glass-panel max-w-md w-full p-8 space-y-4 text-center">
          <h1 className="text-2xl font-bold text-brand-ink font-heading">Registration Is Closed</h1>
          <p className="text-warm-gray text-sm">This server is not taking new accounts here. Ask its administrator for one.</p>
          <Link to="/auth/login" className="btn-primary inline-block">
            Back to Login
          </Link>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-page flex items-center justify-center bg-linear-to-br/srgb from-soft-cream via-parchment to-warm-amber/20 px-4">
      <div className="glass-panel max-w-md w-full p-8 space-y-6">
        {/* Header */}
        <div className="text-center">
          <h1 className="text-3xl font-bold text-brand-ink font-heading">
            Create Account
          </h1>
          <p className="mt-2 text-sm text-warm-gray">
            Join CozyVTT and start your adventure
          </p>
        </div>

        {/* Error Alert */}
        {error && (
          <div role="alert" className="bg-spirit-red/10 border border-spirit-red/30 rounded-lg p-4">
            <p className="text-sm text-danger-ink font-medium">{error}</p>
          </div>
        )}

        {/* Register Form */}
        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Display Name Input */}
          <div>
            <label
              htmlFor="displayName"
              className="block text-sm font-medium text-brand-ink mb-1"
            >
              Display Name
            </label>
            <input
              id="displayName"
              type="text"
              autoComplete="name"
              value={displayName}
              onChange={(e) => {
                setDisplayName(e.target.value);
                setFieldErrors((prev) => ({ ...prev, displayName: undefined }));
              }}
              className={`input-cozy w-full ${
                fieldErrors.displayName
                  ? 'border-spirit-red focus:ring-spirit-red'
                  : ''
              }`}
              placeholder="Your name"
              disabled={loading}
              maxLength={DISPLAY_NAME_MAX_LENGTH}
              aria-required="true"
              aria-invalid={!!fieldErrors.displayName}
              aria-describedby={fieldErrors.displayName ? 'displayName-error' : undefined}
            />
            {fieldErrors.displayName && (
              <p id="displayName-error" role="alert" className="mt-1 text-xs text-danger-ink">
                {fieldErrors.displayName}
              </p>
            )}
          </div>

          {/* Email Input */}
          <div>
            <label
              htmlFor="email"
              className="block text-sm font-medium text-brand-ink mb-1"
            >
              Email
            </label>
            <input
              id="email"
              type="email"
              autoComplete="email"
              value={email}
              maxLength={MAX_EMAIL_LENGTH}
              onChange={(e) => {
                setEmail(e.target.value);
                setFieldErrors((prev) => ({ ...prev, email: undefined }));
              }}
              className={`input-cozy w-full ${
                fieldErrors.email ? 'border-spirit-red focus:ring-spirit-red' : ''
              }`}
              placeholder="your@email.com"
              disabled={loading}
              aria-required="true"
              aria-invalid={!!fieldErrors.email}
              aria-describedby={fieldErrors.email ? 'reg-email-error' : undefined}
            />
            {fieldErrors.email && (
              <p id="reg-email-error" role="alert" className="mt-1 text-xs text-danger-ink">{fieldErrors.email}</p>
            )}
          </div>

          {/* Password Input */}
          <div>
            <label
              htmlFor="password"
              className="block text-sm font-medium text-brand-ink mb-1"
            >
              Password
            </label>
            <input
              id="password"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                setFieldErrors((prev) => ({ ...prev, password: undefined }));
              }}
              className={`input-cozy w-full ${
                fieldErrors.password
                  ? 'border-spirit-red focus:ring-spirit-red'
                  : ''
              }`}
              placeholder="At least 12 characters"
              disabled={loading}
              aria-required="true"
              aria-invalid={!!fieldErrors.password}
              aria-describedby={[
                fieldErrors.password ? 'reg-password-error' : '',
                password ? 'password-strength' : '',
              ].filter(Boolean).join(' ') || undefined}
            />
            {fieldErrors.password && (
              <p id="reg-password-error" role="alert" className="mt-1 text-xs text-danger-ink">
                {fieldErrors.password}
              </p>
            )}

            <PasswordStrengthIndicator id="password-strength" aria-live="polite" password={password} strength={passwordStrength} />
          </div>

          {/* Confirm Password Input */}
          <div>
            <label
              htmlFor="confirmPassword"
              className="block text-sm font-medium text-brand-ink mb-1"
            >
              Confirm Password
            </label>
            <input
              id="confirmPassword"
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => {
                setConfirmPassword(e.target.value);
                setFieldErrors((prev) => ({
                  ...prev,
                  confirmPassword: undefined,
                }));
              }}
              className={`input-cozy w-full ${
                fieldErrors.confirmPassword
                  ? 'border-spirit-red focus:ring-spirit-red'
                  : ''
              }`}
              placeholder="Re-enter your password"
              disabled={loading}
              aria-invalid={!!fieldErrors.confirmPassword}
              aria-describedby={fieldErrors.confirmPassword ? 'reg-confirm-error' : undefined}
            />
            {fieldErrors.confirmPassword && (
              <p id="reg-confirm-error" role="alert" className="mt-1 text-xs text-danger-ink">
                {fieldErrors.confirmPassword}
              </p>
            )}
          </div>

          {/* Submit Button */}
          <Button
            type="submit"
            disabled={loading}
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
                Creating account...
              </span>
            ) : (
              'Create Account'
            )}
          </Button>
        </form>

        {/* Login Link */}
        <div className="text-center">
          <p className="text-sm text-warm-gray">
            Already have an account?{' '}
            <Link
              to="/auth/login"
              className="text-brand-ink hover:text-ink font-medium transition-colors"
            >
              Sign in
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
