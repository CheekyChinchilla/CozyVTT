import { ownerOf } from './campaignOwner';

/**
 * Work that runs one piece at a time across the whole server, by turns.
 *
 * For work that keeps something large in memory until it is done and takes
 * the thread for long. In the order it came, whoever has a map made to take
 * long and asks again and again would have every other table wait for all of
 * it. So one person's campaigns together, however many they made, have one
 * piece done, and their next once each of the others that wait has had one.
 * Their own are done in the order they came. `whoseTurn` says whose a
 * campaign is: it is asked before a piece joins the line, so that nobody
 * waits for the answer.
 */
export function campaignLine(whoseTurn: (campaignId: string) => Promise<string> = ownerOf): CampaignLine {
  let isTaken = false;
  /** Those that wait, by whose they are: the one whose turn is next comes first. */
  const waiting = new Map<string, Array<() => void>>();

  const callNextAfter = (done: string) => {
    // Whoever else waits comes first.
    const more = waiting.get(done);
    if (more) {
      waiting.delete(done);
      waiting.set(done, more);
    }
    for (const [whose, theirs] of waiting) {
      waiting.delete(whose);
      const [first, ...rest] = theirs;
      if (rest.length > 0) waiting.set(whose, rest);
      first();
      return;
    }
    isTaken = false;
  };

  return async (campaignId, work) => {
    const whose = await whoseTurn(campaignId);
    if (isTaken) {
      await new Promise<void>((called) => {
        const theirs = waiting.get(whose);
        if (theirs) theirs.push(called);
        else waiting.set(whose, [called]);
      });
    }
    isTaken = true;
    try {
      return await work();
    } finally {
      callNextAfter(whose);
    }
  };
}

/** Runs `work`, of a campaign, once it is its turn. */
export type CampaignLine = <T>(campaignId: string, work: () => Promise<T>) => Promise<T>;

/**
 * A campaign's place in a line, taken once `enter` is first called, for work
 * that finds out on its way that it needs one, and kept until `leave`.
 */
export function placeIn(line: CampaignLine, campaignId: string): { enter(): Promise<void>; leave(): void } {
  let entered: Promise<void> | undefined;
  let leave = () => { /* Not in it. */ };
  return {
    enter() {
      entered ??= new Promise((called) => {
        void line(campaignId, () => new Promise<void>((done) => {
          leave = done;
          called();
        }));
      });
      return entered;
    },
    leave: () => leave(),
  };
}
