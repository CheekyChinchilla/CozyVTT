import { ownerOf } from './campaignOwner';
import { waitingByTurns } from './waitingByTurns';

/** People whose work in a line has taken as long as each other's, to within this many milliseconds, take turns; any others go on by who has had less. */
export const LINE_COUNTED_BY_MS = 100;

/**
 * Work that runs one piece at a time across the whole server, by turns.
 *
 * For work that keeps something large in memory until it is done and takes
 * the thread for long. In the order it came, whoever has a map made to take
 * long and asks again and again would have every other table wait for all of
 * it. So one person's campaigns together, however many they made, go by how
 * long the line has been theirs since somebody was last in it: whoever has had
 * least of it is next, and those who have had as much take turns. Their own are
 * done in the order they came. Someone who comes to it counts as having had as
 * much as whoever there has had least, so another account brings nobody more.
 *
 * One piece can take many seconds. It says at each moment it could wait (`lend`)
 * that somebody who has had less of the line than its own owner may have it
 * meanwhile, and goes on after them. A piece that is lent it is done to its end,
 * so two at most are part done.
 *
 * `whoseTurn` says whose a campaign is: it is asked before a piece joins the
 * line, so that nobody waits for the answer.
 */
export function campaignLine(whoseTurn: (campaignId: string) => Promise<string> = ownerOf): CampaignLine {
  const waiting = waitingByTurns();
  /** Whose piece is under way, and since when that is not counted yet. */
  let underWay: { whose: string; since: number } | null = null;
  /** The one that lent it the line, and waits for it back. */
  let lender: { whose: string; goOn: () => void } | null = null;
  /** How long the line has been each person's, in milliseconds. */
  const used = new Map<string, number>();
  const usedBy = (whose: string) => used.get(whose) ?? 0;
  const had = (whose: string) => Math.floor(usedBy(whose) / LINE_COUNTED_BY_MS);
  const isHere = (whose: string) => underWay?.whose === whose || lender?.whose === whose || waiting.has(whose);

  const count = () => {
    if (!underWay) return;
    const now = performance.now();
    used.set(underWay.whose, usedBy(underWay.whose) + now - underWay.since);
    underWay.since = now;
  };

  const come = (whose: string) => {
    if (isHere(whose)) return;
    count();
    const least = Math.min(...[...used.keys()].filter(isHere).map(usedBy));
    // Whoever has gone and had no more than that comes back as anybody new does.
    for (const [other, ms] of used) if (!isHere(other) && ms <= least) used.delete(other);
    if (least !== Infinity) used.set(whose, Math.max(usedBy(whose), least));
  };

  const callNext = () => {
    // Whoever has had less than the one that lent it comes before that one.
    const less = lender ? had(lender.whose) : Infinity;
    if (waiting.callNext((whose) => (had(whose) < less ? had(whose) : Infinity))) return;
    if (lender) {
      const { whose, goOn } = lender;
      lender = null;
      underWay = { whose, since: performance.now() };
      goOn();
      return;
    }
    underWay = null;
    used.clear();
  };

  return async (campaignId, work) => {
    const whose = await whoseTurn(campaignId);
    await new Promise<void>((called) => {
      come(whose);
      const begin = () => {
        underWay = { whose, since: performance.now() };
        called();
      };
      if (underWay) waiting.add(whose, begin);
      else begin();
    });
    const lend = async () => {
      count();
      if (lender || waiting.least(had) >= had(whose)) return;
      await new Promise<void>((goOn) => {
        lender = { whose, goOn };
        callNext();
      });
    };
    try {
      return await work(lend);
    } finally {
      count();
      // Of those who have had as much, whoever else waits comes first.
      waiting.putLast(whose);
      callNext();
    }
  };
}

/** Runs `work`, of a campaign, once it is its turn. It may be asked to `lend` its place where it could wait, and is told once it has it again. */
export type CampaignLine = <T>(campaignId: string, work: (lend: () => Promise<void>) => Promise<T>) => Promise<T>;

/**
 * A campaign's place in a line, taken once `enter` is first called, for work
 * that finds out on its way that it needs one, and kept until `leave`.
 */
export function placeIn(line: CampaignLine, campaignId: string): { enter(): Promise<void>; leave(): void } {
  let entered: Promise<void> | undefined;
  let hasLeft = false;
  let leave = () => { /* Not in it. */ };
  return {
    enter() {
      entered ??= new Promise((called) => {
        void line(campaignId, () => new Promise<void>((done) => {
          leave = done;
          // Who left before it was their turn does not keep it.
          if (hasLeft) done();
          called();
        }));
      });
      return entered;
    },
    leave() {
      hasLeft = true;
      leave();
    },
  };
}
