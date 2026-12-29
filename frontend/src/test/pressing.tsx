/**
 * Presses everything on a page of the whole app, as a person at the keyboard
 * does, and says of each press what it left.
 *
 * What can be pressed is read off the screen, so a control nobody thought of
 * is pressed too: each box is filled in, each button is pressed once, those of
 * a window before what closes it, and a window that closed with something of it
 * unpressed is opened again.
 */
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { MotionGlobalConfig } from 'framer-motion';
import { vi } from 'vitest';
import App from '@/App';
import AppRouter from '@/AppRouter';
import { queryClient } from '@/lib/queryClient';
import { useGameStore } from '@/stores/gameStore';
import { nameOf } from '@/test/sharedNames';
import { server } from '@/test/wholeAppServer';
import { isShown } from '@/utils/focusLost';

const FIELD = 'input:not([type="hidden"]):not([type="file"]):not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]), textarea';
const PRESSED = 'button, a[href], [role="menuitem"], [role="tab"], [role="switch"], input[type="checkbox"], input[type="radio"]';
/** What puts a window or a list in it away: pressed once nothing else of it is left. */
const CLOSES = /^(?:button )?(?:close|cancel|done|back\b|stay|keep|discard|not now|leave|hide\b)/i;
/** What says of itself that something goes. */
const TAKES_AWAY = /^button (?:remove|delete|clear|reset|discard)\b/i;
/** Off the page, which ends the walk of it. */
const LEAVES = /log ?out|sign out|^skip to/i;

/** Put after the words a box already has. A name with it is the name without it: a box that saves itself renames its row. */
const MORE = ' too';

export const moment = (ms = 0) => act(async () => { await new Promise((resolve) => { setTimeout(resolve, ms); }); });

export interface Pressed {
  name: string;
  /** Whether the control is still there. */
  isThere: boolean;
  /** Whether the keyboard was left on nothing. */
  isLost: boolean;
  /** The boxes that went with words in them that were neither sent nor kept. */
  wordsGone: string[];
  /** What it was answered with, where nothing brought that into sight. */
  unseen: string[];
}

/** Draws the whole app at `path`, on a computer. */
export async function openApp(path: string): Promise<void> {
  MotionGlobalConfig.skipAnimations = true;
  window.history.pushState({}, '', '/before');
  window.history.pushState({}, '', path);
  render(<AppRouter><App /></AppRouter>);
  for (let tries = 0; tries < 100 && !document.querySelector('h1'); tries += 1) await moment(5);
  await moment(30);
}

export async function closeApp(): Promise<void> {
  cleanup();
  queryClient.clear();
  useGameStore.getState().clearGameState();
  await moment(20);
}

export const topWindow = (): HTMLElement | null => [...document.querySelectorAll<HTMLElement>('[aria-modal="true"]')].filter(isShown).pop() ?? null;

/** What can be pressed or typed in now: in the window on top, where one is open. */
export function reachable(): { element: HTMLElement; name: string }[] {
  const dialog = topWindow();
  const within = dialog ? `${dialog.getAttribute('aria-label') ?? document.getElementById(dialog.getAttribute('aria-labelledby') ?? '')?.textContent ?? ''}: ` : '';
  // As isShown says, asked once of each element that several controls are in.
  const drawn = new Map<Element, boolean>();
  const isDrawn = (element: Element): boolean => {
    let answer = drawn.get(element);
    if (answer === undefined) {
      const style = getComputedStyle(element);
      answer = style.display !== 'none' && style.visibility !== 'hidden' && !element.hasAttribute('inert') && (element.parentElement === null || isDrawn(element.parentElement));
      drawn.set(element, answer);
    }
    return answer;
  };
  return [...(dialog ?? document).querySelectorAll<HTMLElement>(`${PRESSED}, ${FIELD}`)]
    .filter((element) => !element.matches(':disabled, [aria-disabled="true"], [target="_blank"]') && isDrawn(element))
    .map((element) => ({ element, name: `${within}${element.tagName.toLowerCase()} ${nameOf(element)}`.split(MORE).join('') }));
}

/** A box to write in: not one to search with, nor for a number or a colour, which takes no words. */
const hasWords = (element: HTMLElement): element is HTMLInputElement | HTMLTextAreaElement =>
  element instanceof HTMLTextAreaElement || (element instanceof HTMLInputElement && element.type === 'text' && !/^(?:numeric|decimal)$/.test(element.inputMode) && !/search|filter|find|colou?r|hex code/i.test(nameOf(element)));

