// ============================================
// Back and Forward never show the same page twice
//
// One rule, wherever the browser's Back or Forward lands: an entry whose page
// is gone (services/gonePage.ts), or that shows the page just left, is passed
// over, on in the same direction. An entry may show another page than its
// own: the first page sends a person who is signed in to the dashboard. So a
// redirect of the app's own, on a page Back or Forward has just come to, is
// asked the same (landByRedirect), and where it leads to the page just left, the
// press goes on in its place.
//
// With no other page of the app's that way, it goes on to what the tab holds
// beyond them, another site's page as a rule. With nothing there either the
// page stays, and the person is told. A page that is gone cannot stay:
// Forward goes back to the page it was left for, and Back puts the dashboard
// in its place.
//
// So no way out of a page has to tidy the history behind it, and what is
// there twice does no harm. A press may cross full page loads, so what it is
// about goes with the tab. A browser that does not list the tab's pages
// (services/tabHistory.ts) says nothing of the page a loaded one was come to
// from, so there a Back that loads the page just left shows it.
// ============================================

import { isPageGone, pageOf } from '@/services/gonePage';
import { beginLoadingAway, isMovePending, rememberMove } from '@/services/movedByApp';
import { beyond, cameByBackOrForward, cameFrom, listsPages, pageAt, placeInTab, startNoting, type TabPage } from '@/services/tabHistory';
import { optionalSessionStorage } from '@/utils/optionalStorage';

type Step = 1 | -1;

/** A press of Back or Forward: the page it left, and the way it goes. */
export interface Press {
  left: string;
  step: Step;
  /** Nothing further was found, so it stays where it lands next. */
  settled?: boolean;
}

/** What becomes of the entry it lands on: it is shown, passed over, or takes the dashboard in its place. */
export type Landing = 'shown' | 'passed' | 'replaced';

const KEY = 'cozyvtt.passingOver';
/** Longer than the browser takes to go to another entry, or to begin to load it. */
const GOES_MS = 2000;

/** Longer than a page takes to be loaded. */
const KEPT_MS = 10_000;

/** The press that led to the page on the screen, while a redirect of that page would still be part of it. */
let arrival: (Press & { touched?: boolean }) | null = null;
/** On the way over an entry to another. */
let going: { press: Press; to: number | undefined; timer: ReturnType<typeof setTimeout> } | null = null;

const isSamePage = (path: string, page: string): boolean => pageOf(path) === page;

/** What is told of a press that found nothing further. */
let tell: ((step: Step) => void) | null = null;
let untold: Step | null = null;
export function onHistoryEnd(listener: (step: Step) => void): () => void {
  tell = listener;
  if (untold !== null) listener(untold);
  untold = null;
  return () => { tell = null; };
}
function sayEnd(step: Step): void {
  if (tell) tell(step);
  else untold = step;
}
let saying: ReturnType<typeof setTimeout> | undefined;

/** The press has found no other page it knows of: on to whatever is beyond, and told where nothing is. */
function end(press: Press): void {
  arrival = null;
  const delta = beyond(press.step);
  if (delta === undefined) {
    sayEnd(press.step);
    return;
  }
  // The page beyond may be another of the app's, which this browser has not told of.
  if (!listsPages()) keep(press);
  window.history.go(delta);
  saying = setTimeout(sayEnd, GOES_MS, press.step);
}
/** The page is being left. One the browser keeps goes on where it stopped, once it is shown again. */
export const isLeft = (): void => clearTimeout(saying);

type Found = TabPage & { delta: number };
/** The nearest page that way that can be shown, other than `except`. */
function nearest(step: Step, except?: string): Found | undefined {
  let delta: number = step;
  let page = pageAt(delta);
  while (page && (isPageGone(page.path) || (except !== undefined && isSamePage(page.path, except)))) {
    delta += step;
    page = pageAt(delta);
  }
  return page && { ...page, delta };
}

function stopGoing(): void {
  if (going) clearTimeout(going.timer);
  going = null;
}

