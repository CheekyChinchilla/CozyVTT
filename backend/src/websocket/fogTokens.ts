// ============================================
// Tokens under fog, on the live connection
//
// On a map with fog a player is sent the tokens on revealed squares and their
// own, and on a lit one only those of them in their sight (tokenSight in
// utils/spirit-layer.ts), and the lights whose glow they see on a square that
// is not covered (lightsSentTo). So a change of the fog changes which tokens
// and lights a player has, and players are told here of those it uncovers and
// those it covers, by the events a lit map uses as they come into sight and
// leave it.
// ============================================

import type { Server } from 'socket.io';
import type { Map as MapRow } from '@prisma/client';
import type { FogState } from '../types/walls';
import type { AuthenticatedSocket } from './auth';
import { filterTokensByRole, fogChangesLights, inSight, outOfFog, planesOn, TOKEN_SIGHT_SELECT, tokensSentTo, viewerIdFor, type MapSeen, type TokenAsItStood, type TokenChanged } from '../utils/spirit-layer';
import { canReadMap } from '../services/permissions';
import { readTokens } from '../utils/prisma-json';
import { prisma } from '../config/database';
import type { MapTelling } from '../utils/mapTokens';
import { fogFits, keepNews, loadFogState, sendFogTo, tellingFog, tellingOr, type Token, type TokenNews } from './shared';
import { campaignSockets, stillInCampaign } from './utils';
import { lightsOf, tellLights } from './lightsHeld';
import { sendAsRead, tableOf } from './readAgain';
import { noteSightChange, noteTokensGiven, sightIsToTell } from './sightChanges';
import { getState as getCombatState } from './initiativeState';

/**
 * Whom a change of a map's tokens is told to: the GM, and each member to whom
 * one of them is not what it was. `before` is each token the change touched as
 * it was, and `came` the ids of those that were not there, or that members may
 * have on their pages or not. Nobody else is to hear even that something
 * changed. Whether the fog covered one is noted now, since by the time it is
 * told the fog may have changed, which players are told of by itself.
 */
export function tokenNews(map: Pick<MapRow, 'fogEnabled' | 'fogData' | 'width' | 'height'>, before: readonly Token[], came: readonly string[] = []): TokenNews {
  const isClear = map.fogEnabled ? outOfFog(map) : () => true;
  return {
    gm: true,
    tokens: [
      ...before.map((token) => ({ id: token.id, was: token.visible ? { ...token, clear: isClear(token) } : null })),
      ...came.map((id) => ({ id, was: null })),
    ],
  };
}

/**
 * By a map's id, the tokens of it changed a moment ago, in order, and by
 * whom: the map is about to be sent again for them (tellOfTokensSoon). Until
 * it is, players may not have one of them that now stands in the clear.
 */
export const tokensToTell = new Map<string, ReadonlyArray<TokenChanged & { asker: string }>>();

/** A map's tokens as its pages were last told of them: each changed a moment ago (tokensToTell) as it was before, and one added since left out. */
export function tokensAsTold(mapId: string, tokens: readonly Token[]): Token[] {
  const before = new Map<string, Token | null>();
  for (const { id, was } of tokensToTell.get(mapId) ?? []) {
    if (!before.has(id)) before.set(id, was);
  }
  return [...tokens.filter((token) => !before.has(token.id)), ...[...before.values()].filter((token) => token !== null)];
}

/** A map before a change of its fog, as much of it as tells what the change does. */
type FoggedMap = Pick<MapRow, 'tokens' | 'fogEnabled' | 'fogData' | 'width' | 'height' | 'gridSize' | 'lightingEnabled' | 'lights'>;

/**
 * The tokens a change of a map's fog uncovers and covers, by id. `on` is
 * whether the map's fog is on, so that it changes who is sent them, and `was`
 * the map as it was, by whose fog a page has the lights it has.
 */
export interface FogCrossings {
  uncovered: ReadonlySet<string>;
  covered: ReadonlySet<string>;
  on: boolean;
  was: FoggedMap;
}

/**
 * Which tokens of a map change from covered to clear, or back, as its stored
 * fog becomes `after`. Each token is looked up twice, whatever the size of
 * the map or of the change.
 */
export function fogCrossings(map: FoggedMap, after: FogState): FogCrossings {
  const uncovered = new Set<string>();
  const covered = new Set<string>();
  const was = outOfFog(map);
  const is = outOfFog({ width: map.width, height: map.height, fogData: { ...after } });
  for (const token of readTokens(map.tokens)) {
    const clear = is(token);
    if (clear !== was(token)) (clear ? uncovered : covered).add(token.id);
  }
  return { uncovered, covered, on: map.fogEnabled, was: map };
}

