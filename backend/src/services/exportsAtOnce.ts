/**
 * How many campaign exports may be under way.
 *
 * What an export writes of a campaign's maps, creatures and templates is in
 * memory until whoever downloads the archive has taken it, up to 10 MB at a
 * time, and they may take it as slowly as they like. So only so many exports
 * at once are at that part, each for so long and no longer. The pictures after
 * it are read from the disk piece by piece, for as long as the download takes.
 */

import { placesFor, type HowMany } from '../utils/places';
import { NotInTime } from '../utils/within';

export const EXPORTS: { data: HowMany; inAll: HowMany; waitMs: number; dataMs: number } = {
  /** At their campaign's data: of one person, and of everybody. */
  data: { ofOwner: 1, inAll: 2 },
  /** Under way at all, their pictures' part included. Each has the names of up to 1,000 files in hand. */
  inAll: { ofOwner: 1, inAll: 20 },
  /** How long one waits for its place, in milliseconds, before it is refused with nothing sent. */
  waitMs: 20_000,
  /** How long the campaign's data may take to be written and taken, in milliseconds, before the download is ended. */
  dataMs: 5 * 60_000,
};

/** The places of an export: `isAtPictures` gives back the one its data had, `isOver` both. */
export interface ExportPlace {
  isAtPictures(): void;
  isOver(): void;
}

// Each reads how many there are as a place is asked for.
const underWay = placesFor({ get ofOwner() { return EXPORTS.inAll.ofOwner; }, get inAll() { return EXPORTS.inAll.inAll; } });
const atData = placesFor({ get ofOwner() { return EXPORTS.data.ofOwner; }, get inAll() { return EXPORTS.data.inAll; } });

/** Places for one export of this person's, or NoPlaceInTime. `tooSlow` is called if its data is not written in time. */
export async function placeToExport(userId: string, tooSlow: (error: NotInTime) => void): Promise<ExportPlace> {
  const asked = performance.now();
  const leave = await underWay.wait(userId, EXPORTS.waitMs);
  let leaveData: () => void;
  try {
    leaveData = await atData.wait(userId, EXPORTS.waitMs - (performance.now() - asked));
  } catch (error) {
    leave();
    throw error;
  }
  const overdue = setTimeout(() => tooSlow(new NotInTime(`Writing the campaign's data took longer than ${EXPORTS.dataMs / 1000} seconds`)), EXPORTS.dataMs);
  const isAtPictures = () => {
    clearTimeout(overdue);
    leaveData();
  };
  return {
    isAtPictures,
    isOver() {
      isAtPictures();
      leave();
    },
  };
}
