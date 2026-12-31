import { beginUnderWay, bytesTaken } from '../utils/underWay';
import { MAX_SOCKET_MESSAGE_BYTES } from '../validators/mapLimits';
import { ackFrom } from './ack';
import type { AuthenticatedSocket } from './auth';
import { TOO_MANY_WAITING, TURN_DID_NOT_COME } from './mapAccess';
import { refuseOncePerNotice } from './shared';

/** What is not counted: what socket.io itself says of the connection, and what is answered at once. */
const NOT_COUNTED: ReadonlySet<string> = new Set(['disconnect', 'disconnecting', 'error', 'ping']);

type Listener = (...args: unknown[]) => unknown;

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === 'object' && value !== null;

/** The squares of a map a message names (exploration:reveal, fog:operation), or none where its list holds anything but numbers. */
function squaresOf(message: unknown): readonly unknown[] {
  const named = isRecord(message) && isRecord(message.operation) ? message.operation : message;
  const cells = isRecord(named) ? named.cells : undefined;
  return Array.isArray(cells) && cells.every((cell) => typeof cell === 'number') ? cells : [];
}

/**
 * How long a message was without the squares it names, which nothing says once
 * it is read, and how many those are. One nested too deep to be written out
 * again counts as the longest there may be.
 */
function sizeOf(args: unknown[]): [sent: number, squares: number] {
  try {
    const squares = squaresOf(args[0]);
    const sent = JSON.stringify(args).length - JSON.stringify(squares).length;
    return [Math.min(sent, MAX_SOCKET_MESSAGE_BYTES), squares.length];
  } catch {
    return [MAX_SOCKET_MESSAGE_BYTES, 0];
  }
}

/**
 * Count each message this connection sends as under way until its handler is
 * done with it (utils/underWay.ts): a handler's promise ends once it has made
 * its change and told the pages, or given up. One there is no room for is
 * refused as one past its ceiling is, and told whether its sender's own fill
 * the room or everybody's, and its handler never has it. Called before any
 * handler listens.
 */
export function countMessagesUnderWay(socket: AuthenticatedSocket): void {
  const on = socket.on;
  const counted = (listener: Listener): Listener => (...args) => {
    const isOver = beginUnderWay(socket.userId ?? socket.id, bytesTaken(...sizeOf(args)));
    if (typeof isOver === 'string') {
      refuseOncePerNotice(socket, ackFrom(args[args.length - 1]), 'under way', (isOver === 'yours' ? TOO_MANY_WAITING : TURN_DID_NOT_COME).refused);
      return undefined;
    }
    let work: unknown;
    try {
      work = listener(...args);
    } finally {
      if (work instanceof Promise) void work.finally(isOver);
      else isOver();
    }
    return undefined;
  };
  socket.on = function countingMessages(this: AuthenticatedSocket, ...[event, listener]: [string, Listener]) {
    return Reflect.apply(on, this, [event, NOT_COUNTED.has(event) ? listener : counted(listener)]) as AuthenticatedSocket;
  } as AuthenticatedSocket['on'];
}
