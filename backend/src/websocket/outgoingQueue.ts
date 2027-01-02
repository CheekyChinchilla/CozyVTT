// ============================================
// What waits to be sent to a live connection
//
// A connection holds every packet its transport cannot take yet, with no
// limit of its own, and hands them all over together once it can (engine.io's
// `flush`); a client that does not read never lets it. What was handed over is
// still in memory until the network has taken it, which waits for the client
// as well. Both are counted here, from the engine's `packetCreate` and `flush`
// events until the transport has written the batch, for each connection, for
// each account over all its connections and for everybody together, and a
// connection past a bound is ended.
// ============================================

import { ServerResponse } from 'http';
import logger from '../utils/logger';
import type { AuthenticatedSocket } from './auth';

/**
 * The most packets, and bytes of them, the server holds for one connection
 * that it cannot send yet because the client is not reading. A connection
 * past either is ended; a page still open then reconnects and asks for the
 * table again, as after any dropped connection.
 *
 * Bytes as they are held: a text takes up to two for each character while it
 * waits, and each packet something of its own (PACKET). The largest map there
 * is, all of its fog and all of a player's memory of it, is about 10 MB of it.
 */
export const MAX_QUEUED_PACKETS = 10_000;
export const MAX_QUEUED_BYTES = 16 * 1024 * 1024;

/**
 * The most bytes one account may have waiting over all its connections
 * together, of which it may hold MAX_SOCKETS_PER_USER: a page that has just
 * opened the largest map on a slow link, and a second tab beside it.
 */
export const MAX_QUEUED_BYTES_PER_USER = 1.25 * MAX_QUEUED_BYTES;

/**
 * The most bytes that may wait for everybody together. Past it the fullest
 * connection of whichever account has most waiting is ended, and the next,
 * until there is room: accounts that read what they are sent keep theirs.
 */
export const QUEUED_IN_ALL = { atMostBytes: 1.5 * MAX_QUEUED_BYTES };

/** What a packet takes besides its text, waiting or on its way: measured at 200 to 600 bytes of the heap, and more outside it. */
export const PACKET = 1_000;

/** What is held for one connection now, waiting and on its way. */
interface Queue {
  packets: number;
  bytes: number;
}
/** The same, as it is kept here: whose it is once a socket on it has signed in, and what ends the connection. */
interface KeptQueue extends Queue {
  /** The live socket on it: another where its client left the table and joined again without closing the connection. */
  socket: AuthenticatedSocket;
  owner: string | undefined;
  end: () => void;
}

type Connection = AuthenticatedSocket['conn'];

/** Each connection's queue. */
const queues = new Map<Connection, KeptQueue>();
/** The bytes held for each account, over all its connections. */
const queuedByUser = new Map<string, number>();
let queuedInAll = 0;

/** What is held for the connection of a socket now, for the tests. */
export function outgoingQueueOf(socketId: string): Readonly<Queue> | undefined {
  return [...queues.values()].find(({ socket }) => socket.id === socketId);
}

/** The bytes held for an account's connections now. */
export function queuedBytesOfUser(userId: string): number {
  return queuedByUser.get(userId) ?? 0;
}

/** The bytes held for everybody now, for the tests. */
export const queuedBytesInAll = (): number => queuedInAll;

/** End connections until what is held for the rest is within QUEUED_IN_ALL. What was held for one that is ended counts no more. */
function endTheFullest(): void {
  while (queuedInAll > QUEUED_IN_ALL.atMostBytes) {
    let fullest: KeptQueue | undefined;
    const ofItsAccount = ({ owner, bytes }: KeptQueue) => (owner === undefined ? bytes : queuedBytesOfUser(owner));
    for (const queue of queues.values()) {
      if (!fullest || ofItsAccount(queue) > ofItsAccount(fullest) || (queue.owner === fullest.owner && queue.bytes > fullest.bytes)) fullest = queue;
    }
    if (!fullest) return;
    fullest.end();
  }
}

