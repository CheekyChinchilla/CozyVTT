// ============================================
// Password Strength Indicator Component
// Visual feedback for password strength
// Shows color-coded strength level with progress bar
// The sign-up page and the setup wizard both show it
// ============================================

import type { PasswordStrength } from '@/utils/validation';

interface PasswordStrengthIndicatorProps {
  password: string;
  strength: PasswordStrength | null;
  /** For a password field whose aria-describedby names the indicator. */
  id?: string;
  /** Announce each change of strength to a screen reader. */
  'aria-live'?: 'polite';
}

export default function PasswordStrengthIndicator({
  password,
  strength,
  id,
  'aria-live': ariaLive,
}: PasswordStrengthIndicatorProps) {
  const shown = password && strength ? strength : null;
  // One that announces is in the page before there is anything to say, which a screen reader needs to read it.
  if (!shown && !ariaLive) {
    return null;
  }

  return (
    <div id={id} className={shown ? 'mt-2' : 'empty:no-room'} aria-live={ariaLive}>
      {shown && (
        <>
          <div className="flex items-center justify-between mb-1">
            <span className="text-xs text-warm-gray">Password Strength:</span>
            <span
              className={`text-xs font-medium ${
                shown.color === 'green'
                  ? 'text-success-ink'
                  : shown.color === 'yellow'
                  ? 'text-warning-ink'
                  : 'text-danger-ink'
              }`}
            >
              {shown.label}
            </span>
          </div>
          <div className="w-full bg-warm-gray/20 rounded-full h-1.5">
            <div
              className={`h-1.5 rounded-full transition-all ${
                shown.color === 'green'
                  ? 'bg-success'
                  : shown.color === 'yellow'
                  ? 'bg-warning'
                  : 'bg-danger'
              }`}
              style={{ width: `${shown.percent}%` }}
            ></div>
          </div>
        </>
      )}
    </div>
  );
}
