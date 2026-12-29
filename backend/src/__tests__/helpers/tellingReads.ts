import { prisma as appPrisma } from '../../config/database';

/** What a read hooked by whenPagesAreRead has come to. */
export interface HookedReads { calls: number }

/** Whether a read asks for every member's plane at once, as a telling does; the checks before a change ask for the sender's alone. */
const asksWhoSeesSpirits = (args: unknown): boolean => ['spiritLayerEnabled', 'memberships'].every((what) => JSON.stringify(args ?? null).includes(what));

/** The two reads as they are. Hooked over a hook, each would ask itself without end, and what the test sent would only be refused. */
function unhookedReads() {
  const { map, campaign } = appPrisma;
  if (jest.isMockFunction(map.findUnique) || jest.isMockFunction(campaign.findUnique)) {
    throw new Error('These reads are hooked already: undo that with jest.restoreAllMocks first');
  }
  return { map, campaign };
}

/**
 * Put `then` in place of the last read of a telling of a map's pages, which
 * the map, a drop or a token put back is sent from: the map or the campaign,
 * with who sees the spirit plane. It is given the read itself, to answer
 * late, after a change made meanwhile, or never. The first `times` of them;
 * the rest are answered as they are, and so are `answers` before them, which
 * whoever makes a change is answered from. A test undoes it with
 * jest.restoreAllMocks.
 */
export function whenPagesAreRead(then: (read: () => Promise<unknown>) => Promise<unknown>, times = Infinity, answers = 0): HookedReads {
  const hooked: HookedReads = { calls: 0 };
  let left = answers;
  const instead = (ask: (args: never) => unknown) => (args: never) => {
    if (!asksWhoSeesSpirits(args) || hooked.calls >= times) return ask(args);
    if (left > 0) {
      left -= 1;
      return ask(args);
    }
    hooked.calls += 1;
    return then(async () => ask(args));
  };
  const { map, campaign } = unhookedReads();
  const [askMap, askCampaign] = [instead(map.findUnique.bind(map)), instead(campaign.findUnique.bind(campaign))];
  jest.spyOn(map, 'findUnique').mockImplementation(askMap as never);
  jest.spyOn(campaign, 'findUnique').mockImplementation(askCampaign as never);
  return hooked;
}

/**
 * Fail the reads the pages of a map are told from, as when the database
 * cannot be reached, until `mend` is called: which map the table is on, and
 * those whenPagesAreRead hooks. The first `times` of them.
 */
export function failReadsOfTellings(times = Infinity): HookedReads & { mend: () => void } {
  const failing = { calls: 0, mend: () => jest.restoreAllMocks() };
  const failed = (args: unknown) => {
    if (failing.calls >= times || !(asksWhoSeesSpirits(args) || JSON.stringify(args).includes('"select":{"currentMapId":true}}'))) return false;
    failing.calls += 1;
    return true;
  };
  const instead = (ask: (args: never) => unknown) => (args: never) => (
    failed(args) ? Promise.reject(new Error("Can't reach the database server")) : ask(args)
  );
  const { map, campaign } = unhookedReads();
  const [askMap, askCampaign] = [map.findUnique.bind(map) as (args: never) => unknown, instead(campaign.findUnique.bind(campaign))];
  // A map read with whose campaign it is belongs to the checks before a change.
  jest.spyOn(map, 'findUnique').mockImplementation(((args: never) => (asksWhoSeesSpirits(args) ? instead(askMap)(args) : askMap(args))) as never);
  jest.spyOn(campaign, 'findUnique').mockImplementation(askCampaign as never);
  return failing;
}
