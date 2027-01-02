/**
 * A chat message typed by somebody who turns out to be signed out.
 *
 * The page went to sign-in as the server ended the connection, and with it
 * what was in the chat box, or in the log as Not sent. It now stays, says so
 * in the chat and at the top of the page, connects again by itself once the
 * browser is signed in, and sends the same message. End to end through the
 * real socket and API clients, with socket.io and the transport stood in for.
 */
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router';
import { expectOnlyTheNotice, wordsOnScreen } from '@/test/onlyTheNotice';
import { standInServer, type ServerStandIn } from '@/test/serverStandIn';

type Handler = (...args: unknown[]) => void;
type Sent = { content: string; clientId: string };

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

/** A socket.io Socket whose server answers each chat message with `answer`. */
class FakeSocket extends FakeEmitter {
  connected = false;
  io = new FakeEmitter();
  disconnect() {
    this.connected = false;
    return this;
  }
  timeout() {
    return { emit: (_event: string, data: Sent, done: (error: null, answer: object) => void) => { sent.push(data); done(null, answer()); } };
  }
  emit() {
    return true;
  }
}

const sockets: FakeSocket[] = [];
const sent: Sent[] = [];
let answer: () => object;
vi.mock('socket.io-client', () => ({ io: () => { sockets.push(new FakeSocket()); return sockets[sockets.length - 1]; } }));
const loadPage = vi.fn();
vi.mock('@/services/pageLoad', () => ({ loadPage: (url: string) => loadPage(url) }));
const auth = { user: { id: 'me', displayName: 'Me' } };
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }));
const toasts = { showToast: vi.fn() };
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => toasts }));
const table = { userRole: 'PLAYER', campaign: { id: 'camp-1', status: 'ACTIVE', memberships: [], characters: [], chatCooldownEnabled: false } };
vi.mock('@/contexts/CampaignContext', () => ({ useCampaign: () => table }));

import ChatPanel from '../ChatPanel';
import ConnectionStatus from '@/components/ConnectionStatus';
import { WebSocketProvider } from '@/contexts/WebSocketContext';
import { useAccessRevoked } from '@/hooks/useAccessRevoked';

function Table() {
  useAccessRevoked();
  return <><ConnectionStatus /><ChatPanel /></>;
}

/** What the header says of the connection, beside the notice. */
const CONNECTION = ['Signed out', 'Sign in'];
const REFUSED = { ok: false, error: 'Not authenticated to a campaign' };
const current = () => sockets[sockets.length - 1];
const box = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Chat message' });
const type = (text: string) => fireEvent.change(box(), { target: { value: text } });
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

let server: ServerStandIn;

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { value: () => undefined, configurable: true });
});

beforeEach(async () => {
  sockets.length = 0;
  sent.length = 0;
  loadPage.mockReset();
  answer = () => ({ ok: true, id: `m-${sent.length}` });
  window.history.pushState({}, '', '/campaigns/camp-1');
  server = standInServer(() => ({ messages: [], pagination: { hasMore: false, nextCursor: null } }));
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/campaigns/camp-1']}>
        <Routes><Route path="/campaigns/:id" element={<WebSocketProvider><Table /></WebSocketProvider>} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  await waitFor(() => expect(sockets).toHaveLength(1));
  await join();
  await screen.findByText('Connected');
});

afterEach(() => {
  server.restore();
  window.history.pushState({}, '', '/');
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

it('keeps what is in the box, and sends it once signed in again', async () => {
  type('The bridge is out.');
  toasts.showToast.mockClear();
  const before = wordsOnScreen();
  await endSignIn();

  await expectOnlyTheNotice(before, toasts.showToast, CONNECTION);
  expect(loadPage).not.toHaveBeenCalled();
  expect(box().value).toBe('The bridge is out.');
  expect(screen.getByText('Signed out')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('target', '_blank');

  await comeBackSignedIn();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(box().value).toBe('The bridge is out.');
  fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
  await waitFor(() => expect(sent.map(({ content }) => content)).toEqual(['The bridge is out.']));
  await waitFor(() => expect(screen.queryByText('sending…')).toBeNull());
  expect(screen.getAllByText('The bridge is out.')).toHaveLength(1);
});

it('keeps one that was refused as it was sent, and sends it again under the same name', async () => {
  answer = () => REFUSED;
  type('The bridge is out.');
  fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
  await screen.findByText(/Not sent/);
  await endSignIn();

  expect(loadPage).not.toHaveBeenCalled();
  expect(screen.getByText('The bridge is out.')).toBeInTheDocument();

  answer = () => ({ ok: true, id: 'm-1' });
  await comeBackSignedIn();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await waitFor(() => expect(screen.queryByText(/Not sent/)).toBeNull());
  expect(sent).toHaveLength(2);
  expect(sent[1]).toMatchObject({ content: 'The bridge is out.', clientId: sent[0].clientId });
});

it('goes to sign-in as before with nothing typed', async () => {
  await endSignIn();
  await waitFor(() => expect(loadPage).toHaveBeenCalledWith('/auth/login?next=%2Fcampaigns%2Fcamp-1'));
});

it('leaves the campaign as before when its writer was taken out of it, since they cannot send it any more', async () => {
  type('The bridge is out.');
  await act(async () => {
    current().fire('campaign.access.revoked', { campaignId: 'camp-1', reason: 'removed', message: 'You were removed from this campaign.' });
    await Promise.resolve();
  });
  expect(toasts.showToast).toHaveBeenCalledWith('You were removed from this campaign.', 'warning', 10_000);
  expect(screen.queryByRole('textbox', { name: 'Chat message' })).toBeNull();
});
