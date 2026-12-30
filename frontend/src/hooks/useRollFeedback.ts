// ============================================
// Feedback for a press that rolls on a character sheet: the stat pressed
// gives a short pulse and the device a short buzz where the browser allows
// one (Chrome on Android; an iPhone lets no web page vibrate). The roll's
// result is said by hooks/useTableRoll.ts, as every roll's is.
// ============================================

import { useRef, type SyntheticEvent } from 'react';

/** How long the pressed stat pulses; the class stays as long under reduced motion, as a highlight. */
export const ROLL_PULSE_MS = 300;
/** How long the device buzzes. */
export const ROLL_BUZZ_MS = 15;
/** An element of a sheet that rolls when pressed: a d20 test (`rollTarget`) or another roll (`sheetRoll`). */
const ROLLS = '[data-roll], [data-sheet-roll]';

function pulse(el: Element | null | undefined) {
  if (!el) return;
  el.classList.remove('roll-pulse');
  el.classList.add('roll-pulse');
  setTimeout(() => el.classList.remove('roll-pulse'), ROLL_PULSE_MS);
}

function buzz() {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate(ROLL_BUZZ_MS);
}

export interface RollFeedback {
  /** For the sheet's container: remembers what each press landed on. */
  onClickCapture: (event: SyntheticEvent) => void;
  /** A roll was just sent from the press remembered: pulse it and buzz. */
  sent: () => void;
}

export function useRollFeedback(): RollFeedback {
  const pressedRef = useRef<Element | null>(null);

  return {
    onClickCapture: (event) => {
      pressedRef.current = event.target instanceof Element ? event.target : null;
    },
    sent: () => {
      pulse(pressedRef.current?.closest(ROLLS));
      buzz();
      pressedRef.current = null;
    },
  };
}
