/**
 * A person walking about a tab, for the rule of services/passOver.ts: the
 * app's own router and its own way off a campaign, over a small app that sends
 * people on as the real one does.
 *
 * What a press of Back or Forward must show is worked out here from the tab's
 * list as it was before the press, and never from what the app made of it. A
 * walk is a list of steps, so one that fails is printed and can be walked
 * again.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { Navigate, Route, Routes, useLocation, useNavigate, useParams, type NavigateFunction } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { vi } from 'vitest';
import AppRouter from '@/AppRouter';
import { sheetOpened } from '@/components/campaign/compact/sheetHistory';
import { ToastProvider } from '@/contexts/ToastContext';
import { useAccessRevoked } from '@/hooks/useAccessRevoked';
import { forgetGonePage, forgetGonePages, pageOf } from '@/services/gonePage';
import { browserPage, loadPage } from '@/services/pageLoad';
import { endPress, onHistoryEnd } from '@/services/passOver';
import { openTab } from '@/test/browserTab';
import { returnPathFrom, signInPath } from '@/utils/returnTo';
import type { AccessRevoked, AccessRevokedReason } from '@/types';

const HOME = '/dashboard';
const SIGN_IN = '/auth/login';
const PAGES = [HOME, '/characters', '/profile', '/documents'];
const CAMPAIGNS = ['/campaigns/a', '/campaigns/b', '/campaigns/c'];
/** Addresses that send a person on, signed in or out. */
const SENT_ON = ['/', SIGN_IN, '/auth/register', '/nowhere'];

export type Step =
  /** A link, or a `navigate` of the app's own. */
  | { do: 'link' | 'type'; to: string }
  | { do: 'reload' | 'sign in' | 'sign out' | 'sign-in ends' | 'open a sheet' }
  | { do: 'go'; by: number }
  /** Taken off the campaign that is open. */
  | { do: 'taken off'; why: Exclude<AccessRevokedReason, 'signed-out'> }
  /** Taken off one that is not, which nothing tells the tab. */
  | { do: 'gone elsewhere' | 'joined again'; campaign: string };

export const link = (to: string): Step => ({ do: 'link', to });
export const type = (to: string): Step => ({ do: 'type', to });
export const back: Step = { do: 'go', by: -1 };
export const forward: Step = { do: 'go', by: 1 };

/** Longer than the app waits before it says that there is nothing further. */
const SAID_MS = 2100;
/** How long a slow server takes. */
const ANSWERS_MS = 300;
/** More of those than a press leads to, one after another. */
const ROUNDS = 12;

export interface Tab {
  /** Whether the browser lists the tab's pages. */
  listsPages?: boolean;
  cameFromElsewhere?: boolean;
  signedIn?: boolean;
  /** Whether the server takes a moment to say who is signed in, and which campaigns they are in. */
  isSlow?: boolean;
}

/** Thrown where a press shows what it must not, with the walk that led there. */
export class WrongPage extends Error {
  constructor(readonly kind: 'the same page again' | 'a page that is gone' | 'nothing said' | 'not back where it was' | 'another page', detail: string) {
    super(`${kind}: ${detail}`);
  }
}

export interface Walk {
  take: (step: Step) => Promise<void>;
  /** The steps that can be taken now. */
  open: () => Step[];
  /** The page on the screen. */
  page: () => string;
  steps: Step[];
  end: () => Promise<void>;
}

