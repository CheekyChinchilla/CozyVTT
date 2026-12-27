/**
 * Where changes that wait for a row someone has are kept meanwhile: in this
 * process's memory, holding no database connection.
 *
 * Nothing in the database limits how many wait here, and one signed-in user
 * can send many changes a second. So each may have so many waiting and no
 * more, as may everyone together, and one past that is refused
 * (TooManyWaiting). Those that wait ask again one at a time, and whoever has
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

/** How many may wait at once: of one sender, and of everyone. */
export interface WaitingLimits { each: number; all: number }

/** Where one change stands, from its start until `leave`. */
export interface Place {
  /** Once everything before it in its line has left; false where that was not by `until`. */
  first(until: number): Promise<boolean>;
  /** Count it among those that wait, once however often it is said. Throws TooManyWaiting past a limit. */
  waits(): void;
  /** Its turn to ask: what gives the turn back, or null where it had none by `until`. */
  turn(until: number): Promise<(() => void) | null>;
  leave(): void;
}

export interface WaitingRoom {
  /**
   * A place for a change of `sender`'s, last in `line` where it names one.
   * Throws TooManyWaiting where the sender has as many waiting as they may.
   * One that is `neverRefused` is counted and has its turns as the others do:
   * for what must be put right once something else has been done.
   */
  enter(sender: string, line?: string, neverRefused?: boolean): Place;
  /** How many wait: of one sender, or of everyone. */
  waiting(sender?: string): number;
}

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

/** Turns one at a time, the senders after one another and each sender's in the order they were asked for. */
function createFairTurns(): (sender: string, until: number) => Promise<(() => void) | null> {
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
  return async (sender, until) => {
    if (!taken) {
      taken = true;
      return release();
    }
    const { given, give } = signal();
    const theirs = ready.get(sender) ?? [];
    theirs.push(give);
    ready.set(sender, theirs);
    if ((await by(until, given.then(() => 'its turn' as const), 'late' as const)) === 'its turn') return release();
    const at = theirs.indexOf(give);
    // Not among them any more: its turn came as its time ran out, and goes to the next.
    if (at === -1) next();
    else theirs.splice(at, 1);
    if (theirs.length === 0 && ready.get(sender) === theirs) ready.delete(sender);
    return null;
  };
}

export function createWaitingRoom(limits: WaitingLimits): WaitingRoom {
  const bySender = new Map<string, number>();
  let all = 0;
  const turnFor = createFairTurns();
  /** The last of each line: when it and all before it have left, and when it is known to wait. */
  const lastInLine = new Map<string, { left: Promise<void>; held: Promise<void> }>();
  const waitingOf = (sender: string) => bySender.get(sender) ?? 0;

  return {
    waiting: (sender) => (sender === undefined ? all : waitingOf(sender)),
    enter(sender, line, neverRefused = false) {
      if (!neverRefused && waitingOf(sender) >= limits.each) throw new TooManyWaiting(true);
      const key = line === undefined ? null : JSON.stringify([sender, line]);
      const before = key === null ? undefined : lastInLine.get(key);
      const left = signal();
      const held = signal();
      const mine = { left: before ? before.left.then(() => left.given) : left.given, held: held.given };
      if (key !== null) lastInLine.set(key, mine);
      let counted = false;

      const place: Place = {
        async first(until) {
          if (!before) return true;
          const gone = before.left.then(() => 'gone' as const);
          const now = await by(until, Promise.race([gone, before.held.then(() => 'held' as const)]), 'late' as const);
          if (now !== 'held') return now === 'gone';
          // What the one before it waits for, it waits for too.
          place.waits();
          return (await by(until, gone, 'late' as const)) === 'gone';
        },
        waits() {
          if (counted) return;
          // Said before it can be refused: those behind it wait, whether it does or not.
          held.give();
          if (!neverRefused && waitingOf(sender) >= limits.each) throw new TooManyWaiting(true);
          if (!neverRefused && all >= limits.all) throw new TooManyWaiting(false);
          counted = true;
          all += 1;
          bySender.set(sender, waitingOf(sender) + 1);
        },
        turn: (until) => turnFor(sender, until),
        leave() {
          left.give();
          if (key !== null && lastInLine.get(key) === mine) lastInLine.delete(key);
          if (!counted) return;
          counted = false;
          all -= 1;
          const others = waitingOf(sender) - 1;
          if (others > 0) bySender.set(sender, others);
          else bySender.delete(sender);
        },
      };
      return place;
    },
  };
}