/** Goes on to `page`, with what the person was told where that loads it. */
function goTo(page: Found, press: Press): void {
  stopGoing();
  const here = placeInTab();
  going = { press, to: here === undefined ? undefined : here + page.delta, timer: setTimeout(stopGoing, GOES_MS) };
  if (!page.sameDocument) {
    if (!isMovePending()) rememberMove();
    keep(press);
    beginLoadingAway();
  }
  window.history.go(page.delta);
}

/** Back or Forward has landed on the entry the browser is on. */
export function land(press: Press): Landing {
  if (going) return 'passed';
  arrival = press;
  const gone = isPageGone();
  if (press.settled || (!gone && !isSamePage(window.location.pathname, press.left))) {
    if (press.settled) end(press);
    return 'shown';
  }
  return goOn(press, gone);
}

/** Past a page that is `gone`, or that is the one just left. */
function goOn(press: Press, gone: boolean): Landing {
  const next = nearest(press.step, press.left);
  if (next) {
    goTo(next, press);
    return 'passed';
  }
  if (!gone) {
    end(press);
    return 'shown';
  }
  const same = nearest(press.step) ?? (press.step === 1 ? nearest(-1) : undefined);
  if (!same) return 'replaced';
  goTo(same, { ...press, settled: true });
  return 'passed';
}

/** The browser went to another entry of this page load, from the page `left` at `from`. */
export function landByMove(left: string, from: number | undefined): Landing {
  isLeft();
  const place = placeInTab();
  const press = going?.to === place ? going?.press : undefined;
  stopGoing();
  return land(press ?? { left: pageOf(left), step: from !== undefined && place !== undefined && place > from ? 1 : -1 });
}

/** With the time, since a page of another site may have come instead. */
function keep(press: Press): void {
  optionalSessionStorage.setItem(KEY, JSON.stringify({ ...press, at: Date.now() }));
}

function isPress(value: unknown): value is Press & { at: number } {
  return typeof value === 'object' && value !== null
    && 'at' in value && typeof value.at === 'number'
    && 'left' in value && typeof value.left === 'string'
    && 'step' in value && (value.step === 1 || value.step === -1)
    && (!('settled' in value) || typeof value.settled === 'boolean');
}

function keptPress(): Press | null {
  try {
    const kept: unknown = JSON.parse(optionalSessionStorage.getItem(KEY) ?? 'null');
    if (!isPress(kept) || Date.now() - kept.at > KEPT_MS) return null;
    return { left: kept.left, step: kept.step, settled: kept.settled };
  } catch {
    return null;
  }
}

/** The press that loaded this page, or showed one the browser had kept. Null where another way led here. */
export function pressThatLoaded(kept = false): Press | null {
  if (!kept && !cameByBackOrForward()) return null;
  const press = keptPress();
  if (press) return press;
  const from = cameFrom();
  // From another site's page, or in a browser that does not say: Back, more often than not.
  return from ? { left: pageOf(from.path), step: from.step } : { left: '', step: -1 };
}

/** The page is being loaded, by `press` where it is not null. */
export function startPage(press: Press | null): void {
  stopGoing();
  arrival = press;
  startNoting();
}

/** The press that loaded the page has been taken up. */
export const forgetKeptPress = (): void => optionalSessionStorage.removeItem(KEY);

/** Whether the entry the browser is on is one to pass over. */
export const isPassedOver = (press: Press): boolean => isPageGone() || press.settled === true || isSamePage(window.location.pathname, press.left);

/**
 * What becomes of a redirect to `path`: the press that led here goes on in
 * its place where it leads to the page just left, or to one that is gone.
 */
export function landByRedirect(path: string): Landing {
  if (going) return 'passed';
  const press = arrival;
  // Once the person has done something on the page, a redirect is what they asked for.
  if (!press || (press.touched && !isPageGone())) return 'shown';
  const gone = isPageGone(path);
  return gone || isSamePage(path, press.left) ? goOn(press, gone) : 'shown';
}

/** The person has pressed something on the page. */
export function touchPage(): void {
  if (arrival) arrival.touched = true;
}

/** The page is left another way, or has been in use: what it does next is not part of the press that led to it. */
export function endPress(): void {
  stopGoing();
  isLeft();
  arrival = null;
}