export function setOut({ listsPages = true, cameFromElsewhere = false, signedIn: comesSignedIn = true, isSlow = false }: Tab, from = '/characters'): Walk {
  let signedIn = comesSignedIn;
  /** The campaigns the person is not in, and those the tab has been told of. */
  const refused = new Set<string>();
  const known = new Set<string>();
  let ends = 0;
  /** Whether the app can know every page of the tab: without the browser's list, none from before a page load. */
  const knowsAll = () => listsPages || !hasLoaded;
  let hasLoaded = false;
  let sheetOpen = false;
  let shownWhileGone: string | null = null;
  let go: NavigateFunction = () => undefined;
  let redraw: () => void = () => undefined;
  let openSheet: () => void = () => undefined;
  let takeOff: (revoked: AccessRevoked) => void = () => undefined;

  function Campaign() {
    const { pathname } = useLocation();
    const { id } = useParams();
    const page = pageOf(pathname);
    const revoke = useAccessRevoked();
    takeOff = revoke;
    const [open, setOpen] = useState(false);
    openSheet = () => setOpen(true);
    const asked = useRef('');
    useEffect(() => {
      if (asked.current === page) return;
      asked.current = page;
      if (known.has(page)) shownWhileGone = page;
      forgetGonePage();
      if (!refused.has(page)) return undefined;
      const refuse = () => {
        known.add(page);
        revoke({ campaignId: id ?? '', reason: 'not-member', message: 'Not in it' });
      };
      if (!isSlow) {
        refuse();
        return undefined;
      }
      const timer = setTimeout(refuse, ANSWERS_MS);
      return () => clearTimeout(timer);
    }, [page, id, revoke]);
    useEffect(() => {
      if (!open) return undefined;
      sheetOpen = true;
      const entry = sheetOpened(() => setOpen(false));
      return () => {
        sheetOpen = false;
        entry.release();
      };
    }, [open]);
    return <h1>Campaign</h1>;
  }
  const Opened = () => <Campaign key={useLocation().pathname} />;
  function Go() {
    const navigate = useNavigate();
    const [, setDrawn] = useState(0);
    go = navigate;
    redraw = () => setDrawn((times) => times + 1);
    const [answered, setAnswered] = useState(!isSlow);
    useEffect(() => onHistoryEnd(() => { ends += 1; }), []);
    useEffect(() => {
      const timer = setTimeout(setAnswered, ANSWERS_MS, true);
      return () => clearTimeout(timer);
    }, []);
    return answered && <Pages />;
  }
  function Needs({ children }: { children: ReactNode }) {
    const { pathname, search } = useLocation();
    return signedIn ? children : <Navigate to={signInPath(`${pathname}${search}`)} replace />;
  }
  function SignedOut() {
    const { search } = useLocation();
    return signedIn ? <Navigate to={returnPathFrom(search) ?? HOME} replace /> : <h1>Sign in</h1>;
  }
  function Pages() {
    return (
      <Routes>
        <Route path="/" element={signedIn ? <Navigate to={HOME} replace /> : <h1>Welcome</h1>} />
        <Route path={SIGN_IN} element={<SignedOut />} />
        <Route path="/auth/register" element={<SignedOut />} />
        <Route path="/campaigns/:id" element={<Needs><Opened /></Needs>} />
        {PAGES.map((path) => <Route key={path} path={path} element={<Needs><h1>{path}</h1></Needs>} />)}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    );
  }

  window.history.pushState(null, '', from);
  const client = new QueryClient();
  const draw = () => render(<QueryClientProvider client={client}><ToastProvider><AppRouter><Go /></AppRouter></ToastProvider></QueryClientProvider>);
  const tab = openTab({ draw, listsPages, cameFromElsewhere, waits: false });
  vi.spyOn(browserPage, 'replace').mockImplementation(tab.replaceLater);
  vi.spyOn(browserPage, 'reload').mockImplementation(() => { void tab.reload(); });
  draw();

  const page = () => (tab.isElsewhere() ? 'elsewhere' : pageOf(window.location.pathname));
  /** The addresses each way from the one the tab is on, the nearest first. */
  const beyond = (step: number): string[] => {
    const all = tab.history();
    const at = all.findIndex((entry) => entry.startsWith('> '));
    return (step > 0 ? all.slice(at + 1) : all.slice(0, at).reverse()).filter((entry) => entry.startsWith('/'));
  };
  /** The page an address comes to, for this person as things are. */
  const leadsTo = (address: string): string => {
    const { pathname, search } = new URL(address, window.location.origin);
    const path = pageOf(pathname);
    if (path === SIGN_IN || path === '/auth/register') return signedIn ? leadsTo(returnPathFrom(search) ?? HOME) : path;
    if (path === '/') return signedIn ? HOME : path;
    if (CAMPAIGNS.includes(path)) return !signedIn ? SIGN_IN : refused.has(path) ? HOME : path;
    if (PAGES.includes(path)) return signedIn ? path : SIGN_IN;
    return leadsTo('/');
  };
  /** Whether an address is one the tab knows to be gone, or sends the person on to one. */
  const isGone = (address: string): boolean => {
    const { pathname, search } = new URL(address, window.location.origin);
    const next = signedIn && [SIGN_IN, '/auth/register'].includes(pageOf(pathname)) ? returnPathFrom(search) : null;
    return known.has(pageOf(pathname)) || (next !== null && isGone(next));
  };

  /** What a press must come to: a page, and whether it is the end of the history. */
  const expected = (step: number): { shows: string; isEnd: boolean } => {
    const was = page();
    const ahead = beyond(step);
    // The browser itself has nowhere to go, and does nothing.
    if (ahead.length === 0 && !(step < 0 && cameFromElsewhere)) return { shows: was, isEnd: false };
    if (was === 'elsewhere') return { shows: ahead[0] === undefined ? was : isGone(ahead[0]) ? HOME : leadsTo(ahead[0]), isEnd: false };
    if (sheetOpen && step < 0) return { shows: was, isEnd: false };
    const next = ahead.find((address) => !isGone(address) && leadsTo(address) !== was);
    if (next !== undefined) return { shows: leadsTo(next), isEnd: false };
    // Only pages that are gone lie behind: the dashboard takes the place of one.
    if (step < 0 && was !== HOME && ahead.length > 0 && ahead.every(isGone)) return { shows: HOME, isEnd: false };
    return step < 0 && cameFromElsewhere ? { shows: 'elsewhere', isEnd: false } : { shows: was, isEnd: true };
  };

  /** The page the last press left, where the next one the other way must return. */
  let returnsTo: { page: string; step: number } | null = null;
  const settle = async () => {
    // What a sheet does as it closes waits for the end of the task.
    await act(async () => { await Promise.resolve(); });
    tab.land();
    for (let round = 0; isSlow && round < ROUNDS; round += 1) {
      act(() => { vi.advanceTimersByTime(ANSWERS_MS); });
      tab.land();
    }
  };
  const press = async (by: number) => {
    const step = Math.sign(by);
    const was = page();
    const before = tab.history().join(' ');
    const hadSheet = sheetOpen;
    const { shows, isEnd } = expected(step);
    const said = ends;
    await tab.jump(by);
    await settle();
    act(() => { vi.advanceTimersByTime(SAID_MS); });
    await settle();
    if (!knowsAll()) return;
    const now = page();
    const detail = `${step < 0 ? 'Back' : 'Forward'} from ${was} came to ${now}, for ${shows}. The tab: ${before}, then ${tab.history().join(' ')}`;
    if (hadSheet && step < 0) {
      if (sheetOpen || now !== was) throw new WrongPage('another page', `the sheet did not take it. ${detail}`);
      return;
    }
    if (now === was && shows !== was) throw new WrongPage('the same page again', detail);
    if (returnsTo && returnsTo.step === -step && now !== returnsTo.page && !known.has(returnsTo.page)) throw new WrongPage('not back where it was', detail);
    if (now !== shows) throw new WrongPage('another page', detail);
    if (isEnd !== (ends > said)) throw new WrongPage('nothing said', `${isEnd ? 'the end was not said' : 'an end was said'}. ${detail}`);
    returnsTo = now === was ? null : { page: was, step };
  };
  /** To an entry of the browser's own list: where that shows another page, there it stays. */
  const jump = async (by: number) => {
    returnsTo = null;
    const was = page();
    const ahead = beyond(Math.sign(by));
    await tab.jump(by);
    await settle();
    act(() => { vi.advanceTimersByTime(SAID_MS); });
    await settle();
    if (knowsAll() && Math.abs(by) <= ahead.length && page() === was && ahead.slice(Math.abs(by) - 1).some((address) => !isGone(address) && leadsTo(address) !== was)) {
      throw new WrongPage('the same page again', `a jump of ${by}. ${tab.history().join(' ')}`);
    }
  };

  const steps: Step[] = [];
  const change = async (step: Step) => {
    returnsTo = null;
    hasLoaded ||= ['type', 'reload', 'sign-in ends'].includes(step.do);
    switch (step.do) {
      case 'link': {
        // Opened again, a page is asked for afresh.
        known.delete(pageOf(step.to));
        act(() => { window.dispatchEvent(new Event('pointerdown')); });
        act(() => { void go(step.to); });
        break;
      }
      case 'type':
        known.delete(pageOf(new URL(step.to, window.location.origin).pathname));
        await tab.type(step.to);
        break;
      case 'reload':
        await tab.reload();
        break;
      case 'sign in':
        signedIn = true;
        act(() => { window.dispatchEvent(new Event('pointerdown')); });
        act(redraw);
        break;
      case 'sign out':
        signedIn = false;
        known.clear();
        forgetGonePages();
        act(() => { window.dispatchEvent(new Event('pointerdown')); });
        act(redraw);
        break;
      case 'sign-in ends':
        signedIn = false;
        act(() => loadPage(signInPath(`${window.location.pathname}${window.location.search}`)));
        break;
      case 'open a sheet':
        act(openSheet);
        break;
      case 'taken off':
        refused.add(page());
        known.add(page());
        act(() => takeOff({ campaignId: page(), reason: step.why, message: 'Off it' }));
        break;
      case 'gone elsewhere':
        refused.add(step.campaign);
        break;
      case 'joined again':
        refused.delete(step.campaign);
        known.delete(step.campaign);
        forgetGonePage(step.campaign);
        break;
      case 'go':
        break;
    }
    await settle();
  };

  const isOnCampaign = () => CAMPAIGNS.includes(page());
  return {
    steps,
    page,
    async take(step) {
      steps.push(step);
      shownWhileGone = null;
      if (step.do === 'go') await (Math.abs(step.by) === 1 ? press(step.by) : jump(step.by));
      else await change(step);
      if (shownWhileGone !== null) throw new WrongPage('a page that is gone', `${String(shownWhileGone)} was drawn. ${tab.history().join(' ')}`);
      if (step.do === 'taken off' && step.why !== 'not-member' && page() !== HOME) throw new WrongPage('another page', `taken off, the person is on ${page()}. ${tab.history().join(' ')}`);
    },
    open() {
      const addresses = [...PAGES, ...CAMPAIGNS, ...CAMPAIGNS, ...SENT_ON];
      const typed = [...addresses, `${CAMPAIGNS[0]}/`, `${CAMPAIGNS[1]}?a=1`, '/Dashboard'].map(type);
      if (tab.isElsewhere()) return [forward, ...typed];
      return [
        ...addresses.filter((to) => pageOf(to) !== page()).map(link),
        ...typed,
        ...(sheetOpen ? [] : [{ do: 'reload' } as const, { do: 'go', by: -2 } as const, { do: 'go', by: 2 } as const, { do: 'go', by: -3 } as const]),
        ...(!signedIn && (page() === SIGN_IN || page() === '/auth/register') ? Array.from({ length: 12 }, () => ({ do: 'sign in' }) as const) : []),
        ...(signedIn ? [{ do: 'sign out' } as const, { do: 'sign-in ends' } as const] : []),
        ...(signedIn && isOnCampaign() ? [
          ...(sheetOpen ? [] : [{ do: 'open a sheet' } as const]),
          ...(['removed', 'left', 'campaign-deleted', 'not-member'] as const).map((why) => ({ do: 'taken off', why }) as const),
        ] : []),
        ...CAMPAIGNS.filter((campaign) => campaign !== page()).map((campaign) => ({ do: refused.has(campaign) ? 'joined again' : 'gone elsewhere', campaign }) as const),
      ];
    },
    async end() {
      cleanup();
      // An open sheet takes its entry off once it has closed.
      await settle();
      endPress();
      forgetGonePages();
      tab.close();
      sessionStorage.clear();
      vi.clearAllTimers();
      vi.restoreAllMocks();
    },
  };
}

