// ============================================
// Tokens under fog, on the live connection
//
// On a map with fog and no dynamic lighting a player is sent the tokens on
// revealed squares and their own (tokenSight in utils/spirit-layer.ts). So a
// change of the fog changes which tokens a player has, and players are told
// here of those it uncovers and those it covers, by the events a lit map
// uses as tokens come into sight and leave it.
// ============================================

import type { Server } from 'socket.io';
import type { Map as MapRow, Prisma } from '@prisma/client';
import type { FogState } from '../types/walls';
import type { AuthenticatedSocket } from './auth';
import { fogHidesTokens, filterTokensByRole, getSpiritVisibilityBatch, outOfFog, tokensSentTo, viewerIdFor, type MapTokenSight, type TokenAsItStood } from '../utils/spirit-layer';
import { canReadMap } from '../services/permissions';
import { readTokens } from '../utils/prisma-json';
import { prisma } from '../config/database';
import { broadcastFogState, fogFits, loadFogState, sendFogTo, type MapAudience } from './shared';
import { campaignSockets, stillInCampaign, type CampaignSocket } from './utils';
import { getState as getCombatState } from './initiativeState';
import { resendInitiativeState } from './handlers/initiative';

/** What decides which of a map's tokens each member is sent, as a read of its row asks for it, with the map the table is on. */
export const TOKEN_SIGHT_SELECT = {
  id: true, tokens: true, width: true, height: true, gridSize: true, fogEnabled: true, fogData: true,
  lightingEnabled: true, globalIllumination: true, wallSegments: true, lights: true,
  campaign: { select: { currentMapId: true } },
} as const satisfies Prisma.MapSelect;

/** A map read by TOKEN_SIGHT_SELECT. */
export type MapSeen = MapTokenSight & { id: string; campaign: { currentMapId: string | null } };

/**
 * How many times each map's fog or lighting has been saved since the server
 * started. Who may have a token is worked out from a read of the map, and is
 * sent after further reads, by which time the GM may have covered the token
 * again and its going been told: sent then, it would be back on the page and
 * stay there. Whoever works it out notes the count before reading the map,
 * and asks for it again with no wait between that and sending.
 */
const sightChanges = new Map<string, number>();

export function sightChangesOf(mapId: string): number {
  return sightChanges.get(mapId) ?? 0;
}

/** A map's fog or lighting was saved. Called as soon as it is, before anyone is told. */
export function noteSightChange(mapId: string): void {
  sightChanges.set(mapId, sightChangesOf(mapId) + 1);
}

/**
 * What `read` finds, read again for as long as the map's fog or lighting was
 * saved while it was reading. Send what it answers before waiting for
 * anything else.
 */
export async function readOnceSettled<T>(mapId: string, read: () => Promise<T>): Promise<T> {
  for (;;) {
    const before = sightChangesOf(mapId);
    const found = await read();
    if (sightChangesOf(mapId) === before) return found;
  }
}

/** The connections in a campaign, and which of its players and spectators are on the spirit plane. */
export async function tableOf(io: Server, campaignId: string): Promise<{ members: CampaignSocket[]; spiritVisibility: Map<string, boolean> }> {
  const members = await campaignSockets(io, campaignId);
  const playerIds = members
    .map((s) => s as unknown as AuthenticatedSocket)
    .filter((a) => a.role !== 'GM' && a.userId)
    .map((a) => a.userId as string);
  return { members, spiritVisibility: await getSpiritVisibilityBatch(campaignId, playerIds) };
}

/**
 * Whom a change of a map's tokens is told to. `versions` are the tokens it
 * touched, each as it was before and as it is after, where it was there. While
 * all of them are under the fog of a map with fog alone, players are not to
 * hear even that something changed: the GM is told, and a player who is sent
 * one of them as their own, before the change or after it (wasSentAsTheirs).
 * Any other change is told to everyone, each as they may see it.
 */
export function tokenNews(map: Pick<MapRow, 'lightingEnabled' | 'fogEnabled' | 'fogData' | 'width' | 'height'>, versions: readonly TokenAsItStood[]): Exclude<MapAudience, 'players'> {
  if (!fogHidesTokens(map) || versions.some(outOfFog(map))) return 'everyone';
  return versions.filter(({ controlledBy }) => controlledBy);
}

/**
 * By a map's id, the tokens of it changed a moment ago, and whom the map is
 * about to be sent to again for them (tellOfTokensSoon). Until it is, players
 * may not have one of them that now stands in the clear.
 */
