// ============================================
// Button — the shared button primitive
//
// Variants map 1:1 onto the cozy button styles that previously lived as
// `.btn-*` classes in index.css, so migrating `<button className="btn-primary">`
// to `<Button>` is visually a no-op. Extra classes passed via `className`
// are appended verbatim.
//
// `loading` renders the standard spinner and turns presses away — new code
// should prefer it over hand-rolling `<Loader2 className="animate-spin"/>`.
// ============================================

import { forwardRef } from 'react';
import { Loader2, type LucideIcon } from 'lucide-react';
import { cn } from '@/utils/cn';
import { unlessBusy } from '@/utils/unlessBusy';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** Visual style. Default 'primary'. */
  variant?: ButtonVariant;
  /** 'md' is the natural size baked into the variant styles. */
  size?: ButtonSize;
  /** At work from a press of it: the next does nothing, and the keyboard stays on it, which `disabled` may take off. */
  busy?: boolean;
  /** Busy, with the standard spinner. */
  loading?: boolean;
  /** Optional leading lucide icon. Hidden while `loading` shows the spinner. */
  icon?: LucideIcon;
  /** Square icon-only button — requires `aria-label`. */
  iconOnly?: boolean;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary: 'btn-primary',
  secondary: 'btn-secondary',
  danger: 'btn-danger',
  // Ghost is new with this component — quiet toolbar/inline actions.
  // Theme tokens only, so it follows all 28 themes.
  ghost:
    'bg-transparent text-ink px-4 py-2 rounded-cozy font-medium ' +
    'hover:bg-surface transition-colors duration-200',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'text-sm px-3! py-1.5!',
  md: '', // natural padding from the variant styles
  lg: 'text-lg px-6! py-3!',
};

const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'primary',
    size = 'md',
    loading = false,
    busy = loading,
    icon: Icon,
    iconOnly = false,
    className,
    children,
    onClick,
    ...rest
  },
  ref
) {
  if (import.meta.env.DEV && iconOnly && !rest['aria-label'] && !rest['aria-labelledby']) {
    console.warn('[Button] iconOnly buttons need an aria-label for screen readers.');
  }

  return (
    <button
      ref={ref}
      aria-disabled={busy || undefined}
      aria-busy={loading || undefined}
      className={cn(
        VARIANT_CLASSES[variant],
        SIZE_CLASSES[size],
        iconOnly && 'p-2!',
        // 44 by 44 for a finger on a touch screen, a mouse's size elsewhere.
        // An icon passed as a child is a block, which the wider box would
        // leave at its left; the `icon` prop's is inline and centred anyway.
        // A regular one is 40 to 42 pixels tall, and as narrow as its icon
        // when its words hide on a phone (Documents' Read).
        size !== 'lg' && 'touch-target',
        iconOnly && 'pointer-coarse:[&>svg]:mx-auto',
        'disabled:opacity-50 disabled:cursor-not-allowed',
        className
      )}
      {...rest}
      onClick={unlessBusy(busy, onClick)}
    >
      {loading ? (
        <Loader2 className={cn('w-4 h-4 animate-spin inline-block', !iconOnly && 'mr-2')} aria-hidden="true" />
      ) : Icon ? (
        <Icon className={cn('w-4 h-4 inline-block', !iconOnly && 'mr-2')} aria-hidden="true" />
      ) : null}
      {children}
    </button>
  );
});

export default Button;
