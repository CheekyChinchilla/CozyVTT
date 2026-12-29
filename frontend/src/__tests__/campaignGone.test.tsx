/**
 * Off a campaign's page for good: one Back never returns to it.
 *
 * Removed with a sheet open on a phone, the dashboard took the place of the
 * sheet's history entry and left the campaign's own beneath it, so the next
 * Back opened a campaign that could not be read, which sent the person away
 * again. Someone who came from the dashboard had it twice, so the first Back
 * seemed to do nothing. Every reason a table ends for is tried here with
 * everything that can be open over it, on both layouts, for a person who came
 * from the dashboard and for one who came by the campaign's address, and after
 * the link past the header, which added an entry of its own.
 *
 * It then came back for an address typed over the dashboard, which was in the
 * history twice: the router knows only the moves it made. So every way to
 * arrive is tried too, each kind of page load the browser has among them.
 */
import { useState, type ReactNode } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Link, Navigate, Route, Routes } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import AppRouter from '@/AppRouter';
import SkipToContent from '@/components/common/SkipToContent';
import ToastContainer from '@/components/common/ToastContainer';
import Modal from '@/components/ui/Modal';
import SlideOver, { SlideOverClose, SlideOverTitle } from '@/components/ui/SlideOver';
import CompactTable from '@/components/campaign/compact/CompactTable';
import { COMPACT_TABS, type CompactTab } from '@/components/campaign/compact/BottomBar';
import { TableHosts } from '@/components/campaign/tableHosts';
import CharacterSheetViewerModal from '@/components/character/CharacterSheetViewerModal';
import { fantasyD20Character } from '@/components/character-sheets/fantasy-d20/__tests__/fantasyD20Fixture';
import { LayoutProvider } from '@/contexts/LayoutContext';
import { ToastProvider } from '@/contexts/ToastContext';
import { useAccessRevoked } from '@/hooks/useAccessRevoked';
import { useLeaveGuard } from '@/hooks/useLeaveGuard';
import { useUnsavedWorkGuard } from '@/hooks/useUnsavedWorkGuard';
import { forgetGonePages, markPageGone } from '@/services/gonePage';
import { rememberMove } from '@/services/movedByApp';
import { browserPage } from '@/services/pageLoad';
import { useGameStore } from '@/stores/gameStore';
import { openTab, type BrowserTab } from '@/test/browserTab';
import { historySettles } from '@/test/leavingAPage';
import { CampaignStatus, type AccessRevoked, type AccessRevokedReason, type Campaign, type CampaignMembership, type Character } from '@/types';

vi.mock('@/contexts/CampaignContext', () => ({ useCampaign: () => ({ userRole: 'GM' }) }));
vi.mock('@/contexts/WebSocketContext', () => ({
  useWebSocket: () => ({ status: 'connected', error: null, reconnect: () => undefined }),
  useOptionalWebSocket: () => null,
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'owner', platformRole: 'USER' } }) }));
vi.mock('@/hooks/queries', () => ({ useServerConfigQuery: () => ({ data: undefined }), refreshAfterLeavingCampaign: vi.fn() }));
vi.mock('@/services/api', () => ({ api: { getUser: vi.fn(), getCharacter: vi.fn(), updateCharacter: vi.fn() } }));
vi.mock('@/services/socket', () => ({ default: { on: vi.fn(), off: vi.fn() } }));
vi.mock('@/services/sessionKeepAlive', () => ({ keepSessionAlive: vi.fn(async () => undefined), SESSION_KEEPALIVE_MS: 60_000 }));

/** Why a table ends, and whether the page then goes to the dashboard. A new reason has to be added here. */
const GOES: Record<AccessRevokedReason, boolean> = {
  removed: true,
  left: true,
  'campaign-deleted': true,
  'not-member': true,
  // To the sign-in page, which comes back here after.
  'signed-out': false,
};
const REASONS = (Object.keys(GOES) as AccessRevokedReason[]).filter((reason) => GOES[reason]);

