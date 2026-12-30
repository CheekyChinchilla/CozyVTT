import { useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type Ref } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import Button from '@/components/ui/Button';
import { cn } from '@/utils/cn';

export interface PagerProps {
  /** The page shown, from 1. */
  page: number;
  /** How many there are; undefined while that is being read, when the last answer stands. */
  totalPages: number | undefined;
  onPage: (page: number) => void;
  /** As two arrows, for the foot of a table. */
  arrows?: boolean;
  className?: string;
}

const ARROW = 'touch-target inline-flex items-center justify-center p-1 rounded-sm hover:bg-moss-green/10 disabled:opacity-40';

/** One press, one page: a key held down would run through them. */
const onePageAPress = (event: KeyboardEvent) => {
  if (event.repeat && event.key === 'Enter') event.preventDefault();
};

/**
 * Previous and Next under a list that comes in pages. Nothing with one page.
 *
 * Drawn for as long as the list is, a page being read included, so the button
 * pressed keeps the keyboard. At the last page and the first that button turns
 * off, and the other one has the keyboard.
 */
export default function Pager({ page, totalPages, onPage, arrows = false, className }: PagerProps) {
  const [known, setKnown] = useState(totalPages ?? 1);
  if (totalPages !== undefined && totalPages !== known) setKnown(totalPages);

  const previous = useRef<HTMLButtonElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  /** The button pressed last, when it had the keyboard. */
  const pressed = useRef<HTMLButtonElement | null>(null);

  useLayoutEffect(() => {
    const from = pressed.current;
    if (from === null || !from.disabled) return;
    pressed.current = null;
    (from === next.current ? previous : next).current?.focus({ preventScroll: true });
  }, [page, known]);

  if (known <= 1) return null;

  const turnTo = (to: number) => (event: MouseEvent<HTMLButtonElement>) => {
    pressed.current = event.currentTarget === document.activeElement ? event.currentTarget : null;
    onPage(to);
  };
  const turn = (label: string, ref: Ref<HTMLButtonElement>, to: number, off: boolean) => {
    const shared = { ref, disabled: off, onClick: turnTo(to), onKeyDown: onePageAPress, 'aria-label': `${label} page` };
    if (!arrows) return <Button type="button" variant="secondary" {...shared}>{label}</Button>;
    const Arrow = label === 'Next' ? ChevronRight : ChevronLeft;
    return <button type="button" className={ARROW} {...shared}><Arrow className="w-4 h-4" aria-hidden="true" /></button>;
  };

  return (
    <div className={cn('flex items-center gap-2', className)}>
      {turn('Previous', previous, page - 1, page <= 1)}
      <span className={arrows ? undefined : 'px-2 text-sm text-ink-secondary'}>Page {page} of {known}</span>
      {turn('Next', next, page + 1, page >= known)}
    </div>
  );
}
