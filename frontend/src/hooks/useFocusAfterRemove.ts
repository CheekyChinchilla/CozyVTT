import { useEffect } from 'react';
import { openerOfMenu } from '@/hooks/useSmallMenu';
import { canTake, focusable, follows, HEADING, nameOf, PANEL } from '@/utils/focusBeside';
import { isFocusOnNothing, isShown } from '@/utils/focusLost';

const REMOVE = /^(remove|delete|revoke)\b/i;
const ADD = /^\+?\s*(add|new|create|upload)\b/i;
/** Load more, which goes with the last of what it loads. */
const MORE = /^load more\b/i;
/** What a list that comes in parts is made of: rows with something to press, and the chat's messages. */
const MESSAGE = '[data-message-id]';
const PART = `${MESSAGE}, button`;
/** What says how the loading went is no part of the list. */
const NOTICE = '[role="alert"], [role="status"], [aria-modal="true"]';
const DIALOG = '[aria-modal="true"]';
/** What the control says it does: the first word of its name. */
const verbOf = (control: Element) => nameOf(control).split(/\s/, 1)[0].toLowerCase();
/** The tooltip without the row's own name, where it quotes that. */
const tooltip = (control: Element) => (control.getAttribute('title') ?? '').replace(/".*"/, '');
/** The same action on another row: rows of one kind are drawn by the same code, so their controls have the same classes, tooltip and verb. */
const sameAction = (one: Element, other: Element) =>
  one.tagName === other.tagName && one.className === other.className && tooltip(one) === tooltip(other) && verbOf(one) === verbOf(other);

/** Where a control of a row stood, for once it has gone. */
interface Place {
  /** The elements it was in, from the nearest out. */
  within: Element[];
  /** The buttons and headings that came before it. */
  before: ReadonlySet<Element>;
  /** The Add in a table's header adds columns. */
  inHead: boolean;
  /** For a Load more, every button and message there was: any other is of what it loaded. */
  known: ReadonlySet<Element> | null;
}

function placeOf(control: HTMLElement): Place {
  const within: Element[] = [];
  for (let at = control.parentElement; at !== null && at !== document.body; at = at.parentElement) within.push(at);
  return {
    within,
    before: new Set([...document.querySelectorAll(`${control.tagName}, button, ${HEADING}`)].filter((other) => follows(control, other))),
    inHead: control.closest('thead') !== null,
    known: MORE.test(nameOf(control)) ? new Set(document.querySelectorAll(PART)) : null,
  };
}

/**
 * The first of what a Load more brought, looked for from the button out to the
 * panel its list is in. The chat's comes above what was there, and a message
 * under that was sent meanwhile.
 */
function firstLoaded({ within, known }: Place): HTMLElement | null {
  if (known === null) return null;
  const from = within.findIndex((around) => around.isConnected);
  const panel = within[from]?.closest(PANEL);
  const lastKnown = [...known].filter((one) => one.isConnected && one.matches(MESSAGE)).pop();
  const isNew = (part: HTMLElement) => {
    if (known.has(part) || part.closest(NOTICE) !== null) return false;
    if (part.matches(MESSAGE)) return lastKnown !== undefined && follows(lastKnown, part) && isShown(part);
    return part.closest(MESSAGE) === null && canTake(part);
  };
  for (const around of from < 0 ? [] : within.slice(from)) {
    const first = [...around.querySelectorAll<HTMLElement>(PART)].find(isNew);
    if (first) return first.matches('button') ? first : focusable(first);
    if (around === panel) break;
  }
  return null;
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
 *
 * From a Load more it is the first of what came (`firstLoaded`), or else that
 * heading or tab.
 */
function nextStop(control: HTMLElement, { within, before, inHead, known }: Place): HTMLElement | null {
  const loaded = firstLoaded({ within, before, inHead, known });
  if (loaded) return loaded;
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
    if (place && known === null) return place;

    const heading = [...around.querySelectorAll<HTMLElement>(HEADING)].filter((one) => before.has(one) && !inARow(one, around) && isShown(one)).pop();
    if (heading) return focusable(heading);
    if (around === panel) break;
  }
  const tab = panel?.getAttribute('role') === 'tabpanel' ? document.getElementById(panel.getAttribute('aria-labelledby') ?? '') : null;
  return tab !== null && canTake(tab) ? tab : null;
}

/** A row that was asked to go, or a Load more that was pressed, and may not have gone yet. */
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
 * Load more is followed in the same way, to the first of what it brought. It
 * stays while there is more, and the keyboard would be past all that came.
 *
 * For the app as a whole, once, as useFocusKeptOverWork is, so a new list has
 * it with nothing added. A list that places the focus itself keeps its say:
 * this acts only while the focus is on nothing.
 */
export function useFocusAfterRemove(): void {
  useEffect(() => {
    let going: Going | null = null;
    /** A key down, which a held Enter would press again on whatever has the focus next. */
    let keyIsDown = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const isQuestion = (dialog: Element | null) => dialog !== null && going !== null && !going.behind.includes(dialog);
    const asking = () => [...document.querySelectorAll(DIALOG)].some(isQuestion);
    const stop = () => {
      going = null;
      clearTimeout(timer);
      observer.disconnect();
    };
    const check = () => {
      if (going === null || keyIsDown || asking()) return;
      const { control, place, byPointer } = going;
      const isMore = place.known !== null;
      const isFree = isFocusOnNothing() || (isMore && document.activeElement === control);
      if (!isFree || (isMore && control.isConnected && control.matches(':disabled'))) return;
      const next = control.isConnected ? firstLoaded(place) : nextStop(control, place);
      if (control.isConnected && next === null) return;
      stop();
      next?.focus({ preventScroll: byPointer });
    };
    // Once what a press or an answer does is drawn, and a list has placed the focus itself.
    const checkSoon = () => {
      clearTimeout(timer);
      timer = setTimeout(check, 0);
    };
    const observer = new MutationObserver(checkSoon);

    const onClick = (event: MouseEvent) => {
      const button = event.target instanceof Element ? event.target.closest('button') : null;
      if (button === null || button !== document.activeElement || !(REMOVE.test(nameOf(button)) || MORE.test(nameOf(button)))) return;
      // The question's own Delete.
      if (isQuestion(button.closest(DIALOG))) return;
      // A menu closes as its item is pressed, and the button that opened it stays with the row.
      const control = openerOfMenu(button) ?? button;
      going = { control, place: placeOf(control), behind: [...document.querySelectorAll(DIALOG)], byPointer: event.detail > 0 };
      observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
      checkSoon();
    };
    const onFocus = (event: FocusEvent) => {
      const control = event.target;
      if (going === null || going.place.known !== null || !(control instanceof HTMLElement) || control === going.control || isQuestion(control.closest(DIALOG))) return;
      going = { ...going, control, place: placeOf(control) };
    };
    const onInput = () => { if (going !== null && !asking()) stop(); };
    const onKeyDown = () => {
      keyIsDown = true;
      onInput();
    };
    const onPointerDown = () => {
      keyIsDown = false;
      onInput();
    };
    const onKeyUp = () => {
      keyIsDown = false;
      if (going !== null) checkSoon();
    };

    document.addEventListener('click', onClick, true);
    document.addEventListener('focusin', onFocus);
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('keyup', onKeyUp, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      stop();
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('keyup', onKeyUp, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, []);
}
