// ============================================
// The page keeps still while a window is open
//
// Every window (Modal, SlideOver, the character sheet's viewer and editor)
// holds this one lock while it is open. The holders are counted, so with a
// window open inside another the page scrolls again only once the last one
// closes or is taken off the page. While locked, the root element does not
// scroll, and the width of the scrollbar it hid is added to its right
// padding so the page does not move sideways; a phone's scrollbar takes no
// room, so there it adds none.
//
// The scrollbar is what the window has beyond the root (the window's width
// counts a scrollbar, the root's does not), but never more than a scrollbar
// is wide on this device, measured on a box made to scroll. A phone showing
// a page wider than its screen reports the page's width for the window,
// and its scrollbars, drawn over the page, measure 0, so nothing is added
// there. Padding does not reach what is fixed to the
// screen, so the width is also set as --scroll-lock-gap, which everything
// fixed to the right edge adds to its offset (the notifications). The
// root's own inline overflow, padding and gap are put back as they were.
// ============================================

import { useEffect } from 'react';

let holders = 0;
const GAP = '--scroll-lock-gap';

let before: { overflow: string; paddingRight: string; gap: string } | null = null;

/** How wide a scrollbar is on this device: 0 where scrollbars are drawn over the page. */
function scrollbarWidth(): number {
  const probe = document.createElement('div');
  probe.style.position = 'absolute';
  probe.style.top = '-9999px';
  probe.style.width = '100px';
  probe.style.height = '100px';
  probe.style.visibility = 'hidden';
  probe.style.overflow = 'scroll';
  document.body.appendChild(probe);
  const width = probe.offsetWidth - probe.clientWidth;
  probe.remove();
  return width;
}

/** Locks the page's scroll; the function returned lets go of this hold, once. */
export function lockPageScroll(): () => void {
  const root = document.documentElement;
  if (holders === 0) {
    const scrollbar = Math.min(window.innerWidth - root.clientWidth, scrollbarWidth());
    before = { overflow: root.style.overflow, paddingRight: root.style.paddingRight, gap: root.style.getPropertyValue(GAP) };
    if (scrollbar > 0) {
      const padding = parseFloat(getComputedStyle(root).paddingRight) || 0;
      root.style.paddingRight = `${padding + scrollbar}px`;
      root.style.setProperty(GAP, `${scrollbar}px`);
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
      if (before.gap === '') root.style.removeProperty(GAP);
      else root.style.setProperty(GAP, before.gap);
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
