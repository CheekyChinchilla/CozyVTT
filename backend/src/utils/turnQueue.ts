/**
 * Turns in this process, by key. A caller waits here for the one before it,
 * holding nothing, and only then opens its transaction: a database lock waits
 * inside a transaction, so a line of callers behind one key each held a pooled
 * connection, and a burst against one map or one campaign could take the
 * whole pool from every other request. The database lock still covers any
 * other process using the same database.
 */
export interface TurnQueue {
  /** Wait for this key's turn; the returned function hands it to the next caller. */
  turnFor(key: string): Promise<() => void>;
  /** Whether somebody has a key's turn, so that whoever asks for it waits. */
  isTaken(key: string): boolean;
  /** How many callers are waiting their turn for a key, not counting the one whose turn it is. */
  waitingFor(key: string): number;
}

/**
 * How long one of a member's requests or events keeps their next waiting at
 * most, where its work waits for the database: a read that never comes back
 * holds them up for a while and not until the server restarts.
 */
export const TURN_KEPT = { atMostMs: 60_000 };

/** How many of one member's requests may wait for the one before them, and how many of their events. A page has a few at most. */
export const WAITING_AT_MOST = 20;

export function createTurnQueue(): TurnQueue {
  const lastInLine = new Map<string, Promise<void>>();
  const waiting = new Map<string, number>();
  return {
    isTaken: (key) => lastInLine.has(key),
    waitingFor: (key) => waiting.get(key) ?? 0,
    async turnFor(key) {
      const before = lastInLine.get(key) ?? Promise.resolve();
      let release!: () => void;
      const mine = new Promise<void>((resolve) => { release = resolve; });
      const tail = before.then(() => mine);
      lastInLine.set(key, tail);
      waiting.set(key, (waiting.get(key) ?? 0) + 1);
      try {
        await before;
      } finally {
        const left = (waiting.get(key) ?? 1) - 1;
        if (left > 0) waiting.set(key, left);
        else waiting.delete(key);
      }
      return () => {
        release();
        if (lastInLine.get(key) === tail) lastInLine.delete(key);
      };
    },
  };
}
