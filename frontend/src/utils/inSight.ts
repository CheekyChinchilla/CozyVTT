/** Whether `part` can be read where it is: on the screen, with nothing over the middle of it. */
export function isInSight(part: Element): boolean {
  const { left, top, width, height } = part.getBoundingClientRect();
  // Said to a screen reader alone, or not drawn.
  if (width <= 1 || height <= 1) return true;
  const at = document.elementFromPoint(left + width / 2, top + height / 2);
  if (at === null) return false;
  return part.contains(at) || (at.contains(part) && getComputedStyle(part).pointerEvents === 'none');
}

/**
 * Scrolls every list, panel and page that `part` is in until it stands in the
 * middle of each. Only what a person can scroll too: scrollIntoView also moves
 * a box that hides its overflow, which nobody could move back.
 */
export function bringIntoSight(part: Element): void {
  for (let box = part.parentElement; box !== null; box = box.parentElement) {
    const isPage = box === document.scrollingElement;
    const { overflowY, position } = getComputedStyle(box);
    if ((isPage || /^(?:auto|scroll)$/.test(overflowY)) && box.scrollHeight > box.clientHeight) {
      const { top, height } = part.getBoundingClientRect();
      const from = isPage ? 0 : box.getBoundingClientRect().top;
      box.scrollTop += top - from - Math.max(0, (box.clientHeight - height) / 2);
    }
    // What stands over the page does not move with it.
    if (position === 'fixed') return;
  }
}