const campaign = { id: 'c1', name: 'The Sunken Crown', status: CampaignStatus.ACTIVE, ownerId: 'owner', memberships: [], characters: [] } as unknown as Campaign;
const character: Character = { ...fantasyD20Character(), userId: 'owner' };
const membership = { userId: 'owner', campaignId: 'c1', role: 'PLAYER', characterIds: [] } as unknown as CampaignMembership;

/** The windows of the page, each opened by a button of the Party content, over its sheet on a phone. */
const WINDOWS = ['a panel', 'a question', "a character's sheet"] as const;
type Window = (typeof WINDOWS)[number];

let endTable: (revoked: AccessRevoked) => void;
let hold: (held: boolean) => void;

function CampaignPage({ compact }: { compact: boolean }) {
  endTable = useAccessRevoked();
  const [open, setOpen] = useState<Window | null>(null);
  const [held, setHeld] = useState(false);
  hold = setHeld;
  useUnsavedWorkGuard(held);
  useLeaveGuard(held, async () => { setHeld(false); return true; }, { holdBack: true });
  const close = () => setOpen(null);
  const party = <>{WINDOWS.map((name) => <button key={name} type="button" onClick={() => setOpen(name)}>{name}</button>)}</>;
  return (
    <LayoutProvider compact={compact}>
      <h1>The table</h1>
      <Link to="/dashboard">To the dashboard</Link>
      <Link to="/profile">To the profile</Link>
      {compact ? (
        <TableHosts parts={{ map: <div>the map</div>, session: <button type="button">panels</button>, party }}>
          <CompactTable campaign={campaign} isOwner onOpenTool={() => undefined} onOpenDocuments={() => undefined} onOpenShortcuts={() => undefined} />
        </TableHosts>
      ) : party}
      <SlideOver open={open === 'a panel'} onClose={close}><SlideOverTitle>Map Library</SlideOverTitle><SlideOverClose /></SlideOver>
      <Modal open={open === 'a question'} onClose={close} title="Leave this campaign?"><button type="button">Leave</button></Modal>
      {open === "a character's sheet" && <CharacterSheetViewerModal character={character} campaignId="c1" membership={membership} onClose={close} />}
    </LayoutProvider>
  );
}

let signedIn = true;

function App({ compact }: { compact: boolean }): ReactNode {
  const [, setSignedIn] = useState(signedIn);
  return (
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <SkipToContent />
        <ToastContainer />
        <AppRouter>
          <Routes>
            <Route path="/dashboard" element={<><h1>Dashboard</h1><Link to="/campaigns/c1">The Sunken Crown</Link></>} />
            <Route path="/campaigns/c1" element={signedIn ? <CampaignPage compact={compact} /> : <Navigate to="/auth/login" replace />} />
            <Route path="/auth/login" element={signedIn ? <Navigate to="/campaigns/c1" replace /> : <button type="button" onClick={() => { signedIn = true; setSignedIn(true); }}>Sign in</button>} />
            <Route path="*" element={<><h1>Elsewhere</h1><Link to="/campaigns/c1">The Sunken Crown</Link></>} />
          </Routes>
        </AppRouter>
      </ToastProvider>
    </QueryClientProvider>
  );
}

