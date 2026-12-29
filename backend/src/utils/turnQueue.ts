import { NotInTime } from './within';

/**
 * Turns in this process, by key. A caller waits here for the one before it,
 * holding nothing, and only then opens its transaction: a database lock waits
 * inside a transaction, so a line of callers behind one key each held a pooled
 * connection, and a burst against one map or one campaign could take the
 * whole pool from every other request. The database lock still covers any
 * other process using the same database.
 *
 * Those who wait for one key have its turn in the order they came, whoever
 * sent them, while each sender has only a few there: what one of them sent
 * first is made first. A sender with more has a few places in the line, the
 * turn itself among them, and the rest of theirs come in at its end as those
 * are had. So a member who sends a hundred changes of a map waits for them,
 * and its GM waits for a few of theirs.
 *
 * Several members together would still keep the GM waiting for a few of each.
 * So one who `goesAhead` waits for so many turns of others and no more,
 * whoever's they are (TURNS_BEFORE_THE_GM), and goes in before the rest. With
 * no more than that ahead of them the order is the one they came in.
 */
export interface TurnQueue {
  /** Wait for this key's turn; the returned function hands it on. Fails with TurnNotInTime once it has waited `atMostMs`, or as long as anyone does (TURN_WAITED), and those behind it go on without it. */
  turnFor(key: string, atMostMs?: number): Promise<() => void>;
  /** The same as one of `sender`'s, or of the server's own where nobody sent it, for as long as whoever asks sees fit: `giveUp` takes it out of the line, or hands on a turn it has already. `goesAhead` for the GM of the table it is of. */
  askFor(key: string, sender?: string, goesAhead?: boolean): { turn: Promise<() => void>; giveUp: () => void };
  /** How many callers are waiting their turn for a key, not counting the one whose turn it is. */
  waitingFor(key: string): number;
  /** Whether a key's turn is someone's, so that the next caller would wait. */
  isTaken(key: string): boolean;
}

/**
 * How long one of a member's requests or events keeps their next waiting at
 * most, where its work waits for the database: a read that never comes back
 * holds them up for a while and not until the server restarts.
 */
export const TURN_KEPT = { atMostMs: 60_000 };

/** How many of one member's requests may wait for the one before them, and how many of their events. A page has a few at most. */
export const WAITING_AT_MOST = 20;

/**
 * How long anyone waits for a turn, where the queue has no limit of its own.
 * Each turn before it ends in a while (MAP_TURN_LIMITS and its like), and
 * there may be many: what waits is given up on, so that a line that is not
 * moving does not grow for as long as the server runs.
 */
export const TURN_WAITED = { atMostMs: 5 * 60_000 };

/**
 * How long whoever asks for something of a map waits before anything is done of
 * it, in milliseconds. Shorter than they wait for the answer, which is 30
 * seconds for the app's page and a minute for the bundled proxy, so that they
 * hear that nothing was done, and what they have given up on is not done after
 * all (keepInStep.test.ts).
 */
export const WAITED_AT_MOST_MS = 20_000;

/** What a wait for a turn fails with once it has taken too long: nothing was done. */
export class TurnNotInTime extends NotInTime {
  constructor(ms: number) { super(`Waiting for its turn took longer than ${ms / 1000} seconds`); }
}

/** The places of one sender in a line, where it is not given another number. */
export const PLACES_IN_A_LINE = 3;

/**
 * How many turns of others one who goes ahead waits for at most, the one that
 * is had as they come among them. A turn at the largest map takes two seconds
 * where ten players are told of it, and a change may wait seven
 * (MAP_TURN_LIMITS).
 */
export const TURNS_BEFORE_THE_GM = 3;

interface Waiting {
  sender: string;
  goesAhead: boolean;
  start: () => void;
}

/** Those who wait for one key, whose turn is `sender`'s: null while it is handed on. */
interface Line {
  sender: string | null;
  /** In the order they have the turn, no more of one sender's than their places. */
  next: Waiting[];
  /** What each sender has beyond their places, in the order they came. */
  beyond: Map<string, Waiting[]>;
}

