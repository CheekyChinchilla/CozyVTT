/**
 * What the socket client does when the server stops accepting its sign-in.
 *
 * Ending a sign-in (a password change on another device, an admin reset, a
 * restore) ends its live sockets too. The client answered every server-side
 * disconnect by reconnecting, and every new socket was accepted as a
 * transport and then refused as `Unauthorized`; since the attempt counter
 * went back to zero on each transport connect, it never ran out, and the tab
 * kept opening and losing sockets until the user happened to click something
 * that made a REST call. The client now stops at an `Unauthorized` refusal
 * and asks the REST API, whose own handling of a 401 or a required password
 * change sends the user where they need to go, and its attempts only reset
 * once a socket has actually joined.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/** Minimal stand-in for a socket.io Socket. */
class FakeSocket {
  handlers = new Map<string, Set<(data: unknown) => void>>();
  connected = false;

  on(event: string, cb: (data: unknown) => void) {
    if (!this.handlers.has(event)) this.handlers.set(event, new Set());
    this.handlers.get(event)!.add(cb);
  }
  off(event: string, cb?: (data: unknown) => void) {
    if (cb) this.handlers.get(event)?.delete(cb);
    else this.handlers.delete(event);
  }
  removeAllListeners() {
    this.handlers.clear();
  }
  disconnect() {
    this.connected = false;
    this.isStopped = true;
  }
  /** Told to stop: socket.io tries no more by itself. */
  isStopped = false;
  emit() {
    /* outbound, irrelevant here */
  }
  fire(event: string, data?: unknown) {
    for (const cb of this.handlers.get(event) ?? []) cb(data);
  }
}

const sockets: FakeSocket[] = [];

vi.mock('socket.io-client', () => ({
  io: () => {
    const s = new FakeSocket();
    sockets.push(s);
    return s;
  },
}));

const listCampaigns = vi.fn();
const pingSession = vi.fn();
vi.mock('@/services/api', () => {
  const api = { listCampaigns: () => listCampaigns(), pingSession: () => pingSession() };
  return { api, default: api };
});

/** What the page is given of a connection the server refused to open. */
const refusedToOpen = (message: string, status = 403) =>
  Object.assign(new Error('xhr poll error'), { description: status, context: { responseText: JSON.stringify({ code: 4, message }) } });

const current = () => sockets[sockets.length - 1];

type SocketClient = (typeof import('@/services/socket'))['default'];

/** Let the backoff run until the client builds its next socket; false if it never does. */
async function nextSocket(): Promise<boolean> {
  const before = sockets.length;
  for (let i = 0; i < 80; i++) {
    await vi.advanceTimersByTimeAsync(500);
    if (sockets.length > before) return true;
  }
  return false;
}

async function joined(client: SocketClient) {
  const pending = client.connect('campaign-1');
  await Promise.resolve();
  current().fire('connect');
  current().fire('connected');
  current().fire('authenticated');
  await pending;
}

