/**
 * A campaign that ends for a person who has it open: the page goes to the
 * dashboard, which takes its place in the tab's history, with whatever is open
 * over it. Changes not saved yet keep the page until they are.
 */
import { useState } from 'react';
import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Link, Route, Routes } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import AppRouter from '@/AppRouter';
import ToastContainer from '@/components/common/ToastContainer';
import Modal from '@/components/ui/Modal';
import SlideOver, { SlideOverClose, SlideOverTitle } from '@/components/ui/SlideOver';
import CompactTable from '@/components/campaign/compact/CompactTable';
import { COMPACT_TABS, type CompactTab } from '@/components/campaign/compact/BottomBar';
import { TableHosts } from '@/components/campaign/tableHosts';
import CharacterSheetViewerModal from '@/components/character/CharacterSheetViewerModal';
import { fantasyD20Character } from '@/components/character-sheets/fantasy-d20/__tests__/fantasyD20Fixture';
import { LayoutProvider } from '@/contexts/LayoutContext';
import { ToastProvider, useToast } from '@/contexts/ToastContext';
import { useAccessRevoked } from '@/hooks/useAccessRevoked';
import { useLeaveGuard } from '@/hooks/useLeaveGuard';
import { useUnsavedWorkGuard } from '@/hooks/useUnsavedWorkGuard';
import { useGameStore } from '@/stores/gameStore';
import { goBack, historySettles } from '@/test/leavingAPage';
import { CampaignStatus, type AccessRevoked, type Campaign, type CampaignMembership, type Character } from '@/types';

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

const campaign = { id: 'c1', name: 'The Sunken Crown', status: CampaignStatus.ACTIVE, ownerId: 'owner', memberships: [], characters: [] } as unknown as Campaign;
const character: Character = { ...fantasyD20Character(), userId: 'owner' };
const membership = { userId: 'owner', campaignId: 'c1', role: 'PLAYER', characterIds: [] } as unknown as CampaignMembership;

/** The windows of the page, each opened by a button of the Party content, over its sheet on a phone. */
const WINDOWS = ['a panel', 'a question', "a character's sheet"] as const;
type Window = (typeof WINDOWS)[number];

let endTable: (revoked: AccessRevoked) => void;
let hold: (held: boolean) => void;
let say: ReturnType<typeof useToast>['showToast'];

function CampaignPage({ compact }: { compact: boolean }) {
  endTable = useAccessRevoked();
  say = useToast().showToast;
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

function App({ compact }: { compact: boolean }) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <ToastContainer />
        <AppRouter>
          <Routes>
            <Route path="/dashboard" element={<><h1>Dashboard</h1><Link to="/campaigns/c1">The Sunken Crown</Link></>} />
            <Route path="/campaigns/c1" element={<CampaignPage compact={compact} />} />
            <Route path="*" element={<h1>Elsewhere</h1>} />
          </Routes>
        </AppRouter>
      </ToastProvider>
    </QueryClientProvider>
  );
}

