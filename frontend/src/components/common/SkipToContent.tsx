import type { MouseEvent } from 'react';
import { isShown } from '@/utils/focusLost';

/** The page's content: its main part, or its title on a page with none. */
const content = () => ['#main-content', 'main', 'h1']
  .map((where) => [...document.querySelectorAll<HTMLElement>(where)].find(isShown))
  .find((element) => element !== undefined);

/**
 * The first control of every page: past its header to the content (WCAG 2.4.1).
 *
 * The focus is moved here and not by the address's `#`, which would add an
 * entry to the browser's history: Back would first take that off, on the page
 * it is on, and on a campaign the person is no longer in would open it again.
 */
export default function SkipToContent() {
  const skip = (event: MouseEvent) => {
    event.preventDefault();
    const target = content();
    if (!target) return;
    if (!target.hasAttribute('tabindex')) target.tabIndex = -1;
    target.focus();
  };
  return (
    <a
      href="#main-content"
      onClick={skip}
      className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-9999
                 focus:px-4 focus:py-2 focus:bg-moss-green focus:text-brand-text focus:rounded-lg
                 focus:shadow-lg"
    >
      Skip to main content
    </a>
  );
}
