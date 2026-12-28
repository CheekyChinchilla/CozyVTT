/**
 * Work that runs one piece at a time across the whole server, by turns.
 *
 * For work that keeps something large in memory until it is done and takes
 * the thread for long. In the order it came, whoever has a map made to take
 * long and asks again and again would have every other table wait for all of
 * it. So a campaign has one piece done, and its next once each of the others
 * that wait has had one. Its own are done in the order they came.
 */
export function campaignLine(): <T>(campaignId: string, work: () => Promise<T>) => Promise<T> {
  let isTaken = false;
  /** Those that wait, by campaign: the campaign whose turn is next comes first. */
  const waiting = new Map<string, Array<() => void>>();

  const callNextAfter = (done: string) => {
    // Whoever else waits comes first.
    const more = waiting.get(done);
    if (more) {
      waiting.delete(done);
      waiting.set(done, more);
    }
    for (const [campaignId, theirs] of waiting) {
      waiting.delete(campaignId);
      const [first, ...rest] = theirs;
      if (rest.length > 0) waiting.set(campaignId, rest);
      first();
      return;
    }
    isTaken = false;
  };

  return async (campaignId, work) => {
    if (isTaken) {
      await new Promise<void>((called) => {
        const theirs = waiting.get(campaignId);
        if (theirs) theirs.push(called);
        else waiting.set(campaignId, [called]);
      });
    }
    isTaken = true;
    try {
      return await work();
    } finally {
      callNextAfter(campaignId);
    }
  };
}