export const tokensToTell = new Map<string, { changed: Set<string>; news: ReturnType<typeof tokenNews> }>();

/** The tokens a change of a map's fog uncovers and covers, by id, where fog decides who is sent a token. */
export interface FogCrossings {
  uncovered: ReadonlySet<string>;
  covered: ReadonlySet<string>;
}

/**
 * Which tokens of a map change from covered to clear, or back, as its stored
 * fog becomes `after`. Null on a map with dynamic lighting, where sight and
 * not fog decides who is sent one. Each token is looked up twice, whatever
 * the size of the map or of the change.
 */
export function fogCrossings(
  map: Pick<MapRow, 'tokens' | 'lightingEnabled' | 'fogEnabled' | 'fogData' | 'width' | 'height'>,
  after: FogState
): FogCrossings | null {
  if (!fogHidesTokens(map)) return null;
  const uncovered = new Set<string>();
  const covered = new Set<string>();
  const was = outOfFog(map);
  const is = outOfFog({ width: map.width, height: map.height, fogData: { ...after } });
  for (const token of readTokens(map.tokens)) {
    const clear = is(token);
    if (clear !== was(token)) (clear ? uncovered : covered).add(token.id);
  }
  return { uncovered, covered };
}

/**
 * Tell those who may read a map that its fog is now `fog`, and players which
 * tokens that uncovers and covers. Called in the map's turn, as soon as the
 * fog is saved (withMapsLocked's `tell`), so the change before was told
 * before this one was worked out, and the tokens it covers are ones players
 * have: a hide right after a reveal would else name, as gone, a token they
 * were never given. The change is counted (sightChangesOf) before anything is
 * awaited.
 *
 * Where a token changes, the map is read again. Each connection has the fog
 * first, then each token now clear of it as the map fetch gives it
 * (`token:appeared`), and the id of each one covered that they were sent
 * (`token:disappeared`). Where none changes, the fog is all there is to tell,
 * and nothing is read again.
 */
export async function tellFogChange(io: Server, campaignId: string, mapId: string, fog: FogState, crossings: FogCrossings | null): Promise<void> {
  if (crossings) noteSightChange(mapId);
  if (!crossings || crossings.uncovered.size + crossings.covered.size === 0) {
    await broadcastFogState(io, campaignId, mapId, fog);
    return;
  }
  const { members, spiritVisibility } = await tableOf(io, campaignId);
  const map = await prisma.map.findUnique({ where: { id: mapId, campaignId }, select: TOKEN_SIGHT_SELECT });
  if (!map) return;
  const now = map.fogEnabled && fogFits(map) ? loadFogState(map, map.fogData) : null;
  for (const s of stillInCampaign(members, campaignId)) {
    const member = s as unknown as AuthenticatedSocket;
    if (!canReadMap(member.role, mapId, map.campaign.currentMapId)) continue;
    if (now) sendFogTo(member, mapId, now);
    if (member.role === 'GM' || !member.userId) continue;
    tellCrossings(member, map, crossings, spiritVisibility.get(member.userId) ?? false);
  }
  // The order names a combatant's character only where the map sends its token.
  if (getCombatState(campaignId).combatants.some((c) => crossings.uncovered.has(c.tokenId) || crossings.covered.has(c.tokenId))) {
    await resendInitiativeState(io, campaignId);
  }
}

/** Tell one player or spectator of the tokens the fog came off or went over, as the map stands. */
function tellCrossings(member: AuthenticatedSocket, map: MapSeen, { uncovered, covered }: FogCrossings, spiritVisible: boolean): void {
  const role = member.role ?? 'PLAYER';
  const viewer = viewerIdFor(role, member.userId);
  const sent = new Map(tokensSentTo(map, role, spiritVisible, member.userId).map((t) => [t.id, t]));
  // The map on its way to everyone for one of these leaves it out.
  const due = tokensToTell.get(map.id);
  const leftToMap = (id: string) => due?.news === 'everyone' && due.changed.has(id);
  // Only tokens the role filter keeps for them: no word names a hidden one,
  // or one on the other plane. Their own they had all along.
  for (const { id, controlledBy } of filterTokensByRole(map.tokens, role, spiritVisible, member.userId)) {
    if (viewer !== undefined && controlledBy === viewer) continue;
    const token = sent.get(id);
    if (token && (uncovered.has(id) || covered.has(id))) member.emit('token:appeared', { token, mapId: map.id });
    else if (!token && covered.has(id) && !leftToMap(id)) member.emit('token:disappeared', { tokenId: id, mapId: map.id });
  }
}
