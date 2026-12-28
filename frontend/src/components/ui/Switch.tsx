// ============================================
// Switch: an on/off control beside a setting's name
//
// Named by the visible label it sits beside (`labelledBy` is that element's
// id). It keeps its size in a flex row, so a description that wraps beside
// it cannot squeeze it, and on a touch screen its press reaches a finger's
// height around the 24 px pill.
// ============================================

import { cn } from '@/utils/cn';

export interface SwitchProps {
  checked: boolean;
  /** Called with the state the switch asks for: the opposite of `checked`. */
  onChange: (next: boolean) => void;
  /** The id of the element whose text names the switch. */
  labelledBy: string;
  disabled?: boolean;
}

/** A finger's height of press around the pill on a touch screen. */
const TOUCH_PRESS = "pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-2.5 pointer-coarse:after:content-['']";

export default function Switch({ checked, onChange, labelledBy, disabled = false }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-labelledby={labelledBy}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors',
        'focus:outline-hidden focus:ring-2 focus:ring-brand-ink disabled:opacity-50 disabled:cursor-not-allowed',
        TOUCH_PRESS,
        checked ? 'bg-moss-green inset-ring-2 inset-ring-brand-ink' : 'bg-field-edge',
      )}
    >
      <span
        className={cn(
          'inline-block h-4 w-4 transform rounded-full shadow transition-transform',
          checked ? 'translate-x-6 bg-brand-text' : 'translate-x-1 bg-paper',
        )}
      />
    </button>
  );
}
