/**
 * The ways out of a page that a component on it may hold: the browser's Back
 * and a reload (hooks/useLeaveGuard.ts). A held history entry comes off a
 * moment after what held it goes, so a test file that leaves something held
 * waits for `historySettles` after its cleanup.
 */

/** Put the page at `path`, with /before one Back away. */
export function onAPageWithOneBefore(path: string): void {
  window.history.pushState({}, '', '/before');
  window.history.pushState({}, '', path);
}

/** Whether a reload or a closed tab would be asked about. */
export function reloadAsks(): boolean {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

/** Long enough for history.back(), which lands later, to have landed. */
export function historySettles(): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, 20); });
}

/** Press the browser's Back. */
export async function goBack(): Promise<void> {
  window.history.back();
  await historySettles();
}
