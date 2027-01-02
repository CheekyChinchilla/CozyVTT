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

/** Whom a map is on its way to: the connections named, or every player's. */
export type SightAudience = ReadonlySet<string> | 'players';

/**
 * By a map's id, whom each re-send of it on its way for a change of its walls
 * or lights (sightResend.ts) goes to, from the change until the map has gone
 * out. Until then a player it goes to may not have a token that change let
 * them see, and nothing here can tell: the map takes it from those who have
 * it, and nobody else is told that it has gone.
 */
const sightsToTell = new Map<string, Set<{ to: SightAudience }>>();

/** Whether one is on its way to this connection. */
export function sightIsToTell(mapId: string, connection: string): boolean {
  return [...(sightsToTell.get(mapId) ?? [])].some(({ to }) => to === 'players' || to.has(connection));
}

/** The maps with one on its way to anyone, for the tests. */
export function mapsWithSightToTell(): string[] {
  return [...sightsToTell.keys()];
}

/** One is on its way. Returns what to call once it has gone out. */
export function sightToTell(mapId: string, to: SightAudience): () => void {
  const onTheirWay = sightsToTell.get(mapId) ?? new Set();
  sightsToTell.set(mapId, onTheirWay);
  const one = { to };
  onTheirWay.add(one);
  return () => {
    onTheirWay.delete(one);
    if (onTheirWay.size === 0 && sightsToTell.get(mapId) === onTheirWay) sightsToTell.delete(mapId);
  };
}

/**
 * How many times each member's pages have been given tokens since the server
 * started: a map read or sent, a token a drag brought into their view. A frame
 * that takes a token from a page is all that page has to be told of its going,
 * unless one of these came since: then it may have the token back where it was
 * stored, and would go on drawing it there. A read is counted as it is asked
 * for, so a drop stored after it has been answered from the map as it was.
 */
const tokensGiven = new Map<string, number>();

export function tokensGivenTo(userId: string): number {
  return tokensGiven.get(userId) ?? 0;
}

export function noteTokensGiven(userId: string): void {
  tokensGiven.set(userId, tokensGivenTo(userId) + 1);
}
