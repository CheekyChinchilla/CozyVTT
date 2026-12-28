// ============================================
// What waits to be sent to a live connection
//
// A connection holds every packet its transport cannot take yet, with no
// limit of its own, and hands them all over together once it can (engine.io's
// `flush`); a client that does not read never lets it. What waits is counted
// here from the engine's `packetCreate` and `flush` events, for each
// connection, for each account over all its connections and for everybody
// together, and a connection past a bound is ended.
// ============================================

import logger from '../utils/logger';
import type { AuthenticatedSocket } from './auth';

/**
 * The most packets, and bytes of them, the server holds for one connection
 * that it cannot send yet because the client is not reading. A connection
 * past either is ended; a page still open then reconnects and asks for the
 * table again, as after any dropped connection.
 */
export const MAX_QUEUED_PACKETS = 10_000;
export const MAX_QUEUED_BYTES = 16 * 1024 * 1024;

/**
 * The most bytes one account may have waiting over all its connections
 * together. One account may hold MAX_SOCKETS_PER_USER of them, so the bound
 * on each alone let one account hold 40 times MAX_QUEUED_BYTES, past a
 * default install's memory. Twice one connection's bound: a page that has
 * just opened the largest map on a slow link, and a second tab beside it.
 */
export const MAX_QUEUED_BYTES_PER_USER = 2 * MAX_QUEUED_BYTES;

/**
 * The most bytes that may wait for everybody together. Past it the fullest
 * connection of whichever account has most waiting is ended, and the next,
 * until there is room: accounts that read what they are sent keep theirs.
 */
export const QUEUED_IN_ALL = { atMostBytes: 4 * MAX_QUEUED_BYTES };

/** What waits for one connection now. */
interface Queue {
  packets: number;
  bytes: number;
}
/** The same, as it is kept here: whose it is once the socket has signed in, and what ends the connection. */
interface KeptQueue extends Queue {
  owner: string | undefined;
  end: () => void;
}

/** Each connection's queue, by its socket's id. */
const queues = new Map<string, KeptQueue>();
/** The bytes waiting for each account, over all its connections. */
const queuedByUser = new Map<string, number>();
let queuedInAll = 0;

/** What waits for a socket's connection now, for the tests. */
export function outgoingQueueOf(socketId: string): Readonly<Queue> | undefined {
  return queues.get(socketId);
}

/** The bytes waiting for an account's connections now. */
export function queuedBytesOfUser(userId: string): number {
  return queuedByUser.get(userId) ?? 0;
}

/** The bytes waiting for everybody now, for the tests. */
export const queuedBytesInAll = (): number => queuedInAll;

/** End connections until what waits for the rest is within QUEUED_IN_ALL. What waited for one that is ended counts no more. */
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

/** Add to an account's waiting bytes (less, with a negative). */
function addQueued(userId: string, bytes: number): void {
  const total = Math.max(0, (queuedByUser.get(userId) ?? 0) + bytes);
  if (total === 0) queuedByUser.delete(userId);
  else queuedByUser.set(userId, total);
}

/** A packet's length as it waits to be sent: its text's characters, or its bytes. */
function packetLength(packet: unknown): number {
  if (!packet || typeof packet !== 'object' || !('data' in packet)) return 0;
  const { data } = packet;
  if (typeof data === 'string') return data.length;
  if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) return data.byteLength;
  return 0;
}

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

/**
 * End a socket's connection once more is waiting to be sent to it than
 * MAX_QUEUED_PACKETS or MAX_QUEUED_BYTES, or once its account has more than
 * MAX_QUEUED_BYTES_PER_USER waiting over all its connections, or once it is
 * the fullest where everybody together has too much (QUEUED_IN_ALL). What waits is
 * counted from the last hand-over to the transport, and the account's share
 * goes when the socket disconnects or the connection closes. The transport
 * is discarded, so what waits is let go at once.
 *
 * A whole state (emitNewestState) waiting at the end of the queue, with
 * nothing but other whole states after it, is emptied when a newer one of
 * the same thing is queued: the page would apply the two one after the
 * other, so only the newer counts. One with anything else after it, such
 * as a change to the same walls, stays, so the two arrive in order.
 */
export function boundOutgoingQueue(socket: AuthenticatedSocket): void {
  const conn = socket.conn;
  const queue: KeptQueue = { packets: 0, bytes: 0, owner: undefined, end: () => { /* set below */ } };
  queues.set(socket.id, queue);
  /** The whole states waiting at the end of the queue, with nothing else after them. */
  const states = new Map<string, { packet: EnginePacket; length: number }>();
  let gone = false;
  const add = (bytes: number): void => {
    queue.bytes += bytes;
    queuedInAll += bytes;
    if (queue.owner !== undefined) addQueued(queue.owner, bytes);
  };
  const release = () => {
    add(-queue.bytes);
    queue.packets = 0;
    states.clear();
  };
  const leave = () => {
    if (gone) return;
    release();
    gone = true;
    queues.delete(socket.id);
  };
  queue.end = () => {
    if (gone) return;
    logger.warn('Ending a live connection whose client is not reading what it is sent', {
      socketId: socket.id, userId: socket.userId, packets: queue.packets, bytes: queue.bytes,
      accountBytes: queue.owner === undefined ? undefined : queuedBytesOfUser(queue.owner), bytesInAll: queuedInAll,
    });
    leave();
    // Once the send under way has returned, not from inside it.
    setImmediate(() => conn.close(true));
  };
  conn.on('packetCreate', (packet: unknown) => {
    if (gone) return;
    const length = packetLength(packet);
    if (queue.owner === undefined && socket.userId) {
      queue.owner = socket.userId;
      addQueued(queue.owner, queue.bytes);
    }
    queue.packets += 1;
    add(length);
    const key = emitting?.socketId === socket.id ? emitting.key : undefined;
    if (key === undefined) {
      states.clear();
    } else if (isEnginePacket(packet)) {
      const older = states.get(key);
      if (older) {
        emptied(older.packet);
        add(-older.length);
      }
      states.set(key, { packet, length });
    }
    const ofAccount = queue.owner === undefined ? 0 : queuedBytesOfUser(queue.owner);
    if (queue.packets > MAX_QUEUED_PACKETS || queue.bytes > MAX_QUEUED_BYTES || ofAccount > MAX_QUEUED_BYTES_PER_USER) queue.end();
    else endTheFullest();
  });
  conn.on('flush', release);
  conn.once('close', leave);
  socket.once('disconnect', leave);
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
