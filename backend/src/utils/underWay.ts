/**
 * What the server has been sent and is not done with: a request until it is
 * answered (middleware/changesUnderWay.ts), and a live message until its
 * handler is done (websocket/messagesUnderWay.ts).
 *
 * Each keeps what it was sent with while it waits for its turn on a map and for
 * the database, and a person may send dozens a second. So each counts for the
 * most it can take in memory, a message by how long it was and a request by
 * what its JSON came to, and one more than there is room for is refused as it
 * comes, with nothing done.
 */

import { bytesHeld } from './bytesHeld';
import type { PastLimit } from './waitingRoom';

/**
 * In bytes of memory. `perByteSent`: the most that a byte of JSON takes once it
 * is read, in lists inside lists; an ordinary body takes four to six, its checked
 * copy included, so a request counts by what its own came to (bytesOfBody).
 * `perSquare`: what one square of a map takes in a live message that names them
 * by number: eight bytes, and eight in the checked copy. By its digits it would
 * count for close on 200, and one sight of the largest map for more than a
 * person may have. `each`: what one takes besides, its headers above all.
 *
 * `ofOne`: how much one person may have under way, which is one of the largest
 * bodies there may be, or 800 small things, or two lists of all the walls a map
 * may have, or a sight of the whole of the largest map from each of four pages.
 * `inAll`: everybody together. `forLittle`: besides that, for those who have no
 * more than `little` under way, so that those who fill the rest do not stop
 * everybody else's dragging and rolling. `inAllSignedOut`: apart from both, for
 * all who are not signed in, of whom each address may have `ofOneSignedOut`,
 * eight sign-ins at once, so that neither they nor those who are signed in can
 * fill the other's. The three are what the other limits leave of the heap
 * (memoryLimits.test.ts).
 *
 * `atMostMs`: how long one counts at most, should what was begun with it never
 * end: longer than any change takes.
 */
export const UNDER_WAY = {
  perByteSent: 28,
  perSquare: 16,
  each: 40_000,
  ofOne: 32_000_000,
  inAll: 44_000_000,
  forLittle: 8_000_000,
  little: 1_000_000,
  ofOneSignedOut: 400_000,
  inAllSignedOut: 4_000_000,
  atMostMs: 10 * 60_000,
};

const by = new Map<string, number>();
const all = { signedIn: 0, signedOut: 0 };

/** What is under way now, for the tests. */
export const bytesUnderWay = (): number => all.signedIn + all.signedOut;

/** What one that was sent with so many bytes of JSON counts for, and with so many squares of a map besides. */
export const bytesTaken = (sent: number, squares = 0): number =>
  UNDER_WAY.each + sent * UNDER_WAY.perByteSent + squares * UNDER_WAY.perSquare;

/**
 * What a request counts for that was sent with so many bytes of JSON, once that
 * is read: it, its checked copy and the one the database is given are in memory
 * together as it is stored, and its text twice. Never more than its length
 * alone would have it count for (bytesHeld.test.ts).
 */
export const bytesOfBody = (body: unknown, sent: number): number =>
  Math.min(bytesTaken(sent), UNDER_WAY.each + 3 * bytesHeld(body) + 2 * sent);

/**
 * Count one more thing of this person's as under way, which takes so many bytes
 * of memory: what ends it, or, where there is no room for it, whose fill the
 * room: this person's own, or everybody's together. One whose sender is still
 * being looked up counts as one of somebody signed in.
 */
export function beginUnderWay(who: string, takes: number, room: keyof typeof all = 'signedIn'): (() => void) | PastLimit {
  const theirs = (by.get(who) ?? 0) + takes;
  const [ofOne, inAll] = room === 'signedOut'
    ? [UNDER_WAY.ofOneSignedOut, UNDER_WAY.inAllSignedOut]
    : [UNDER_WAY.ofOne, UNDER_WAY.inAll + (theirs <= UNDER_WAY.little ? UNDER_WAY.forLittle : 0)];
  if (theirs > ofOne) return 'yours';
  if (all[room] + takes > inAll) return 'everyones';
  by.set(who, theirs);
  all[room] += takes;
  let isOver = false;
  const end = () => {
    if (isOver) return;
    isOver = true;
    clearTimeout(overdue);
    all[room] -= takes;
    const left = (by.get(who) ?? takes) - takes;
    if (left > 0) by.set(who, left);
    else by.delete(who);
  };
  const overdue = setTimeout(end, UNDER_WAY.atMostMs).unref();
  return end;
}
