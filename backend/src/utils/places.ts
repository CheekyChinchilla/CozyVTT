/**
 * So many places for work that takes a lot of memory: for one owner's, and for
 * everybody's together. Whoever there is none for waits, by turns and with
 * nothing in hand, for so long and no longer.
 */

import { waitingByTurns } from './waitingByTurns';
import { NotInTime } from './within';

/** How many places there are: for the work of the campaigns one person owns, and in all. */
export interface HowMany { ofOwner: number; inAll: number }

/** What work fails with that there was no place for in the time it could wait. Nothing was done of it. */
export class NoPlaceInTime extends NotInTime {
  constructor() { super('There was no place for the work in the time it could wait'); }
}

export interface Places {
  /** A place for this owner's work, if there is any: what gives it back. */
  take(owner: string): (() => void) | null;
  /** A place, now or once there is one, or NoPlaceInTime after `atMostMs`: who has given up is given none. */
  wait(owner: string, atMostMs: number): Promise<() => void>;
  /** Whether somebody waits who has less than this owner has, so that a place given back goes to them. */
  isWantedByOthers(owner: string): boolean;
  /** How many wait. */
  waiting(): number;
}

/** `howMany` is read as each place is asked for. */
export function placesFor(howMany: Readonly<HowMany>): Places {
  const taken = new Map<string, number>();
  const takenBy = (owner: string): number => taken.get(owner) ?? 0;
  const takenInAll = (): number => [...taken.values()].reduce((sum, theirs) => sum + theirs, 0);
  const line = waitingByTurns();
  let waiting = 0;
  /** What each has of the places, for whose turn it is: nobody's who has all that one owner may have. */
  const had = (whose: string): number => (takenBy(whose) < howMany.ofOwner ? takenBy(whose) : Infinity);

  const take = (owner: string): (() => void) | null => {
    if (takenBy(owner) >= howMany.ofOwner || takenInAll() >= howMany.inAll) return null;
    taken.set(owner, takenBy(owner) + 1);
    let isGivenBack = false;
    return () => {
      if (isGivenBack) return;
      isGivenBack = true;
      const left = takenBy(owner) - 1;
      if (left > 0) taken.set(owner, left);
      else taken.delete(owner);
      // Of those with a place left for one of theirs, whoever has fewest.
      while (takenInAll() < howMany.inAll && line.callNext(had));
    };
  };

  return {
    take,
    waiting: () => waiting,
    isWantedByOthers: (owner) => line.least((whose) => (whose === owner ? Infinity : had(whose))) < takenBy(owner),
    async wait(owner, atMostMs) {
      const now = take(owner);
      if (now) return now;
      let timer: ReturnType<typeof setTimeout> | undefined;
      waiting += 1;
      try {
        return await new Promise<() => void>((given, reject) => {
          const leaveLine = line.add(owner, () => {
            const place = take(owner);
            if (place) given(place);
          });
          timer = setTimeout(() => {
            leaveLine();
            reject(new NoPlaceInTime());
          }, Math.max(0, atMostMs));
        });
      } finally {
        waiting -= 1;
        clearTimeout(timer);
      }
    },
  };
}
