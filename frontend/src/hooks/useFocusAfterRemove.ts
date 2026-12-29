import { useEffect } from 'react';
import { openerOfMenu } from '@/hooks/useSmallMenu';
import { requestsOpen } from '@/services/requestsOpen';
import { canTake, counterpartName, focusable, follows, HEADING, nameOf, PANEL } from '@/utils/focusBeside';
import { isFocusOnNothing, isShown } from '@/utils/focusLost';

const REMOVE = /^(remove|delete|revoke)\b/i;
const ADD = /^\+?\s*(add|new|create|upload)\b/i;
/** Load more, which goes with the last of what it loads. */
const MORE = /^load more\b/i;
/** What a list that comes in parts is made of: rows with something to press, and the chat's messages. */
const MESSAGE = '[data-message-id]';
const PART = `${MESSAGE}, button`;
/** What says how the loading went is no part of the list. */
const NOTICE = '[data-notice], [role="alert"], [role="status"]';
const DIALOG = '[aria-modal="true"]';
/** What is typed in. */
const BOX = 'textarea, select, input:not([type="hidden"]):not([type="file"]):not([type="checkbox"]):not([type="radio"])';
/** What a press may take away. */
const PRESSED = 'button, a[href], input, [role="menuitem"], [role="option"], [role="tab"]';
/** How long the server is waited for: a Try again that fails is drawn again in its place. */
const WAIT_MS = 400;
/** What the control says it does: the first word of its name. */
const verbOf = (control: Element) => nameOf(control).split(/\s/, 1)[0].toLowerCase();
/** The tooltip without the row's own name, where it quotes that. */
const tooltip = (control: Element) => (control.getAttribute('title') ?? '').replace(/".*"/, '');
/** The same action on another row: rows of one kind are drawn by the same code, so their controls have the same classes, tooltip and verb. */
const sameAction = (one: Element, other: Element) =>
  one.tagName === other.tagName && one.className === other.className && tooltip(one) === tooltip(other) && verbOf(one) === verbOf(other);

/** Where a control stood, for once it has gone. */
interface Place {
  /** The elements it was in, from the nearest out. */
  within: Element[];
  /** The buttons and headings that came before it. */
  before: ReadonlySet<Element>;
  /** The Add in a table's header adds columns. */
  inHead: boolean;
  /** For a Load more, every button and message there was: any other is of what it loaded. */
  known: ReadonlySet<Element> | null;
  /** The boxes there were: any other came of the press. */
  boxes: ReadonlySet<Element>;
}