export function createTurnQueue(places = PLACES_IN_A_LINE): TurnQueue {
  const lines = new Map<string, Line>();

  /**
   * Goes in at the end of the line, or, where it goes ahead, once enough of the
   * others' are before it, and after any that went ahead before it. Its sender's
   * own from further back go in before it, so that theirs keep their order.
   */
  const goIn = (line: Line, waiting: Waiting): void => {
    if (!waiting.goesAhead) {
      line.next.push(waiting);
      return;
    }
    const isOthers = (sender: string | null) => sender !== null && sender !== waiting.sender;
    const lastAhead = line.next.reduce((last, { goesAhead }, n) => (goesAhead ? n : last), -1);
    let before = isOthers(line.sender) ? 1 : 0;
    let at = 0;
    for (const { sender } of line.next) {
      if (isOthers(sender)) {
        if (before >= TURNS_BEFORE_THE_GM && at > lastAhead) break;
        before += 1;
      }
      at += 1;
    }
    const behind = line.next.slice(at);
    line.next = [...line.next.slice(0, at), ...behind.filter(({ sender }) => !isOthers(sender)), waiting, ...behind.filter(({ sender }) => isOthers(sender))];
  };

  /** The first of what `sender` has beyond their places goes in. */
  const comeIn = (line: Line, sender: string): void => {
    const theirs = line.beyond.get(sender);
    const first = theirs?.shift();
    if (first !== undefined) goIn(line, first);
    if (theirs?.length === 0) line.beyond.delete(sender);
  };

  const handOn = (key: string, line: Line): void => {
    const { sender } = line;
    line.sender = null;
    if (sender !== null) comeIn(line, sender);
    const first = line.next.shift();
    if (first === undefined) {
      lines.delete(key);
      return;
    }
    line.sender = first.sender;
    first.start();
  };

  const askFor: TurnQueue['askFor'] = (key, sender = '', goesAhead = false) => {
    const line: Line = lines.get(key) ?? { sender, next: [], beyond: new Map<string, Waiting[]>() };
    let isOver = false;
    const release = () => {
      if (isOver) return;
      isOver = true;
      handOn(key, line);
    };
    if (!lines.has(key)) {
      lines.set(key, line);
      return { turn: Promise.resolve(release), giveUp: release };
    }
    let start!: () => void;
    const turn = new Promise<() => void>((resolve) => { start = () => { resolve(release); }; });
    const waiting = { sender, goesAhead, start };
    const has = line.next.filter((other) => other.sender === sender).length + (line.sender === sender ? 1 : 0);
    if (has < places) goIn(line, waiting);
    else line.beyond.set(sender, [...(line.beyond.get(sender) ?? []), waiting]);
    const giveUp = () => {
      const at = line.next.indexOf(waiting);
      if (at !== -1) {
        line.next.splice(at, 1);
        comeIn(line, sender);
        return;
      }
      const theirs = line.beyond.get(sender);
      const beyond = theirs?.indexOf(waiting) ?? -1;
      if (theirs === undefined || beyond === -1) {
        release();
        return;
      }
      theirs.splice(beyond, 1);
      if (theirs.length === 0) line.beyond.delete(sender);
    };
    return { turn, giveUp };
  };

  return {
    askFor,
    async turnFor(key, atMostMs = Infinity) {
      const waits = Math.min(atMostMs, TURN_WAITED.atMostMs);
      const { turn, giveUp } = askFor(key);
      let timer: NodeJS.Timeout | undefined;
      try {
        return await Promise.race([turn, new Promise<never>((_, reject) => { timer = setTimeout(() => { reject(new TurnNotInTime(waits)); }, waits); })]);
      } catch (error) {
        giveUp();
        throw error;
      } finally {
        clearTimeout(timer);
      }
    },
    waitingFor: (key) => {
      const line = lines.get(key);
      return line ? [...line.beyond.values()].reduce((all, theirs) => all + theirs.length, line.next.length) : 0;
    },
    isTaken: (key) => lines.has(key),
  };
}
