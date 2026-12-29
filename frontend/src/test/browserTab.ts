/**
 * A tab of a browser, with what jsdom has not got: full page loads and the
 * list of the tab's pages.
 *
 * jsdom keeps one document for good, so an address typed, a reload and Back
 * to a page loaded before all look like moves within the app. Here each entry
 * knows the document it belongs to, and coming to one of another draws the
 * app afresh, as `draw` says, in place of telling the app of a move. The
 * history is the tab's own, over one entry of jsdom's, so a move lands when
 * the tab says: a moment later, or at `land` for a test of many.
 */
import { act, cleanup } from '@testing-library/react';
import { vi } from 'vitest';

interface Entry { url: string; state: unknown; document: number }
/** Another site's page, which the browser does not list to the app. */
const ELSEWHERE: Entry = { url: 'https://elsewhere.test/', state: null, document: -1 };
interface TabOptions {
  /** Draws the app, as a page load does. */
  draw: () => void;
  /** Whether the browser lists the tab's pages to the app. Older ones do not. */
  listsPages?: boolean;
  /** Whether the tab was on another site's page before. */
  cameFromElsewhere?: boolean;
  /** Whether each press is waited for. Otherwise `land` brings what is under way. */
  waits?: boolean;
}

export interface BrowserTab {
  /** Load the address, as one typed or a link from outside does. */
  type: (address: string) => Promise<void>;
  /** The app's own `location.replace`, a moment later, as a load begins. */
  replaceLater: (address: string) => void;
  /** An address loaded while it could still be used, not drawn: a reload or Back draws it as things are then. */
  wasAt: (address: string) => void;
  reload: () => Promise<void>;
  back: () => Promise<void>;
  forward: () => Promise<void>;
  /** To an entry of the list a browser's Back button opens. */
  jump: (delta: number) => Promise<void>;
  /** Lands every move under way, and those they lead to. */
  land: () => void;
  /** The addresses of the tab's history, the current one marked. */
  history: () => string[];
  /** How many page loads there have been. */
  loads: () => number;
  /** Whether the tab has gone back to the other site's page. */
  isElsewhere: () => boolean;
  close: () => void;
}

/** Longer than a move takes to land, and the app to act on it. */
const settle = () => act(() => new Promise<void>((resolve) => { setTimeout(resolve, 20); }));
/** More moves than any press leads to, where they would never end. */
const TOO_MANY = 200;

export function openTab({ draw, listsPages = true, cameFromElsewhere = false, waits = true }: TabOptions): BrowserTab {
  const { history } = window;
  const put = history.replaceState.bind(history);
  /** How many entries come before the app's own. */
  const others = cameFromElsewhere ? 1 : 0;
  let entries: Entry[] = [...(cameFromElsewhere ? [ELSEWHERE] : []), { url: window.location.href, state: history.state as unknown, document: 0 }];
  let at = others;
  let from: { index: number; url: string } | null = null;
  let documents = 0;
  let loads = 0;
  let load: NavigationTimingType = 'navigate';
  /** The document on the screen. */
  let drawn = 0;
  /** What is under way: each lands a moment later. */
  let underWay: (() => void)[] = [];

  const show = () => put(entries[at].state, '', entries[at].url);
  const redraw = (how: NavigationTimingType, previous: { index: number; url: string } | null) => {
    load = how;
    from = previous;
    loads += 1;
    drawn = entries[at].document;
    // What the page before had asked for goes with it.
    underWay = [];
    window.dispatchEvent(new Event('pagehide'));
    // The page before is gone before the address changes.
    cleanup();
    if (at < others) return;
    show();
    draw();
  };
  const here = () => (at < others ? null : { index: at - others, url: entries[at].url });
  const absolute = (url: string | URL | null | undefined) => new URL(url ?? '', window.location.href).href;
  const push: History['pushState'] = (state, _unused, url) => {
    entries = [...entries.slice(0, at + 1), { url: absolute(url ?? entries[at].url), state, document: drawn }];
    at += 1;
    show();
  };
  const replace: History['replaceState'] = (state, _unused, url) => {
    entries[at] = { url: absolute(url ?? entries[at].url), state, document: drawn };
    show();
  };
  const later = (move: () => void) => {
    underWay.push(move);
    if (waits) setTimeout(landNext, 0);
  };
  function landNext() {
    underWay.shift()?.();
  }
  const go = (delta = 0) => {
    if (delta === 0 || !entries[at + delta]) return;
    later(() => {
      if (!entries[at + delta]) return;
      const before = here();
      at += delta;
      if (entries[at].document !== drawn) {
        redraw('back_forward', before);
        return;
      }
      show();
      window.dispatchEvent(new PopStateEvent('popstate', { state: entries[at].state }));
    });
  };
  const spies = [
    vi.spyOn(history, 'pushState').mockImplementation(push),
    vi.spyOn(history, 'replaceState').mockImplementation(replace),
    vi.spyOn(history, 'go').mockImplementation(go),
    vi.spyOn(history, 'back').mockImplementation(() => go(-1)),
    vi.spyOn(history, 'forward').mockImplementation(() => go(1)),
    vi.spyOn(history, 'length', 'get').mockImplementation(() => entries.length),
  ];
  const entry = (index: number) => ({ index: index - others, url: entries[index].url, sameDocument: entries[index].document === drawn });
  const timing = performance.getEntriesByType?.bind(performance);
  Object.defineProperty(performance, 'getEntriesByType', { configurable: true, value: (type: string) => (type === 'navigation' ? [{ type: load }] : timing?.(type) ?? []) });
  if (listsPages) {
    Object.defineProperty(window, 'navigation', {
      configurable: true,
      value: {
        entries: () => entries.map((_, index) => entry(index)).slice(others),
        get currentEntry() { return entry(at); },
        get activation() { return { from }; },
      },
    });
  }

  const loadEntry = (move: () => void) => {
    documents += 1;
    drawn = documents;
    const before = here();
    window.dispatchEvent(new Event('pagehide'));
    cleanup();
    move();
    redraw('navigate', before);
  };
  const land = () => {
    for (let moves = 0; underWay.length > 0; moves += 1) {
      if (moves > TOO_MANY) throw new Error(`The moves never end: ${tab.history().join(' ')}`);
      act(landNext);
    }
  };
  const done = async () => {
    if (!waits) {
      land();
      return;
    }
    // One press may lead through several pages, each loaded in its turn.
    do await settle(); while (underWay.length > 0);
  };
  const tab: BrowserTab = {
    type: (address) => {
      act(() => loadEntry(() => push(null, '', address)));
      return done();
    },
    replaceLater: (address) => later(() => {
      const replaced = () => loadEntry(() => replace(null, '', address));
      if (waits) act(replaced); else replaced();
    }),
    wasAt: (address) => {
      cleanup();
      documents += 1;
      drawn = documents;
      push(null, '', address);
    },
    reload: () => {
      act(() => redraw('reload', here()));
      return done();
    },
    back: () => tab.jump(-1),
    forward: () => tab.jump(1),
    jump: (delta) => {
      act(() => go(delta));
      return done();
    },
    land,
    history: () => entries.map(({ url }, index) => `${index === at ? '> ' : ''}${url.startsWith(window.location.origin) ? url.slice(window.location.origin.length) : url}`),
    loads: () => loads,
    isElsewhere: () => at < others,
    close: () => {
      underWay = [];
      spies.forEach((spy) => spy.mockRestore());
      Reflect.deleteProperty(performance, 'getEntriesByType');
      Reflect.deleteProperty(window, 'navigation');
    },
  };
  return tab;
}
