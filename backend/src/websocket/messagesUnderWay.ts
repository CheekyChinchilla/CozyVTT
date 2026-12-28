import { bytesHeldByChange } from '../utils/bytesHeld';
import { TOO_LARGE_MESSAGE } from '../middleware/errorHandler';
import { beginUnderWay, isTooLarge } from '../utils/underWay';
import { ackFrom } from './ack';
import type { AuthenticatedSocket } from './auth';
import { TOO_MANY_WAITING } from './mapAccess';
import { refuseOncePerNotice, REJOIN_EVENTS } from './shared';

/** What is not counted: what socket.io itself says of the connection, and what is answered at once. */
const NOT_COUNTED: ReadonlySet<string> = new Set(['disconnect', 'disconnecting', 'error', 'ping']);

/** What there is a little more room for: what loads the map after a reconnect, and the drop of a token, which is on its square on the mover's screen already. */
const URGENT: ReadonlySet<string> = new Set([...REJOIN_EVENTS, 'token.move.end']);

type Listener = (...args: unknown[]) => unknown;

/**
 * Count each message this connection sends as under way until its handler is
 * done with it (utils/underWay.ts): a handler's promise ends once it has made
 * its change and told the pages, or given up. One there is no room for is
 * refused as one past its ceiling is, and its handler never has it. Called
 * before any handler listens.
 */
export function countMessagesUnderWay(socket: AuthenticatedSocket): void {
  const on = socket.on;
  const counted = (event: string, listener: Listener): Listener => (...args) => {
    const bytes = bytesHeldByChange(args);
    const isOver = beginUnderWay(socket.userId ?? socket.id, bytes, { urgent: URGENT.has(event), isKnown: socket.userId !== undefined });
    if (!isOver) {
      refuseOncePerNotice(socket, ackFrom(args[args.length - 1]), 'under way', isTooLarge(bytes) ? TOO_LARGE_MESSAGE : TOO_MANY_WAITING.refused);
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
    return Reflect.apply(on, this, [event, NOT_COUNTED.has(event) ? listener : counted(event, listener)]) as AuthenticatedSocket;
  } as AuthenticatedSocket['on'];
}
