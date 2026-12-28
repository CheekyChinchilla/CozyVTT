// ============================================
// Brings what the keyboard reaches wholly into view.
//
// Tab onto a control half past the edge of a box that scrolls leaves it there:
// a browser moves the box only for one out of sight. Its ring is then past the
// edge, and in a row whose ends fade (ScrollCue.tsx) the control is faint. So
// each box round what a key gave the focus is moved just far enough to show
// the control with its ring, clear of the fade and of a header that stays at
// the box's top as it scrolls. A press moves nothing, which would take the
// control from under the finger.
// ============================================

import { fadeRoom } from '@/components/ui/ScrollCue';

/** The ring round a control is 2 px wide and 2 px out from it, and a little more is left past it. */
const RING_ROOM = 6;

/** How far a box moves for `[from, to]` to lie inside `[start, end]` with `room` at each side, or as much as there is. */
function towards(from: number, to: number, start: number, end: number, room: number): number {
  const spare = end - start - (to - from);
  // One bigger than the box is shown as well as it can be.
  if (spare < 0) return 0;
  const kept = Math.min(room, spare / 2);
  if (from < start + kept) return from - start - kept;
  return Math.max(0, to - end + kept);
}

/**
 * How much of the top and the foot of `box` is covered, where `item` is, by
 * what stays put as the box scrolls: a sticky header before the item, or a
 * sticky footer after it. One can only cover what is in the element it is in,
 * so it stands beside the item or beside something the item is in.
 */
function covered(box: HTMLElement, item: HTMLElement): { top: number; bottom: number } {
  const across = item.getBoundingClientRect();
  const room = { top: 0, bottom: 0 };
  for (let at: HTMLElement = item; at !== box && at.parentElement; at = at.parentElement) {
    let before = true;
    for (const beside of at.parentElement.children) {
      if (beside === at) {
        before = false;
        continue;
      }
      const { position, top, bottom } = getComputedStyle(beside);
      const inset = Number.parseFloat(before ? top : bottom);
      if (position !== 'sticky' || Number.isNaN(inset)) continue;
      const { left, right, height } = beside.getBoundingClientRect();
      if (right <= across.left || left >= across.right) continue;
      const side = before ? 'top' : 'bottom';
      room[side] = Math.max(room[side], inset + height);
    }
  }
  return room;
}

/** Scrolls `box`, and nothing round it, just far enough to show `item` with its ring. */
export function bringInto(box: HTMLElement, item: HTMLElement): void {
  const [view, shown] = [box.getBoundingClientRect(), item.getBoundingClientRect()];
  // What a scrollbar takes from the box is not in view.
  const [left, top] = [view.left + box.clientLeft, view.top + box.clientTop];
  const right = view.right - Math.max(0, box.offsetWidth - box.clientWidth - box.clientLeft);
  const bottom = view.bottom - Math.max(0, box.offsetHeight - box.clientHeight - box.clientTop);
  const across = towards(shown.left, shown.right, left, right, Math.max(RING_ROOM, fadeRoom(box)));
  const under = covered(box, item);
  const down = towards(shown.top, shown.bottom, top + under.top, bottom - under.bottom, RING_ROOM);
  if (across !== 0) box.scrollLeft += across;
  if (down !== 0) box.scrollTop += down;
}

/** Scrolls each box round `item` that scrolls, the nearest first. The page itself is the browser's to move. */
export function bringIntoView(item: HTMLElement): void {
  for (let at: HTMLElement = item; at.parentElement && getComputedStyle(at).position !== 'fixed'; at = at.parentElement) {
    const box = at.parentElement;
    if (box === document.body || box === document.documentElement) return;
    const { overflowX, overflowY } = getComputedStyle(box);
    const scrolls = (overflow: string, held: number, room: number) => /^(?:auto|scroll)$/.test(overflow) && held > room;
    if (scrolls(overflowX, box.scrollWidth, box.clientWidth) || scrolls(overflowY, box.scrollHeight, box.clientHeight)) bringInto(box, item);
  }
}

/** Does so for every control that takes the focus while the keyboard is in use, until the function it gives back is called. */
export function keepFocusInView(): () => void {
  let byKey = false;
  const onKey = () => { byKey = true; };
  const onPress = () => { byKey = false; };
  const onFocus = (event: FocusEvent) => {
    if (byKey && event.target instanceof HTMLElement) bringIntoView(event.target);
  };
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('pointerdown', onPress, true);
  document.addEventListener('focusin', onFocus);
  return () => {
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('pointerdown', onPress, true);
    document.removeEventListener('focusin', onFocus);
  };
}