/** The same numbers for the same seed, from 0 to below 1. */
export function numbersFrom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** Walks `steps`, and says which walk it was where a press goes wrong. */
export async function walks(tab: Tab, steps: readonly Step[], from?: string): Promise<void> {
  const walk = setOut(tab, from);
  try {
    for (const step of steps) await walk.take(step);
  } finally {
    await walk.end();
  }
}

/** A walk made up from `random`: a few moves, then presses of Back and Forward, and so on. Null, or what went wrong. */
export async function wander(random: () => number, tab: Tab, may: (step: Step) => boolean = () => true): Promise<{ steps: Step[]; error: unknown } | null> {
  const walk = setOut(tab, tab.signedIn === false && random() < 0.5 ? '/' : '/characters');
  const pick = <T,>(from: readonly T[]): T => from[Math.floor(random() * from.length)];
  try {
    for (let turns = 1 + Math.floor(random() * 3); turns > 0; turns -= 1) {
      for (let moves = 1 + Math.floor(random() * 5); moves > 0; moves -= 1) await walk.take(pick(walk.open().filter(may)));
      for (let presses = 1 + Math.floor(random() * 6); presses > 0; presses -= 1) await walk.take(random() < 0.6 ? back : forward);
    }
    return null;
  } catch (error) {
    return { steps: walk.steps, error };
  } finally {
    await walk.end();
  }
}
