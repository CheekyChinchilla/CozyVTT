import { X } from 'lucide-react';
import { cn } from '@/utils/cn';

export interface ClearSearchProps {
  /** Empties the search. */
  onClear: () => void;
  className?: string;
  /** The cross's size. */
  iconClassName?: string;
}

/**
 * The cross that empties a search box, drawn beside the box in the same
 * element while something is typed. It goes as it is pressed, so the box has
 * the keyboard before it does, to search for something else.
 */
export default function ClearSearch({ onClear, className, iconClassName = 'w-4 h-4' }: ClearSearchProps) {
  return (
    <button
      type="button"
      aria-label="Clear search"
      onClick={(event) => {
        event.currentTarget.parentElement?.querySelector('input')?.focus();
        onClear();
      }}
      className={cn('absolute right-3 top-1/2 -translate-y-1/2 text-stone-gray transition-colors hover:text-ink', className)}
    >
      <X className={iconClassName} aria-hidden="true" />
    </button>
  );
}
