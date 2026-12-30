import { useEffect, useRef, type HTMLAttributes } from 'react';
import { bringIntoView } from '@/utils/focusInView';

/**
 * What the server refused, or could not do, said where the button that asked
 * may be far below or above it: at the top of a list, a form or a page. A
 * screen reader reads it at once, and it scrolls into view as it comes.
 *
 * Clear the message before asking again, so that the same words come anew.
 */
export default function ErrorLine(props: HTMLAttributes<HTMLDivElement>) {
  const line = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!line.current) return;
    bringIntoView(line.current);
    // Then the page itself, which bringIntoView leaves to the browser.
    const { top, bottom } = line.current.getBoundingClientRect();
    if (top < 0 || bottom > window.innerHeight) window.scrollBy(0, top - window.innerHeight / 2);
  }, []);
  return <div ref={line} role="alert" {...props} />;
}