const CAMPAIGN = '/campaigns/c1';
let tab: BrowserTab;
const follow = async (name: string) => {
  fireEvent.click(screen.getByRole('link', { name }));
  await settle();
};
interface Arrival {
  come: () => Promise<void>;
  /** The pages Back then goes to from the dashboard, one press each. */
  back: string[];
}
const BY_LINK: Arrival = { come: async () => { await tab.type('/dashboard'); await follow('The Sunken Crown'); }, back: ['/before'] };
const BY_ADDRESS: Arrival = { come: () => tab.type(CAMPAIGN), back: ['/before'] };
/** Every way to be on the page: by the app itself, and by each kind of page load. A new kind has to be added here. */
const ARRIVALS: Record<NavigationTimingType | 'the app', Record<string, Arrival>> = {
  'the app': {
    'a link on the dashboard': BY_LINK,
    'signing in, its address typed over the dashboard': {
      come: async () => {
        await tab.type('/dashboard');
        signedIn = false;
        await tab.type(CAMPAIGN);
        fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
        await settle();
      },
      back: ['/before'],
    },
    'a link, from the campaign itself by way of the profile': {
      come: async () => {
        await BY_LINK.come();
        await follow('To the profile');
        await follow('The Sunken Crown');
      },
      back: ['/profile', '/dashboard', '/before'],
    },
  },
  navigate: {
    'its address': BY_ADDRESS,
    'its address, typed over the dashboard': { come: async () => { await tab.type('/dashboard'); await tab.type(CAMPAIGN); }, back: ['/before'] },
    'its address, typed over the profile': { come: async () => { await tab.type('/profile'); await tab.type(CAMPAIGN); }, back: ['/profile', '/before'] },
    'its address, typed twice': {
      come: async () => { await tab.type('/dashboard'); await tab.type(CAMPAIGN); await tab.type('/profile'); await tab.type(CAMPAIGN); },
      back: ['/profile', '/dashboard', '/before'],
    },
  },
  reload: {
    'a reload after the link': { come: async () => { await BY_LINK.come(); await tab.reload(); }, back: ['/before'] },
    'a reload, its address typed over the dashboard': { come: async () => { await tab.type('/dashboard'); await tab.type(CAMPAIGN); await tab.reload(); }, back: ['/before'] },
  },
  back_forward: {
    'Back, its address typed over the dashboard': {
      come: async () => { await tab.type('/dashboard'); await tab.type(CAMPAIGN); await tab.type('/profile'); await tab.back(); },
      back: ['/before'],
    },
  },
};
/** The page with /before under what the arrival left there. */
async function arrive({ come }: Arrival, compact: boolean, listsPages = true) {
  window.history.pushState({}, '', '/before');
  tab = openTab({ draw: () => render(<App compact={compact} />), listsPages });
  await come();
  expect(screen.getByText('The table')).toBeInTheDocument();
}

const isTab = (what: CompactTab | Window): what is CompactTab => COMPACT_TABS.some((tab) => tab === what);
/** Opens the sheet of one of the bar's buttons, or a window: from the Party sheet on a phone. */
function openIt(what: CompactTab | Window, compact: boolean) {
  const bar = () => [...screen.getByRole('navigation', { name: 'Table' }).querySelectorAll('button')];
  if (compact) act(() => bar()[COMPACT_TABS.indexOf(isTab(what) ? what : 'party')].click());
  if (!isTab(what)) act(() => { screen.getByText(what).click(); });
}
const settle = () => act(historySettles);
const end = (reason: AccessRevokedReason) => act(() => endTable({ campaignId: 'c1', reason, message: 'The table has ended.' }));

