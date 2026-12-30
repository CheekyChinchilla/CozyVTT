/**
 * What is on its way in and has not all come: requests' bodies
 * (middleware/bodiesArriving.ts), and messages of the live table
 * (websocket/messagesArriving.ts).
 *
 * What has come of one is in memory until the rest has. Each kind has a limit
 * for all of it together, counted by what has come. Past it, it is never the
 * newest that is refused: of whoever has the most arriving, the one that has
 * been arriving longest is given up. An honest one is here for moments.
 */

export interface ArrivalLimits {
  /** The most of everybody's, in bytes. */
  atMostBytes: number;
  /** What each piece one comes in takes besides its bytes. */
  piece: number;
  /** How many pieces one may come in. */
  piecesAtMost: number;
}

export interface Arrival {
  /** Another piece of it has come. */
  had(bytes: number): void;
  /** It has all come, or its sender has gone. */
  over(): void;
}

export interface Arrivals {
  /**
   * Count one from now until it is over. `holding`: what it takes besides its
   * pieces. `giveUp` is called once, at once if need be, if it is to be given
   * up before that, and it counts no more from then on.
   */
  begin(from: string, holding: number, giveUp: () => void): Arrival;
  /** What all of them take now. */
  bytes(): number;
}

interface Arriving {
  from: string;
  bytes: number;
  pieces: number;
  giveUp: () => void;
}

/** The limits are read each time, so that a test may set them. */
export function createArrivals(limits: ArrivalLimits): Arrivals {
  /** Those that have been arriving longest first. */
  const arriving = new Set<Arriving>();
  const bytesFrom = new Map<string, number>();
  let total = 0;

  function add(one: Arriving, bytes: number): void {
    one.bytes += bytes;
    total += bytes;
    const theirs = (bytesFrom.get(one.from) ?? 0) + bytes;
    if (theirs > 0) bytesFrom.set(one.from, theirs);
    else bytesFrom.delete(one.from);
  }

  function forget(one: Arriving): void {
    if (arriving.delete(one)) add(one, -one.bytes);
  }

  function giveUpOn(one: Arriving): void {
    forget(one);
    one.giveUp();
  }

  /** Give up those that take the most, until the rest are within the limit. */
  function makeRoom(): void {
    while (total > limits.atMostBytes) {
      const most = Math.max(...bytesFrom.values());
      const longest = [...arriving].find(({ from }) => bytesFrom.get(from) === most);
      if (!longest) return;
      giveUpOn(longest);
    }
  }

  return {
    begin(from, holding, giveUp) {
      const one: Arriving = { from, bytes: 0, pieces: 0, giveUp };
      arriving.add(one);
      add(one, holding);
      makeRoom();
      return {
        had(bytes) {
          if (!arriving.has(one)) return;
          one.pieces += 1;
          add(one, bytes + limits.piece);
          if (one.pieces > limits.piecesAtMost) giveUpOn(one);
          else makeRoom();
        },
        over: () => { forget(one); },
      };
    },
    bytes: () => total,
  };
}
