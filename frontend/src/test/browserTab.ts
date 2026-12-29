/**
 * A tab of a browser, with what jsdom has not got: full page loads and the
 * list of the tab's pages.
 *
 * jsdom keeps one document for good, so an address typed, a reload and Back
 * to a page loaded before all look like moves within the app. Here each entry
 * knows the document it belongs to, and coming to one of another draws the
 * app afresh, as `draw` says, in place of telling the app of a move.
 */
import { act, cleanup } from '@testing-library/react';
import { vi } from 'vitest';

interface Entry { url: string; document: number }
interface TabOptions {
  /** Draws the app, as a page load does. */
  draw: () => void;
  /** Whether the browser lists the tab's pages to the app. Older ones do not. */
  listsPages?: boolean;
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
  /** The addresses of the tab's history, the current one marked. */
  history: () => string[];
  /** How many page loads there have been. */
  loads: () => number;
  close: () => void;
}

/** Longer than a move in jsdom's history takes to land, and the app to act on it. */
const settle = () => act(() => new Promise<void>((resolve) => { setTimeout(resolve, 20); }));

export function openTab({ draw, listsPages = true }: TabOptions): BrowserTab {
  const { history } = window;
  const own = { pushState: history.pushState.bind(history), replaceState: history.replaceState.bind(history), go: history.go.bind(history) };
  let entries: Entry[] = [{ url: window.location.href, document: 0 }];
  let at = 0;
  let from: number | null = null;
  let documents = 0;
  let loads = 0;
  let load: NavigationTimingType = 'navigate';
  /** The document on the screen. */
  let drawn = 0;

  const redraw = (how: NavigationTimingType, previous: number | null) => {
    load = how;
    from = previous;
    loads += 1;
    drawn = entries[at].document;
    cleanup();
    draw();
  };
  const push: History['pushState'] = (state, unused, url) => {
    own.pushState(state, unused, url);
    entries = [...entries.slice(0, at + 1), { url: window.location.href, document: drawn }];
    at += 1;
  };
  const replace: History['replaceState'] = (state, unused, url) => {
    own.replaceState(state, unused, url);
    entries[at] = { url: window.location.href, document: drawn };
  };
  /** How far the move under way goes: it lands a moment later. */
  let moving = 0;
  const go = (delta = 0) => {
    if (delta === 0 || !entries[at + delta]) return;
    moving = delta;
    own.go(delta);
  };
  /** First of all that listen, so that a page of another document is loaded, and the app on the one before hears nothing. */
  const onPopState = (event: PopStateEvent) => {
    const before = at;
    at += moving;
    moving = 0;
    if (entries[at].document === drawn) return;
    event.stopImmediatePropagation();
    redraw('back_forward', before);
  };
  window.addEventListener('popstate', onPopState, true);
  const spies = [
    vi.spyOn(history, 'pushState').mockImplementation(push),
    vi.spyOn(history, 'replaceState').mockImplementation(replace),
    vi.spyOn(history, 'go').mockImplementation(go),
    vi.spyOn(history, 'back').mockImplementation(() => go(-1)),
    vi.spyOn(history, 'forward').mockImplementation(() => go(1)),
  ];
  const entry = (index: number) => ({ index, url: entries[index].url, sameDocument: entries[index].document === drawn });
  const timing = performance.getEntriesByType?.bind(performance);
  Object.defineProperty(performance, 'getEntriesByType', { configurable: true, value: (type: string) => (type === 'navigation' ? [{ type: load }] : timing?.(type) ?? []) });
  if (listsPages) {
    Object.defineProperty(window, 'navigation', {
      configurable: true,
      value: {
        entries: () => entries.map((_, index) => entry(index)),
        get currentEntry() { return entry(at); },
        get activation() { return { from: from === null ? null : { index: from } }; },
      },
    });
  }

  const loadEntry = (put: () => void) => {
    documents += 1;
    drawn = documents;
    const before = at;
    // The page before is gone before the address changes.
    cleanup();
    put();
    redraw('navigate', before);
  };
  return {
    type: async (address) => {
      act(() => loadEntry(() => push(null, '', address)));
      await settle();
    },
    replaceLater: (address) => {
      setTimeout(() => loadEntry(() => replace(null, '', address)), 0);
    },
    wasAt: (address) => {
      cleanup();
      documents += 1;
      drawn = documents;
      push(null, '', address);
    },
    reload: async () => {
      act(() => redraw('reload', at));
      await settle();
    },
    back: async () => {
      act(() => go(-1));
      await settle();
    },
    forward: async () => {
      act(() => go(1));
      await settle();
    },
    history: () => entries.map(({ url }, index) => `${index === at ? '> ' : ''}${url.slice(window.location.origin.length)}`),
    loads: () => loads,
    close: () => {
      window.removeEventListener('popstate', onPopState, true);
      spies.forEach((spy) => spy.mockRestore());
      Reflect.deleteProperty(performance, 'getEntriesByType');
      Reflect.deleteProperty(window, 'navigation');
    },
  };
}
