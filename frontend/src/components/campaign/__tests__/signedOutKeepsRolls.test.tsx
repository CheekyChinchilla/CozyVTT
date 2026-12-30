/**
 * A dice formula, and a note, of somebody who turns out to be signed out.
 *
 * The page went to sign-in with what was in the Dice panel's boxes or in a
 * roll menu's, and a roll menu closed on a roll the server refused. They stay,
 * and the same roll is made once the browser is signed in again. A note that
 * could not be saved was lost by going to another page of the app, which asks
 * first now. Through the real socket and API clients, with socket.io and the
 * transport stood in for, as in chatSignedOut.test.tsx.
 */
import type { ReactElement } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router';
import { expectOnlyTheNotice, wordsOnScreen } from '@/test/onlyTheNotice';
import { standInServer, type Asked, type ServerStandIn } from '@/test/serverStandIn';
import { hasUnsavedWork } from '@/services/unsavedWork';
import { TokenLayer, TokenType, type Token } from '@/types';

type Handler = (...args: unknown[]) => void;
interface Roll { expression: string; characterName?: string; purpose?: string; secret?: boolean }

class FakeEmitter {
  handlers = new Map<string, Set<Handler>>();
  on(event: string, cb: Handler) {
    this.handlers.set(event, (this.handlers.get(event) ?? new Set()).add(cb));
    return this;
  }
  off(event: string, cb?: Handler) {
    if (cb) this.handlers.get(event)?.delete(cb);
    else this.handlers.delete(event);
    return this;
  }
  removeAllListeners() {
    this.handlers.clear();
    return this;
  }
  fire(event: string, ...args: unknown[]) {
    for (const cb of [...(this.handlers.get(event) ?? [])]) cb(...args);
  }
}

/** A socket.io Socket whose server answers each roll with `answer`. */
class FakeSocket extends FakeEmitter {
  connected = false;
  io = new FakeEmitter();
  disconnect() {
    this.connected = false;
    return this;
  }
  timeout() {
    return { emit: (_event: string, data: Roll, done: (error: null, answer: object) => void) => { rolls.push(data); done(null, answer()); } };
  }
  emit() {
    return true;
  }
}

const sockets: FakeSocket[] = [];
const rolls: Roll[] = [];
let answer: () => object;
vi.mock('socket.io-client', () => ({ io: () => { sockets.push(new FakeSocket()); return sockets[sockets.length - 1]; } }));
const loadPage = vi.fn();
vi.mock('@/services/pageLoad', () => ({ loadPage: (url: string) => loadPage(url) }));
const auth = { user: { id: 'me', displayName: 'Me' } };
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }));
const toasts = { showToast: vi.fn() };
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => toasts }));
const table = { userRole: 'PLAYER', campaign: { id: 'camp-1', status: 'ACTIVE', memberships: [], characters: [] } };
vi.mock('@/contexts/CampaignContext', () => ({ useCampaign: () => table }));

import DiceRoller from '../DiceRoller';
import NpcRollPicker from '../NpcRollPicker';
import PersonalNotes from '../PersonalNotes';
import TableRefusals from '../TableRefusals';
import ConnectionStatus from '@/components/ConnectionStatus';
import { useWebSocket, WebSocketProvider } from '@/contexts/WebSocketContext';
import { useAccessRevoked } from '@/hooks/useAccessRevoked';
import { useLeavePage } from '@/hooks/useLeaveGuard';
import { useTableRoll } from '@/hooks/useTableRoll';

const at = '2026-01-01T00:00:00.000Z';
const notes = [{ id: 'n-1', title: 'Clues', createdAt: at, updatedAt: at }];
function answers({ path, body }: Asked): unknown {
  if (path.includes('/notes/')) return { note: { ...notes[0], content: 'As it was', ...(body as object | undefined) } };
  if (path.endsWith('/notes')) return { notes };
  if (path.includes('/macros')) return { macros: [] };
  return { rolls: [], diceRolls: [] };
}

/** What the header says of the connection, beside the notice. */
const CONNECTION = ['Signed out', 'Sign in'];
const REFUSED = { ok: false, error: 'Not authenticated to a campaign' };
const current = () => sockets[sockets.length - 1];
const join = () => act(async () => {
  current().connected = true;
  current().fire('connect');
  current().fire('authenticated', { campaignId: 'camp-1' });
  await Promise.resolve();
});
/** The server ends the sign-in, tells the page and closes its connection. */
const endSignIn = () => act(async () => {
  server.signedIn = false;
  const ended = current();
  ended.fire('campaign.access.revoked', { campaignId: 'camp-1', reason: 'signed-out', message: 'You signed out.' });
  ended.connected = false;
  ended.fire('disconnect', 'io server disconnect');
  await Promise.resolve();
});
/** Signed in in another tab, and back on this page, which connects again. */
async function comeBackSignedIn() {
  const before = sockets.length;
  server.signedIn = true;
  act(() => { window.dispatchEvent(new Event('focus')); });
  await waitFor(() => expect(sockets.length).toBeGreaterThan(before));
  await join();
  await screen.findByText('Connected');
}