beforeEach(() => { act(() => { useGameStore.getState().clearGameState(); }); });
afterEach(async () => {
  cleanup();
  await act(historySettles);
  tab?.close();
  signedIn = true;
  forgetGonePages();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

const LAYOUTS: { layout: string; compact: boolean; open: readonly (CompactTab | Window)[] }[] = [
  { layout: 'a desktop', compact: false, open: ['map', ...WINDOWS] },
  { layout: 'a phone', compact: true, open: [...COMPACT_TABS, ...WINDOWS] },
];
const CASES = LAYOUTS.flatMap(({ layout, compact, open }) => open.flatMap((what) => REASONS.map((reason) => ({ layout, compact, what, reason }))));

/** Presses Back through `pages`, and finds each once and the campaign never. */
async function backGoesTo(pages: string[]) {
  for (const page of pages) {
    await tab.back();
    expect(window.location.pathname, tab.history().join(' ')).toBe(page);
    expect(screen.queryByText('The table')).toBeNull();
  }
}
const ends = async (reason: AccessRevokedReason) => {
  end(reason);
  await waitFor(() => expect(window.location.pathname).toBe('/dashboard'));
  await waitFor(() => expect(screen.getByRole('heading', { name: 'Dashboard' })).toBeInTheDocument());
  expect(screen.getByText('The table has ended.')).toBeInTheDocument();
  await settle();
};

describe.each([['a link on the dashboard', BY_LINK], ['its address', BY_ADDRESS]] as const)('come to by %s', (_how, arrival) => {
  it.each(CASES)('on $layout with $what open, $reason: one Back is the page before', async ({ compact, what, reason }) => {
    await arrive(arrival, compact);
    openIt(what, compact);
    await settle();
    await ends(reason);
    await backGoesTo(arrival.back);
  });
});

/** What is open, and why the table ends, are all tried above: here nothing and a window, and one reason. */
const isTriedAgain = ({ what, reason }: (typeof CASES)[number]) => (what === 'map' || what === "a character's sheet") && reason === 'removed';
const COMING = Object.values(ARRIVALS).flatMap((ways) => Object.entries(ways)).filter(([, arrival]) => arrival !== BY_LINK && arrival !== BY_ADDRESS);
describe.each(COMING)('come to by %s', (_how, arrival) => {
  it.each(CASES.filter(isTriedAgain))('on $layout with $what open: Back never shows it', async ({ compact, what, reason }) => {
    await arrive(arrival, compact);
    openIt(what, compact);
    await settle();
    await ends(reason);
    await backGoesTo(arrival.back);
    // Nor does Forward, which comes to the dashboard and stays there.
    await tab.forward();
    await tab.forward();
    await tab.forward();
    await tab.forward();
    expect(screen.queryByText('The table')).toBeNull();
  });
});

describe('a tab whose pages the browser does not list', () => {
  it.each([['a link on the dashboard', BY_LINK], ['its address', BY_ADDRESS]] as const)('come to by %s: one Back is the page before', async (_how, arrival) => {
    await arrive(arrival, true, false);
    await ends('removed');
    await backGoesTo(arrival.back);
  });
});

describe('a page the browser kept as it was', () => {
  const shownAgain = () => act(() => { window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true })); });

  it('is loaded afresh where the app sent the person back to it', async () => {
    await arrive(BY_LINK, false);
    await tab.type('/dashboard');
    const reload = vi.spyOn(browserPage, 'reload').mockImplementation(() => undefined);
    shownAgain();
    expect(reload).not.toHaveBeenCalled();
    rememberMove();
    shownAgain();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('is passed over where it is the campaign', async () => {
    await arrive(BY_LINK, false);
    markPageGone();
    shownAgain();
    await settle();
    expect(window.location.pathname).toBe('/dashboard');
  });
});

it('opens again by Back once the person is in it again', async () => {
  await arrive(BY_LINK, false);
  await ends('removed');
  await follow('The Sunken Crown');
  expect(screen.getByText('The table')).toBeInTheDocument();
  await follow('To the profile');
  await tab.back();
  expect(screen.getByText('The table')).toBeInTheDocument();
});

it.each([
  { layout: 'a desktop', compact: false, open: 'map' }, { layout: 'a phone', compact: true, open: 'map' }, { layout: 'a phone', compact: true, open: 'chat' },
] as const)('on $layout with $open open, after the link past the header: one Back is the page before', async ({ compact, open }) => {
  await arrive(BY_LINK, compact);
  openIt(open, compact);
  await settle();
  const entries = window.history.length;
  // Back and on again, as someone reading with the keyboard goes.
  for (let press = 0; press < 2; press += 1) fireEvent.click(screen.getByRole('link', { name: 'Skip to main content' }));
  expect(document.querySelector(compact ? 'main' : 'h1')).toHaveFocus();
  await settle();
  expect(window.history.length).toBe(entries);

  end('removed');
  await waitFor(() => expect(window.location.pathname).toBe('/dashboard'));
  await settle();
  await tab.back();
  expect(window.location.pathname).toBe('/before');
});

describe.each(LAYOUTS)('removed with changes unsaved, on $layout', ({ compact }) => {
  const stillOpen = () => screen.queryByText(/Your unsaved changes are still open/);
  const removedWhileHolding = async () => {
    await arrive(BY_LINK, compact);
    openIt('party', compact);
    act(() => hold(true));
    await settle();
    end('removed');
    expect(stillOpen()).toBeInTheDocument();
    expect(window.location.pathname).toBe('/campaigns/c1');
  };

  it('no longer says they are open once they are saved', async () => {
    await removedWhileHolding();
    act(() => hold(false));
    await waitFor(() => expect(window.location.pathname).toBe('/dashboard'));
    await waitFor(() => expect(stillOpen()).toBeNull());
    await settle();
    await tab.back();
    expect(window.location.pathname).toBe('/before');
  });

  // From the profile, Back is then the dashboard they came from.
  it.each([['the dashboard', '/dashboard', '/before'], ['the profile', '/profile', '/dashboard']])(
    'does not come back to the campaign after the person goes to %s themselves', async (name, to, before) => {
      await removedWhileHolding();
      fireEvent.click(screen.getByRole('link', { name: `To ${name}` }));
      await waitFor(() => expect(window.location.pathname).toBe(to));
      await waitFor(() => expect(stillOpen()).toBeNull());
      await settle();
      await tab.back();
      expect(window.location.pathname).toBe(before);
    });
});

it('comes back to a campaign the person can still open', async () => {
  await arrive(BY_LINK, true);
  openIt('party', true);
  await settle();
  fireEvent.click(screen.getByRole('link', { name: 'To the profile' }));
  await waitFor(() => expect(window.location.pathname).toBe('/profile'));
  await settle();
  await tab.back();
  expect(window.location.pathname).toBe('/campaigns/c1');
});

it("keeps messages clear of the buttons at the top of a character's sheet", async () => {
  const css = await import('@/index.css?raw');
  const rule = /body:has\(\[data-sheet-window\]\)[^{]*\{[^}]*\}/.exec(css.default)?.[0] ?? '';
  const style = document.createElement('style');
  style.textContent = `[data-toasts] { top: 1rem; } ${rule}`;
  document.head.append(style);
  try {
    await arrive(BY_ADDRESS, false);
    const top = () => getComputedStyle(screen.getByLabelText('Notifications')).top;
    expect(top()).toBe('16px');
    openIt("a character's sheet", false);
    expect(top()).toBe('auto');
  } finally {
    style.remove();
  }
});

describe('the history entries the app adds for itself', () => {
  const sources = Object.entries(import.meta.glob<string>(['/src/**/*.{ts,tsx}', '!/src/**/__tests__/**', '!/src/**/*.test.{ts,tsx}', '!/src/test/**'], { query: '?raw', import: 'default', eager: true }));
  /**
   * Everything that adds an entry without leaving the page, each with the files
   * that do it. What a campaign's page adds is tried above; a new one belongs
   * there, or one Back returns to the campaign.
   */
  const WAYS: Record<string, { how: RegExp; in: string[] }> = {
    'an entry pushed': { how: /\.pushState\(/, in: ['components/campaign/compact/sheetHistory.ts'] },
    // It moves the focus itself, and adds none.
    'a link within the page': { how: /href=(?:["']|\{["'`])#|\bto=(?:["']|\{["'`])[#?]/, in: ['components/common/SkipToContent.tsx'] },
    'an address changed in place': { how: /location\.(?:hash|search) = |\bsetSearchParams\b|\buseSubmit\b|\bnavigate\((?:["'`][#?]|\{)/, in: [] },
    // Any other goes to a full load of another page, or opens a tab of its own.
    'an address loaded': { how: /window\.location(?:\.href)? = |location\.(?:assign|replace|reload)\(/, in: ['components/common/ErrorBoundary.tsx', 'services/pageLoad.ts'] },
  };

  it.each(Object.entries(WAYS))('%s: only where it is known of', (_way, { how, in: known }) => {
    expect(sources.length).toBeGreaterThan(100);
    expect(sources.filter(([, src]) => how.test(src)).map(([path]) => path.slice('/src/'.length)).sort()).toEqual(known);
  });

  it('has a tab of its own, or a file, for every link of a component that is not one of the app', () => {
    const links = sources.flatMap(([path, src]) => [...src.matchAll(/<a\s[^>]*?href[\s\S]*?>/g)].map(([link]) => ({ path, link })))
      .filter(({ path }) => path.startsWith('/src/components/') && !path.endsWith('/SkipToContent.tsx'));
    expect(links.length).toBeGreaterThan(5);
    expect(links.filter(({ link }) => !/target="_blank"|\bdownload=/.test(link)).map(({ path, link }) => `${path}: ${link}`)).toEqual([]);
  });
});
