import { useEffect } from 'react';

const REMOVE = /^(remove|delete|revoke)\b/i;
const ADD = /^\+?\s*(add|new|create|upload)\b/i;
const DIALOG = '[aria-modal="true"]';

const nameOf = (control: Element) => (control.getAttribute('aria-label') ?? control.getAttribute('title') ?? control.textContent ?? '').trim();
const follows = (one: Element, other: Element) => (other.compareDocumentPosition(one) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
/** The tooltip without the row's own name, where it quotes that. */
const tooltip = (control: Element) => (control.getAttribute('title') ?? '').replace(/".*"/, '');
/** Rows of one kind are drawn by the same code, so their controls have the same classes and the same tooltip. */
const sameKind = (one: Element, other: Element) =>
  one.tagName === other.tagName && one.className === other.className && tooltip(one) === tooltip(other) && REMOVE.test(nameOf(one)) === REMOVE.test(nameOf(other));
/** On the page, and on: a list that was full had its Add off until the row went. */
const canHaveFocus = ({ control }: { control: HTMLElement }) => control.isConnected && !control.matches(':disabled');
const nowhere = () => document.activeElement === null || document.activeElement === document.body;

/** What a control of a row was among, for once it has gone. */
interface Among {
  /** The elements it was in, from the nearest out. */
  within: Element[];
  /** The same control of the other rows of its list, and where each stood. */
  rows: { control: HTMLElement; after: boolean }[];
  adds: { control: HTMLElement; after: boolean }[];
}

function among(control: HTMLElement): Among {
  const within: Element[] = [];
  for (let at = control.parentElement; at !== null && at !== document.body; at = at.parentElement) within.push(at);
  const placed = (other: HTMLElement) => ({ control: other, after: follows(other, control) });
  // The Add in a table's header adds columns.
  const inHead = control.closest('thead') !== null;
  return {
    within,
    rows: [...document.querySelectorAll<HTMLElement>(control.tagName)].filter((other) => other !== control && sameKind(other, control)).map(placed),
    adds: [...document.querySelectorAll('button')]
      .filter((other) => other !== control && ADD.test(nameOf(other)) && (inHead || other.closest('thead') === null))
      .map(placed),
  };
}

/**
 * The next row's control of the same kind, or else the list's Add. An Add
 * that comes before the next such control is this list's own, and what is
 * after it another list's.
 */
function nearby({ within, rows, adds }: Among): HTMLElement | undefined {
  const left = rows.filter(canHaveFocus);
  for (const around of within) {
    if (!around.isConnected) continue;
    /** An Add inside another row, such as one that adds a part to it. */
    const ofARow = (add: Element) => [...around.children].some((child) => child.contains(add) && left.some(({ control }) => child.contains(control)));
    const own = adds.filter((add) => canHaveFocus(add) && around.contains(add.control) && !ofARow(add.control));
    const next = [...left.filter(({ control }) => around.contains(control)), ...own]
      .filter(({ after }) => after)
      .sort((a, b) => (follows(a.control, b.control) ? 1 : -1))[0];
    const place = next ?? own[own.length - 1];
    if (place) return place.control;
  }
  return left[left.length - 1]?.control;
}

/** The button that opened the menu an item is in, which stays as the menu closes; the item itself anywhere else. */
function staying(item: HTMLElement): HTMLElement {
  for (let at = item.parentElement; at !== null; at = at.parentElement) {
    const opener = at.id === '' ? null : document.querySelector<HTMLElement>(`button[aria-controls="${CSS.escape(at.id)}"]`);
    if (opener) return opener;
  }
  return item;
}

/** A row that was asked to go, and may not have gone yet. */
interface Going {
  /** What had the keyboard last outside the question, and goes with the row. */
  control: HTMLElement;
  among: Among;
  /** The dialogs that were open already: the list may be in one. */
  behind: Element[];
  /** Asked for with the pointer, whose press moves nothing on the page. */
  byPointer: boolean;
}

/**
 * Keeps the keyboard in a list when one of its rows is removed. The control
 * that had it goes with the row, which left the focus on nothing and the next
 * Tab at the top of the page. It goes to the same control of the next row, or
 * else to the button that adds to the list.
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
      const { among: place, byPointer } = going;
      stop();
      nearby(place)?.focus({ preventScroll: byPointer });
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
      const control = staying(button);
      going = { control, among: among(control), behind: [...document.querySelectorAll(DIALOG)], byPointer: event.detail > 0 };
      observer.observe(document.body, { childList: true, subtree: true });
      checkSoon();
    };
    const onFocus = (event: FocusEvent) => {
      const control = event.target;
      if (going === null || !(control instanceof HTMLElement) || control === going.control || isQuestion(control.closest(DIALOG))) return;
      going = { ...going, control, among: among(control) };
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
