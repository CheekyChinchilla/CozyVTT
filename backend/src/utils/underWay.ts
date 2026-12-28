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

/**
 * How many bytes may be under way. The container has 512 MB, half of it for
 * the heap, which the work itself needs the most of.
 *
 * `ofOne`: of one person's requests and messages, or of one address's while who
 * sent them is not known. The largest a page sends is a map's whole list of
 * walls, some two million. `inAll`: of everybody's.
 * `forLittle`: besides, for those who have no more than `little` under way,
 * so that a few who fill the rest do not stop everybody else's dragging and
 * rolling. `forUrgent`: what one person may have besides `ofOne`, for what
 * their page cannot do without. `eachAtLeast`: what one counts for, however
 * little it was sent with, for the work that waits. `atMostMs`: how long one
 * counts at most, should what was begun with it never end: longer than any
 * change takes.
 */
export const UNDER_WAY = {
  ofOne: 8_000_000,
  inAll: 32_000_000,
  forLittle: 8_000_000,
  little: 256_000,
  forUrgent: 2_000_000,
  eachAtLeast: 10_000,
  atMostMs: 10 * 60_000,
};

const takenBy = new Map<string, number>();
let taken = 0;

/** What is under way now of everybody's, for the tests. */
export const bytesUnderWay = (): number => taken;

/**
 * Count one more thing as under way, with so many bytes: what ends it, or null
 * where there is no room for it. One larger than a person may have together is
 * let in where they have nothing else.
 */
export function beginUnderWay(who: string, bytes: number, { urgent = false } = {}): (() => void) | null {
  const takes = Math.max(bytes, UNDER_WAY.eachAtLeast);
  const theirs = takenBy.get(who) ?? 0;
  if (theirs > 0 && theirs + takes > UNDER_WAY.ofOne + (urgent ? UNDER_WAY.forUrgent : 0)) return null;
  const isLittle = theirs + takes <= UNDER_WAY.little;
  if (taken + takes > UNDER_WAY.inAll + (isLittle ? UNDER_WAY.forLittle : 0)) return null;
  takenBy.set(who, theirs + takes);
  taken += takes;
  let isOver = false;
  const end = () => {
    if (isOver) return;
    isOver = true;
    clearTimeout(overdue);
    taken -= takes;
    const left = (takenBy.get(who) ?? takes) - takes;
    if (left > 0) takenBy.set(who, left);
    else takenBy.delete(who);
  };
  const overdue = setTimeout(end, UNDER_WAY.atMostMs).unref();
  return end;
}
