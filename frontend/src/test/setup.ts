// Extend Vitest's expect with the jest-dom matchers (toBeInTheDocument and
// the rest). This entry also types them on Vitest's expect; the package's
// main entry types them only for Jest. jestDomTypes.test.ts checks it.
import '@testing-library/jest-dom/vitest';
import { afterAll } from 'vitest';
import { configure } from '@testing-library/react';

// findBy* and waitFor give up after one second by default. On a loaded machine
// or a small CI runner a mocked request and the re-render after it can take
// longer, so a correct test fails at random. Three seconds only raises the
// ceiling: a passing test still finishes as soon as its condition holds.
configure({ asyncUtilTimeout: 3000 });

// MapCanvas, BottomSheet and the Crop Avatar window ask for pointer capture on
// a touch or pen press. jsdom's own pointer capture knows only its mouse,
// pointer 1 with no button held: it throws NotFoundError for any other
// pointer id, though a test's touch or pen pointer is as active as a browser's
// would be, and never captures. So it is replaced once, on Element, so a test
// can spy on it; hasPointerCapture answers from what was asked.
if (typeof Element !== 'undefined') {
  const captured = new WeakMap<Element, Set<number>>();
  const idsOf = (el: Element) => {
    let ids = captured.get(el);
    if (!ids) captured.set(el, (ids = new Set()));
    return ids;
  };
  Object.defineProperties(Element.prototype, {
    setPointerCapture: { configurable: true, writable: true, value(this: Element, pointerId: number) { idsOf(this).add(pointerId); } },
    releasePointerCapture: { configurable: true, writable: true, value(this: Element, pointerId: number) { idsOf(this).delete(pointerId); } },
    hasPointerCapture: { configurable: true, writable: true, value(this: Element, pointerId: number) { return idsOf(this).has(pointerId); } },
  });
}

// jsdom runs animation frames, and moves focus off a control that is turned
// off or taken away, in one update set with the page's setTimeout. A test that
// fakes setTimeout to step one of the app's delays therefore stops frames,
// and real timers coming back leave that update on the fake clock, so jsdom
// runs no frame again in the file. In a browser the screen paces frames,
// whatever the page's timers do. So the frame callbacks go to jsdom as one
// batch, and should jsdom not have run it FRAME_FALLBACK_MS later, it runs on
// the real setTimeout taken before any test could fake it, and is taken back
// from jsdom, which then sets its update afresh when nothing else waits in it.
// Where jsdom runs it, the frame comes before the focus moves, as in a browser.
// A test can still fake requestAnimationFrame itself.
// A little over jsdom's own frame of 1000 / 60 ms, so its update, when due,
// comes first.
const FRAME_FALLBACK_MS = 20;
if (typeof window !== 'undefined') {
  const jsdomRequestFrame = window.requestAnimationFrame.bind(window);
  const jsdomCancelFrame = window.cancelAnimationFrame.bind(window);
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  const callbacks = new Map<number, FrameRequestCallback>();
  let lastHandle = 0;
  let pending: { jsdomHandle: number; fallback: ReturnType<typeof setTimeout> } | null = null;
  const runFrame = (now: number) => {
    // The callbacks asked for before this frame began, in order; one asked
    // for meanwhile waits for the next, and one cancelled meanwhile is skipped.
    for (const handle of [...callbacks.keys()]) {
      const callback = callbacks.get(handle);
      if (!callback) continue;
      callbacks.delete(handle);
      try {
        callback(now);
      } catch (error) {
        window.reportError(error);
      }
    }
  };
  const fromJsdom = (now: number) => {
    if (pending) realClearTimeout(pending.fallback);
    pending = null;
    runFrame(now);
  };
  const fromFallback = () => {
    if (pending) jsdomCancelFrame(pending.jsdomHandle);
    pending = null;
    runFrame(performance.now());
  };
  window.requestAnimationFrame = (callback: FrameRequestCallback): number => {
    lastHandle += 1;
    callbacks.set(lastHandle, callback);
    if (!pending) pending = { jsdomHandle: jsdomRequestFrame(fromJsdom), fallback: realSetTimeout(fromFallback, FRAME_FALLBACK_MS) };
    return lastHandle;
  };
  window.cancelAnimationFrame = (handle: number): void => {
    callbacks.delete(handle);
    if (callbacks.size === 0 && pending) {
      jsdomCancelFrame(pending.jsdomHandle);
      realClearTimeout(pending.fallback);
      pending = null;
    }
  };
  // Nothing of one file's page runs after its last test.
  afterAll(() => {
    callbacks.clear();
    if (pending) {
      jsdomCancelFrame(pending.jsdomHandle);
      realClearTimeout(pending.fallback);
    }
    pending = null;
  });
}

// jsdom has no scrolling methods. ChatPanel and the dice log scroll to their
// newest entry on a timer after loading, which can fire after a test has
// ended, and an error then fails the whole run on a slow runner. Stubbed
// once, on Element, so a test can still define or spy on its own.
if (typeof Element !== 'undefined' && !('scrollTo' in Element.prototype)) {
  Object.defineProperty(Element.prototype, 'scrollTo', { configurable: true, writable: true, value() {} });
}
