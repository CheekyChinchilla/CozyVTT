// ============================================
// What is read to be sent, read again where it changed meanwhile
//
// A map's pages are told of it in its turn (tellInMapTurn), so nothing told
// of it there overtakes anything else. Two things are changed and told outside
// that turn: which map a campaign's table is on, told in the turn of the map
// it goes to, and what a player has explored, written and sent once a second.
// Whoever sends either from a read says so here, and whoever tells of a map
// from a read that holds them reads again.
// ============================================

/** What can be changed and told outside a map's turn: which map a campaign's table is on, and what the players have explored of a map. */
export type ToldApart = `table:${string}` | `explored:${string}`;
export const tableOf = (campaignId: string): ToldApart => `table:${campaignId}`;
export const exploredOf = (mapId: string): ToldApart => `explored:${mapId}`;

/** The reads under way, by what they hold. Only while they are. */
const readers = new Map<ToldApart, Set<{ outdated: boolean }>>();

/** It has changed, or its pages are being sent it: called in the step that does so, before anything is sent. */
export function toldApart(what: ToldApart): void {
  for (const reader of readers.get(what) ?? []) reader.outdated = true;
}

/** Reads made before one is given up on. Each takes a change landing during the one before. */
const MOST_READS = 5;

/**
 * Read, and then `send` what was read in the same step, with nothing of
 * `holds` changed or told since the read began: it is read again where
 * something was. Fails where each read met a change.
 */
export async function sendAsRead<T>(holds: readonly ToldApart[], read: () => Promise<T>, send: (value: T) => void): Promise<void> {
  for (let reads = 0; reads < MOST_READS; reads += 1) {
    const reader = { outdated: false };
    for (const what of holds) {
      const others = readers.get(what);
      if (others) others.add(reader);
      else readers.set(what, new Set([reader]));
    }
    try {
      const value = await read();
      if (!reader.outdated) {
        send(value);
        return;
      }
    } finally {
      for (const what of holds) {
        const others = readers.get(what);
        others?.delete(reader);
        if (others?.size === 0) readers.delete(what);
      }
    }
  }
  throw new Error('What was to be sent changed each time it was read');
}