/** Add to an account's bytes (less, with a negative). */
function addQueued(userId: string, bytes: number): void {
  const total = Math.max(0, (queuedByUser.get(userId) ?? 0) + bytes);
  if (total === 0) queuedByUser.delete(userId);
  else queuedByUser.set(userId, total);
}

/** What a packet takes while it waits: two bytes for each character of its text, which one past U+00FF makes all of it take. */
function bytesWaiting(packet: unknown): number {
  const data = dataOf(packet);
  return PACKET + (typeof data === 'string' ? 2 * data.length : byteLengthOf(data));
}

/** What a packet takes once it is handed over: its text is UTF-8 by then. */
function bytesOnTheWay(packet: unknown): number {
  const data = dataOf(packet);
  return PACKET + (typeof data === 'string' ? Buffer.byteLength(data) : byteLengthOf(data));
}

const dataOf = (packet: unknown): unknown => (typeof packet === 'object' && packet !== null && 'data' in packet ? packet.data : undefined);
const byteLengthOf = (data: unknown): number => (data instanceof ArrayBuffer || ArrayBuffer.isView(data) ? data.byteLength : 0);

/** The fields of an engine packet this module reads and changes. */
interface EnginePacket {
  type: string;
  data?: unknown;
  options?: object;
}

function isEnginePacket(packet: unknown): packet is EnginePacket {
  return typeof packet === 'object' && packet !== null && 'type' in packet && typeof packet.type === 'string';
}

/**
 * Empty a packet still waiting to be sent: it goes as engine.io's `noop`,
 * which every client drops. Its options are its own from now on, without
 * the frame a broadcast encodes once for every socket it goes to.
 */
function emptied(packet: EnginePacket): void {
  packet.type = 'noop';
  delete packet.data;
  packet.options = {};
}

/** The whole state being emitted now, and the socket it goes to: set by emitNewestState for the one emit. */
let emitting: { socketId: string; key: string } | null = null;

/** Something with a method of that name, which engine.io's types keep to themselves. */
function has<K extends string>(value: unknown, method: K): value is Record<K, () => void> {
  return typeof value === 'object' && value !== null && method in value && typeof Reflect.get(value, method) === 'function';
}

/**
 * Follow a batch the connection's transport is being handed until the network
 * has taken it: calls `over` once, then or when the transport's own connection
 * has gone. Answers what drops the batch at once.
 *
 * A WebSocket says so with the transport's `drain`, which comes with its last
 * frame's write. Long-polling says that as soon as it has begun to answer the
 * poll, so there it is the answer itself that is followed, and a client that
 * reads none of them may have several.
 */
function followBatch(conn: Connection, over: () => void): () => void {
  const { transport } = conn;
  const answer: unknown = 'res' in transport ? transport.res : undefined;
  if (answer instanceof ServerResponse) {
    answer.once('finish', over);
    answer.once('close', over);
    return () => { answer.destroy(); };
  }
  // Both let go of with the first: a connection is handed thousands of batches in an evening.
  const isOver = () => {
    transport.off('drain', isOver);
    transport.off('close', isOver);
    over();
  };
  transport.on('drain', isOver);
  transport.on('close', isOver);
  return () => {
    const webSocket: unknown = 'socket' in transport ? transport.socket : undefined;
    if (has(webSocket, 'terminate')) webSocket.terminate();
  };
}

/**
 * End a socket's connection once more is held for it than MAX_QUEUED_PACKETS
 * or MAX_QUEUED_BYTES, or once its account has more than
 * MAX_QUEUED_BYTES_PER_USER over all its connections, or once it is the
 * fullest where everybody together has too much (QUEUED_IN_ALL).
 *
 * What waits counts from when it is queued until it is handed over, and what
 * is handed over until the network has it (followBatch), whatever has become
 * of the connection meanwhile: one that closes in the ordinary way may take
 * half a minute to give up what it had begun to send. One that is ended here
 * is cut off, so all it held is let go at once.
 *
 * A whole state (emitNewestState) waiting at the end of the queue, with
 * nothing but other whole states after it, is emptied when a newer one of
 * the same thing is queued: the page would apply the two one after the
 * other, so only the newer counts. One with anything else after it, such
 * as a change to the same walls, stays, so the two arrive in order.
 */