function type(element: HTMLElement): void {
  if (!(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)) return;
  const value = element.type === 'number' ? '3' : element.type === 'password' ? 'MyPassword123!' : element.type === 'email' ? 'new@example.test'
    : element.type === 'date' ? '2027-01-01' : element.value ? `${element.value}${MORE}` : 'Lantern';
  fireEvent.change(element, { target: { value } });
}

/**
 * Presses `element` with Enter. Held down, the key presses again whatever
 * button has the focus, as a browser has it do, until it is let go.
 */
export async function pressWithKey(element: HTMLElement, repeats = 0): Promise<void> {
  act(() => element.focus());
  fireEvent.keyDown(element, { key: 'Enter' });
  if (/^(?:try again|retry)/i.test(nameOf(element))) server.mends();
  await act(async () => { fireEvent.click(element); });
  for (let count = 0; count < repeats; count += 1) {
    await moment(15);
    const focused = document.activeElement ?? document.body;
    fireEvent.keyDown(focused, { key: 'Enter', repeat: true });
    if (focused instanceof HTMLButtonElement && !focused.disabled) await act(async () => { fireEvent.click(focused); });
  }
  fireEvent.keyUp(document.activeElement ?? document.body, { key: 'Enter' });
}

/** One of so many equal shares of the page's own controls, and where a window it opens has many, one of so many of those. */
export type Share = readonly [which: number, of: number, part?: number, parts?: number];

export interface Walk {
  /** Read after each press. */
  look?: () => void;
  /** What to press, with all that each opens. */
  share?: Share;
  most?: number;
}

/** Rows of a list have the same controls: this many of a kind are pressed. */
const OF_A_KIND = 3;