/**
 * How those who may read a map are told that its fog is now `fog`, and players
 * which tokens and lights that uncovers and covers. Asked for as soon as the
 * fog is saved (withMapsLocked's `telling`), and told in the map's turn, so the
 * change before was told before this one was worked out, and the tokens it
 * covers are ones players have: a hide right after a reveal would else name,
 * as gone, a token they were never given. The change is counted at once
 * (noteSightChange).
 *
 * Where a token changes, or somebody's lights may (fogChangesLights), the map
 * is read again. Each connection has what became of its lights first, so that
 * a square just uncovered is lit, and then the fog, each token now clear of it
 * as the map fetch gives it (`token:appeared`), and the id of each one covered
 * that they were sent (`token:disappeared`). Where neither does, the fog is all
 * there is to tell, and nothing is read again. Where they could not be told, or
 * have missed something before this, they are sent the fog and then the map, as
 * it is.
 */
export function tellingFogChange(io: Server, campaignId: string, mapId: string, fog: FogState, crossings: FogCrossings): MapTelling {
  if (crossings.on) noteSightChange(mapId);
  const { uncovered, covered, on, was } = crossings;
  const lit = on && fogChangesLights(was, fog, readTokens(was.tokens).filter(({ id }) => uncovered.has(id) || covered.has(id)));
  if (!on || (!lit && uncovered.size + covered.size === 0)) return tellingFog(io, campaignId, mapId, fog);
  return tellingOr(io, campaignId, mapId, { fog: 'shown', map: 'players' }, (turn) => sendAsRead([tableOf(campaignId)], async () => ({
    members: await campaignSockets(io, campaignId),
    map: await prisma.map.findUnique({ where: { id: mapId, campaignId }, select: TOKEN_SIGHT_SELECT }),
  }), ({ members, map }) => turn.send(() => {
    if (!map) return;
    const now = map.fogEnabled && fogFits(map) ? loadFogState(map, map.fogData) : null;
    const seesSpirits = planesOn(map.tokens, map.campaign);
    const [has, had] = [lightsOf(map, seesSpirits), lightsOf({ ...map, fogData: was.fogData }, seesSpirits)];
    for (const s of stillInCampaign(members, campaignId)) {
      const member = s as unknown as AuthenticatedSocket;
      if (!canReadMap(member.role, mapId, map.campaign.currentMapId)) continue;
      if (lit && member.role !== 'GM' && map.lightingEnabled) tellLights(member, mapId, has(s), { had: () => had(s) });
      if (now) sendFogTo(member, mapId, now);
      if (member.role === 'GM' || !member.userId) continue;
      tellCrossings(member, map, crossings, seesSpirits(member.userId));
    }
  })));
}

/**
 * How a page that asks for a map's fog, for anyone but the GM, is answered
 * where fog is on: with the fog and the tokens they are sent, read and sent in
 * the map's turn, so a token the GM covers meanwhile is not given back to it.
 * Its page draws the whole map covered until then. Where it cannot be read,
 * everyone is sent both when it can.
 */
export function tellingFogAsked(io: Server, campaignId: string, mapId: string, asker: AuthenticatedSocket): MapTelling {
  return {
    tell: (turn) => sendAsRead([tableOf(campaignId)], () => prisma.map.findUnique({ where: { id: mapId, campaignId }, select: TOKEN_SIGHT_SELECT }), (map) => turn.send(() => {
      if (!map?.fogEnabled || !fogFits(map) || asker.campaignId !== campaignId || !canReadMap(asker.role, mapId, map.campaign.currentMapId)) return;
      sendFogTo(asker, mapId, loadFogState(map, map.fogData));
      if (asker.role === 'GM') return;
      for (const token of tokensSentTo(map, asker.role ?? 'PLAYER', planesOn(map.tokens, map.campaign)(asker.userId), asker.userId)) {
        asker.emit('token:appeared', { token, mapId });
      }
      if (asker.userId) noteTokensGiven(asker.userId);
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
  // The map on its way for one of these takes it from those who had it, and
  // says nothing to those who never did. So does one on its way for a change
  // of a lit map's walls or lights, whichever token it is.
  const due = tokensToTell.get(map.id) ?? [];
  const leftToMap = map.lightingEnabled && sightIsToTell(map.id, member.id) ? () => true : (id: string) => due.some((changed) => changed.id === id);
  // Only tokens the role filter keeps for them: no word names a hidden one,
  // or one on the other plane. Their own they had all along. One covered out
  // of their sight on a lit map they never had.
  const forRole = filterTokensByRole(map.tokens, role, spiritVisible, member.userId);
  const seen = inSight(map, forRole, viewer);
  for (const held of forRole) {
    const { id } = held;
    if (viewer !== undefined && held.controlledBy === viewer) continue;
    const token = sent.get(id);
    if (token && (uncovered.has(id) || covered.has(id))) member.emit('token:appeared', { token, mapId: map.id });
    else if (!token && covered.has(id) && !leftToMap(id) && seen(held)) member.emit('token:disappeared', { tokenId: id, mapId: map.id });
  }
}
