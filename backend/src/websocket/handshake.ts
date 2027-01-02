// ============================================
// Who may open a connection to the live table
//
// Asked as it opens, before it may send anything: what has come of a message
// is kept until the rest has, and a connection that nobody signed in has none
// to send. The `connection` handler (events.ts) asks once more, of the same
// session, since an opened one has some seconds to say that it is there.
// ============================================

import type { IncomingMessage, Server as HTTPServer } from 'http';
import type { Server } from 'socket.io';
import type { Duplex } from 'stream';
import { crossSiteRefused, FROM_ANOTHER_SITE } from '../middleware/originCheck';
import { databaseBeingReplaced, RESTORING_MESSAGE } from '../services/restoreState';
import logger from '../utils/logger';
import { MAX_SOCKET_MESSAGE_BYTES } from '../validators/mapLimits';
import { signInOf } from './auth';
import { countMessagesArriving, type EngineRequest } from './messagesArriving';
import { MAX_SOCKETS_PER_USER } from './shared';

/** What a connection without a sign-in is told, by the server's refusal to open it or as it ends one. */
export const NOT_SIGNED_IN = 'Unauthorized';

/**
 * The most connections one account may have open, those that have yet to join
 * the table (HANDSHAKE.connectTimeout) and are not among its MAX_SOCKETS_PER_USER.
 */
export const MAX_CONNECTIONS_PER_USER = MAX_SOCKETS_PER_USER + 10;

/** Whose the connection is that each request opened. */
const openedBy = new WeakMap<IncomingMessage, string>();

/** Why a connection may not be opened, or null where it may. */
async function whyRefused(req: IncomingMessage): Promise<string | null> {
  if (crossSiteRefused(req.headers)) return FROM_ANOTHER_SITE;
  // Nobody's sign-in is the one in the database while it is being replaced.
  if (databaseBeingReplaced()) return RESTORING_MESSAGE;
  const signIn = await signInOf(req);
  if (!signIn) return NOT_SIGNED_IN;
  openedBy.set(req, signIn.userId);
  return null;
}

/** Socket.io's allowRequest: asked of a request that opens a connection, and not of those on one that is open. */
function allowRequest(req: IncomingMessage, answer: (refusal: string | null, isAllowed: boolean) => void): void {
  void whyRefused(req).then((refusal) => {
    if (refusal !== null) logger.warn('ws connection refused', { reason: refusal });
    answer(refusal, refusal === null);
  });
}

/** What Socket.io is created with, so that a connection is opened by whom it should be. */
export const HANDSHAKE = {
  allowRequest,
  // The longest message read; the web client sends a longer fog operation
  // or explored-ground report in parts under it.
  maxHttpBufferSize: MAX_SOCKET_MESSAGE_BYTES,
  /** How long an opened connection has to join the table before it is ended. */
  connectTimeout: 10_000,
};

/**
 * Keep count of the connections each account has open, and of the messages
 * that arrive on them. Called once the session is read of each request, and
 * before the server listens.
 */
export function countConnections(io: Server): void {
  /** Whose each open connection is, by its id. */
  const owners = new Map<string, string>();
  const openOf = new Map<string, number>();

  io.engine.on('connection', (connection: { id: string; request: IncomingMessage; once(event: 'close', heard: () => void): void; close(discard: boolean): void }) => {
    const owner = openedBy.get(connection.request);
    if (owner === undefined) return;
    const open = (openOf.get(owner) ?? 0) + 1;
    openOf.set(owner, open);
    owners.set(connection.id, owner);
    connection.once('close', () => {
      owners.delete(connection.id);
      const left = (openOf.get(owner) ?? 1) - 1;
      if (left > 0) openOf.set(owner, left);
      else openOf.delete(owner);
    });
    if (open > MAX_CONNECTIONS_PER_USER) connection.close(true);
  });

  countMessagesArriving(io, (req: EngineRequest) => openedBy.get(req) ?? owners.get(req._query?.sid ?? ''));
}

/**
 * Listen for the errors of a connection that asks to be a WebSocket, from when
 * it asks. Node stops listening as it hands one over, and Socket.io begins
 * once it has decided on it, after the session is read. An error nobody
 * listens for ends the process: one reset by its sender in between did.
 */
export function hearErrorsWhileOpening(httpServer: HTTPServer): void {
  httpServer.prependListener('upgrade', (_req, connection: Duplex) => {
    connection.on('error', (err) => { logger.debug('ws connection failed', { err }); });
  });
}