let server: ServerStandIn;

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { value: () => undefined, configurable: true });
});

beforeEach(() => {
  sockets.length = 0;
  rolls.length = 0;
  loadPage.mockReset();
  answer = () => ({ ok: true, id: `r-${rolls.length}` });
  window.history.pushState({}, '', '/campaigns/camp-1');
  server = standInServer(answers);
});

afterEach(() => {
  server.restore();
  window.history.pushState({}, '', '/');
});

function Page({ children }: { children: ReactElement }) {
  useAccessRevoked();
  const leavePage = useLeavePage();
  return <><ConnectionStatus /><button type="button" onClick={() => leavePage('/dashboard')}>To the dashboard</button>{children}</>;
}
async function openTable(panel: ReactElement) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/campaigns/camp-1']}>
        <Routes>
          <Route path="/campaigns/:id" element={<WebSocketProvider><Page>{panel}</Page></WebSocketProvider>} />
          <Route path="/dashboard" element={<p>The dashboard</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  await waitFor(() => expect(sockets).toHaveLength(1));
  await join();
  await screen.findByText('Connected');
}
const write = (box: HTMLElement, value: string) => fireEvent.change(box, { target: { value } });

describe('the Dice panel', () => {
  const formula = () => screen.getByLabelText<HTMLInputElement>('Dice expression');
  const roll = () => fireEvent.click(screen.getByRole('button', { name: /^Roll/ }));
  beforeEach(() => openTable(<DiceRoller />));

  it('keeps the formula, whom it is for and what for, and rolls it once signed in again', async () => {
    write(formula(), '4d6kh3+2');
    write(screen.getByLabelText('Character name'), 'Tamsin');
    write(screen.getByLabelText('Purpose'), 'Climbing the weir');
    toasts.showToast.mockClear();
    const before = wordsOnScreen();
    await endSignIn();

    await expectOnlyTheNotice(before, toasts.showToast, CONNECTION);
    expect(loadPage).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: 'Sign in in a new tab' })).toHaveAttribute('target', '_blank');
    expect(formula().value).toBe('4d6kh3+2');

    await comeBackSignedIn();
    expect(screen.queryByRole('link', { name: 'Sign in in a new tab' })).toBeNull();
    roll();
    await waitFor(() => expect(rolls).toHaveLength(1));
    expect(rolls[0]).toMatchObject({ expression: '4d6kh3+2', characterName: 'Tamsin', purpose: 'Climbing the weir' });
    // Rolled, it holds the page no longer.
    await waitFor(() => expect(hasUnsavedWork()).toBe(false));
  });

  it('keeps a secret roll that was refused as it was sent a secret one', async () => {
    answer = () => REFUSED;
    write(formula(), '1d100');
    fireEvent.click(screen.getByRole('checkbox', { name: /Secret/ }));
    roll();
    await screen.findByText('Not authenticated to a campaign');
    await endSignIn();
    expect(loadPage).not.toHaveBeenCalled();
    expect(formula().value).toBe('1d100');

    answer = () => ({ ok: true, id: 'r-1' });
    await comeBackSignedIn();
    roll();
    await waitFor(() => expect(rolls).toHaveLength(2));
    expect(rolls.map(({ expression, secret }) => [expression, secret])).toEqual([['1d100', true], ['1d100', true]]);
  });

  it('goes to sign-in as before with nothing typed, or once it is rolled', async () => {
    write(formula(), '1d8');
    roll();
    await waitFor(() => expect(rolls).toHaveLength(1));
    await waitFor(() => expect(hasUnsavedWork()).toBe(false));
    await endSignIn();
    await waitFor(() => expect(loadPage).toHaveBeenCalledWith('/auth/login?next=%2Fcampaigns%2Fcamp-1'));
  });
});

