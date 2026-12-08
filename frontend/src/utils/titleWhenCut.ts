import type { SyntheticEvent } from 'react';

/**
 * For a line that truncates: as the pointer comes over it, its whole text
 * becomes its title while the line is cut, and it has none while it fits,
 * so a title on the row around it (such as a drag hint) still shows.
 */
export function titleWhenCut(event: SyntheticEvent<HTMLElement>): void {
  const line = event.currentTarget;
  if (line.scrollWidth > line.clientWidth) line.title = line.textContent ?? '';
  else line.removeAttribute('title');
}
