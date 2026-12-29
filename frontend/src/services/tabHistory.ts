// ============================================
// The pages of this tab's history, as the browser lists them
//
// The router knows only the moves it made itself. An address typed, a reload
// and the way back from the sign-in page are full loads, after which it knew
// nothing of the page before. The browser lists every page of the app beside
// this one, whoever led to it. One without the list says nothing here, and
// what the app's own moves left behind is used instead (AppRouter.tsx).
// ============================================

export interface TabPage {
  path: string;
  /** The path with its search and hash. */
  address: string;
  /** Whether going there keeps this page's JavaScript, and what it holds, running. */
  sameDocument: boolean;
}

const list = (): Navigation | undefined => ('navigation' in window ? window.navigation : undefined);

/** Where the page the browser is on stands in the list. */
export const placeInTab = (): number | undefined => list()?.currentEntry?.index;

/** The page `offset` entries from this one, below it for a negative one: none past the app's own. */
export function pageAt(offset: number): TabPage | undefined {
  const here = placeInTab();
  if (here === undefined) return undefined;
  const entry = list()?.entries()[here + offset];
  if (!entry?.url) return undefined;
  const { pathname, search, hash } = new URL(entry.url);
  return { path: pathname, address: `${pathname}${search}${hash}`, sameDocument: entry.sameDocument };
}

/** Whether this page was loaded by the browser's Back or Forward. */
export function cameByBackOrForward(): boolean {
  const [load] = performance.getEntriesByType?.('navigation') ?? [];
  return load !== undefined && 'type' in load && load.type === 'back_forward';
}

/** Whether that was Forward. */
export function cameByForward(): boolean {
  const from = list()?.activation?.from?.index;
  const here = placeInTab();
  return from !== undefined && here !== undefined && from < here;
}
