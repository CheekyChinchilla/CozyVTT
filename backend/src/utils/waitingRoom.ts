/**
 * Where changes that wait for a row someone has are kept meanwhile: in this
 * process's memory, holding no database connection.
 *
 * Nothing in the database limits how many wait here, and one signed-in user
 * can send many changes a second. So each may have so many waiting and no
 * more, as may everyone together, and one past that is refused
 * (TooManyWaiting). A few who fill the places there are keep nobody else out:
 * where all are taken, whoever has the most waiting gives up their latest for
 * one who has fewer. What the changes keep in memory is shared out the same
 * way, as many small ones may keep less than one that brings a whole map's
 * walls. Those that wait ask again one at a time, and whoever has
 * the fewest turns behind them is not kept waiting by whoever has the most
 * changes: each has one turn, and then the next of the others.
 *
 * Changes that belong in one line, such as one member's changes of one
 * character, are made in the order they came: each waits for the ones before
 * it, and only the first of a line asks.
 */

/** Refused past a limit: `theirs`, the sender's own, or everyone's together. Nothing of the change was made. */
export class TooManyWaiting extends Error {
  constructor(readonly theirs: boolean) {
    super(theirs ? 'The sender has too many changes waiting' : 'Too many changes are waiting');
  }
}

/**
 * How many may wait at once, of one sender and of everyone, and how many bytes
 * they may keep meanwhile. One sender's only change waits however much it
 * keeps, up to what everyone's may.
 */
export interface WaitingLimits { each: number; all: number; eachBytes: number; allBytes: number }

/** Where one change stands, from its start until `leave`. */
export interface Place {
  /** Once everything before it in its line has left; false where that was not by `until`. */
  first(until: number): Promise<boolean>;
  /** Count it among those that wait, once however often it is said. Throws TooManyWaiting past a limit, and where it gave way since. */
  waits(): void;
  /** Its turn to ask: what gives the turn back, or null where it had none by `until`. */
  turn(until: number): Promise<(() => void) | null>;
  /**
   * What `wait` comes to, or a TooManyWaiting as soon as the change gives way:
   * its sender had the most waiting, or kept the most, where there was no more room. `first`,
   * `turn` and `pause` fail so by themselves. One that is asking as it
   * gives way is made all the same where it has what it needs.
   */
  unlessItGivesWay<T>(wait: Promise<T>): Promise<T>;
  /** Wait `ms` before asking again. */
  pause(ms: number): Promise<void>;
  leave(): void;
}

export interface WaitingRoom {
  /**
   * A place for a change of `sender`'s, last in `line` where it names one.
   * Throws TooManyWaiting where the sender has as many waiting as they may.
   * One that is `neverRefused` is counted and has its turns as the others do,
   * and never gives way: for what must be put right once something else has
   * been done. `bytes` is what it keeps in memory while it waits.
   */
  enter(sender: string, line?: string, neverRefused?: boolean, bytes?: number): Place;
  /** How many wait: of one sender, or of everyone. */
  waiting(sender?: string): number;
  /** How many bytes those that wait keep: one sender's, or everyone's. */
  bytes(sender?: string): number;
}

/** A change that waits: what it keeps, and what has it give way, or null for one that never does. */
interface Waiting { bytes: number; giveWay: (() => void) | null }

const inAll = (waiting: readonly Waiting[]): number => waiting.reduce((sum, { bytes }) => sum + bytes, 0);
/** The last that may give way, or of those that keep the most the last. */
const latestOf = (waiting: readonly Waiting[]): Waiting | undefined => waiting.filter(({ giveWay }) => giveWay !== null).at(-1);
const largestOf = (waiting: readonly Waiting[]): Waiting | undefined => waiting.reduce<Waiting | undefined>(
  (largest, one) => (one.giveWay !== null && one.bytes > 0 && one.bytes >= (largest?.bytes ?? 0) ? one : largest), undefined,
);

/** `soon`, or `late` where it has not come by `until`. */
export async function by<T, L>(until: number, soon: Promise<T>, late: L): Promise<T | L> {
  let timer: NodeJS.Timeout | undefined;
  const over = new Promise<L>((resolve) => { timer = setTimeout(() => resolve(late), Math.max(0, until - Date.now())); });
  try {
    return await Promise.race([soon, over]);
  } finally {
    clearTimeout(timer);
  }
}

/** A promise and what settles it. */
function signal(): { given: Promise<void>; give: () => void } {
  let give!: () => void;
  const given = new Promise<void>((resolve) => { give = resolve; });
  return { given, give };
}

/** Turns one at a time, the senders after one another and each sender's in the order they were asked for. None is given once `gaveWay` is. */
function createFairTurns(): (sender: string, until: number, gaveWay: Promise<void>) => Promise<(() => void) | null> {
  /** Those ready to ask, by sender. The sender whose turn is next comes first. */
  const ready = new Map<string, Array<() => void>>();
  let taken = false;
  const next = () => {
    const first = ready.entries().next();
    taken = !first.done;
    if (first.done) return;
    const [sender, theirs] = first.value;
    const start = theirs.shift();
    // Behind the others who are ready.
    ready.delete(sender);
    if (theirs.length > 0) ready.set(sender, theirs);
    start?.();
  };
  const release = () => {
    let given = false;
    return () => {
      if (given) return;
      given = true;
      next();
    };
  };
  return async (sender, until, gaveWay) => {
    if (!taken) {
      taken = true;
      return release();
    }
    const { given, give } = signal();
    const theirs = ready.get(sender) ?? [];
    theirs.push(give);
    ready.set(sender, theirs);
    if ((await by(until, Promise.race([given.then(() => 'its turn' as const), gaveWay]), 'late' as const)) === 'its turn') return release();
    const at = theirs.indexOf(give);
    // Not among them any more: its turn came as it stopped waiting, and goes to the next.
    if (at === -1) next();
    else theirs.splice(at, 1);
    if (theirs.length === 0 && ready.get(sender) === theirs) ready.delete(sender);
    return null;
  };
}

