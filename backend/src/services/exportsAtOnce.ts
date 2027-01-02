/**
 * How many campaign exports may be under way.
 *
 * What an export writes of a campaign's maps, creatures and templates is in
 * memory until whoever downloads the archive has taken it, up to 10 MB at a
 * time, and they may take it as slowly as they like. So only so many exports
 * at once are at that part, each for so long and no longer. The pictures after
 * it are read from the disk piece by piece.
 *
 * Somebody who has no place while others have theirs for a slow reader is
 * given one of those: the export that has had it longest is ended, and its
 * download cut off, or a few who take theirs a byte at a time would keep
 * everybody else from exporting. How long each was kept waiting by its reader
 * is counted here for that, by looking now and then whether it is behind.
 */

import { placesFor, type HowMany, type Places } from '../utils/places';
import { NotInTime } from '../utils/within';

/** How long an export has its place where somebody waits for one, in milliseconds: spent waiting for its reader to take what was written, and in all. */
interface Kept { forReader: number; inAll: number }

export const EXPORTS: {
  data: HowMany; inAll: HowMany; waitMs: number; dataMs: number; allMs: number; keptWhileOthersWait: { data: Kept; underWay: Kept }; lookEveryMs: number;
} = {
  /** At their campaign's data: of one person, and of everybody. */
  data: { ofOwner: 1, inAll: 2 },
  /** Under way at all, their pictures' part included. Each has the names of up to 1,000 files in hand. */
  inAll: { ofOwner: 1, inAll: 10 },
  /** How long one waits for its place, in milliseconds, before it is refused with nothing sent. */
  waitMs: 20_000,
  /** How long the campaign's data may take to be written and taken, in milliseconds, before the download is ended. */
  dataMs: 5 * 60_000,
  /** How long all of it may take: 500 MB, the most an archive holds, over a line of 0.4 Mbit a second. */
  allMs: 3 * 60 * 60_000,
  /** At the data, less than another waits for it. Under way at all, longer than anybody takes to say where to save the file. */
  keptWhileOthersWait: { data: { forReader: 10_000, inAll: 60_000 }, underWay: { forReader: 60_000, inAll: 10 * 60_000 } },
  lookEveryMs: 250,
};

/** What an export fails with whose place went to somebody who had none. */
export class EndedForOthers extends NotInTime {
  constructor() { super('Others waited to export, and this one had had its place for long'); }
}

/** The places of an export: `isAtPictures` gives back the one its data had, `isOver` both. */
export interface ExportPlace {
  isAtPictures(): void;
  isOver(): void;
}

/** What an export is written to, as whoever takes it does. */
export interface WrittenTo {
  readonly writableNeedDrain: boolean;
  destroy(error: Error): unknown;
}

/** A place an export has: since when, and how much of that it spent waiting for its reader. */
interface Had { readonly since: number; forReader: number }
interface UnderWay {
  readonly userId: string;
  readonly out: WrittenTo;
  readonly underWay: Had;
  data: Had | null;
  isEnded: boolean;
}

// Each reads how many there are as a place is asked for.
const underWay = placesFor({ get ofOwner() { return EXPORTS.inAll.ofOwner; }, get inAll() { return EXPORTS.inAll.inAll; } });
const atData = placesFor({ get ofOwner() { return EXPORTS.data.ofOwner; }, get inAll() { return EXPORTS.data.inAll; } });

/** Those with a place, whoever has had it longest first. */
const having = new Set<UnderWay>();
let looking: ReturnType<typeof setInterval> | undefined;
let lookedAt = 0;

function end(one: UnderWay, error: NotInTime): void {
  one.isEnded = true;
  one.out.destroy(error);
}

/** End the export that has had one of `places` longest, if somebody without one waits and it has had it for long. */
function endForOthers(places: Places, which: 'data' | 'underWay', now: number): void {
  const theirs = [...having].flatMap((one) => { const had = one[which]; return had ? [{ one, had }] : []; });
  // The place of one ended already is on its way to whoever waits.
  if (theirs.some(({ one }) => one.isEnded)) return;
  const { forReader, inAll } = EXPORTS.keptWhileOthersWait[which];
  const longest = theirs.find(({ one, had }) => (had.forReader >= forReader || now - had.since >= inAll) && places.isWantedByOthers(one.userId));
  if (longest) end(longest.one, new EndedForOthers());
}

function look(): void {
  const now = performance.now();
  const passed = now - lookedAt;
  lookedAt = now;
  for (const { out, underWay: all, data } of having) {
    if (!out.writableNeedDrain) continue;
    all.forReader += passed;
    if (data) data.forReader += passed;
  }
  endForOthers(atData, 'data', now);
  endForOthers(underWay, 'underWay', now);
}

/** Places for one export of this person's, written to `out`, or NoPlaceInTime. `out` is ended where it takes too long, or others wait. */
export async function placeToExport(userId: string, out: WrittenTo): Promise<ExportPlace> {
  const asked = performance.now();
  const leave = await underWay.wait(userId, EXPORTS.waitMs);
  let leaveData: () => void;
  try {
    leaveData = await atData.wait(userId, EXPORTS.waitMs - (performance.now() - asked));
  } catch (error) {
    leave();
    throw error;
  }
  const since = performance.now();
  const one: UnderWay = { userId, out, underWay: { since, forReader: 0 }, data: { since, forReader: 0 }, isEnded: false };
  having.add(one);
  if (!looking) {
    lookedAt = since;
    looking = setInterval(look, EXPORTS.lookEveryMs);
    looking.unref();
  }
  const endedAfter = (ms: number, what: string) => setTimeout(() => end(one, new NotInTime(`${what} took longer than ${ms / 1000} seconds`)), ms);
  const overdue = [endedAfter(EXPORTS.dataMs, "Writing the campaign's data"), endedAfter(EXPORTS.allMs, 'Writing the archive')] as const;
  const isAtPictures = () => {
    clearTimeout(overdue[0]);
    one.data = null;
    leaveData();
  };
  return {
    isAtPictures,
    isOver() {
      clearTimeout(overdue[1]);
      having.delete(one);
      if (having.size === 0) {
        clearInterval(looking);
        looking = undefined;
      }
      isAtPictures();
      leave();
    },
  };
}
