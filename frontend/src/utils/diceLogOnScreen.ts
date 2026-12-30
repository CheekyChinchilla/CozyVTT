// ============================================
// Whether a Dice panel's log can be seen, so a roll made from somewhere else
// (a character sheet, the roster, the map's menus) can say its result when it
// cannot: with the Dice tab closed or the side column folded away, or with a
// window over it. A log is on the screen while the Dice tab is the one open,
// the session panels are shown (the compact layout says whether its sheet is
// open), and any part of the log is in the viewport. The viewport alone is
// not enough: a closed tab is only invisible, and a closed sheet with reduced
// motion fades where it stands. Nor does it tell what lies over the log.
// ============================================

import { useEffect, type RefObject } from 'react';
import { useGameStore } from '@/stores/gameStore';

const onScreen = new Set<Element>();

/**
 * The windows that cover the whole table, its Dice log too, and that rolls
 * are made from: a character's sheet with its editor, and a side panel, which
 * Edit Token with its stat block is.
 */
const OVER_THE_LOG = '[data-sheet-window], [data-slide-over]';

/** Whether any Dice log can be seen now: on the screen, with no window over it. */
export function diceLogOnScreen(): boolean {
  const { sessionTab, sessionShown } = useGameStore.getState();
  return sessionShown && sessionTab === 'dice' && onScreen.size > 0 && document.querySelector(OVER_THE_LOG) === null;
}

/** Counts `ref`'s element as a Dice log while it is on the screen. */
export function useDiceLogOnScreen(ref: RefObject<Element | null>) {
  useEffect(() => {
    const log = ref.current;
    if (!log || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) onScreen.add(entry.target);
        else onScreen.delete(entry.target);
      }
    });
    observer.observe(log);
    return () => {
      observer.disconnect();
      onScreen.delete(log);
    };
  }, [ref]);
}
