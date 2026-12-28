/**
 * Those that wait for something there is too little of, by whose they are.
 *
 * In the order they came, whoever asks again and again would have everybody
 * else wait for all of theirs. So people are called by turns, and what one of
 * them waits for in the order it came.
 */
export interface WaitingByTurns {
  /** `call` is run, in the step it is called in, once it is their turn. */
  add(whose: string, call: () => void): void;
  /** Call the next of whoever has had least, by `had`, and of those with as little whoever was called longest ago. Nobody who has had `Infinity`. Whether there was one. */
  callNext(had?: (whose: string) => number): boolean;
}

export function waitingByTurns(): WaitingByTurns {
  /** The one whose turn is next comes first. */
  const waiting = new Map<string, Array<() => void>>();
  return {
    add(whose, call) {
      const theirs = waiting.get(whose);
      if (theirs) theirs.push(call);
      else waiting.set(whose, [call]);
    },
    callNext(had = () => 0) {
      let next: string | undefined;
      let least = Infinity;
      for (const whose of waiting.keys()) {
        const theirs = had(whose);
        if (theirs < least) [next, least] = [whose, theirs];
      }
      const [first, ...rest] = (next !== undefined && waiting.get(next)) || [];
      if (next === undefined || !first) return false;
      waiting.delete(next);
      if (rest.length > 0) waiting.set(next, rest);
      first();
      return true;
    },
  };
}