/** Presses everything from the page that is open, and says what each press left. */
export async function pressEverything(path: string, { look, share: [which, of, part = 0, parts = 1] = [0, 1], most = 400 }: Walk = {}): Promise<Pressed[]> {
  const done = new Set<string>();
  /** The boxes with words of the walk's in them, and how much had been sent when they were typed. */
  const typedIn = new Map<HTMLElement, { name: string; value: string; sent: number }>();
  /** What each control was first seen after, and how often a window has been opened again for it. */
  const cameAfter = new Map<string, string>();
  const again = new Map<string, number>();
  const kinds = new Map<string, number>();
  const pressed: Pressed[] = [];
  let last = '';
  /** What the last boxes to write in came after, as `sortOf` has it: the same of another row is the same sort. */
  let opener = '';
  let lastSort = '';
  const pressedNames = new Set<string>();
  const sortOf = (name: string, element: Element) => `${name.replace(/^((?:.*?: )?\w+ \S+).*$/, '$1')} ${element.className}`;
  let escapes = 0;
  const words = (name: string) => name.replace(/^.*?: /, '');
  let inWindow = 0;
  const note = () => {
    for (const { element, name } of reachable()) {
      if (cameAfter.has(name)) continue;
      cameAfter.set(name, last);
      if (parts === 1 || topWindow() === null || last.includes(': ') || element.matches(FIELD) || CLOSES.test(words(name))) continue;
      if (inWindow++ % parts !== part) done.add(name);
    }
  };
  const next = () => {
    const open = reachable().filter(({ name }) => !done.has(name) && !LEAVES.test(name.replace(/^.*?(?:button|a) /, '')));
    // The rest of a list first: words typed in its search box leave none to load.
    const more = open.find(({ name }) => /^button load more\b/i.test(words(name))) ?? open.find(({ element }) => element.matches(FIELD));
    if (more) return more;
    // Then what could close a box with words in it, before its own Save: the same button of another row, a tab, what folds.
    // The other row's is pressed once, whichever share of the page it is in.
    const twin = typedIn.size === 0 || opener === '' ? undefined : reachable().find(({ element, name }) => !pressedNames.has(name) && sortOf(name, element) === opener);
    opener = '';
    const closing = twin ?? (typedIn.size === 0 ? undefined : open.find(({ element }) => element.matches('[role="tab"], [aria-expanded]')));
    return closing ?? open.find(({ name }) => !CLOSES.test(words(name))) ?? open[0];
  };
  const forget = (): string[] => {
    [...typedIn.keys()].filter((box) => !box.isConnected).forEach((box) => typedIn.delete(box));
    return [];
  };
  const wordsGone = async (after: HTMLElement): Promise<string[]> => {
    const gone = [...typedIn].filter(([box]) => !box.isConnected);
    gone.forEach(([box]) => typedIn.delete(box));
    const isKept = (value: string) => [...document.querySelectorAll('input, textarea')].some((box) => (box as HTMLInputElement).value === value);
    const missing = gone.map(([, typed]) => typed).filter(({ value, sent }) => !server.sent.slice(sent).some((body) => body.includes(JSON.stringify(value).slice(1, -1))) && !isKept(value));
    if (missing.length === 0 || !after.isConnected) return missing.map(({ name }) => name);
    // Folded away, or under another tab, with its words kept: a press brings them back.
    await pressWithKey(after);
    await moment(10);
    // Under a heading that is folded when it is drawn anew.
    for (const folded of (topWindow() ?? document).querySelectorAll<HTMLElement>('button[aria-expanded="false"]:not([aria-haspopup])')) {
      if (missing.every(({ value }) => isKept(value))) break;
      await pressWithKey(folded);
    }
    return missing.filter(({ value }) => !isKept(value)).map(({ name }) => name);
  };
  note();
  reachable().forEach(({ element, name }, index) => { if (index % of !== which && !element.matches(FIELD)) done.add(name); });
  for (let count = 0; count < most; count += 1) {
    const way = next();
    if (!way) {
      if (topWindow()) {
        fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
        fireEvent.keyUp(document.body, { key: 'Escape' });
        await moment(10);
        escapes += 1;
        if (escapes > 4) throw new Error(`No way out of ${topWindow()?.textContent?.slice(0, 200)}`);
        continue;
      }
      // A window closed with something of it unpressed is opened again.
      const left = [...cameAfter].find(([name, after]) => !done.has(name) && after !== '' && done.has(after) && (again.get(after) ?? 0) < 3);
      if (!left) return pressed;
      again.set(left[1], (again.get(left[1]) ?? 0) + 1);
      if (reachable().some(({ name }) => name === left[1])) done.delete(left[1]);
      continue;
    }
    const { element, name } = way;
    escapes = 0;
    done.add(name);
    if (element.matches(FIELD)) {
      act(() => element.focus());
      act(() => type(element));
      if (hasWords(element)) {
        typedIn.set(element, { name, value: element.value, sent: server.sent.length });
        opener = lastSort;
      }
      note();
      continue;
    }
    const kind = `${name.replace(/^(.*?: \w+ \S+).*$/, '$1')} ${element.className}`;
    const beside = element.closest('[role="tablist"]') ?? (element.hasAttribute('aria-pressed') ? element.parentElement : null);
    const showing = beside?.querySelector<HTMLElement>('[aria-selected="true"], [aria-pressed="true"]') ?? element;
    kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
    if ((kinds.get(kind) ?? 0) > OF_A_KIND && !again.has(name) && !CLOSES.test(words(name))) continue;
    const saidBefore = new Map(saidIn(document).map(({ message, words }) => [message, words]));
    last = name;
    pressedNames.add(name);
    lastSort = sortOf(name, element);
    await pressWithKey(element);
    await moment(10);
    if (window.location.pathname !== path) {
      await closeApp();
      typedIn.clear();
      server.restart();
      await openApp(path);
      continue;
    }
    // A control that is off while it works has the focus again once it is on.
    const settle = async () => { for (let tries = 0; tries < 20 && document.activeElement === document.body; tries += 1) await moment(20); };
    await settle();
    look?.();
    // Of several said at once, one is brought into sight.
    const unseen = () => {
      const said = saidIn(topWindow() ?? document).filter(({ message, words }) => saidBefore.get(message) !== words && isShown(message));
      return said.some(({ message }) => looked.has(message)) ? [] : said.map(({ words }) => words);
    };
    for (let tries = 0; tries < 15 && unseen().length > 0; tries += 1) await moment(20);
    // A search typed just before may be answered meanwhile, and take the row away.
    await settle();
    pressed.push({ name, unseen: unseen(), isThere: element.isConnected, isLost: document.activeElement === document.body, wordsGone: CLOSES.test(words(name)) || TAKES_AWAY.test(words(name)) ? forget() : await wordsGone(showing) });
    note();
  }
  throw new Error(`More than ${most} to press on ${path}`);
}

/** The messages whose place on the screen was asked for, to bring them into sight. */
const looked = new WeakSet<Element>();
const saidIn = (root: ParentNode) => [...root.querySelectorAll('[role="alert"]')].map((message) => ({ message, words: (message.textContent ?? '').trim() })).filter(({ words }) => words !== '');

/** What jsdom has not got and the app's pages ask for. */
export function standIns(): void {
  // A message is off the screen until something looks for it. jsdom lays nothing out.
  const place = Element.prototype.getBoundingClientRect;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (!this.matches('[role="alert"]')) return place.call(this);
    looked.add(this);
    return new DOMRect(0, -1500, 300, 40);
  });
  document.elementFromPoint = () => null;
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockReturnValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockReturnValue(undefined);
}
