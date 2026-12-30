// ============================================
// Whether a Dice panel's log can be seen, so a roll made from somewhere else
// (a character sheet, the roster, the map's menus) can say its result when it
// cannot: with the Dice tab closed or the side column folded away, or with a
// window over it. A log is on the screen while the Dice tab is the one open,
// the session panels are shown (the compact layout says whether its sheet is
// open), and any part of the log is in the viewport. The viewport alone is
// not enough: a closed tab is only invisible, and a closed sheet with reduced
// motion fades where it stands. Nor does it tell what lies over the log.
//
// The same goes for a token's number in the initiative order, on its tab.
// ============================================

import { useEffect, type RefObject } from 'react';
import type { SessionTab } from '@/components/campaign/sessionTabs';
import { useGameStore } from '@/stores/gameStore';

const logs = new Set<Element>();
const initiatives = new Set<Element>();

/**
 * The windows that cover the whole table, its session panels too, and that rolls
 * are made from: a character's sheet with its editor, and a side panel, which
 * Edit Token with its stat block is.
 */
const OVER_THE_TABLE = '[data-sheet-window], [data-slide-over]';

/** Whether `tab` is the session panel shown, with no window over it. */
function tabInSight(tab: SessionTab): boolean {
  const { sessionTab, sessionShown } = useGameStore.getState();
  return sessionShown && sessionTab === tab && document.querySelector(OVER_THE_TABLE) === null;
}

/** Whether any Dice log can be seen now: on the screen, with no window over it. */
export function diceLogOnScreen(): boolean {
  return tabInSight('dice') && logs.size > 0;
}

/** Whether the initiative order can be seen now with the token's number in it. */
export function initiativeOnScreen(tokenId: string): boolean {
  return tabInSight('initiative') && [...initiatives].some((el) => el.getAttribute('data-initiative-of') === tokenId);
}

/** Counts `ref`'s element as a Dice log while it is on the screen. */
export function useDiceLogOnScreen(ref: RefObject<Element | null>) {
  useOnScreen(ref, logs);
}

/** Counts `ref`'s element as a token's number (`data-initiative-of`) while it is on the screen. */
export function useInitiativeOnScreen(ref: RefObject<Element | null>) {
  useOnScreen(ref, initiatives);
}

/** Keeps `ref`'s element in `onScreen` while it is on the screen. */
function useOnScreen(ref: RefObject<Element | null>, onScreen: Set<Element>) {
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) onScreen.add(entry.target);
        else onScreen.delete(entry.target);
      }
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      onScreen.delete(el);
    };
  }, [ref, onScreen]);
}
