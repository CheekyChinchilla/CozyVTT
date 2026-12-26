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
import { fogHidesTokens, filterTokensByRole, outOfFog, planesOn, PLANES_SELECT, tokensSentTo, viewerIdFor, type MapTokenSight, type TokenAsItStood } from '../utils/spirit-layer';
import { canReadMap } from '../services/permissions';
import { readTokens } from '../utils/prisma-json';
import { prisma } from '../config/database';
import type { MapTelling } from '../utils/mapTokens';
import { fogFits, keepNews, loadFogState, sendFogTo, tellingFog, tellingOr, type TokenNews } from './shared';
import { campaignSockets, stillInCampaign } from './utils';
import { sendAsRead, tableOf } from './readAgain';
import { getState as getCombatState } from './initiativeState';

/** What decides which of a map's tokens each member is sent, as a read of its row asks for it, with who is on which plane of it. */
export const TOKEN_SIGHT_SELECT = {
  id: true, tokens: true, width: true, height: true, gridSize: true, fogEnabled: true, fogData: true,
  lightingEnabled: true, globalIllumination: true, wallSegments: true, lights: true,
  campaign: { select: PLANES_SELECT },
} as const satisfies Prisma.MapSelect;

/** A map read by TOKEN_SIGHT_SELECT. */
export type MapSeen = MapTokenSight & Pick<MapRow, 'id'> & { campaign: Prisma.CampaignGetPayload<{ select: typeof PLANES_SELECT }> };

/**
 * How many times each map's fog or lighting has been saved since the server
 * started. What is told of a map in its turn is read there, after every
 * change saved before it. A drag's frames take no turn: who they go to is
 * worked out once for many, and by the next one the GM may have covered the
 * token and its going been told, so a frame would put it back on the page.
 * Whoever works that out notes the count before reading the map, and asks for
 * it again with no wait between that and sending.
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
 * Whom a change of a map's tokens is told to: the GM, and each member who was
 * sent one of `versions`, the tokens it touched, each as it was before and as
 * it is after, where it was there. Nobody else is to hear even that something
 * changed. Whether the fog covered one is noted now, since by the time it is
 * told the fog may have changed, which players are told of by itself.
 */
export function tokenNews(map: Pick<MapRow, 'fogEnabled' | 'fogData' | 'width' | 'height'>, versions: readonly TokenAsItStood[]): TokenNews {
  const isClear = map.fogEnabled ? outOfFog(map) : () => true;
  return {
    gm: true,
    tokens: versions.filter(({ visible }) => visible).map((token) => {
      const { id, position, size, controlledBy, layer, visible } = token;
      return { id, position, size, controlledBy, layer, visible, clear: isClear(token) };
    }),
  };
}

/**
 * By a map's id, the tokens of it changed a moment ago, and whom the map is
 * about to be sent to again for them (tellOfTokensSoon). Until it is, players
 * may not have one of them that now stands in the clear.
 */
export const tokensToTell = new Map<string, { changed: Set<string>; news: TokenNews }>();

/**
 * The tokens a change of a map's fog uncovers and covers, by id. `sent` is
 * whether that changes who is sent them: not on a map with dynamic lighting,
 * where their sight decides it, though the initiative order goes by the fog
 * there too.
 */
export interface FogCrossings {
  uncovered: ReadonlySet<string>;
  covered: ReadonlySet<string>;
  sent: boolean;
}

/**
 * Which tokens of a map change from covered to clear, or back, as its stored
 * fog becomes `after`. Each token is looked up twice, whatever the size of
 * the map or of the change.
 */
export function fogCrossings(
  map: Pick<MapRow, 'tokens' | 'lightingEnabled' | 'fogEnabled' | 'fogData' | 'width' | 'height'>,
  after: FogState
): FogCrossings {
  const uncovered = new Set<string>();
  const covered = new Set<string>();
  const was = outOfFog(map);
  const is = outOfFog({ width: map.width, height: map.height, fogData: { ...after } });
  for (const token of readTokens(map.tokens)) {
    const clear = is(token);
    if (clear !== was(token)) (clear ? uncovered : covered).add(token.id);
  }
  return { uncovered, covered, sent: fogHidesTokens(map) };
}

/**
 * How those who may read a map are told that its fog is now `fog`, and players
 * which tokens that uncovers and covers. Asked for as soon as the fog is saved
 * (withMapsLocked's `telling`), and told in the map's turn, so the change
 * before was told before this one was worked out, and the tokens it covers are
 * ones players have: a hide right after a reveal would else name, as gone, a
 * token they were never given. The change is counted at once (noteSightChange).
 *
 * Where a token changes, the map is read again. Each connection has the fog
 * first, then each token now clear of it as the map fetch gives it
 * (`token:appeared`), and the id of each one covered that they were sent
 * (`token:disappeared`). Where none changes, the fog is all there is to tell,
 * and nothing is read again. Where they could not be told, or have missed
 * something before this, they are sent the fog and then the map, as it is.
 */