function placeOf(control: HTMLElement): Place {
  const within: Element[] = [];
  for (let at = control.parentElement; at !== null && at !== document.body; at = at.parentElement) within.push(at);
  return {
    within,
    before: new Set([...document.querySelectorAll(`${control.tagName}, button, ${HEADING}`)].filter((other) => follows(control, other))),
    inHead: control.closest('thead') !== null,
    known: MORE.test(nameOf(control)) ? new Set(document.querySelectorAll(PART)) : null,
    boxes: new Set(document.querySelectorAll(BOX)),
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

/** The tab that shows `panel`, where it is one of several. */
function tabOf(panel: Element | null): HTMLElement | null {
  const tab = panel?.getAttribute('role') === 'tabpanel' ? document.getElementById(panel.getAttribute('aria-labelledby') ?? '') : null;
  return tab !== null && canTake(tab) ? tab : null;
}

/**
 * Where the keyboard goes once the `control` that removed a row has gone,
 * looked for in the elements it was in, from the nearest out to the panel its
 * list is in:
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
function nextInList(control: HTMLElement, { within, before, inHead, known, boxes }: Place): HTMLElement | null {
  const loaded = firstLoaded({ within, before, inHead, known, boxes });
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
  return tabOf(panel);
}

/**
 * Where the keyboard goes once any other `control` has gone by its own press,
 * looked for in the same way:
 *
 * 1. the box that came of it, as an Edit brings one. Not after a tap, which
 *    would bring up a phone's keyboard;
 * 2. the control drawn again, or the one that undoes it (`counterpartName`);
 * 3. where a whole row went, as an answered invitation does, the same action
 *    on the next row or the one before;
 * 4. the heading over it, or the tab that shows the panel.
 */
function nextBeside(control: HTMLElement, { within, before, boxes }: Place, byPointer: boolean): HTMLElement | null {
  const from = within.findIndex((around) => around.isConnected);
  if (from < 0) return null;
  const panel = within[from].closest(PANEL);
  const edge = panel ?? within[from].closest(NOTICE);
  const names = [nameOf(control), counterpartName(nameOf(control))].map((name) => name?.toLowerCase());
  for (const around of within.slice(from)) {
    const box = byPointer ? undefined : [...around.querySelectorAll<HTMLElement>(BOX)].find((one) => !boxes.has(one) && canTake(one));
    if (box) return box;
    const same = [...around.querySelectorAll<HTMLElement>(control.tagName)].filter(canTake);
    const other = same.find((one) => !before.has(one) && names.includes(nameOf(one).toLowerCase())) ?? same.find((one) => nameOf(one).toLowerCase() === names[1]);
    if (other) return other;
    if (from > 0 && around === within[from]) {
      const row = within[from - 1];
      const rows = same.filter((one) => sameAction(one, control) && [...around.children].some((child) => child.className === row.className && child.contains(one)));
      const next = rows.find((one) => !before.has(one)) ?? rows.pop();
      if (next) return next;
    }
    const heading = [...around.querySelectorAll<HTMLElement>(HEADING)].filter((one) => before.has(one) && isShown(one)).pop();
    if (heading) return focusable(heading);
    if (around === edge) break;
  }
  return tabOf(panel);
}

/** The title of the window on top, or of the page. */
function titleOnTop(): HTMLElement | null {
  const dialog = [...document.querySelectorAll<HTMLElement>(DIALOG)].filter(isShown).pop();
  const title = [...(dialog ?? document).querySelectorAll<HTMLElement>(dialog ? HEADING : 'h1')].find(isShown) ?? dialog;
  return title ? focusable(title) : null;
}

/**
 * Where the keyboard goes once what was pressed has gone. Where the window or
 * the notice it was in went too, that is back to what had the keyboard before
 * it, or from where that was in turn.
 */
function nextStop({ control, place, byPointer, cameFrom }: Going): HTMLElement | null {
  const isListed = place.known !== null || REMOVE.test(nameOf(control));
  const near = isListed ? nextInList(control, place) : nextBeside(control, place, byPointer);
  if (near !== null) return near;
  if (cameFrom === null) return titleOnTop();
  return cameFrom.control.isConnected && canTake(cameFrom.control) ? cameFrom.control : nextStop(cameFrom);
}

/** A control that was pressed, and may go by that. */
interface Going {
  /** What had the keyboard last outside a question the press asks, and goes with it. */
  control: HTMLElement;
  /** What was pressed: `control`, or an item of the small menu it opened. */
  pressed: Element;
  place: Place;
  /** The dialogs that were open already: the control may be in one. */
  behind: Element[];
  /** Pressed with the pointer, whose press moves nothing on the page. */
  byPointer: boolean;
  /** The page it was on: another places the focus itself (useFocusOnArrival). */
  path: string;
  at: number;
  /** What had the keyboard before the window or the notice the control is in. */
  cameFrom: Going | null;
}

/**
 * Keeps the keyboard in place when a press takes away the control it was on:
 * the Remove of a row, a Try again that worked, an Edit that becomes a box, a
 * Discard that closes the window it is in. The focus was left on nothing, and
 * the next Tab started at the top of the page. `nextStop` says where it goes.
 *
 * Every press is followed, whatever the control is called, so a new one has
 * this with nothing added. It is followed through a question it asks, and
 * until the server has answered: whatever the dialog gives the focus back to
 * is what is watched then. The first key or press after that ends it. A key
 * held down is one press, however often it repeats.
 *
 * Load more goes to the first of what it brought. It stays while there is
 * more, and the keyboard would be past all that came.
 *
 * For the app as a whole, once, as useFocusKeptOverWork is. A part that places
 * the focus itself keeps its say: this acts only while the focus is on nothing.
 */
export function useFocusAfterRemove(): void {
  useEffect(() => {
    let going: Going | null = null;
    /** What had the keyboard before each window or notice it went into. */
    const cameFrom = new WeakMap<Element, Going>();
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
    const goingFrom = (control: HTMLElement, byPointer: boolean, pressed: Element = control): Going => ({
      control,
      pressed,
      place: placeOf(control),
      behind: [...document.querySelectorAll(DIALOG)],
      byPointer,
      path: window.location.pathname,
      at: Date.now(),
      cameFrom: cameFrom.get(control.closest(DIALOG) ?? control.closest(NOTICE) ?? control) ?? null,
    });
    const check = () => {
      if (going === null || keyIsDown) return;
      if (window.location.pathname !== going.path) {
        stop();
        return;
      }
      if (asking()) return;
      const { control, place, byPointer, at } = going;
      const isMore = place.known !== null;
      const isFree = isFocusOnNothing() || (isMore && document.activeElement === control);
      if (!isFree || (isMore && control.isConnected && control.matches(':disabled'))) return;
      const isThere = control.isConnected && isShown(control);
      if (!isThere && !isMore && requestsOpen() > 0 && Date.now() - at < WAIT_MS) {
        clearTimeout(timer);
        timer = setTimeout(check, 50);
        return;
      }
      const isOpener = isThere && going.pressed !== control && !going.pressed.isConnected && canTake(control);
      const next = isOpener ? control : isThere ? firstLoaded(place) : nextStop(going);
      if (isThere && next === null) return;
      stop();
      next?.focus({ preventScroll: byPointer });
    };
    // Once what a press or an answer does is drawn, and a part has placed the focus itself.
    const checkSoon = () => {
      clearTimeout(timer);
      timer = setTimeout(check, 0);
    };
    const observer = new MutationObserver(checkSoon);

    const follow = (pressed: Element, byPointer: boolean) => {
      // A menu closes as its item is pressed, and the button that opened it stays with the row.
      const control = openerOfMenu(pressed) ?? pressed;
      if (!(control instanceof HTMLElement) || control === document.body) return;
      // A key's click, or that of a held key, is the press already followed.
      if (going?.control === control && keyIsDown) return;
      going = goingFrom(control, byPointer, pressed);
      observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
      checkSoon();
    };
    const onClick = (event: MouseEvent) => {
      const pressed = event.target instanceof Element ? event.target.closest(PRESSED) : null;
      if (pressed !== null && pressed === document.activeElement) follow(pressed, event.detail > 0);
    };
    const onFocus = (event: FocusEvent) => {
      const control = event.target;
      if (!(control instanceof HTMLElement)) return;
      const dialog = control.closest(DIALOG);
      const notice = dialog === null ? control.closest(NOTICE) : null;
      const from = event.relatedTarget;
      if (notice !== null && from instanceof HTMLElement && !notice.contains(from)) cameFrom.set(notice, goingFrom(from, false));
      if (going === null) return;
      if (dialog !== null && isQuestion(dialog)) {
        if (!cameFrom.has(dialog)) cameFrom.set(dialog, going);
        return;
      }
      if (going.place.known === null && control !== going.control) going = goingFrom(control, going.byPointer);
    };
    const onInput = () => { if (going !== null && !asking()) stop(); };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat && keyIsDown) return;
      keyIsDown = false;
      onInput();
      // What a key does to the control it is pressed on: a box is saved, or put away.
      if (['Enter', 'Escape', ' '].includes(event.key) && document.activeElement !== null) follow(document.activeElement, false);
      keyIsDown = true;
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
