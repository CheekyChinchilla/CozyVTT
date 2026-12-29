/** The heading that has the focus while the control it was on is off for a request. */
let waitingAt: HTMLElement | null = null;
export const setWaitingAt = (heading: HTMLElement | null): void => { waitingAt = heading; };
export const isWaitingAt = (element: EventTarget | null): boolean => element !== null && element === waitingAt;

/** Whether the focus is on nothing, as it is once the control that had it has gone, or only waits on a heading. */
export const isFocusOnNothing = (): boolean =>
  document.activeElement === null || document.activeElement === document.body || isWaitingAt(document.activeElement);

/** Seen by the user: a panel that is not the open one stays in the page, hidden. */
export function isShown(element: Element): boolean {
  if (getComputedStyle(element).visibility !== 'visible') return false;
  for (let at: Element | null = element; at !== null; at = at.parentElement) {
    if (at.hasAttribute('inert') || getComputedStyle(at).display === 'none') return false;
  }
  return true;
}
