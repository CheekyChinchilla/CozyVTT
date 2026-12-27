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
  /** Wait for this key's turn as one of `sender`'s, or of the server's own where nobody sent it; the returned function hands it on. `goesAhead` for the GM of the table it is of. */
  turnFor(key: string, sender?: string, goesAhead?: boolean): Promise<() => void>;
  /** The same for one that may stop waiting: `giveUp` takes it out of the line, or hands on a turn it has already. */
  askFor(key: string, sender?: string, goesAhead?: boolean): { turn: Promise<() => void>; giveUp: () => void };
  /** How many callers are waiting their turn for a key, not counting the one whose turn it is. */
  waitingFor(key: string): number;
  /** Whether a key's turn is someone's, so that the next caller would wait. */
  isTaken(key: string): boolean;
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
    turnFor: (key, sender, goesAhead) => askFor(key, sender, goesAhead).turn,
    waitingFor: (key) => {
      const line = lines.get(key);
      return line ? [...line.beyond.values()].reduce((all, theirs) => all + theirs.length, line.next.length) : 0;
    },
    isTaken: (key) => lines.has(key),
  };
}
