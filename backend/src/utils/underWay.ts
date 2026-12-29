/**
 * What the server has been sent and is not done with.
 *
 * A change waits for its turn on a map, and for the database, and keeps what
 * it was sent until it is made: up to a megabyte each, which is more once it is
 * read (bytesHeldByChange), and a person may send dozens a second. So all that is under
 * way is counted, a request's body and a live message alike, for each person
 * and for everybody together, and one more than there is room for is refused as
 * it comes, with nothing done.
 */

/** How much room there is for some, in bytes. */
interface Room {
  /**
   * Of one person's. The largest a page sends is a whole list of walls, some
   * three million with its checked copy, and a megabyte of any sheet some
   * five. One that takes more than this by itself has room nowhere.
   */
  readonly ofOne: number;
  /** Of everybody's: one person has half of what the others leave of it, at most, so no few of them come to have it all. */
  readonly inAll: number;
  /**
   * Besides, for those who have no more than `little` under way, so that those
   * who fill the rest do not stop everybody else's dragging and rolling, or
   * signing in.
   */
  readonly forLittle: number;
  readonly little: number;
}

/**
 * How many bytes may be under way, of those the server knows and of those it
 * does not: who has not signed in is one by address, and has a room of their
 * own, so that they take none from who has.
 *
 * `forUrgent`: what one person may have besides `ofOne`, for what their page
 * cannot do without, out of `forLittle` where the rest is full. `eachAtLeast`:
 * what one counts for, however little it was sent with, for the work that
 * waits. `atMostMs`: how long one counts at most, should what was begun with
 * it never end: longer than any change takes.
 */
export const UNDER_WAY = {
  ofOne: 8_000_000,
  inAll: 16_000_000,
  forLittle: 6_000_000,
  little: 256_000,
  forUrgent: 2_000_000,
  eachAtLeast: 10_000,
  atMostMs: 10 * 60_000,
};
export const UNKNOWN_UNDER_WAY = { ofOne: 1_000_000, inAll: 2_000_000, forLittle: 1_000_000, little: 40_000 } satisfies Room;

interface Taken { by: Map<string, number>; inAll: number }
const nobodys = (): Taken => ({ by: new Map(), inAll: 0 });
const taken = { known: nobodys(), unknown: nobodys() };

/** What is under way now of everybody's, for the tests. */
export const bytesUnderWay = (): number => taken.known.inAll + taken.unknown.inAll;

/** Whether one thing is more than there is ever room for. */
export const isTooLarge = (bytes: number): boolean => bytes > UNDER_WAY.ofOne;

/**
 * Count one more thing as under way, with so many bytes: what ends it, or null
 * where there is no room for it. `isKnown`: whether whose it is has been
 * looked up, or is being, and not found to be nobody's.
 */
export function beginUnderWay(who: string, bytes: number, { urgent = false, isKnown = true } = {}): (() => void) | null {
  const room: Room = isKnown ? UNDER_WAY : UNKNOWN_UNDER_WAY;
  const of = isKnown ? taken.known : taken.unknown;
  const takes = Math.max(bytes, UNDER_WAY.eachAtLeast);
  const theirs = of.by.get(who) ?? 0;
  const isLittle = theirs + takes <= room.little;
  const most = Math.min(room.ofOne, (room.inAll - (of.inAll - theirs)) / 2) + (urgent ? UNDER_WAY.forUrgent : 0);
  if (!isLittle && theirs + takes > most) return null;
  if (of.inAll + takes > room.inAll + (isLittle || urgent ? room.forLittle : 0)) return null;
  of.by.set(who, theirs + takes);
  of.inAll += takes;
  let isOver = false;
  const end = () => {
    if (isOver) return;
    isOver = true;
    clearTimeout(overdue);
    of.inAll -= takes;
    const left = (of.by.get(who) ?? takes) - takes;
    if (left > 0) of.by.set(who, left);
    else of.by.delete(who);
  };
  const overdue = setTimeout(end, UNDER_WAY.atMostMs).unref();
  return end;
}