/** The table, opened from the dashboard. */
function arrive(compact: boolean) {
  window.history.pushState({}, '', '/dashboard');
  render(<App compact={compact} />);
  fireEvent.click(screen.getByRole('link', { name: 'The Sunken Crown' }));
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
const remove = () => act(() => endTable({ campaignId: 'c1', reason: 'removed', message: 'The table has ended.' }));

beforeEach(() => { act(() => { useGameStore.getState().clearGameState(); }); });
afterEach(async () => {
  cleanup();
  await act(historySettles);
});

it.each([
  { layout: 'a desktop', compact: false, what: 'map' },
  { layout: 'a phone', compact: true, what: 'party' },
  { layout: 'a phone', compact: true, what: "a character's sheet" },
] as const)('goes to the dashboard on $layout with $what open, and Back does not show the campaign', async ({ compact, what }) => {
  arrive(compact);
  openIt(what, compact);
  await settle();
  remove();
  expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument();
  expect(screen.getByText('The table has ended.')).toBeInTheDocument();
  await act(goBack);
  expect(window.location.pathname).toBe('/dashboard');
  expect(screen.queryByText('The table')).toBeNull();
});

it.each([['a desktop', false], ['a phone', true]] as const)('stays on %s while changes are not saved, and goes once they are', async (_layout, compact) => {
  const stillOpen = () => screen.queryByText(/Your unsaved changes are still open/);
  arrive(compact);
  openIt('party', compact);
  act(() => hold(true));
  await settle();
  remove();
  expect(stillOpen()).toBeInTheDocument();
  expect(window.location.pathname).toBe('/campaigns/c1');

  act(() => hold(false));
  await waitFor(() => expect(window.location.pathname).toBe('/dashboard'));
  await waitFor(() => expect(stillOpen()).toBeNull());
  await act(goBack);
  expect(screen.queryByText('The table')).toBeNull();
});

it('comes back from another page with one Back, though a sheet was open', async () => {
  arrive(true);
  openIt('party', true);
  await settle();
  fireEvent.click(screen.getByRole('link', { name: 'To the profile' }));
  await waitFor(() => expect(window.location.pathname).toBe('/profile'));
  await settle();
  await act(goBack);
  expect(window.location.pathname).toBe('/campaigns/c1');
});

it("keeps messages clear of the buttons at the top of a character's sheet, and shows the newest alone at its foot", async () => {
  const css = await import('@/index.css?raw');
  // Those for a computer. The phone's, indented in its media query, are left out: jsdom would take them for any width.
  const rules = css.default.match(/^body:has\(\[data-sheet-window\]\)[^{]*\{[^}]*\}/gm) ?? [];
  const style = document.createElement('style');
  style.textContent = `[data-toasts] { top: 1rem; } ${rules.join(' ')}`;
  document.head.append(style);
  try {
    arrive(false);
    act(() => { say('Strength Check: 5'); say('Dexterity Check: 9'); });
    const top = () => getComputedStyle(screen.getByLabelText('Notifications')).top;
    expect(top()).toBe('16px');
    expect(screen.getByText('Strength Check: 5')).toBeVisible();
    openIt("a character's sheet", false);
    expect(top()).toBe('auto');
    expect(screen.getByText('Strength Check: 5')).not.toBeVisible();
    expect(screen.getByText('Dexterity Check: 9')).toBeVisible();
  } finally {
    style.remove();
  }
});

it("cuts the message of a roll to the two lines a sheet's bar holds, still whole to be read out, and no other message", async () => {
  const css = await import('@/index.css?raw');
  const style = document.createElement('style');
  // Those for a computer alone, then with the phone's, which are indented in their media query.
  const [computer, all] = [/^body:has\(\[data-sheet-window\]\)[^{]*\{[^}]*\}/gm, /^ *body:has\(\[data-sheet-window\]\)[^{]*\{[^}]*\}/gm]
    .map((rules) => (css.default.match(rules) ?? []).join(' '));
  style.textContent = computer;
  document.head.append(style);
  try {
    arrive(false);
    const long = `${'Longsword of the Seventh Lantern '.repeat(5)}Attack: 17`;
    act(() => { say(long); say('Not saved', 'error'); say('Save your changes', 'warning'); say('Saved', 'success'); });
    const cut = () => screen.getAllByRole('alert', { hidden: true }).map((message) => getComputedStyle(message.querySelector('p') ?? message))
      .map((text) => [text.getPropertyValue('-webkit-line-clamp'), text.overflow]);
    const whole = ['none', 'visible'];
    expect(cut()).toEqual([whole, whole, whole, whole]);
    openIt("a character's sheet", false);
    expect(cut()).toEqual([['2', 'hidden'], whole, whole, whole]);
    style.textContent = all;
    expect(cut()).toEqual([['2', 'hidden'], whole, whole, whole]);
    expect(screen.getByText(long).closest('[role="alert"]')).toHaveTextContent(long);
  } finally {
    style.remove();
  }
});

it('keeps an error in sight over a sheet while its time lasts, with the newest message after it', async () => {
  const css = await import('@/index.css?raw');
  const style = document.createElement('style');
  style.textContent = (css.default.match(/^body:has\(\[data-sheet-window\]\)[^{]*\{[^}]*\}/gm) ?? []).join(' ');
  document.head.append(style);
  try {
    arrive(false);
    openIt("a character's sheet", false);
    act(() => { say('Strength Check: 5'); say('Roll not made', 'error'); say('Dexterity Check: 9'); say('Wisdom Check: 12'); });
    const inSight = () => screen.getAllByText(/Check|Roll|[Ss]ave/).filter((message) => getComputedStyle(message.closest('[data-toasts] > *') ?? message).display !== 'none').map((message) => message.textContent);
    expect(inSight()).toEqual(['Roll not made']);
    act(() => { say('Save not made', 'error'); });
    expect(inSight()).toEqual(['Save not made']);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss notification: Save not made' }));
    await waitFor(() => expect(inSight()).toEqual(['Roll not made']));
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss notification: Roll not made' }));
    await waitFor(() => expect(inSight()).toEqual(['Wisdom Check: 12']));
    // Only a roll waits: any other message takes the place of an error.
    act(() => { say('Roll not made', 'error'); say('The save went through', 'success'); });
    expect(inSight()).toEqual(['The save went through']);
  } finally {
    style.remove();
  }
});

/** The rules of index.css for messages over a side panel: those for any width with those of one media query, whose width jsdom would not go by. */
async function sidePanelRules(width: '>=' | '<') {
  const css = (await import('@/index.css?raw')).default;
  const [, query = ''] = css.split(`@media (width ${width} theme(--breakpoint-lg)) {`);
  const rules = (text: string, rule: RegExp) => (text.match(rule) ?? []).join(' ');
  return `${rules(css, /^body[^{}]*\[data-slide-over[^{}]*\{[^}]*\}/gm)} ${rules(query.split('\n}')[0], /^ +body[^{}]*\{[^}]*\}/gm)}`;
}

it('stands messages beside a side panel on a wide screen, each roll in two lines at most', async () => {
  const style = document.createElement('style');
  style.textContent = `[data-toasts] { top: 1rem; right: 1rem; } ${await sidePanelRules('>=')}`;
  document.head.append(style);
  try {
    arrive(false);
    openIt('a panel', false);
    act(() => { say('Not saved', 'error'); say('Strength Check: 5'); });
    const place = () => getComputedStyle(screen.getByLabelText('Notifications'));
    // The widest side panel is 42rem, 672px.
    expect([place().top, place().right]).toEqual(['16px', '688px']);
    expect(screen.getByText('Not saved')).toBeVisible();
    expect(screen.getByText('Strength Check: 5')).toBeVisible();
    const cut = (text: string) => getComputedStyle(screen.getByText(text)).getPropertyValue('-webkit-line-clamp');
    expect([cut('Not saved'), cut('Strength Check: 5')]).toEqual(['none', '2']);

    // One from the other edge leaves them their usual place.
    document.querySelector('[data-slide-over]')?.setAttribute('data-slide-over', 'left');
    expect(place().right).toBe('16px');
  } finally {
    style.remove();
  }
});

it('leaves a side panel its size on a narrow screen, where one message at a time stands at the foot', async () => {
  const style = document.createElement('style');
  style.textContent = `[data-toasts] { top: 1rem; } [data-slide-over] { height: 100%; } ${await sidePanelRules('<')}`;
  document.head.append(style);
  try {
    arrive(true);
    openIt('a panel', true);
    act(() => { say('Strength Check: 5'); say('Not saved', 'error'); say('Dexterity Check: 9'); });
    expect(getComputedStyle(screen.getByRole('dialog', { name: 'Map Library' })).height).toBe('100%');
    const place = getComputedStyle(screen.getByLabelText('Notifications'));
    expect([place.top, place.bottom]).toEqual(['auto', '0px']);
    expect(screen.getByText('Strength Check: 5')).not.toBeVisible();
    expect(screen.getByText('Not saved')).toBeVisible();
    expect(screen.getByText('Dexterity Check: 9')).not.toBeVisible();
  } finally {
    style.remove();
  }
});

it('leaves room for a message at the end of what every side panel scrolls, on a narrow screen alone', async () => {
  // jsdom has no layout and no ::after: the rule and its places are read.
  const css = (await import('@/index.css?raw')).default;
  const rule = /^ *\[data-panel-end\]::after \{[^}]*\}/gm;
  const [, narrow = ''] = css.split('@media (width < theme(--breakpoint-lg)) {\n  body:has([data-slide-over])');
  expect(css.match(rule)).toHaveLength(1);
  expect(narrow.split('\n}')[0]?.match(rule)?.[0]).toMatch(/content: '';\s+display: block;\s+height: 4\.5rem;/);

  const sources = import.meta.glob<string>(['/src/**/*.tsx', '!/src/**/__tests__/**'], { query: '?raw', import: 'default', eager: true });
  const ends = Object.entries(sources)
    .filter(([, source]) => /<SlideOver\s/.test(source))
    .map(([file, source]) => [file.split('/').pop(), source.match(/ data-panel-end=/g)?.length ?? 0]);
  // The two libraries have a list and a form, each with a scroll of its own.
  expect(Object.fromEntries(ends)).toEqual({
    'AssetDetailPanel.tsx': 1, 'AtmospherePanel.tsx': 1, 'CampaignSettingsModal.tsx': 1, 'CreatureLibrary.tsx': 2, 'MapManager.tsx': 1,
    'NpcQuickEditor.tsx': 1, 'SpiritLayerControls.tsx': 1, 'TokenManager.tsx': 1, 'TokenTemplateLibrary.tsx': 2,
  });
});
