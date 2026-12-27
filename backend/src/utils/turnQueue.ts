/**
 * Turns in this process, by key. A caller waits here for the one before it,
 * holding nothing, and only then opens its transaction: a database lock waits
 * inside a transaction, so a line of callers behind one key each held a pooled
 * connection, and a burst against one map or one campaign could take the
 * whole pool from every other request. The database lock still covers any
 * other process using the same database.
 *
 * Those who wait for one key have its turn after one another, whoever sent the
 * most: each sender's own in the order they came, and one of each other
 * sender's between two of them. Whoever has the turn comes after all who ask
 * for it meanwhile. So a member who sends a hundred changes of a map waits for
 * them, and its GM waits for one of theirs.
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

/** Those who wait for one key, whose turn is `sender`'s. */
interface Line {
  sender: string;
  /** The others of that sender's, who come after everyone in `others`. */
  own: Array<() => void>;
  /** Everyone else, by sender. The one whose turn comes next is the first. */
  others: Map<string, Array<() => void>>;
}

export function createTurnQueue(): TurnQueue {
  const lines = new Map<string, Line>();

  const next = (key: string, line: Line): void => {
    if (line.own.length > 0) line.others.set(line.sender, line.own);
    const first = line.others.entries().next();
    if (first.done) {
      lines.delete(key);
      return;
    }
    const [sender, theirs] = first.value;
    line.others.delete(sender);
    const start = theirs.shift();
    line.sender = sender;
    line.own = theirs;
    start?.();
  };

  const askFor: TurnQueue['askFor'] = (key, sender = '') => {
    const line = lines.get(key) ?? { sender, own: [], others: new Map() };
    let isOver = false;
    const release = () => {
      if (isOver) return;
      isOver = true;
      next(key, line);
    };
    if (!lines.has(key)) {
      lines.set(key, line);
      return { turn: Promise.resolve(release), giveUp: release };
    }
    let start!: () => void;
    const turn = new Promise<() => void>((resolve) => { start = () => { resolve(release); }; });
    const theirs = sender === line.sender ? line.own : line.others.get(sender) ?? [];
    theirs.push(start);
    if (theirs !== line.own) line.others.set(sender, theirs);
    const giveUp = () => {
      const at = theirs.indexOf(start);
      if (at === -1) {
        release();
        return;
      }
      theirs.splice(at, 1);
      if (theirs.length === 0 && line.others.get(sender) === theirs) line.others.delete(sender);
    };
    return { turn, giveUp };
  };

  return {
    askFor,
    turnFor: (key, sender) => askFor(key, sender).turn,
    waitingFor: (key) => {
      const line = lines.get(key);
      return line ? [...line.others.values()].reduce((all, theirs) => all + theirs.length, line.own.length) : 0;
    },
    isTaken: (key) => lines.has(key),
  };
}
