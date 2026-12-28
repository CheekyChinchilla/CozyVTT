import { NotInTime } from './within';

/**
 * Turns in this process, by key. A caller waits here for the one before it,
 * holding nothing, and only then opens its transaction: a database lock waits
 * inside a transaction, so a line of callers behind one key each held a pooled
 * connection, and a burst against one map or one campaign could take the
 * whole pool from every other request. The database lock still covers any
 * other process using the same database.
 */
export interface TurnQueue {
  /** Wait for this key's turn; the returned function hands it to the next caller. Fails with TurnNotInTime once it has waited for as long as the queue has anybody wait, or for `atMostMs` where that is less, and those behind it go on without it. */
  turnFor(key: string, atMostMs?: number): Promise<() => void>;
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

/** Until `before` is over, or a failure once it has taken so long. */
async function waitedFor(before: Promise<void>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([before, new Promise<never>((_, reject) => { timer = setTimeout(() => { reject(new TurnNotInTime(ms)); }, ms); })]);
  } finally {
    clearTimeout(timer);
  }
}

/** `waited` is how long anyone waits in it: an object, so that it is read as each begins to. */
export function createTurnQueue(waited: { readonly atMostMs: number } = TURN_WAITED): TurnQueue {
  const lastInLine = new Map<string, Promise<void>>();
  const waiting = new Map<string, number>();
  return {
    isTaken: (key) => lastInLine.has(key),
    waitingFor: (key) => waiting.get(key) ?? 0,
    async turnFor(key, atMostMs = Infinity) {
      const before = lastInLine.get(key);
      let end!: () => void;
      const mine = new Promise<void>((resolve) => { end = resolve; });
      const tail = (before ?? Promise.resolve()).then(() => mine);
      const release = () => {
        end();
        if (lastInLine.get(key) === tail) lastInLine.delete(key);
      };
      lastInLine.set(key, tail);
      waiting.set(key, (waiting.get(key) ?? 0) + 1);
      try {
        await (before && waitedFor(before, Math.min(atMostMs, waited.atMostMs)));
      } catch (error) {
        end();
        // Those behind it still wait for the ones ahead of it.
        void tail.then(release);
        throw error;
      } finally {
        const left = (waiting.get(key) ?? 1) - 1;
        if (left > 0) waiting.set(key, left);
        else waiting.delete(key);
      }
      return release;
    },
  };
}
