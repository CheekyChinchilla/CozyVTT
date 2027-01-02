/**
 * WebSocket Test Server Factory
 *
 * Boots a real HTTP + Socket.io server with the production event handlers
 * (`registerEventHandlers`) and the same session-sharing mechanism as
 * production (`io.engine.use(sessionMiddleware)`), but with:
 * - A memory session store (no PostgreSQL session table needed)
 * - A test-only `/test/login-as` route that seeds `req.session.userId`
 *   directly, bypassing the real auth routes (rate limits, password
 *   hashing, MFA) — socket authentication only reads `session.userId`
 * - An ephemeral port so suites can run in parallel
 *
 * Tests written against this harness assert WIRE behavior (event names,
 * payloads, permission errors, persistence) rather than handler internals,
 * so they survive the planned events.ts split unchanged.
 */

import express from 'express';
import type { Request, Response } from 'express';
import session, { type SessionData } from 'express-session';
import { createServer, Server as HTTPServer, IncomingMessage, ServerResponse } from 'http';
import { Server as IOServer } from 'socket.io';
import { AddressInfo } from 'net';
import request from 'supertest';
import { io as ioc, Socket as ClientSocket } from 'socket.io-client';
import { registerEventHandlers } from '../../websocket/events';
import { setSocketInstance } from '../../websocket/utils';
import { countConnections, HANDSHAKE, hearErrorsWhileOpening } from '../../websocket/handshake';
import { RateLimiter, SOCKET_CEILINGS } from '../../websocket/shared';
import { startSignInSweep } from '../../websocket/signInSweep';
import { atRest, watchTheServer } from './atRest';
import { ON_ITS_WAY_MS, soon } from './soon';

/** What the server asks each client for in `quiet`, which answers at once. A client is sent it after all it was sent before. */
export const ARE_YOU_THERE = 'test:are-you-there';

/** How far the limits on how often a person may do something are ahead of the clock, in milliseconds (`later`). */
let ahead = 0;
const { checkAll, giveBack } = RateLimiter.prototype;
Object.assign(RateLimiter.prototype, {
  checkAll(this: RateLimiter, key: string, windows: Parameters<typeof checkAll>[1], now = Date.now()) { return checkAll.call(this, key, windows, now + ahead); },
  giveBack(this: RateLimiter, key: string, at: number) { giveBack.call(this, key, at + ahead); },
});

/** How a try to connect ended. */
export interface Attempt {
  /** The server let it in, and said so with `connected`. */
  isIn: boolean;
  /** The connection opened, whether or not it was ended then. */
  hasOpened: boolean;
  /** What it was told of why not. A WebSocket the server does not open is told nothing. */
  message?: string;
}

export interface WsTestServer {
  httpServer: HTTPServer;
  io: IOServer;
  url: string;
  /** Create a session for the given user id and return its cookie header value. */
  loginAs(userId: string): Promise<string>;
  /**
   * Create a session holding exactly these fields and return its cookie, for
   * the states a sign-in passes through (MFA pending, a password change due).
   */
  sessionWith(fields: Partial<SessionData>): Promise<string>;
  /** Connect a socket.io client carrying the given session cookie. Resolves on the server's 'connected' ack. */
  connectClient(cookie: string): Promise<ClientSocket>;
  /** Try to connect, with a session's cookie or none, and say how it ended. */
  attempt(cookie?: string, how?: { transport?: 'websocket' | 'polling'; headers?: Record<string, string> }): Promise<Attempt>;
  /** End the sign-in the given cookie belongs to, in the server's session store. */
  logout(cookie: string): Promise<void>;
  /** Connect + emit 'authenticate' for a campaign. Resolves with the client on 'authenticated'. */
  connectAndAuth(cookie: string, campaignId: string): Promise<ClientSocket>;
  /** Wait until the server has all its clients have sent it, and each client all it was sent. */
  heard(): Promise<void>;
  /**
   * Wait until the server has had all its clients have sent it, has done all
   * that sets off, however long after (atRest.ts), and each client has all it
   * was sent. What has not come by then is not coming. Fails where the server
   * is kept from going on, as by a lock a test holds. For the limits on how
   * often a person may do something, a second has gone by, or `passing`
   * milliseconds.
   */
  quiet(passing?: number): Promise<void>;
  /** Let so long go by for the limits on how often a person may do something, and for nothing else. */
  later(ms: number): void;
  /**
   * Listen for events a client is not to be sent. The function answered waits
   * until the server is quiet, and fails if one of them came: called once
   * what might send them has been asked for.
   */
  silent(client: ClientSocket, ...events: string[]): () => Promise<void>;
  close(): Promise<void>;
}

