// ============================================
// The page keeps still while a window is open
//
// Every window (Modal, SlideOver, the character sheet's viewer and editor)
// holds this one lock while it is open. The holders are counted, so with a
// window open inside another the page scrolls again only once the last one
// closes or is taken off the page. While locked, the root element does not
// scroll, and the width of the scrollbar it hid is added to its right
// padding so the page does not move sideways; a phone's scrollbar takes no
// room, so there it adds none. The root's own inline overflow and padding
// are put back as they were.
// ============================================

import { useEffect } from 'react';

let holders = 0;
let before: { overflow: string; paddingRight: string } | null = null;

/** Locks the page's scroll; the function returned lets go of this hold, once. */
export function lockPageScroll(): () => void {
  const root = document.documentElement;
  if (holders === 0) {
    const scrollbar = window.innerWidth - root.clientWidth;
    before = { overflow: root.style.overflow, paddingRight: root.style.paddingRight };
    if (scrollbar > 0) {
      const padding = parseFloat(getComputedStyle(root).paddingRight) || 0;
      root.style.paddingRight = `${padding + scrollbar}px`;
    }
    root.style.overflow = 'hidden';
  }
  holders += 1;

  let released = false;
  return () => {
    if (released) return;
    released = true;
    holders -= 1;
    if (holders === 0 && before) {
      root.style.overflow = before.overflow;
      root.style.paddingRight = before.paddingRight;
      before = null;
    }
  };
}

/** Holds the page's scroll lock while `active`, and lets go when it is not or the component unmounts. */
export function useScrollLock(active: boolean): void {
  useEffect(() => {
    if (!active) return undefined;
    return lockPageScroll();
  }, [active]);
}