export function boundOutgoingQueue(socket: AuthenticatedSocket): void {
  const conn = socket.conn;
  const known = queues.get(conn);
  if (known) {
    known.socket = socket;
    return;
  }
  const queue: KeptQueue = { packets: 0, bytes: 0, socket, owner: undefined, end: () => { /* set below */ } };
  queues.set(conn, queue);
  let waiting = 0;
  const onTheWay = new Set<() => void>();
  /** The whole states waiting at the end of the queue, with nothing else after them. */
  const states = new Map<string, { packet: EnginePacket; bytes: number }>();
  let hasClosed = false;
  let isEnded = false;
  const add = (bytes: number): void => {
    queue.bytes += bytes;
    queuedInAll += bytes;
    if (queue.owner !== undefined) addQueued(queue.owner, bytes);
  };
  const forgetWaiting = () => {
    add(-waiting);
    waiting = 0;
    queue.packets = 0;
    states.clear();
  };
  const forgetIfDone = () => { if (hasClosed && onTheWay.size === 0) queues.delete(conn); };
  queue.end = () => {
    if (isEnded) return;
    isEnded = true;
    logger.warn('Ending a live connection whose client is not reading what it is sent', {
      socketId: queue.socket.id, userId: queue.owner, packets: queue.packets, bytes: queue.bytes,
      accountBytes: queue.owner === undefined ? undefined : queuedBytesOfUser(queue.owner), bytesInAll: queuedInAll,
    });
    add(-queue.bytes);
    queues.delete(conn);
    // Once the send under way has returned, not from inside it.
    setImmediate(() => {
      conn.close(true);
      for (const drop of onTheWay) drop();
    });
  };
  conn.on('packetCreate', (packet: unknown) => {
    if (hasClosed || isEnded) return;
    const bytes = bytesWaiting(packet);
    if (queue.owner === undefined && queue.socket.userId) {
      queue.owner = queue.socket.userId;
      addQueued(queue.owner, queue.bytes);
    }
    queue.packets += 1;
    waiting += bytes;
    add(bytes);
    const key = emitting?.socketId === queue.socket.id ? emitting.key : undefined;
    if (key === undefined) {
      states.clear();
    } else if (isEnginePacket(packet)) {
      const older = states.get(key);
      if (older) {
        emptied(older.packet);
        waiting -= older.bytes - PACKET;
        add(PACKET - older.bytes);
      }
      states.set(key, { packet, bytes });
    }
    const ofAccount = queue.owner === undefined ? 0 : queuedBytesOfUser(queue.owner);
    if (queue.packets > MAX_QUEUED_PACKETS || queue.bytes > MAX_QUEUED_BYTES || ofAccount > MAX_QUEUED_BYTES_PER_USER) queue.end();
    else endTheFullest();
  });
  conn.on('flush', (packets: unknown) => {
    // One that takes it past a bound is handed over all the same, before the connection is ended, and dropped with it.
    const batch = isEnded || !Array.isArray(packets) ? 0 : packets.reduce<number>((sum, packet) => sum + bytesOnTheWay(packet), 0);
    if (!isEnded) {
      forgetWaiting();
      add(batch);
    }
    const drop = followBatch(conn, () => {
      if (!onTheWay.delete(drop) || isEnded) return;
      add(-batch);
      forgetIfDone();
    });
    onTheWay.add(drop);
  });
  conn.once('close', () => {
    if (isEnded) return;
    hasClosed = true;
    forgetWaiting();
    forgetIfDone();
  });
}

/**
 * Send a socket `event`, which carries the whole state of something: `of`
 * names what (a map, a map and a member), the event's name included in the
 * comparison. The newest is all a page needs, so one of the same thing not
 * yet sent is emptied (boundOutgoingQueue).
 */
export function emitNewestState(
  target: { id: string; emit(event: string, data: unknown): unknown },
  event: string,
  data: unknown,
  of: string
): void {
  emitting = { socketId: target.id, key: `${event}:${of}` };
  try {
    target.emit(event, data);
  } finally {
    emitting = null;
  }
}
