/**
 * How many times what decides who is sent a map's tokens has been saved since
 * the server started: its fog, walls or lights, a token of a player's that
 * sees them put down, a token hidden, taken away or otherwise edited by the
 * GM, the spirit plane shown or hidden. What is told of a map in its turn is
 * read there, after every change saved before it. A drag's frames take no
 * turn: who they go to is worked out once for many, and by the next one the GM
 * may have covered the token and its going been told, so a frame would put it
 * back on the page. Whoever works that out notes the count before reading the
 * map, and asks for it again with no wait between that and sending.
 */
const sightChanges = new Map<string, number>();

export function sightChangesOf(mapId: string): number {
  return sightChanges.get(mapId) ?? 0;
}

/** One of those was saved. Called as soon as it is, before anyone is told. */
export function noteSightChange(mapId: string): void {
  sightChanges.set(mapId, sightChangesOf(mapId) + 1);
}
