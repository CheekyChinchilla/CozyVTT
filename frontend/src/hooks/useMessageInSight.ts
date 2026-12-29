import { useEffect } from 'react';
import { bringIntoSight, isInSight } from '@/utils/inSight';

/** How long after a press what is said still answers it: a slow upload or import takes this long to be refused. */
const ANSWER_MS = 60_000;
/** After the focus has gone where the press left it, which may scroll too. */
const SETTLE_MS = 120;
const MESSAGE = '[role="alert"]';
const DIALOG = '[aria-modal="true"]';

/**
 * Brings the answer to a press into sight. A refusal is often said at the top
 * of a panel or a page, and the row whose button was pressed may be far down
 * it: the press looked as if it had done nothing.
 *
 * Every message a screen reader is told at once (`role="alert"`) is followed,
 * whichever part shows it, so a new one has this with nothing added. A message
 * that comes with no press, and one that comes once the person has typed or
 * scrolled since, moves nothing. Nor does one whose box to correct has the
 * focus already.
 *
 * For the app as a whole, once, as useFocusAfterRemove is.
 */
export function useMessageInSight(): void {
  useEffect(() => {
    let since = 0;
    let said: Element[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;

    const stop = () => {
      clearTimeout(timer);
      since = 0;
      said = [];
      observer.disconnect();
    };
    const show = () => {
      const top = [...document.querySelectorAll(DIALOG)].pop();
      // The first of several: what it says is read first.
      const message = said.find((one) => one.isConnected && (top === undefined || top.contains(one)));
      said = [];
      if (message === undefined) return;
      if (document.activeElement?.getAttribute('aria-invalid') === 'true') return;
      if (!isInSight(message)) bringIntoSight(message);
    };
    const observer = new MutationObserver((changes) => {
      if (Date.now() - since > ANSWER_MS) {
        stop();
        return;
      }
      for (const { target, addedNodes } of changes) {
        const near = (target instanceof Element ? target : target.parentElement)?.closest(MESSAGE);
        const found = near ? [near] : [...addedNodes].filter((node) => node instanceof Element).flatMap((node) => (node.matches(MESSAGE) ? [node] : [...node.querySelectorAll(MESSAGE)]));
        said.push(...found.filter((one) => (one.textContent ?? '').trim() !== ''));
      }
      if (said.length === 0) return;
      clearTimeout(timer);
      timer = setTimeout(show, SETTLE_MS);
    });
    const onPress = () => {
      stop();
      since = Date.now();
      observer.observe(document.body, { childList: true, characterData: true, subtree: true });
    };

    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Enter' && !event.repeat) onPress(); };
    // A file picked, a box ticked and a list's choice are presses; a letter is the person going on.
    const onInput = (event: Event) => {
      const isTyped = event.target instanceof HTMLTextAreaElement || (event.target instanceof HTMLInputElement && !/^(?:file|checkbox|radio)$/.test(event.target.type));
      (isTyped ? stop : onPress)();
    };

    document.addEventListener('click', onPress, true);
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('input', onInput, true);
    for (const own of ['wheel', 'touchmove']) document.addEventListener(own, stop, { capture: true, passive: true });
    return () => {
      stop();
      document.removeEventListener('click', onPress, true);
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('input', onInput, true);
      for (const own of ['wheel', 'touchmove']) document.removeEventListener(own, stop, true);
    };
  }, []);
}