describe('a roll typed in a roll menu', () => {
  const token: Token = {
    id: 'tok-1', name: 'Heron', characterId: null, imageUrl: '', position: { x: 0, y: 0 }, size: { width: 1, height: 1 }, layer: TokenLayer.TOKEN, visible: true,
    controlledBy: null, rotation: 0, conditions: [], metadata: {}, type: TokenType.NPC, disposition: null, hp: null, showHpBar: false, notes: '', initiative: null, obscured: false,
  };
  const closed = vi.fn();
  function Menu() {
    const { socket } = useWebSocket();
    const tableRoll = useTableRoll(socket);
    return (
      <>
        <TableRefusals />
        <NpcRollPicker token={token} gameSystem={null} anchorX={0} anchorY={0} onClose={closed}
          onRoll={(expression, purpose, characterName) => tableRoll({ expression, purpose, characterName })} />
      </>
    );
  }
  const formula = () => screen.getByPlaceholderText<HTMLInputElement>('e.g. 2d6+3');
  const roll = () => fireEvent.click(screen.getByTitle('Roll'));

  it('stays in the menu when it is refused, and is made once signed in again', async () => {
    closed.mockReset();
    await openTable(<Menu />);
    answer = () => REFUSED;
    write(formula(), '3d8+1');
    write(screen.getByPlaceholderText(/^Label/), 'Falling rock');
    roll();
    await waitFor(() => expect(toasts.showToast).toHaveBeenCalledWith(expect.stringContaining('Roll not made'), 'error'));
    toasts.showToast.mockClear();
    const before = wordsOnScreen();
    await endSignIn();
    await expectOnlyTheNotice(before, toasts.showToast, CONNECTION);
    expect(closed).not.toHaveBeenCalled();
    expect(loadPage).not.toHaveBeenCalled();
    expect(formula().value).toBe('3d8+1');
    expect(screen.getByRole('link', { name: 'Sign in in a new tab' })).toBeInTheDocument();
    // Pressed again, the notice has said why already.
    roll();
    await expectOnlyTheNotice(before, toasts.showToast, CONNECTION);

    answer = () => ({ ok: true, id: 'r-1' });
    await comeBackSignedIn();
    roll();
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1));
    expect(rolls.map(({ expression, purpose }) => [expression, purpose])).toEqual([['3d8+1', 'Falling rock'], ['3d8+1', 'Falling rock']]);
  });

  it('is made once however often Roll is pressed before the answer', async () => {
    closed.mockReset();
    await openTable(<Menu />);
    write(formula(), '3d8+1');
    roll();
    roll();
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1));
    expect(rolls).toHaveLength(1);
  });
});

describe('a note, with another page of the app asked for', () => {
  const contentBox = () => screen.getByLabelText<HTMLTextAreaElement>('Note content');
  const leave = () => fireEvent.click(screen.getByRole('button', { name: 'To the dashboard' }));
  const saves = () => server.requests('PUT', '/notes/n-1').map(({ body }) => (body as { content: string }).content);

  beforeEach(async () => {
    // A clock that goes by itself, for the waits, and may be put forward.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await openTable(<PersonalNotes />);
    await screen.findByRole('option', { name: 'Clues' });
    fireEvent.change(screen.getByLabelText('Choose a note'), { target: { value: 'n-1' } });
    await waitFor(() => expect(contentBox().value).toBe('As it was'));
    await act(() => new Promise((resolve) => { setTimeout(resolve, 0); }));
    write(contentBox(), 'The ferryman lied.');
  });

  afterEach(() => { vi.useRealTimers(); });

  it('is saved on the way, and nothing is asked', async () => {
    leave();
    await screen.findByText('The dashboard');
    expect(saves()).toContain('The ferryman lied.');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('is asked about while signed out, and stays with the page on Stay', async () => {
    server.signedIn = false;
    leave();
    await screen.findByRole('dialog', { name: 'Leave without your note?' });
    fireEvent.click(screen.getByRole('button', { name: 'Stay' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(contentBox().value).toBe('The ferryman lied.');
    expect(screen.queryByText('The dashboard')).toBeNull();
    expect(loadPage).not.toHaveBeenCalled();

    leave();
    await screen.findByRole('dialog', { name: 'Leave without your note?' });
    fireEvent.click(screen.getByRole('button', { name: 'Leave' }));
    await screen.findByText('The dashboard');
  });

  it('is saved, and the page left, once signed in again with the question up', async () => {
    server.signedIn = false;
    leave();
    await screen.findByRole('dialog', { name: 'Leave without your note?' });
    const refused = saves().length;
    server.signedIn = true;
    await waitFor(() => { window.dispatchEvent(new Event('focus')); expect(screen.getByText('The dashboard')).toBeInTheDocument(); });
    expect(saves().length).toBeGreaterThan(refused);
  });

  it('is asked about on the browser’s Back once a save was refused', async () => {
    server.signedIn = false;
    write(contentBox(), 'The ferryman lied twice.');
    // Saved after a pause in the typing.
    await act(() => vi.advanceTimersByTimeAsync(1200));
    await waitFor(() => expect(saves()).toContain('The ferryman lied twice.'));
    await screen.findByText(/signed out/i, { selector: 'p' });
    act(() => { window.history.back(); });
    await screen.findByRole('dialog', { name: 'Leave without your note?' });
    fireEvent.click(screen.getByRole('button', { name: 'Stay' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(contentBox().value).toBe('The ferryman lied twice.');
  });
});
