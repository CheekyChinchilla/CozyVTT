/** Whether the focus is on nothing, as it is once the control that had it has gone. */
export const isFocusOnNothing = (): boolean => document.activeElement === null || document.activeElement === document.body;

/** Seen by the user: a panel that is not the open one stays in the page, hidden. */
export function isShown(element: Element): boolean {
  if (getComputedStyle(element).visibility !== 'visible') return false;
  for (let at: Element | null = element; at !== null; at = at.parentElement) {
    if (at.hasAttribute('inert') || getComputedStyle(at).display === 'none') return false;
  }
  return true;
}
