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
// for a map outside its turn (answerAsRead.ts): all that is told in the turn is
// told apart from that.
// ============================================

/** What can be changed and told outside a map's turn: a campaign's table, by which map it is on and who sees what of it, and what the players have explored of a map; and, to a request, what is told of a map in its turn. */
export type ToldApart = `table:${string}` | `explored:${string}` | `turn:${string}`;
export const tableOf = (campaignId: string): ToldApart => `table:${campaignId}`;
export const exploredOf = (mapId: string): ToldApart => `explored:${mapId}`;
export const turnOf = (mapId: string): ToldApart => `turn:${mapId}`;

/** Whom something was told: everyone it may concern, or these members alone, by their user ids. */
export type ToldTo = 'everyone' | ReadonlySet<string>;

/** A read under way: whether it is outdated, the pages that joined the campaign since it began, by their connections' ids, and the member it is made to answer, where it is for one alone. */
interface Reader { outdated: boolean; joined: Set<string>; asker?: string }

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
 * A page of this member's has joined a campaign, `pageId` its connection. What
 * is being told of its map goes to the pages that were there as it was read,
 * and this one may have loaded the map before that change: it is told too
 * (tellAsRead). What the member asked for before they joined is read again, as
 * what was told meanwhile went past the page.
 */
export function pageJoined(campaignId: string, userId: string, pageId: string): void {
  for (const reader of readers.get(tableOf(campaignId)) ?? []) {
    reader.joined.add(pageId);
    if (reader.asker === userId) reader.outdated = true;
  }
}

/** A read of `holds` begins, to answer `asker` where it is for one member: whether any of them has been changed or told since, and the pages that have joined, asked until it is `over`. */
export function readOf(holds: readonly ToldApart[], asker?: string): { isOutdated: () => boolean; joined: () => ReadonlySet<string>; over: () => void } {
  const reader: Reader = { outdated: false, joined: new Set(), asker };
  for (const what of holds) {
    const others = readers.get(what);
    if (others) others.add(reader);
    else readers.set(what, new Set([reader]));
  }
  return {
    isOutdated: () => reader.outdated,
    joined: () => reader.joined,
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
 * then kept for later (keepNews in shared.ts). What `read` works out it does
 * with the thread given back now and then (MapTurn's `workOut`), each time it
 * reads. It is told whether it is the first for what has to be sent though it
 * changes every second, as what players have explored does: that alone is
 * worked out at once where it is read again.
 */
export async function sendAsRead<T>(holds: readonly ToldApart[], read: (first: boolean) => Promise<T>, send: (value: T) => void): Promise<void> {
  await untilSent(holds, read, (value) => { send(value); return true; });
}

/** sendAsRead, where `send` is given the pages that joined since the read began, and whether it is the last read there is: it answers whether it has sent it, and it is read again where not. */
async function untilSent<T>(
  holds: readonly ToldApart[], read: (first: boolean) => Promise<T>, send: (value: T, joined: ReadonlySet<string>, isLast: boolean) => boolean
): Promise<void> {
  for (let reads = 0; reads < MOST_READS; reads += 1) {
    const made = readOf(holds);
    try {
      const value = await read(reads === 0);
      if (!made.isOutdated() && send(value, made.joined(), reads === MOST_READS - 1)) return;
    } finally {
      made.over();
    }
  }
  throw new Error('What was to be sent changed each time it was read');
}

/** Whom tellAsRead tells. */
export interface PagesTold<P> {
  campaignId: string;
  /** What is read besides the campaign's table. */
  holds?: readonly ToldApart[];
  /** The pages there are, read first of all. */
  pages: () => Promise<P[]>;
  /** Tells the pages with these ids apart from the rest: they joined as the rest were told. Left out where nobody who joins has missed anything. */
  later?: (pages: ReadonlySet<string>) => void;
}

/**
 * sendAsRead, for what the pages of a campaign are told. It is read again for
 * a page that joined meanwhile, once: whoever joined again and again would
 * have what everyone is sent worked out each time, and the table wait for it.
 * One that joins during that read is told by itself, afterwards.
 */
export async function tellAsRead<P extends { id: string }, T>(
  { campaignId, holds = [], pages, later }: PagesTold<P>, read: (members: P[], first: boolean) => Promise<T>, send: (value: T) => void
): Promise<void> {
  let isReadForAPage = later === undefined;
  await untilSent([tableOf(campaignId), ...holds], async (first) => {
    const members = await pages();
    return { members, value: await read(members, first) };
  }, ({ members, value }, joined, isLast) => {
    const missing = new Set(joined);
    for (const { id } of members) missing.delete(id);
    if (missing.size > 0 && !isReadForAPage && !isLast) {
      isReadForAPage = true;
      return false;
    }
    send(value);
    if (missing.size > 0) later?.(missing);
    return true;
  });
}
