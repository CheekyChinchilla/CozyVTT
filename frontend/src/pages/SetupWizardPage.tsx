// ============================================
// Setup Wizard Page
// First-time setup for CozyVTT installation
// Multi-step wizard with form validation
// ============================================

import { useState, useEffect, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { motion, AnimatePresence } from 'framer-motion';
import { useMotionExit } from '@/utils/motion';
import { useOnceSeen } from '@/hooks/useOnceSeen';
import { Shield, Settings, CheckCircle, ArrowRight, ArrowLeft, Loader2 } from 'lucide-react';
import { useTheme } from '@/contexts/ThemeContext';
import { setupService } from '@/services/setup.service';
import { useAuth } from '@/contexts/AuthContext';
import {
  isValidEmail,
  isStrongPassword,
  MAX_EMAIL_LENGTH,
  getPasswordStrength,
  type PasswordStrength,
} from '@/utils/validation';
import ErrorLine from '@/components/common/ErrorLine';
import Button from '@/components/ui/Button';
import PasswordStrengthIndicator from '@/components/PasswordStrengthIndicator';
import { apiErrorMessage, apiErrorStatus, apiErrorText, errorSummary } from '@/utils/errors';
import { DISPLAY_NAME_MIN_LENGTH, DISPLAY_NAME_MAX_LENGTH, INSTANCE_NAME_MAX_LENGTH } from '@/constants/accountLimits';

// ============================================
// Types
// ============================================

interface AdminAccountData {
  email: string;
  password: string;
  confirmPassword: string;
  displayName: string;
}

interface SystemConfigData {
  instanceName: string;
  enableRegistration: boolean;
}

// ============================================
// Main Component
// ============================================

// Not kept here: nobody is signed in here, and a refusal loads no other page (utils/publicRoutes).
export default function SetupWizardPage() {
  const navigate = useNavigate();
  const { adoptSession } = useAuth();
  const { mascotUrl } = useTheme();

  // Step management
  const [currentStep, setCurrentStep] = useState(1);
  const stepExit = useMotionExit({ opacity: 0, x: -20 });
  const totalSteps = 4;

  // Form data
  const [adminData, setAdminData] = useState<AdminAccountData>({
    email: '',
    password: '',
    confirmPassword: '',
    displayName: '',
  });

  const [systemConfig, setSystemConfig] = useState<SystemConfigData>({
    instanceName: 'CozyVTT',
    enableRegistration: false,
  });

  // The one-time token the backend printed in its log at start (or the
  // SETUP_TOKEN value in .env). The server refuses the wizard without it, so
  // a stranger who reaches a fresh instance first cannot become its admin.
  const [setupToken, setSetupToken] = useState('');

  // UI state
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  // Guard: the wizard is only for a brand-new install. If setup is already
  // complete (an existing install or a container update), never show the form —
  // bounce to the landing page. POST /api/setup/init also rejects
  // re-initialization server-side; this keeps the URL from exposing the wizard.
  const [checkingStatus, setCheckingStatus] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setupService.checkSetupStatus()
      .then((status) => {
        if (cancelled) return;
        if (!status.needsSetup) {
          navigate('/', { replace: true });
        } else {
          setCheckingStatus(false);
        }
      })
      // On a failed check, allow the wizard through — the backend still guards
      // against double-initialization, so this can't corrupt an existing install.
      .catch(() => { if (!cancelled) setCheckingStatus(false); });
    return () => { cancelled = true; };
  }, [navigate]);

  // Password strength
  const passwordStrength = adminData.password
    ? getPasswordStrength(adminData.password)
    : null;

  // ============================================
  // Validation
  // ============================================

  const validateStep2 = (): boolean => {
    const errors: Record<string, string> = {};

    // Setup token
    if (!setupToken.trim()) {
      errors.setupToken = 'Setup token is required';
    }

    // Display name
    if (adminData.displayName.trim().length < DISPLAY_NAME_MIN_LENGTH) {
      errors.displayName = 'Display name is required';
    } else if (adminData.displayName.trim().length > DISPLAY_NAME_MAX_LENGTH) {
      errors.displayName = `Display name must be ${DISPLAY_NAME_MAX_LENGTH} characters or fewer`;
    }

    // Email
    if (!adminData.email) {
      errors.email = 'Email is required';
    } else if (!isValidEmail(adminData.email)) {
      errors.email = 'Please enter a valid email address';
    }

    // Password
    if (!adminData.password) {
      errors.password = 'Password is required';
    } else if (!isStrongPassword(adminData.password)) {
      errors.password =
        'Password must be at least 12 characters with uppercase, lowercase, number, and special character';
    }

    // Confirm password
    if (!adminData.confirmPassword) {
      errors.confirmPassword = 'Please confirm your password';
    } else if (adminData.password !== adminData.confirmPassword) {
      errors.confirmPassword = 'Passwords do not match';
    }

    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const validateStep3 = (): boolean => {
    const errors: Record<string, string> = {};

    if (!systemConfig.instanceName) {
      errors.instanceName = 'Instance name is required';
    } else if (systemConfig.instanceName.length < 2) {
      errors.instanceName = 'Instance name must be at least 2 characters';
    }

    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  // ============================================
  // Navigation
  // ============================================

  const handleNext = () => {
    setError(null);
    setFieldErrors({});

    // Validate current step
    if (currentStep === 2 && !validateStep2()) {
      return;
    }
    if (currentStep === 3 && !validateStep3()) {
      return;
    }

    if (currentStep < totalSteps) {
      setCurrentStep(currentStep + 1);
    }
  };

  /** The form of the step shown, which the button under the steps submits. */
  const stepFormId = `setup-step-${currentStep}`;

  const handleBack = () => {
    setError(null);
    setFieldErrors({});
    if (currentStep > 1) {
      setCurrentStep(currentStep - 1);
    }
  };

  // ============================================
  // Submit
  // ============================================

  const handleSubmit = async () => {
    setError(null);
    setLoading(true);

    try {
      // Call setup initialization endpoint.
      //
      // The system configuration step travels with the admin's details: it was
      // collected and shown back on the review screen but never sent, so every
      // instance came up with the defaults no matter what was chosen.
      const { user } = await setupService.initializeSetup({
        setupToken: setupToken.trim(),
        email: adminData.email,
        password: adminData.password,
        displayName: adminData.displayName,
        instanceName: systemConfig.instanceName,
        allowRegistration: systemConfig.enableRegistration,
      });

      // Take up the session the server just created. `refreshUser()` cannot do
      // this — it returns early while the context still thinks nobody is signed
      // in, which is exactly the state we are in here, so the navigation below
      // used to hit the route guard and bounce the new admin to the login page.
      adoptSession(user);

      // In place of the wizard, which sends anyone who comes back to it on.
      navigate('/dashboard', { replace: true });
    } catch (err) {
      console.error('Setup error:', errorSummary(err));

      const serverError = apiErrorText(err);
      if (serverError) {
        setError(apiErrorMessage(err) || serverError);
      } else if (apiErrorStatus(err) === 400) {
        setError('Setup has already been completed');
      } else {
        setError('An error occurred during setup. Please try again.');
      }
    } finally {
      setLoading(false);
    }
  };

  // ============================================
  // Render Steps
  // ============================================

  const renderStep = () => {
    switch (currentStep) {
      case 1:
        return <Step1Welcome />;
      case 2:
        return (
          <Step2AdminAccount
            data={adminData}
            setData={setAdminData}
            setupToken={setupToken}
            setSetupToken={setSetupToken}
            fieldErrors={fieldErrors}
            passwordStrength={passwordStrength}
          />
        );
      case 3:
        return (
          <Step3SystemConfig
            data={systemConfig}
            setData={setSystemConfig}
            fieldErrors={fieldErrors}
          />
        );
      case 4:
        return <Step4Review adminData={adminData} systemConfig={systemConfig} />;
      default:
        return null;
    }
  };

  // ============================================
  // Main Render
  // ============================================

  // Don't flash the wizard while we confirm this is actually a fresh install.
  if (checkingStatus) {
    return (
      <main
        id="main-content"
        className="min-h-page flex items-center justify-center bg-linear-to-br/srgb from-soft-cream via-parchment to-warm-amber/20"
        aria-live="polite"
        aria-label="Checking setup status"
      >
        <Loader2 className="w-8 h-8 text-brand-ink animate-spin" aria-hidden="true" />
      </main>
    );
  }

  return (
    <div className="min-h-page flex items-center justify-center bg-linear-to-br/srgb from-soft-cream via-parchment to-warm-amber/20 px-4 py-8">
      <main id="main-content" className="glass-panel max-w-3xl w-full p-8 space-y-6">
        {/* Header */}
        <div className="text-center">
          <div className="flex justify-center mb-4">
            <img src={mascotUrl} alt="CozyVTT" className="w-20 h-20 object-contain animate-pulse-soft" />
          </div>
          <h1 className="text-4xl font-bold text-brand-ink font-heading">
            CozyVTT Setup
          </h1>
          <p className="mt-2 text-warm-gray">
            Let's get your Virtual Tabletop ready
          </p>
        </div>

        {/* Progress Indicator */}
        <div className="flex items-center justify-center gap-2">
          {[1, 2, 3, 4].map((step) => (
            <div
              key={step}
              className={`h-2 rounded-full transition-all ${
                step === currentStep
                  ? 'w-12 bg-warm-amber'
                  : step < currentStep
                  ? 'w-8 bg-moss-green'
                  : 'w-8 bg-warm-gray/20'
              }`}
            />
          ))}
        </div>

        {/* Error Alert */}
        {error && (
          <ErrorLine className="bg-spirit-red/10 border border-spirit-red/30 rounded-lg p-4">
            <p className="text-sm text-danger-ink font-medium">{error}</p>
          </ErrorLine>
        )}

        {/* Step Content */}
        <AnimatePresence mode="wait">
          <motion.div
            key={currentStep}
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            exit={stepExit}
            transition={{ duration: 0.3 }}
          >
            {/* Within what moves: a step on its way out keeps its own handler,
                so a key held down cannot go on from the step after it. */}
            <StepForm id={stepFormId} isFirst={currentStep === 1} onDone={currentStep < totalSteps ? handleNext : handleSubmit}>
              {renderStep()}
            </StepForm>
          </motion.div>
        </AnimatePresence>

        {/* Navigation Buttons */}
        <div className="flex items-center justify-between pt-6 border-t border-warm-gray/20">
          <Button
            type="button"
            onClick={handleBack}
            disabled={currentStep === 1 || loading}
            variant="secondary" className={`flex items-center gap-2 ${
            currentStep === 1 ? 'invisible' : ''
            }`}
          >
            <ArrowLeft className="w-4 h-4" />
            Back
          </Button>

          {/* One place for Next and Complete Setup, so what a second press does is for the step's form to say. */}
          <Button
            type="submit"
            form={stepFormId}
            busy={loading}
            onKeyDown={(event) => { if (event.key === 'Enter' && event.repeat) event.preventDefault(); }}
            className="flex items-center gap-2"
          >
            {currentStep < totalSteps ? (
              <>
                Next
                <ArrowRight className="w-4 h-4" />
              </>
            ) : loading ? (
              <>
                <svg
                  className="animate-spin h-4 w-4"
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
                Completing Setup...
              </>
            ) : (
              <>
                Complete Setup
                <CheckCircle className="w-4 h-4" />
              </>
            )}
          </Button>
        </div>
      </main>
    </div>
  );
}

// ============================================
// The form of a step
// ============================================

interface StepFormProps {
  id: string;
  /** The first is there as the page opens, by no press. */
  isFirst: boolean;
  onDone: () => void;
  children: ReactNode;
}

/**
 * What the button under the steps does, and Enter in a box of the step. A step
 * comes by a press on that same button, so it takes none until there has been
 * time to see it: the second press of two would act on a step nobody has seen.
 */
function StepForm({ id, isFirst, onDone, children }: StepFormProps) {
  const onceSeen = useOnceSeen(isFirst ? null : id);
  return (
    <form id={id} onSubmit={(event) => { event.preventDefault(); onceSeen(onDone); }} noValidate>
      {children}
    </form>
  );
}

// ============================================
// Step 1: Welcome
// ============================================

function Step1Welcome() {
  return (
    <div className="space-y-6 text-center">
      <div className="flex justify-center gap-4">
        <Shield className="w-12 h-12 text-spirit-ink" />
        <Settings className="w-12 h-12 text-brand-ink" />
      </div>

      <div>
        <h2 className="text-2xl font-bold text-brand-ink mb-3">
          Welcome to CozyVTT!
        </h2>
        <p className="text-stone-gray max-w-xl mx-auto">
          This wizard will guide you through setting up your self-hosted Virtual
          Tabletop for cozy, narrative-driven campaigns.
        </p>
      </div>

      <div className="glass-panel p-6 text-left space-y-4 bg-warm-amber/5">
        <h3 className="font-semibold text-brand-ink">What we'll set up:</h3>
        <ul className="space-y-2 text-sm text-stone-gray">
          <li className="flex items-start gap-2">
            <CheckCircle className="w-5 h-5 text-brand-ink shrink-0 mt-0.5" />
            <span>Create your administrator account</span>
          </li>
          <li className="flex items-start gap-2">
            <CheckCircle className="w-5 h-5 text-brand-ink shrink-0 mt-0.5" />
            <span>Configure basic system settings</span>
          </li>
          <li className="flex items-start gap-2">
            <CheckCircle className="w-5 h-5 text-brand-ink shrink-0 mt-0.5" />
            <span>Complete the installation process</span>
          </li>
        </ul>
      </div>

      <p className="text-sm text-warm-gray">
        This process takes about 2 minutes. Click Next to begin.
      </p>
    </div>
  );
}

// ============================================
// Step 2: Admin Account
// ============================================

interface Step2Props {
  data: AdminAccountData;
  setData: (data: AdminAccountData) => void;
  setupToken: string;
  setSetupToken: (token: string) => void;
  fieldErrors: Record<string, string>;
  passwordStrength: PasswordStrength | null;
}

function Step2AdminAccount({ data, setData, setupToken, setSetupToken, fieldErrors, passwordStrength }: Step2Props) {
  return (
    <div className="space-y-6">
      <div className="text-center">
        <h2 className="text-2xl font-bold text-brand-ink mb-2">
          Create Admin Account
        </h2>
        <p className="text-sm text-stone-gray">
          This account will have full system access
        </p>
      </div>

      <div className="space-y-4">
        {/* Setup token */}
        <div className="glass-panel p-4 bg-warm-amber/5">
          <label htmlFor="setupToken" className="block text-sm font-medium text-brand-ink mb-1">
            Setup token
          </label>
          <input
            // No shared limit: it is the token from the server log.
            id="setupToken"
            aria-invalid={!!fieldErrors.setupToken}
            aria-describedby={fieldErrors.setupToken ? 'setupToken-error' : undefined}
            type="text"
            value={setupToken}
            onChange={(e) => setSetupToken(e.target.value)}
            className="input-cozy w-full font-mono"
            placeholder="Paste the token from the backend log"
            autoComplete="off"
            spellCheck={false}
          />
          <p className="mt-1 text-xs text-stone-gray">
            Proves you run this server. Find it in the backend log, in a line that starts
            &quot;Setup is not complete&quot;: run <code className="font-mono">docker compose logs backend</code> on
            the server. If you set SETUP_TOKEN in your .env file, enter that value instead.
          </p>
          {fieldErrors.setupToken && (
            <p id="setupToken-error" role="alert" className="mt-1 text-xs text-danger-ink">{fieldErrors.setupToken}</p>
          )}
        </div>

        {/* Display Name */}
        <div>
          <label htmlFor="displayName" className="block text-sm font-medium text-brand-ink mb-1">
            Display Name
          </label>
          <input
            id="displayName"
            aria-invalid={!!fieldErrors.displayName}
            aria-describedby={fieldErrors.displayName ? 'displayName-error' : undefined}
            type="text"
            value={data.displayName}
            onChange={(e) => setData({ ...data, displayName: e.target.value })}
            className="input-cozy w-full"
            placeholder="Your name"
            maxLength={DISPLAY_NAME_MAX_LENGTH}
          />
          {fieldErrors.displayName && (
            <p id="displayName-error" role="alert" className="mt-1 text-xs text-danger-ink">{fieldErrors.displayName}</p>
          )}
        </div>

        {/* Email */}
        <div>
          <label htmlFor="email" className="block text-sm font-medium text-brand-ink mb-1">
            Email Address
          </label>
          <input
            id="email"
            aria-invalid={!!fieldErrors.email}
            aria-describedby={fieldErrors.email ? 'email-error' : undefined}
            type="email"
            value={data.email}
            maxLength={MAX_EMAIL_LENGTH}
            onChange={(e) => setData({ ...data, email: e.target.value })}
            className="input-cozy w-full"
            placeholder="admin@example.com"
          />
          {fieldErrors.email && (
            <p id="email-error" role="alert" className="mt-1 text-xs text-danger-ink">{fieldErrors.email}</p>
          )}
        </div>

        {/* Password */}
        <div>
          <label htmlFor="password" className="block text-sm font-medium text-brand-ink mb-1">
            Password
          </label>
          <input
            id="password"
            aria-invalid={!!fieldErrors.password}
            aria-describedby={fieldErrors.password ? 'password-error' : undefined}
            type="password"
            value={data.password}
            onChange={(e) => setData({ ...data, password: e.target.value })}
            className="input-cozy w-full"
            placeholder="At least 12 characters"
          />
          {fieldErrors.password && (
            <p id="password-error" role="alert" className="mt-1 text-xs text-danger-ink">{fieldErrors.password}</p>
          )}

          <PasswordStrengthIndicator password={data.password} strength={passwordStrength} />
        </div>

        {/* Confirm Password */}
        <div>
          <label
            htmlFor="confirmPassword"
            className="block text-sm font-medium text-brand-ink mb-1"
          >
            Confirm Password
          </label>
          <input
            id="confirmPassword"
            aria-invalid={!!fieldErrors.confirmPassword}
            aria-describedby={fieldErrors.confirmPassword ? 'confirmPassword-error' : undefined}
            type="password"
            value={data.confirmPassword}
            onChange={(e) => setData({ ...data, confirmPassword: e.target.value })}
            className="input-cozy w-full"
            placeholder="Re-enter your password"
          />
          {fieldErrors.confirmPassword && (
            <p id="confirmPassword-error" role="alert" className="mt-1 text-xs text-danger-ink">{fieldErrors.confirmPassword}</p>
          )}
        </div>
      </div>
    </div>
  );
}

// ============================================
// Step 3: System Configuration
// ============================================

interface Step3Props {
  data: SystemConfigData;
  setData: (data: SystemConfigData) => void;
  fieldErrors: Record<string, string>;
}

function Step3SystemConfig({ data, setData, fieldErrors }: Step3Props) {
  return (
    <div className="space-y-6">
      <div className="text-center">
        <h2 className="text-2xl font-bold text-brand-ink mb-2">
          System Configuration
        </h2>
        <p className="text-sm text-stone-gray">
          Customize your CozyVTT instance
        </p>
      </div>

      <div className="space-y-4">
        {/* Instance Name */}
        <div>
          <label
            htmlFor="instanceName"
            className="block text-sm font-medium text-brand-ink mb-1"
          >
            Instance Name
          </label>
          <input
            id="instanceName"
            aria-invalid={!!fieldErrors.instanceName}
            aria-describedby={fieldErrors.instanceName ? 'instanceName-error' : undefined}
            type="text"
            value={data.instanceName}
            maxLength={INSTANCE_NAME_MAX_LENGTH}
            onChange={(e) => setData({ ...data, instanceName: e.target.value })}
            className="input-cozy w-full"
            placeholder="CozyVTT"
          />
          <p className="mt-1 text-xs text-warm-gray">
            Shown in the browser tab and in the emails the instance sends
          </p>
          {fieldErrors.instanceName && (
            <p id="instanceName-error" role="alert" className="mt-1 text-xs text-danger-ink">{fieldErrors.instanceName}</p>
          )}
        </div>

        {/* Enable Registration */}
        <div className="glass-panel p-4 bg-warm-amber/5">
          <div className="flex items-start gap-3">
            <input
              id="enableRegistration"
              type="checkbox"
              checked={data.enableRegistration}
              onChange={(e) =>
                setData({ ...data, enableRegistration: e.target.checked })
              }
              className="mt-1 h-4 w-4 text-accent-ink border-warm-gray/30 rounded-sm"
            />
            <div className="flex-1">
              <label
                htmlFor="enableRegistration"
                className="block text-sm font-medium text-brand-ink cursor-pointer"
              >
                Enable Public Registration
              </label>
              <p className="mt-1 text-xs text-stone-gray">
                Allow anyone to create an account on this instance. You can change this
                later in system settings.
              </p>
              <p className="mt-2 text-xs text-accent-ink font-medium">
                ⚠️ Recommended: Keep this disabled for private instances
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================
// Step 4: Review
// ============================================

interface Step4Props {
  adminData: AdminAccountData;
  systemConfig: SystemConfigData;
}

function Step4Review({ adminData, systemConfig }: Step4Props) {
  return (
    <div className="space-y-6">
      <div className="text-center">
        <h2 className="text-2xl font-bold text-brand-ink mb-2">
          Review & Confirm
        </h2>
        <p className="text-sm text-stone-gray">
          Please review your configuration before completing setup
        </p>
      </div>

      <div className="space-y-4">
        {/* Admin Account */}
        <div className="glass-panel p-4 bg-moss-green/5">
          <h3 className="font-semibold text-brand-ink mb-3 flex items-center gap-2">
            <Shield className="w-5 h-5" />
            Administrator Account
          </h3>
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between">
              <dt className="text-warm-gray">Display Name:</dt>
              <dd className="text-brand-ink font-medium">{adminData.displayName}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-warm-gray">Email:</dt>
              <dd className="text-brand-ink font-medium">{adminData.email}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-warm-gray">Password:</dt>
              <dd className="text-stone-gray">••••••••••••</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-warm-gray">Setup token:</dt>
              <dd className="text-stone-gray">Entered</dd>
            </div>
          </dl>
        </div>

        {/* System Configuration */}
        <div className="glass-panel p-4 bg-warm-amber/5">
          <h3 className="font-semibold text-brand-ink mb-3 flex items-center gap-2">
            <Settings className="w-5 h-5" />
            System Configuration
          </h3>
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between">
              <dt className="text-warm-gray">Instance Name:</dt>
              <dd className="text-brand-ink font-medium">{systemConfig.instanceName}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-warm-gray">Public Registration:</dt>
              <dd
                className={`font-medium ${
                  systemConfig.enableRegistration ? 'text-accent-ink' : 'text-stone-gray'
                }`}
              >
                {systemConfig.enableRegistration ? 'Enabled' : 'Disabled'}
              </dd>
            </div>
          </dl>
        </div>

        {/* Confirmation Message */}
        <div className="glass-panel p-4 border-2 border-moss-green/30">
          <p className="text-sm text-stone-gray text-center">
            Click <span className="font-medium text-brand-ink">Complete Setup</span> to
            create your admin account and finish the installation. You will be
            automatically logged in and redirected to the dashboard.
          </p>
        </div>
      </div>
    </div>
  );
}