/**
 * `sweep: false` leaves out the sweep that ends connections whose sign-in has
 * ended, for a test that runs its own (signInSweep.integration.test.ts).
 *
 * A file's tests join as the same few people, one after another, and pass
 * the limit on one person's joins where they are quick. So no test meets it,
 * except in a file that asks for it with `joinLimit: true`. It is set here
 * and not by a mock, which jest.restoreAllMocks() in a test would undo.
 */
export async function createWsTestServer(options: { sweep?: boolean; joinLimit?: boolean } = {}): Promise<WsTestServer> {
  if (!options.joinLimit) SOCKET_CEILINGS.authenticate.windows = [{ limit: 10_000, windowMs: 10_000 }];
  watchTheServer();
  const app = express();
  app.use(express.json());

  const sessionMiddleware = session({
    secret: 'ws-test-secret-do-not-use-in-production',
    resave: false,
    saveUninitialized: false,
    cookie: { secure: false },
  });
  app.use(sessionMiddleware);

  // Test-only session bootstrap — see file header.
  app.post('/test/login-as', (req, res) => {
    req.session.userId = req.body.userId;
    res.json({ ok: true });
  });
  app.post('/test/session-with', (req, res) => {
    Object.assign(req.session, req.body as Partial<SessionData>);
    res.json({ ok: true });
  });
  // Ends the sign-in the cookie names, as signing out or expiring does.
  app.post('/test/logout', (req, res) => {
    req.session.destroy(() => res.json({ ok: true }));
  });

  const httpServer = createServer(app);
  const io = new IOServer(httpServer, {
    transports: ['websocket', 'polling'],
    ...HANDSHAKE,
  });
  hearErrorsWhileOpening(httpServer);

  // Same session-sharing wiring as production (websocket/index.ts), casts
  // included: engine.io passes the raw Node request and response.
  io.engine.use((req: IncomingMessage, res: ServerResponse, next: (err?: unknown) => void) => {
    sessionMiddleware(req as Request, res as Response, next);
  });
  countConnections(io);

  setSocketInstance(io);
  registerEventHandlers(io);
  // As production starts it (websocket/index.ts); it stops when the server closes.
  if (options.sweep !== false) startSignInSweep(io, httpServer);

  await new Promise<void>((resolve) => httpServer.listen(0, resolve));
  const port = (httpServer.address() as AddressInfo).port;
  const url = `http://localhost:${port}`;

  const openClients: ClientSocket[] = [];
  /** The ids the clients have had: a client that has closed has none. */
  const idsOfClients = new Set<string>();

  async function loginAs(userId: string): Promise<string> {
    const res = await request(app).post('/test/login-as').send({ userId });
    const setCookie = res.headers['set-cookie'];
    if (!setCookie || setCookie.length === 0) {
      throw new Error('login-as did not set a session cookie');
    }
    return setCookie[0].split(';')[0];
  }

  async function sessionWith(fields: Partial<SessionData>): Promise<string> {
    const res = await request(app).post('/test/session-with').send(fields);
    const setCookie = res.headers['set-cookie'];
    if (!setCookie || setCookie.length === 0) {
      throw new Error('session-with did not set a session cookie');
    }
    return setCookie[0].split(';')[0];
  }

  function connectClient(cookie: string): Promise<ClientSocket> {
    return new Promise((resolve, reject) => {
      const client = ioc(url, {
        transports: ['websocket'],
        extraHeaders: { cookie },
        forceNew: true,
        reconnection: false,
        timeout: ON_ITS_WAY_MS,
      });
      openClients.push(client);
      client.on('connect', () => { if (client.id !== undefined) idsOfClients.add(client.id); });
      client.on(ARE_YOU_THERE, (answer: () => void) => { answer(); });
      const timer = setTimeout(() => reject(new Error(`connectClient: no "connected" ack within ${ON_ITS_WAY_MS}ms`)), ON_ITS_WAY_MS);
      client.on('connected', () => {
        clearTimeout(timer);
        resolve(client);
      });
      client.on('connect_error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
  }

  function attempt(cookie?: string, { transport = 'polling', headers = {} }: Parameters<WsTestServer['attempt']>[1] = {}): Promise<Attempt> {
    return new Promise((resolve, reject) => {
      const client = ioc(url, {
        transports: [transport],
        extraHeaders: { ...headers, ...(cookie !== undefined && { cookie }) },
        forceNew: true,
        reconnection: false,
      });
      openClients.push(client);
      let hasOpened = false;
      const timer = setTimeout(() => reject(new Error(`attempt: no answer within ${ON_ITS_WAY_MS}ms`)), ON_ITS_WAY_MS);
      const ended = (isIn: boolean, message?: string) => {
        clearTimeout(timer);
        resolve({ isIn, hasOpened, ...(message !== undefined && { message }) });
      };
      client.on('connect', () => { hasOpened = true; });
      client.on('connected', () => { ended(true); });
      client.on('error', (err: { message: string }) => { ended(false, err.message); });
      client.on('connect_error', (err: Error & { context?: { responseText?: string } }) => {
        const answer = err.context?.responseText;
        ended(false, answer === undefined ? undefined : (JSON.parse(answer) as { message: string }).message);
      });
    });
  }

  async function logout(cookie: string): Promise<void> {
    await request(app).post('/test/logout').set('Cookie', cookie);
  }

  async function connectAndAuth(cookie: string, campaignId: string): Promise<ClientSocket> {
    const client = await connectClient(cookie);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`connectAndAuth: no "authenticated" within ${ON_ITS_WAY_MS}ms`)), ON_ITS_WAY_MS);
      client.once('authenticated', () => {
        clearTimeout(timer);
        resolve();
      });
      client.once('error', (err: { message: string }) => {
        clearTimeout(timer);
        reject(new Error(`authenticate rejected: ${err.message}`));
      });
      client.emit('authenticate', { campaignId });
    });
    return client;
  }

  /** Whether the server has the clients that are connected, and no other of them: it hears a moment later that one has gone. */
  const knowsWhoIsHere = (): boolean => {
    const here = openClients.filter(({ connected, id }) => connected && id !== undefined && idsOfClients.has(id)).map(({ id }) => id);
    return here.every((id) => id !== undefined && io.sockets.sockets.has(id)) && [...io.sockets.sockets.keys()].filter((id) => idsOfClients.has(id)).length === here.length;
  };

  /** What goes one way arrives in the order it was sent, so whatever went before the question is there with it, and before the answer with that. */
  async function heard(): Promise<void> {
    await soon(knowsWhoIsHere);
    const clients = [...io.sockets.sockets.values()].filter(({ id }) => idsOfClients.has(id));
    await Promise.all(clients.map((client) => client.timeout(ON_ITS_WAY_MS).emitWithAck(ARE_YOU_THERE)));
  }

  async function quiet(passing = 1000): Promise<void> {
    await heard();
    await atRest();
    await heard();
    later(passing);
  }

  function later(ms: number): void {
    ahead += ms;
  }

  function silent(client: ClientSocket, ...events: string[]): () => Promise<void> {
    const came: string[] = [];
    const listeners = events.map((event) => [event, (data: unknown) => { came.push(`"${event}": ${JSON.stringify(data)}`); }] as const);
    for (const [event, listener] of listeners) client.on(event, listener);
    return async () => {
      await quiet();
      for (const [event, listener] of listeners) client.off(event, listener);
      if (came.length > 0) throw new Error(`A client was sent what it was not to be: ${came.join('; ')}`);
    };
  }

  async function close(): Promise<void> {
    for (const client of openClients) {
      client.disconnect();
    }
    io.close();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  }

  return { httpServer, io, url, loginAs, sessionWith, attempt, logout, connectClient, connectAndAuth, heard, quiet, later, silent, close };
}

/** Wait for a single occurrence of an event. A limit of its own is for a test of how soon it comes. */
export function waitForEvent<T = unknown>(client: ClientSocket, event: string, timeoutMs = ON_ITS_WAY_MS): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`waitForEvent: "${event}" not received within ${timeoutMs}ms`)),
      timeoutMs
    );
    client.once(event, (data: T) => {
      clearTimeout(timer);
      resolve(data);
    });
  });
}

/**
 * Assert an event is NOT received within a window. Resolves quietly after the
 * window; rejects if the event arrives. Keep the window short — it puts a
 * floor on test duration.
 */
export function expectNoEvent(client: ClientSocket, event: string, windowMs = 300): Promise<void> {
  return new Promise((resolve, reject) => {
    const handler = (data: unknown) => {
      clearTimeout(timer);
      reject(new Error(`expectNoEvent: unexpectedly received "${event}": ${JSON.stringify(data)}`));
    };
    const timer = setTimeout(() => {
      client.off(event, handler);
      resolve();
    }, windowMs);
    client.once(event, handler);
  });
}
