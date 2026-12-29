// ============================================
// Messages of the live table that have not all come
//
// The server keeps what has come of a message until the rest has, for as long
// as the connection is open: a megabyte of each of an account's connections,
// were nobody counting. All of them together have a limit here, counted by
// what the network has brought since each connection's last whole message.
// ============================================

import type { EventEmitter } from 'events';
import type { IncomingMessage } from 'http';
import type { Server } from 'socket.io';
import type { Duplex } from 'stream';
import { createArrivals, type Arrival } from '../utils/arrivals';

/**
 * `atMostBytes`: of everybody's, which is six of the largest there may be
 * (MAX_SOCKET_MESSAGE_BYTES). `framesAtMost`: how many frames one may come in;
 * a browser that splits a megabyte makes a few dozen. `each`: what they take,
 * which nothing tells of before the last: 132 bytes a frame, measured with
 * sixteen thousand. `piece`, `piecesAtMost`: as of a body
 * (middleware/bodiesArriving.ts), which comes from the network the same way.
 */
export const MESSAGES_ARRIVING = { atMostBytes: 6_000_000, framesAtMost: 512, each: 68_000, piece: 600, piecesAtMost: 10_000 };

const messages = createArrivals(MESSAGES_ARRIVING);

/** What all of them take now, for the tests. */
export const messageBytesArriving = (): number => messages.bytes();

/** A request as engine.io has it: the connection it is for, and the WebSocket it opened. */
export type EngineRequest = IncomingMessage & { _query?: { sid?: string }; websocket?: EventEmitter };

/** What a frame from a client takes on the wire besides the message in it. */
const frameHead = (length: number): number => (length < 126 ? 6 : length < 65_536 ? 8 : 14);

/** Count what a WebSocket has brought since its last whole message. Before its first bytes are read. */
function countWebSocket(network: Duplex, opened: EventEmitter, owner: string): void {
  let arrival: Arrival | undefined;
  let bytes = 0;
  /** Of the whole messages in the bytes that have just come. */
  let whole = 0;
  const over = () => {
    arrival?.over();
    arrival = undefined;
    bytes = 0;
  };
  opened.on('message', (message: Buffer) => { whole += message.length + frameHead(message.length); });
  // After the WebSocket's own listener, which has made the messages of these bytes.
  network.on('data', (piece: Buffer) => {
    let more = piece.length;
    if (whole > 0) {
      // What is left is of the next message, and came with these.
      more = Math.min(piece.length, Math.max(0, bytes + piece.length - whole));
      whole = 0;
      over();
    }
    if (more === 0 || network.destroyed) return;
    bytes += more;
    arrival ??= messages.begin(owner, MESSAGES_ARRIVING.each, () => { network.destroy(); });
    arrival.had(more);
  });
  network.once('close', over);
}

/** Count what is posted by a client that has no WebSocket, from when it begins to be read. */
function countPosted(req: EngineRequest, owner: string): void {
  const isRead = (event: string) => {
    if (event !== 'data') return;
    req.off('newListener', isRead);
    const arrival = messages.begin(owner, 0, () => { req.destroy(); });
    req.on('data', (piece: Buffer) => { arrival.had(piece.length); });
    req.once('end', arrival.over);
    req.once('close', arrival.over);
  };
  req.on('newListener', isRead);
}

/**
 * Count the messages that arrive on every connection, against whoever has it
 * open: `ownerOf` says who that is of the request that opened it, or of any
 * after it. One given up ends its connection, and a page's then connects again.
 */
export function countMessagesArriving(io: Server, ownerOf: (req: EngineRequest) => string | undefined): void {
  // engine.io makes the WebSocket server itself, and says nothing of frames to it.
  const WebSocketServer = io.engine.opts.wsEngine as new (options: object) => object;
  io.engine.opts.wsEngine = class extends WebSocketServer {
    constructor(options: object) {
      super({ ...options, maxFragments: MESSAGES_ARRIVING.framesAtMost });
    }
  };

  // Said as a WebSocket is accepted, before it listens to the network and
  // before the request is given it: both are done within the tick.
  io.engine.on('headers', (_headers: unknown, req: EngineRequest) => {
    if (req.headers.upgrade === undefined) return;
    process.nextTick(() => {
      const owner = ownerOf(req);
      if (req.websocket && owner !== undefined) countWebSocket(req.socket, req.websocket, owner);
    });
  });

  io.engine.use((req: EngineRequest, _res: unknown, next: () => void) => {
    const owner = req.method === 'POST' ? ownerOf(req) : undefined;
    if (owner !== undefined) countPosted(req, owner);
    next();
  });
}
