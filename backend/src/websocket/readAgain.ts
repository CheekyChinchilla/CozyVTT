// ============================================
// What is read to be sent, read again where it changed meanwhile
//
// A map's pages are told of it in its turn (tellInMapTurn), so nothing told
// of it there overtakes anything else. Two things are changed and told outside
// that turn: a campaign's table, which is the map it is on, told in the turn of
// the map it goes to, each member's role, and who sees the spirit plane; and
// what a player has explored, written and sent once a second.
// Whoever sends either from a read says so here, and whoever tells of a map
// from a read that holds them reads again. So does whoever answers a request
// for a map, which takes no turn: all that is told in the map's is told apart
// from that.
// ============================================

import { givingWay, LEFT_OFF, unlessGone, type InSteps } from '../utils/inSteps';

/** What can be changed and told outside a map's turn: a campaign's table, by which map it is on and who sees what of it, and what the players have explored of a map; and, to a request, what is told of a map in its turn. */
export type ToldApart = `table:${string}` | `explored:${string}` | `turn:${string}`;
export const tableOf = (campaignId: string): ToldApart => `table:${campaignId}`;
export const exploredOf = (mapId: string): ToldApart => `explored:${mapId}`;
export const turnOf = (mapId: string): ToldApart => `turn:${mapId}`;

/** Whom something was told: everyone it may concern, or these members alone, by their user ids. */
export type ToldTo = 'everyone' | ReadonlySet<string>;

/** A read under way: whether it is outdated, whether a page joined the campaign that it does not know of, and the member it is made to answer, where it is for one alone. */
interface Reader { outdated: boolean; missesAPage: boolean; asker?: string }

/** The reads under way, by what they hold. Only while they are. */
const readers = new Map<ToldApart, Set<Reader>>();

/**
 * It has changed, or its pages are sent it: called in the step that does so. A
 * read made to answer somebody goes on where only others were told (`to`): what
 * they have is as new as it was, and a longer wait for the answer would tell
 * them that something they are not sent had changed.
 */
export function toldApart(what: ToldApart, to: ToldTo = 'everyone'): void {
  for (const reader of readers.get(what) ?? []) {
    if (to === 'everyone' || reader.asker === undefined || to.has(reader.asker)) reader.outdated = true;
  }
}

/**
 * A page of this member's has joined a campaign. What is being told of its map
 * goes to the pages that were there as it was read, and this one may have
 * loaded the map before that change: it is read again, with this page
 * among them. So is what the member asked for before they joined, as what was
 * told meanwhile went past the page.
 */
export function pageJoined(campaignId: string, userId: string): void {
  for (const reader of readers.get(tableOf(campaignId)) ?? []) {
    if (reader.asker === undefined) reader.missesAPage = true;
    else if (reader.asker === userId) reader.outdated = true;
  }
}

/** A read of `holds` begins, to answer `asker` where it is for one member: whether any of them has been changed or told since, or a page has joined that is to be told too, asked until it is `over`. */
function readOf(holds: readonly ToldApart[], asker?: string): { isOutdated: () => boolean; missesAPage: () => boolean; over: () => void } {
  const reader: Reader = { outdated: false, missesAPage: false, asker };
  for (const what of holds) {
    const others = readers.get(what);
    if (others) others.add(reader);
    else readers.set(what, new Set([reader]));
  }
  return {
    isOutdated: () => reader.outdated,
    missesAPage: () => reader.missesAPage,
    over: () => {
      for (const what of holds) {
        const others = readers.get(what);
        others?.delete(reader);
        if (others?.size === 0) readers.delete(what);
      }
    },
  };
}

/** Reads made before one is given up on. Each takes a change landing during the one before. */
const MOST_READS = 5;

/**
 * Read, and then `send` what was read in the same step, with nothing of
 * `holds` changed or told since the read began: it is read again where
 * something was. Fails where each read met a change, and what it was to send is
 * then kept for later (keepNews in shared.ts). It is read again for a page that
 * joined meanwhile too, but never fails for one: whoever joined again and
 * again would keep the table from being told anything. What `read` works out it does
 * with the thread given back now and then (MapTurn's `workOut`), each time it
 * reads. It is told whether it is the first for what has to be sent though it
 * changes every second, as what players have explored does: that alone is
 * worked out at once where it is read again.
 */
export async function sendAsRead<T>(holds: readonly ToldApart[], read: (first: boolean) => Promise<T>, send: (value: T) => void): Promise<void> {
  for (let reads = 0; reads < MOST_READS; reads += 1) {
    const made = readOf(holds);
    try {
      const value = await read(reads === 0);
      if (!made.isOutdated() && (!made.missesAPage() || reads === MOST_READS - 1)) {
        send(value);
        return;
      }
    } finally {
      made.over();
    }
  }
  throw new Error('What was to be sent changed each time it was read');
}

/** Whose request is to be answered, by their user id, in which campaign, and whether they have gone without waiting for it. */
export interface Asker { userId: string; campaignId: string; isGone: () => boolean }

/** Reads made for one answer, at most. */
const READS_FOR_AN_ANSWER = 3;

/**
 * `answer` a request with what `work` makes of what was read, done a step at
 * a time (givingWay). What the asker is told while it is, of anything in
 * `holds`, is newer than that answer and comes before it, so their page would
 * have the older one put it back: it is read again as soon as they are told
 * something, and what was worked out of it so far is dropped. Returns false
 * where they were told something during each of READS_FOR_AN_ANSWER, and
 * nothing was answered: they are to ask again. `read` answers a refusal
 * itself, and then returns null. Nothing is read, worked out or gone on with
 * for one who has gone.
 */
export async function answerAsRead<R, T>(
  holds: readonly ToldApart[], { userId, campaignId, isGone }: Asker, read: () => Promise<R | null>, work: (read: R) => InSteps<T>, answer: (made: T) => void
): Promise<boolean> {
  for (let reads = 0; reads < READS_FOR_AN_ANSWER; reads += 1) {
    if (isGone()) return true;
    const made = readOf(holds, userId);
    try {
      const value = await read();
      if (value === null) return true;
      const worked = await givingWay(unlessGone(work(value), () => isGone() || made.isOutdated()), campaignId);
      if (worked !== LEFT_OFF && !made.isOutdated()) {
        answer(worked);
        return true;
      }
    } finally {
      made.over();
    }
  }
  return isGone();
}
