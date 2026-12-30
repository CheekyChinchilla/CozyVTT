import { beginUnderWay } from '../utils/underWay';
import { MAX_SOCKET_MESSAGE_BYTES } from '../validators/mapLimits';
import { ackFrom } from './ack';
import type { AuthenticatedSocket } from './auth';
import { TOO_MANY_WAITING } from './mapAccess';
import { refuseOncePerNotice } from './shared';

/** What is not counted: what socket.io itself says of the connection, and what is answered at once. */
const NOT_COUNTED: ReadonlySet<string> = new Set(['disconnect', 'disconnecting', 'error', 'ping']);

type Listener = (...args: unknown[]) => unknown;

/** How long a message was, which nothing says once it is read. One nested too deep to be written out again counts as the longest there may be. */
function lengthOf(args: unknown[]): number {
  try {
    return Math.min(JSON.stringify(args).length, MAX_SOCKET_MESSAGE_BYTES);
  } catch {
    return MAX_SOCKET_MESSAGE_BYTES;
  }
}

/**
 * Count each message this connection sends as under way until its handler is
 * done with it (utils/underWay.ts): a handler's promise ends once it has made
 * its change and told the pages, or given up. One there is no room for is
 * refused as one past its ceiling is, and its handler never has it. Called
 * before any handler listens.
 */
export function countMessagesUnderWay(socket: AuthenticatedSocket): void {
  const on = socket.on;
  const counted = (listener: Listener): Listener => (...args) => {
    const isOver = beginUnderWay(socket.userId ?? socket.id, lengthOf(args));
    if (!isOver) {
      refuseOncePerNotice(socket, ackFrom(args[args.length - 1]), 'under way', TOO_MANY_WAITING.refused);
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
