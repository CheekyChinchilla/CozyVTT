import { isShown } from '@/utils/focusLost';

/** What a list is looked for in, and never past. */
export const PANEL = '[role="tabpanel"], [role="dialog"], aside, main';
export const HEADING = 'h1, h2, h3, h4, h5, h6, [role="heading"]';

export const nameOf = (control: Element) => (control.getAttribute('aria-label') ?? control.getAttribute('title') ?? control.textContent ?? '').trim();
export const follows = (one: Element, other: Element) => (other.compareDocumentPosition(one) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
export const canTake = (button: HTMLElement) => !button.matches(':disabled') && isShown(button);

/** The focus goes to a heading for the keys to start from; Tab alone does not stop there. */
export function focusable(heading: HTMLElement): HTMLElement {
  if (!heading.hasAttribute('tabindex')) heading.tabIndex = -1;
  return heading;
}

/** The two halves of a pair, by how their names differ. Each undoes the other, so neither does harm if it is pressed next. */
const PAIRS: ReadonlyArray<[from: RegExp, to: string]> = [
  [/^previous\b/i, 'next'], [/^next\b/i, 'previous'],
  [/^undo\b/i, 'redo'], [/^redo\b/i, 'undo'],
  [/^zoom in$/i, 'zoom out'], [/^zoom out$/i, 'zoom in'],
  [/ up$/i, ' down'], [/ down$/i, ' up'],
];

/** The button that does the opposite of `control`, the nearest one drawn, such as Redo of Undo. */
function counterpart(control: HTMLElement): HTMLElement | null {
  const name = nameOf(control);
  const pair = PAIRS.find(([from]) => from.test(name));
  if (!pair) return null;
  const wanted = name.replace(pair[0], pair[1]).toLowerCase();
  const panel = control.closest(PANEL) ?? document.body;
  for (let around = control.parentElement; around !== null; around = around === panel ? null : around.parentElement) {
    const found = [...around.querySelectorAll<HTMLElement>(control.tagName)].find((other) => nameOf(other).toLowerCase() === wanted);
    if (found) return canTake(found) ? found : null;
  }
  return null;
}

/**
 * Where the keyboard goes from a control that is off and stays so: its
 * counterpart, or else the heading over it. Never another action, which the
 * next Enter would do unasked. Null where neither is there.
 */
export function besideOff(control: HTMLElement): HTMLElement | null {
  return counterpart(control) ?? headingOver(control);
}

/** The heading over a control, ready to take the focus, or null where it has none. */
export function headingOver(control: HTMLElement): HTMLElement | null {
  const panel = control.closest(PANEL) ?? document.body;
  const heading = [...panel.querySelectorAll<HTMLElement>(HEADING)].filter((one) => follows(control, one) && isShown(one)).pop();
  return heading ? focusable(heading) : null;
}