describe('the socket client when the server stops accepting its sign-in', () => {
  let client: SocketClient;

  beforeEach(async () => {
    vi.useFakeTimers();
    sockets.length = 0;
    listCampaigns.mockReset();
    pingSession.mockReset().mockResolvedValue(undefined);
    vi.resetModules();
    client = (await import('@/services/socket')).default;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('stops reconnecting at an Unauthorized refusal and asks the REST API instead', async () => {
    // The API answers 401; its interceptor does the redirect, so here it only rejects.
    listCampaigns.mockRejectedValue(Object.assign(new Error('Request failed with status code 401'), { response: { status: 401 } }));
    await joined(client);

    // The sign-in is ended from elsewhere: the server says why and closes the socket.
    current().fire('error', { message: 'Your password was changed' });
    current().fire('disconnect', 'io server disconnect');
    expect(await nextSocket()).toBe(true);

    // The new socket reaches the server, which no longer knows the sign-in.
    current().fire('connect');
    current().fire('error', { message: 'Unauthorized' });
    current().fire('disconnect', 'io server disconnect');
    expect(await nextSocket()).toBe(false);

    expect(sockets).toHaveLength(2);
    expect(listCampaigns).toHaveBeenCalledTimes(1);
  });

  // A refusal can come from a moment the server could not read its sessions,
  // and the check that follows can fail for the same reason. Only a 401 or a
  // required password change says the sign-in is gone; anything else is asked
  // again, and the client reconnects once the answer is that it is fine.
  it('asks again after a check that fails for any other reason, then reconnects', async () => {
    listCampaigns
      .mockRejectedValueOnce(Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' }))
      .mockRejectedValueOnce(Object.assign(new Error('Request failed with status code 503'), { response: { status: 503 } }))
      .mockResolvedValue({ campaigns: [] });
    await joined(client);

    current().fire('connect');
    current().fire('error', { message: 'Unauthorized' });
    current().fire('disconnect', 'io server disconnect');
    expect(await nextSocket()).toBe(true);

    expect(listCampaigns).toHaveBeenCalledTimes(3);
    expect(sockets).toHaveLength(2);
  });

  // The check counts against the same attempts as the reconnect it leads to,
  // so the last check the budget allowed could succeed and still be thrown
  // away by reconnect() finding the budget spent.
  it('reconnects when only the last check it makes succeeds', async () => {
    const unavailable = () => Object.assign(new Error('Request failed with status code 503'), { response: { status: 503 } });
    for (let i = 0; i < 5; i++) listCampaigns.mockRejectedValueOnce(unavailable());
    listCampaigns.mockResolvedValue({ campaigns: [] });
    await joined(client);

    current().fire('connect');
    current().fire('error', { message: 'Unauthorized' });
    current().fire('disconnect', 'io server disconnect');
    expect(await nextSocket()).toBe(true);

    expect(listCampaigns).toHaveBeenCalledTimes(6);
    expect(sockets).toHaveLength(2);
  });

  // The page's connection status listens on the socket it was handed. A
  // socket the client builds on its own must be announced, or the page keeps
  // showing the old one as disconnected while the new one works.
  it('tells its subscribers once a socket it rebuilt itself has joined', async () => {
    listCampaigns.mockResolvedValue({ campaigns: [] });
    const rebuilt = vi.fn();
    client.onRebuilt(rebuilt);
    await joined(client);

    current().fire('disconnect', 'io server disconnect');
    expect(await nextSocket()).toBe(true);
    expect(rebuilt).not.toHaveBeenCalled();
    current().fire('connect');
    current().fire('connected');
    current().fire('authenticated');
    await vi.advanceTimersByTimeAsync(0);

    expect(rebuilt).toHaveBeenCalledTimes(1);
  });

  it('reconnects as before when the REST API says the sign-in is still good', async () => {
    listCampaigns.mockResolvedValue({ campaigns: [] });
    await joined(client);

    current().fire('connect');
    current().fire('error', { message: 'Unauthorized' });
    current().fire('disconnect', 'io server disconnect');
    expect(await nextSocket()).toBe(true);

    expect(listCampaigns).toHaveBeenCalledTimes(1);
    expect(sockets).toHaveLength(2);
  });

  // The socket can be refused on every handshake while the REST API takes
  // the same sign-in: a proxy that drops the cookie on /socket.io, or a
  // socket address on another site. Each check then succeeds, and each
  // reconnect it leads to has to count, or the page retries for ever.
  it('gives up after its attempts when every socket is refused but every check succeeds', async () => {
    listCampaigns.mockResolvedValue({ campaigns: [] });
    await joined(client);

    for (let i = 0; i < 20; i++) {
      current().fire('connect');
      current().fire('error', { message: 'Unauthorized' });
      current().fire('disconnect', 'io server disconnect');
      if (!(await nextSocket())) break;
    }

    expect(sockets.length).toBeLessThanOrEqual(6);
  });

  it('gives up after its attempts when the server keeps closing a socket before it joins', async () => {
    await joined(client);

    // The server says why before closing, as endLiveSockets does; that
    // error is what lets the next attempt start.
    for (let i = 0; i < 20; i++) {
      current().fire('connect');
      current().fire('error', { message: 'Server is restarting' });
      current().fire('disconnect', 'io server disconnect');
      if (!(await nextSocket())) break;
    }

    // The first socket, the one rebuilt when that joined socket was closed
    // (a restart closes joined sockets, and is retried for as long as it
    // takes), and at most five retries of sockets refused before joining,
    // however long it goes on.
    expect(sockets.length).toBeLessThanOrEqual(7);
  });

  // The server refuses a sign-in that has ended as the connection opens, so
  // there is no `error` event and no disconnect: only a failure to connect.
  it('asks the REST API where the connection was refused as it opened, and tries no more', async () => {
    listCampaigns.mockRejectedValue(Object.assign(new Error('Request failed with status code 401'), { response: { status: 401 } }));
    await joined(client);

    current().fire('connect_error', refusedToOpen('Unauthorized'));
    expect(current().isStopped).toBe(true);
    expect(await nextSocket()).toBe(false);

    expect(listCampaigns).toHaveBeenCalledTimes(1);
    expect(sockets).toHaveLength(1);
  });

  it('does so for the page’s first connection too, whose connect fails', async () => {
    listCampaigns.mockRejectedValue(Object.assign(new Error('Request failed with status code 401'), { response: { status: 401 } }));
    const pending = client.connect('campaign-1');
    const failed = expect(pending).rejects.toThrow('xhr poll error');
    current().fire('connect_error', refusedToOpen('Unauthorized'));
    await failed;

    expect(listCampaigns).toHaveBeenCalledTimes(1);
    expect(await nextSocket()).toBe(false);
  });

  it('connects again where the sign-in it was refused for is good, a few times', async () => {
    listCampaigns.mockResolvedValue({ campaigns: [] });
    await joined(client);

    current().fire('connect_error', refusedToOpen('Unauthorized'));
    expect(await nextSocket()).toBe(true);
    for (let i = 0; i < 20; i++) {
      current().fire('connect_error', refusedToOpen('Unauthorized'));
      if (!(await nextSocket())) break;
    }

    expect(sockets).toHaveLength(6);
  });

  // Over WebSocket alone, or past a proxy that answers for itself, a page is
  // not told why: socket.io goes on trying, and an ended sign-in still has to
  // lead to the sign-in page.
  it.each([
    ['no reason', Object.assign(new Error('websocket error'), { description: {} })],
    ['another reason', refusedToOpen('The instance is being restored from a backup.')],
    ['a proxy’s page', Object.assign(new Error('xhr poll error'), { description: 403, context: { responseText: '<html>Forbidden</html>' } })],
    ['a server that failed', refusedToOpen('Unauthorized', 502)],
  ])('leaves it to socket.io where a connection fails for %s, and asks about the sign-in once a minute', async (_why, failure) => {
    await joined(client);

    for (let second = 0; second < 90; second += 10) {
      current().fire('connect_error', failure);
      await vi.advanceTimersByTimeAsync(10_000);
    }

    expect(pingSession).toHaveBeenCalledTimes(2);
    expect(current().isStopped).toBe(false);
    expect(listCampaigns).not.toHaveBeenCalled();
    expect(sockets).toHaveLength(1);
  });
});
