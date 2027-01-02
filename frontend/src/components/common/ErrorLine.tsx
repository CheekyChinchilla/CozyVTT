import { useEffect, useRef, type HTMLAttributes } from 'react';
import { isTypingInto } from '@/components/campaign/map/typingTarget';
import { bringIntoView } from '@/utils/focusInView';

/** Whether the person has typed or scrolled since their last press: the answer may come late, and the page is theirs. */
let hasGoneOn = false;
if (typeof document !== 'undefined') {
  document.addEventListener('click', () => { hasGoneOn = false; }, true);
  document.addEventListener('keydown', (event) => { if (event.key === 'Enter') hasGoneOn = false; }, true);
  document.addEventListener('input', (event) => { if (isTypingInto(event.target)) hasGoneOn = true; }, true);
  for (const own of ['wheel', 'touchmove']) document.addEventListener(own, () => { hasGoneOn = true; }, { capture: true, passive: true });
}

/**
 * What the server refused, or could not do, said where the button that asked
 * may be far below or above it: at the top of a list, a form or a page. A
 * screen reader reads it at once, and it scrolls into view as it comes, unless
 * the person has gone on to something else.
 *
 * Clear the message before asking again, so that the same words come anew.
 */
export default function ErrorLine(props: HTMLAttributes<HTMLDivElement>) {
  const line = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!line.current || hasGoneOn) return;
    const isInOwnForm = line.current.closest('form, [role="dialog"]')?.contains(document.activeElement);
    if (isTypingInto(document.activeElement) && !isInOwnForm) return;
    bringIntoView(line.current);
    // Then the page itself, which bringIntoView leaves to the browser.
    const { top, bottom } = line.current.getBoundingClientRect();
    if (top < 0 || bottom > window.innerHeight) window.scrollBy(0, top - window.innerHeight / 2);
  }, []);
  return <div ref={line} role="alert" {...props} />;
}