export function createWaitingRoom(limits: WaitingLimits): WaitingRoom {
  /** What each sender has waiting, in the order it began to. */
  const bySender = new Map<string, readonly Waiting[]>();
  let all = 0;
  let allBytes = 0;
  const turnFor = createFairTurns();
  /** The last of each line: when it and all before it have left, and when it is known to wait. */
  const lastInLine = new Map<string, { left: Promise<void>; held: Promise<void> }>();
  const waitingOf = (sender: string) => bySender.get(sender) ?? [];
  /**
   * Makes room for one more of `sender`'s that keeps `bytes`, where there is
   * none. Whoever has the most waiting gives up their latest, while that is
   * more than `sender` would have, and whoever keeps the most their largest,
   * while that is more than `sender` would keep. Says whether there is room;
   * where there would be none all the same nobody gives way.
   */
  const madeRoomFor = (sender: string, bytes: number): boolean => {
    const left = new Map([...bySender].filter(([other]) => other !== sender));
    const going: Waiting[] = [];
    const room = () => ({ places: limits.all - all + going.length, bytes: limits.allBytes - allBytes + inAll(going) - bytes });
    for (let now = room(); now.places < 1 || now.bytes < 0; now = room()) {
      const [measure, chosenOf] = now.places < 1 ? [(waiting: readonly Waiting[]) => waiting.length, latestOf] as const : [inAll, largestOf] as const;
      let most = measure([...waitingOf(sender), { bytes, giveWay: null }]);
      let from: { sender: string; chosen: Waiting } | undefined;
      for (const [other, theirs] of left) {
        const chosen = chosenOf(theirs);
        if (chosen === undefined || measure(theirs) <= most) continue;
        most = measure(theirs);
        from = { sender: other, chosen };
      }
      if (from === undefined) return false;
      const { chosen } = from;
      going.push(chosen);
      left.set(from.sender, (left.get(from.sender) ?? []).filter((one) => one !== chosen));
    }
    for (const { giveWay } of going) giveWay?.();
    return true;
  };

  return {
    waiting: (sender) => (sender === undefined ? all : waitingOf(sender).length),
    bytes: (sender) => (sender === undefined ? allBytes : inAll(waitingOf(sender))),
    enter(sender, line, neverRefused = false, keeps = 0) {
      const bytes = Math.min(keeps, limits.allBytes);
      const isTooMany = () => {
        const theirs = waitingOf(sender);
        return theirs.length >= limits.each || (theirs.length > 0 && inAll(theirs) + bytes > limits.eachBytes);
      };
      if (!neverRefused && isTooMany()) throw new TooManyWaiting(true);
      const key = line === undefined ? null : JSON.stringify([sender, line]);
      const before = key === null ? undefined : lastInLine.get(key);
      const left = signal();
      const held = signal();
      const mine = { left: before ? before.left.then(() => left.given) : left.given, held: held.given };
      if (key !== null) lastInLine.set(key, mine);
      const gaveWay = signal();
      let [counted, hasGivenWay] = [false, false];
      const uncount = () => {
        if (!counted) return;
        counted = false;
        all -= 1;
        allBytes -= bytes;
        const others = waitingOf(sender).filter((one) => one !== counts);
        if (others.length > 0) bySender.set(sender, others);
        else bySender.delete(sender);
      };
      const counts: Waiting = { bytes, giveWay: neverRefused ? null : () => { hasGivenWay = true; uncount(); gaveWay.give(); } };

      const place: Place = {
        async first(until) {
          if (!before) return true;
          const gone = before.left.then(() => 'gone' as const);
          const now = await by(until, Promise.race([gone, before.held.then(() => 'held' as const)]), 'late' as const);
          if (now !== 'held') return now === 'gone';
          // What the one before it waits for, it waits for too.
          place.waits();
          return (await place.unlessItGivesWay(by(until, gone, 'late' as const))) === 'gone';
        },
        waits() {
          if (counted) return;
          // Said before it can be refused: those behind it wait, whether it does or not.
          held.give();
          if (hasGivenWay) throw new TooManyWaiting(true);
          if (!neverRefused) {
            if (isTooMany()) throw new TooManyWaiting(true);
            if (!madeRoomFor(sender, bytes)) throw new TooManyWaiting(false);
          }
          counted = true;
          all += 1;
          allBytes += bytes;
          bySender.set(sender, [...waitingOf(sender), counts]);
        },
        async turn(until) {
          const release = await turnFor(sender, until, gaveWay.given);
          if (release === null && hasGivenWay) throw new TooManyWaiting(true);
          return release;
        },
        unlessItGivesWay: (wait) => Promise.race([wait, gaveWay.given.then(() => { throw new TooManyWaiting(true); })]),
        async pause(ms) {
          let timer: NodeJS.Timeout | undefined;
          try {
            await place.unlessItGivesWay(new Promise<void>((resolve) => { timer = setTimeout(resolve, ms); }));
          } finally {
            clearTimeout(timer);
          }
        },
        leave() {
          left.give();
          if (key !== null && lastInLine.get(key) === mine) lastInLine.delete(key);
          uncount();
        },
      };
      return place;
    },
  };
}
