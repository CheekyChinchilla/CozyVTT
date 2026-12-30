// ============================================
// Tooltip — lightweight hover/focus label
//
// CSS-positioned (no floating-ui dependency): shows a small themed bubble
// above the wrapped element on hover or keyboard focus, after a short
// delay, fading in. Honors prefers-reduced-motion (the fade is a CSS
// animation, and framer isn't involved). Intended for icon-only toolbar
// buttons — pair with <Button iconOnly aria-label>.
//
// The bubble is on the page only while it shows: laid out and transparent,
// one beside the window's right edge made the whole page scroll sideways.
// While it shows it is moved in from an edge it would run past.
// ============================================

import { useId, useLayoutEffect, useRef, useState } from 'react';
import { cn } from '@/utils/cn';

/** The least px between the bubble and the window's edge. */
const EDGE_ROOM = 8;

export interface TooltipProps {
  /** Tooltip text. Keep it short — this is a label, not documentation. */
  content: string;
  /** Delay before showing, ms. */
  delay?: number;
  /** Placement relative to the wrapped element. */
  side?: 'top' | 'bottom';
  children: React.ReactNode;
}

export default function Tooltip({ content, delay = 400, side = 'top', children }: TooltipProps) {
  const [visible, setVisible] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const id = useId();
  const bubble = useRef<HTMLSpanElement>(null);

  // Before the browser draws it, so the page never grows for it.
  useLayoutEffect(() => {
    const shown = bubble.current;
    if (!visible || !shown) return;
    shown.style.marginLeft = '0px';
    const { left, right } = shown.getBoundingClientRect();
    const past = right + EDGE_ROOM - document.documentElement.clientWidth;
    shown.style.marginLeft = `${Math.max(EDGE_ROOM - left, Math.min(0, -past))}px`;
  }, [visible, content]);

  const show = () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setVisible(true), delay);
  };

  const hide = () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    setVisible(false);
  };

  return (
    <span
      className="relative inline-flex"
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
      aria-describedby={visible ? id : undefined}
    >
      {children}
      {visible && (
        <span
          ref={bubble}
          id={id}
          role="tooltip"
          className={cn(
            'pointer-events-none absolute left-1/2 -translate-x-1/2 z-70',
            side === 'top' ? 'bottom-full mb-1.5' : 'top-full mt-1.5',
            'whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-medium',
            'bg-ink text-canvas shadow-lg animate-fade-in'
          )}
        >
          {content}
        </span>
      )}
    </span>
  );
}
