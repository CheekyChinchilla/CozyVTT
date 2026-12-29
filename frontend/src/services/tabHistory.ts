// ============================================
// The pages of this tab's history
//
// The browser lists every page of the app beside this one, whoever led to it:
// an address typed, a reload and the way back from the sign-in page are full
// loads, after which the router knows nothing of the page before. A browser
// without the list (its Navigation API) has the moves the app itself made
// since the page was loaded, noted here as they are made. Each entry is given
// its place there: the router's own number leaves out those the open sheets
// add (components/campaign/compact/sheetHistory.ts).
// ============================================

export interface TabPage {
  path: string;
  /** Whether going there keeps this page's JavaScript, and what it holds, running. */
  sameDocument: boolean;
}

const list = (): Navigation | undefined => ('navigation' in window ? window.navigation : undefined);

/** Whether the browser lists the tab's pages, those before the last full load among them. */
export const listsPages = (): boolean => list() !== undefined;

const PLACE = 'cozyvttPlace';

/** The paths of the pages known of since the last full load, by their places. */
let noted: string[] = [];
/** The place of the entry the browser is on. */
let at = 0;

function markedPlace(): number | undefined {
  const state: unknown = window.history.state;
  return typeof state === 'object' && state !== null && PLACE in state && typeof state[PLACE] === 'number' ? state[PLACE] : undefined;
}
const onTravel = (): void => { at = markedPlace() ?? at; };

/** The page was just loaded: nothing is known of any other yet. */
export function startNoting(): void {
  if (listsPages()) return;
  noted = [];
  at = markedPlace() ?? 0;
  window.addEventListener('popstate', onTravel, true);
  notePage();
}

/** The browser is on an entry the app has just made, `pushed` on top of the one before, which leaves nothing after it. */
export function notePage(pushed = false): void {
  if (listsPages()) return;
  if (pushed) at += 1;
  const state: unknown = window.history.state;
  window.history.replaceState({ ...(typeof state === 'object' ? state : null), [PLACE]: at }, '');
  noted[at] = window.location.pathname;
  if (pushed) noted.length = at + 1;
}

/** Where the page the browser is on stands in the list. */
export const placeInTab = (): number | undefined => (listsPages() ? list()?.currentEntry?.index : at);

/** The page `offset` entries from this one, below it for a negative one: none past the app's own. */
export function pageAt(offset: number): TabPage | undefined {
  const here = placeInTab();
  if (here === undefined) return undefined;
  const pages = list();
  if (!pages) {
    const path = noted[here + offset];
    return path === undefined ? undefined : { path, sameDocument: true };
  }
  const entry = pages.entries()[here + offset];
  return entry?.url ? { path: new URL(entry.url).pathname, sameDocument: entry.sameDocument } : undefined;
}

/** How far it is that way to what the tab holds beyond the pages known of, where it may hold anything. */
export function beyond(step: 1 | -1): number | undefined {
  const pages = list();
  const here = placeInTab();
  if (pages && here !== undefined) {
    const { length } = pages.entries();
    if (window.history.length <= length) return undefined;
    return step === 1 ? length - here : -1 - here;
  }
  if (window.history.length <= 1) return undefined;
  let delta: number = step;
  while (pageAt(delta)) delta += step;
  return delta;
}

/** Whether this page was loaded by the browser's Back or Forward. */
export function cameByBackOrForward(): boolean {
  const [load] = performance.getEntriesByType?.('navigation') ?? [];
  return load !== undefined && 'type' in load && load.type === 'back_forward';
}

/** The page the browser came from as it loaded this one, and which way that was, where it was one of the app's. */
export function cameFrom(): { path: string; step: 1 | -1 } | undefined {
  const from = list()?.activation?.from;
  const here = placeInTab();
  if (!from?.url || here === undefined || from.index < 0) return undefined;
  return { path: new URL(from.url).pathname, step: from.index < here ? 1 : -1 };
}