export function tellingFogChange(io: Server, campaignId: string, mapId: string, fog: FogState, crossings: FogCrossings): MapTelling {
  if (crossings.sent) noteSightChange(mapId);
  if (!crossings.sent || crossings.uncovered.size + crossings.covered.size === 0) return tellingFog(io, campaignId, mapId, fog);
  return tellingOr(io, campaignId, mapId, { fog: 'shown', map: 'players' }, (turn) => sendAsRead([tableOf(campaignId)], async () => ({
    members: await campaignSockets(io, campaignId),
    map: await prisma.map.findUnique({ where: { id: mapId, campaignId }, select: TOKEN_SIGHT_SELECT }),
  }), ({ members, map }) => turn.send(() => {
    if (!map) return;
    const now = map.fogEnabled && fogFits(map) ? loadFogState(map, map.fogData) : null;
    const seesSpirits = planesOn(map.tokens, map.campaign);
    for (const s of stillInCampaign(members, campaignId)) {
      const member = s as unknown as AuthenticatedSocket;
      if (!canReadMap(member.role, mapId, map.campaign.currentMapId)) continue;
      if (now) sendFogTo(member, mapId, now);
      if (member.role === 'GM' || !member.userId) continue;
      tellCrossings(member, map, crossings, seesSpirits(member.userId));
    }
  })));
}

/**
 * How a page that asks for a map's fog, for anyone but the GM, is answered
 * where fog decides which tokens they are sent: with the fog and those tokens,
 * read and sent in the map's turn, so a token the GM covers meanwhile is not
 * given back to it. Its page draws the whole map covered until then. Where it
 * cannot be read, everyone is sent both when it can.
 */
export function tellingFogAsked(io: Server, campaignId: string, mapId: string, asker: AuthenticatedSocket): MapTelling {
  return {
    tell: (turn) => sendAsRead([tableOf(campaignId)], () => prisma.map.findUnique({ where: { id: mapId, campaignId }, select: TOKEN_SIGHT_SELECT }), (map) => turn.send(() => {
      if (!map?.fogEnabled || !fogFits(map) || asker.campaignId !== campaignId || !canReadMap(asker.role, mapId, map.campaign.currentMapId)) return;
      sendFogTo(asker, mapId, loadFogState(map, map.fogData));
      if (asker.role === 'GM' || !fogHidesTokens(map)) return;
      for (const token of tokensSentTo(map, asker.role ?? 'PLAYER', planesOn(map.tokens, map.campaign)(asker.userId), asker.userId)) {
        asker.emit('token:appeared', { token, mapId });
      }
    })),
    missed: () => keepNews(io, campaignId, mapId, { fog: 'shown', map: 'players' }),
  };
}

/** Whether a change of the fog changes what players are sent of the initiative order, which leaves off a combatant under it. */
export function orderCrosses(campaignId: string, { uncovered, covered }: FogCrossings): boolean {
  return getCombatState(campaignId).combatants.some((c) => uncovered.has(c.tokenId) || covered.has(c.tokenId));
}

/** The same of one token put somewhere else, on a map as it is now. */
export function orderCrossedBy(campaignId: string, map: Pick<MapRow, 'fogEnabled' | 'fogData' | 'width' | 'height'>, was: TokenAsItStood, is: TokenAsItStood): boolean {
  if (!map.fogEnabled || !getCombatState(campaignId).combatants.some((c) => c.tokenId === is.id)) return false;
  const clear = outOfFog(map);
  return clear(was) !== clear(is);
}

/** Tell one player or spectator of the tokens the fog came off or went over, as the map stands. */
function tellCrossings(member: AuthenticatedSocket, map: MapSeen, { uncovered, covered }: FogCrossings, spiritVisible: boolean): void {
  const role = member.role ?? 'PLAYER';
  const viewer = viewerIdFor(role, member.userId);
  const sent = new Map(tokensSentTo(map, role, spiritVisible, member.userId).map((t) => [t.id, t]));
  // The map on its way to those who were sent one of these leaves it out.
  const due = tokensToTell.get(map.id)?.news.tokens ?? [];
  const leftToMap = (id: string) => due.some((version) => version.id === id && version.clear);
  // Only tokens the role filter keeps for them: no word names a hidden one,
  // or one on the other plane. Their own they had all along.
  for (const { id, controlledBy } of filterTokensByRole(map.tokens, role, spiritVisible, member.userId)) {
    if (viewer !== undefined && controlledBy === viewer) continue;
    const token = sent.get(id);
    if (token && (uncovered.has(id) || covered.has(id))) member.emit('token:appeared', { token, mapId: map.id });
    else if (!token && covered.has(id) && !leftToMap(id)) member.emit('token:disappeared', { tokenId: id, mapId: map.id });
  }
}
