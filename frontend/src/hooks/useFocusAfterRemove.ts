import { useEffect } from 'react';
import { openerOfMenu } from '@/hooks/useSmallMenu';

const REMOVE = /^(remove|delete|revoke)\b/i;
const ADD = /^\+?\s*(add|new|create|upload)\b/i;
const DIALOG = '[aria-modal="true"]';
/** What a list is looked for in, and never past. */
const PANEL = '[role="tabpanel"], [role="dialog"], aside, main';
const HEADING = 'h1, h2, h3, h4, h5, h6, [role="heading"]';

const nameOf = (control: Element) => (control.getAttribute('aria-label') ?? control.getAttribute('title') ?? control.textContent ?? '').trim();
/** What the control says it does: the first word of its name. */
const verbOf = (control: Element) => nameOf(control).split(/\s/, 1)[0].toLowerCase();
const follows = (one: Element, other: Element) => (other.compareDocumentPosition(one) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
/** The tooltip without the row's own name, where it quotes that. */
const tooltip = (control: Element) => (control.getAttribute('title') ?? '').replace(/".*"/, '');
/** The same action on another row: rows of one kind are drawn by the same code, so their controls have the same classes, tooltip and verb. */
const sameAction = (one: Element, other: Element) =>
  one.tagName === other.tagName && one.className === other.className && tooltip(one) === tooltip(other) && verbOf(one) === verbOf(other);
const nowhere = () => document.activeElement === null || document.activeElement === document.body;

/** Seen by the user: a panel that is not the open one stays in the page, hidden. */
function isShown(element: Element): boolean {
  if (getComputedStyle(element).visibility !== 'visible') return false;
  for (let at: Element | null = element; at !== null; at = at.parentElement) {
    if (at.hasAttribute('inert') || getComputedStyle(at).display === 'none') return false;
  }
  return true;
}

/** Where a control of a row stood, for once it has gone. */
interface Place {
  /** The elements it was in, from the nearest out. */
  within: Element[];
  /** The buttons and headings that came before it. */
  before: ReadonlySet<Element>;
  /** The Add in a table's header adds columns. */
  inHead: boolean;
}

function placeOf(control: HTMLElement): Place {
  const within: Element[] = [];
  for (let at = control.parentElement; at !== null && at !== document.body; at = at.parentElement) within.push(at);
  return {
    within,
    before: new Set([...document.querySelectorAll(`${control.tagName}, button, ${HEADING}`)].filter((other) => follows(control, other))),
    inHead: control.closest('thead') !== null,
  };
}

/**
 * Where the keyboard goes once `control` has gone, looked for in the elements
 * it was in, from the nearest out to the panel its list is in:
 *
 * 1. the same action on the next row, or else on the row before. An Add
 *    between them ends the list, and what is past it is another's;
 * 2. the list's own Add;
 * 3. the heading over the list.
 *
 * Past the last of these it is the tab that shows the panel. Anything else is
 * a different action, which the next Enter would do unasked.
 */
function nextStop(control: HTMLElement, { within, before, inHead }: Place): HTMLElement | null {
  const from = within.findIndex((around) => around.isConnected);
  if (from < 0) return null;
  const panel = within[from].closest(PANEL);
  /** The row that went, and how another of its list begins. */
  const row = from === 0 ? control : within[from - 1];
  const rowStart = row.querySelector('button')?.className;
  const isRow = (element: Element) =>
    element.tagName === row.tagName && element.className === row.className && rowStart !== undefined && element.querySelector('button')?.className === rowStart;
  const inARow = (element: Element, around: Element) =>
    [...within[from].children].some((child) => child.contains(element) && isRow(child))
    || [...around.children].some((child) => child !== element && child.contains(element) && [...child.querySelectorAll(control.tagName)].some((other) => sameAction(other, control)));
  const canTake = (button: HTMLElement) => !button.matches(':disabled') && isShown(button);

  for (let at = from; at < within.length; at += 1) {
    const around = within[at];
    const isAdd = (button: HTMLButtonElement) =>
      ADD.test(nameOf(button)) && !(button.type === 'submit' && button.form !== null)
      && (inHead || button.closest('thead') === null) && !inARow(button, around);
    const rows = [...around.querySelectorAll<HTMLElement>(control.tagName)].filter((other) => sameAction(other, control) && canTake(other));
    const adds = [...around.querySelectorAll('button')].filter((button) => isAdd(button) && canTake(button));
    const stops = [...rows, ...adds].sort((one, other) => (follows(other, one) ? -1 : 1));
    const after = stops.find((stop) => !before.has(stop));
    const previous = stops.filter((stop) => before.has(stop)).pop();
    const place = [after, previous].find((stop) => stop !== undefined && rows.includes(stop)) ?? after ?? previous;
    if (place) return place;

    const heading = [...around.querySelectorAll<HTMLElement>(HEADING)].filter((one) => before.has(one) && !inARow(one, around) && isShown(one)).pop();
    if (heading) {
      if (!heading.hasAttribute('tabindex')) heading.tabIndex = -1;
      return heading;
    }
    if (around === panel) break;
  }
  const tab = panel?.getAttribute('role') === 'tabpanel' ? document.getElementById(panel.getAttribute('aria-labelledby') ?? '') : null;
  return tab !== null && canTake(tab) ? tab : null;
}

/** A row that was asked to go, and may not have gone yet. */
interface Going {
  /** What had the keyboard last outside the question, and goes with the row. */
  control: HTMLElement;
  place: Place;
  /** The dialogs that were open already: the list may be in one. */
  behind: Element[];
  /** Asked for with the pointer, whose press moves nothing on the page. */
  byPointer: boolean;
}

/**
 * Keeps the keyboard in a list when one of its rows is removed. The control
 * that had it goes with the row, which left the focus on nothing and the next
 * Tab at the top of the page. `nextStop` says where it goes.
 *
 * A Remove or Delete that asks first is followed through its question, and
 * until the server has answered: whatever the dialog gives the focus back to
 * is what is watched then. The first key or press after the question ends it.
 *
 * For the app as a whole, once, as useFocusKeptOverWork is, so a new list has
 * it with nothing added. A list that places the focus itself keeps its say:
 * this acts only while the focus is on nothing.
 */
export function useFocusAfterRemove(): void {
  useEffect(() => {
    let going: Going | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const isQuestion = (dialog: Element | null) => dialog !== null && going !== null && !going.behind.includes(dialog);
    const asking = () => [...document.querySelectorAll(DIALOG)].some(isQuestion);
    const stop = () => {
      going = null;
      clearTimeout(timer);
      observer.disconnect();
    };
    const check = () => {
      if (going === null || going.control.isConnected || !nowhere() || asking()) return;
      const { control, place, byPointer } = going;
      stop();
      nextStop(control, place)?.focus({ preventScroll: byPointer });
    };
    // Once what a press or an answer does is drawn, and a list has placed the focus itself.
    const checkSoon = () => {
      clearTimeout(timer);
      timer = setTimeout(check, 0);
    };
    const observer = new MutationObserver(checkSoon);

    const onClick = (event: MouseEvent) => {
      const button = event.target instanceof Element ? event.target.closest('button') : null;
      if (button === null || button !== document.activeElement || !REMOVE.test(nameOf(button))) return;
      // The question's own Delete.
      if (isQuestion(button.closest(DIALOG))) return;
      // A menu closes as its item is pressed, and the button that opened it stays with the row.
      const control = openerOfMenu(button) ?? button;
      going = { control, place: placeOf(control), behind: [...document.querySelectorAll(DIALOG)], byPointer: event.detail > 0 };
      observer.observe(document.body, { childList: true, subtree: true });
      checkSoon();
    };
    const onFocus = (event: FocusEvent) => {
      const control = event.target;
      if (going === null || !(control instanceof HTMLElement) || control === going.control || isQuestion(control.closest(DIALOG))) return;
      going = { ...going, control, place: placeOf(control) };
    };
    const onInput = () => { if (going !== null && !asking()) stop(); };

    document.addEventListener('click', onClick, true);
    document.addEventListener('focusin', onFocus);
    document.addEventListener('keydown', onInput, true);
    document.addEventListener('pointerdown', onInput, true);
    return () => {
      stop();
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('keydown', onInput, true);
      document.removeEventListener('pointerdown', onInput, true);
    };
  }, []);
}
