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
 */
export interface TurnQueue {
  /** Wait for this key's turn as one of `sender`'s, or of the server's own where nobody sent it; the returned function hands it on. */
  turnFor(key: string, sender?: string): Promise<() => void>;
  /** The same for one that may stop waiting: `giveUp` takes it out of the line, or hands on a turn it has already. */
  askFor(key: string, sender?: string): { turn: Promise<() => void>; giveUp: () => void };
  /** How many callers are waiting their turn for a key, not counting the one whose turn it is. */
  waitingFor(key: string): number;
  /** Whether a key's turn is someone's, so that the next caller would wait. */
  isTaken(key: string): boolean;
}

/** The places of one sender in a line, where it is not given another number. */
export const PLACES_IN_A_LINE = 3;

interface Waiting {
  sender: string;
  start: () => void;
}

/** Those who wait for one key, whose turn is `sender`'s. */
interface Line {
  sender: string;
  /** In the order they have the turn, no more of one sender's than their places. */
  next: Waiting[];
  /** What each sender has beyond their places, in the order they came. */
  beyond: Map<string, Waiting[]>;
}

export function createTurnQueue(places = PLACES_IN_A_LINE): TurnQueue {
  const lines = new Map<string, Line>();

  /** The first of what `sender` has beyond their places comes in at the end of the line. */
  const comeIn = (line: Line, sender: string): void => {
    const theirs = line.beyond.get(sender);
    const first = theirs?.shift();
    if (first !== undefined) line.next.push(first);
    if (theirs?.length === 0) line.beyond.delete(sender);
  };

  const handOn = (key: string, line: Line): void => {
    comeIn(line, line.sender);
    const first = line.next.shift();
    if (first === undefined) {
      lines.delete(key);
      return;
    }
    line.sender = first.sender;
    first.start();
  };

  const askFor: TurnQueue['askFor'] = (key, sender = '') => {
    const line = lines.get(key) ?? { sender, next: [], beyond: new Map<string, Waiting[]>() };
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
    const waiting = { sender, start };
    const has = line.next.filter((other) => other.sender === sender).length + (line.sender === sender ? 1 : 0);
    if (has < places) line.next.push(waiting);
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
    turnFor: (key, sender) => askFor(key, sender).turn,
    waitingFor: (key) => {
      const line = lines.get(key);
      return line ? [...line.beyond.values()].reduce((all, theirs) => all + theirs.length, line.next.length) : 0;
    },
    isTaken: (key) => lines.has(key),
  };
}
