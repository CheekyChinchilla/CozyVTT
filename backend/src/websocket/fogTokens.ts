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
import type { FogState, LightSource } from '../types/walls';
import type { InSteps } from '../utils/inSteps';
import type { AuthenticatedSocket } from './auth';
import { filterTokensByRole, fogChangesLights, outOfFog, planesOn, TOKEN_SIGHT_SELECT, tokensAndLightsSentTo, viewerIdFor, type MapSeen, type TokenAsItStood, type TokenChanged } from '../utils/spirit-layer';
import { canReadMap } from '../services/permissions';
import { readTokens, revealedSquares } from '../utils/prisma-json';
import { prisma } from '../config/database';
import type { MapTelling } from '../utils/mapTokens';
import { fogFits, keepNews, loadFogState, pagesOf, sendFogTo, tellingFog, tellingOr, type MapNews, type Token, type TokenNews } from './shared';
import { asPage, oncePerMemberInSteps, stillInCampaign, workOutAhead } from './utils';
import { lightsHeldBy, lightsOf, tellLights } from './lightsHeld';
import { sendAsRead, tableOf, tellAsRead } from './readAgain';
import { noteSightChange, noteTokensGiven, sightIsToTell } from './sightChanges';
import { getState as getCombatState } from './initiativeState';

/**
 * Whom a change of a map's tokens is told to: the GM, and each member to whom
 * one of them is not what it was. `before` is each token the change touched as
 * it was, and `came` the ids of those that were not there, or that members may
 * have on their pages or not. Nobody else is to hear even that something
 * changed. Whether the fog covered one is noted now, since by the time it is
 * told the fog may have changed, which players are told of by itself. The GM's
 * notes and stat block of a token, which can be most of it, are left out: no
 * member is sent them (tokenSentTo), and the news may wait long to be told.
 */
export function tokenNews(map: Pick<MapRow, 'fogEnabled' | 'fogData' | 'width' | 'height'>, before: readonly Token[], came: readonly string[] = []): TokenNews {
  const isClear = map.fogEnabled ? outOfFog(map) : () => true;
  return {
    gm: true,
    tokens: [
      ...before.map((token) => ({ id: token.id, was: token.visible ? { ...withoutTheGms(token), clear: isClear(token) } : null })),
      ...came.map((id) => ({ id, was: null })),
    ],
  };
}

/** A token without what only the GM is sent of it. */
export function withoutTheGms({ notes: _notes, statBlock: _statBlock, ...token }: Token): Token {
  return token;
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
 * whether the map's fog is on, so that it changes who is sent them. `before` is
 * the fog as it was, by which a page has the lights it has, where the change may
 * change anybody's (fogChangesLights), and null where it does not. It waits to
 * be told, so it has nothing else of the map.
 */
export interface FogCrossings {
  uncovered: ReadonlySet<string>;
  covered: ReadonlySet<string>;
  on: boolean;
  before: PackedFog | null;
}

/** A map's fog with eight squares to the byte, 31 KB at most: as it is stored it takes megabytes. */
interface PackedFog { width: number; height: number; cellPx: number; squares: Uint8Array }

function packed({ fogData, width, height, gridSize }: Pick<FoggedMap, 'fogData' | 'width' | 'height' | 'gridSize'>): PackedFog {
  const isRevealed = revealedSquares(fogData, { width, height });
  const squares = new Uint8Array(Math.ceil(width * height / 8));
  for (let square = 0; square < width * height; square += 1) if (isRevealed(square)) squares[square >> 3] |= 1 << (square & 7);
  return { width, height, cellPx: gridSize, squares };
}

/** The fog it was packed from, as a map stores it. */
const unpacked = ({ width, height, cellPx, squares }: PackedFog) => ({
  fogCols: width, fogRows: height, cellPx, revealed: Array.from({ length: width * height }, (_, square) => (squares[square >> 3] & (1 << (square & 7))) !== 0),
});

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
  const crossed: Token[] = [];
  for (const token of readTokens(map.tokens)) {
    const clear = is(token);
    if (clear === was(token)) continue;
    (clear ? uncovered : covered).add(token.id);
    crossed.push(token);
  }
  return { uncovered, covered, on: map.fogEnabled, before: map.fogEnabled && fogChangesLights(map, after, crossed) ? packed(map) : null };
}

/** The fog of a map, and then the map with the tokens and lights players are sent under it. */
const FOG_AND_MAP: MapNews = { fog: 'shown', map: 'players' };

/**
 * How those who may read a map are told that its fog has changed, and players
 * which tokens and lights that uncovers and covers. Asked for as soon as the
 * fog is saved (withMapsLocked's `telling`), and told in the map's turn, so the
 * change before was told before this one was worked out, and the tokens it
 * covers are ones players have: a hide right after a reveal would else name,
 * as gone, a token they were never given. The change is counted at once
 * (noteSightChange).
 *
 * Where a token changes, or somebody's lights may, the map is read again. Each connection has what became of its lights first, so that
 * a square just uncovered is lit, and then the fog, each token now clear of it
 * as the map fetch gives it (`token:appeared`), and the id of each one covered
 * that they were sent (`token:disappeared`). Where neither does, the fog is all
 * there is to tell, and nothing is read again. Where they could not be told, or
 * have missed something before this, they are sent the fog and then the map, as
 * it is.
 */
export function tellingFogChange(io: Server, campaignId: string, mapId: string, crossings: FogCrossings): MapTelling {
  if (crossings.on) noteSightChange(mapId);
  const { uncovered, covered, on, before } = crossings;
  if (!on || (!before && uncovered.size + covered.size === 0)) return tellingFog(io, campaignId, mapId);
  return tellingOr(io, campaignId, mapId, FOG_AND_MAP, (turn) => tellAsRead(pagesOf(io, campaignId, mapId, FOG_AND_MAP), async (members) => {
    const map = await prisma.map.findUnique({ where: { id: mapId, campaignId }, select: TOKEN_SIGHT_SELECT });
    if (!map) return null;
    const seesSpirits = planesOn(map.tokens, map.campaign);
    const sentOf = oncePerMemberInSteps((role, userId) => crossingsFor(map, role, seesSpirits(userId), userId, crossings));
    const hadLights = lightsOf(before ? { ...map, fogData: unpacked(before) } : map, seesSpirits);
    await workOutAhead(turn, members, campaignId, mapId, map.campaign.currentMapId, function* (page) {
      yield* sentOf.ahead(page);
      if (sentOf(page).lights && !lightsHeldBy(page, mapId)) yield* hadLights.ahead(page);
    });
    return { members, map, sentOf, hadLights };
  }, (read) => turn.send(() => {
    const told = new Set<string>();
    if (!read) return told;
    const { members, map, sentOf, hadLights } = read;
    const now = map.fogEnabled && fogFits(map) ? loadFogState(map, map.fogData) : null;
    for (const member of stillInCampaign(members, campaignId).map(asPage)) {
      if (!canReadMap(member.role, mapId, map.campaign.currentMapId)) continue;
      const theirs = member.role === 'GM' ? null : sentOf(member);
      if (theirs?.lights) tellLights(member, mapId, theirs.lights, { had: () => hadLights(member) });
      if (now) sendFogTo(member, mapId, now);
      if (theirs && member.userId) tellCrossings(member, map, theirs.tokens);
      // Every one of them has the fog, which is what changed.
      if (member.userId) told.add(member.userId);
    }
    return told;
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
    campaignId,
    tell: (turn) => sendAsRead([tableOf(campaignId)], async () => {
      const map = await prisma.map.findUnique({ where: { id: mapId, campaignId }, select: TOKEN_SIGHT_SELECT });
      if (!map?.fogEnabled || !fogFits(map)) return null;
      const seesSpirits = planesOn(map.tokens, map.campaign);
      const sent = oncePerMemberInSteps((role, userId) => tokensAndLightsSentTo(map, role, seesSpirits(userId), userId));
      await workOutAhead(turn, [asker], campaignId, mapId, map.campaign.currentMapId, sent.ahead);
      return { map, sent };
    }, (read) => turn.send(() => {
      const told = new Set(asker.userId ? [asker.userId] : []);
      if (!read || asker.campaignId !== campaignId || !canReadMap(asker.role, mapId, read.map.campaign.currentMapId)) return new Set();
      const { map, sent } = read;
      sendFogTo(asker, mapId, loadFogState(map, map.fogData));
      if (asker.role === 'GM') return told;
      for (const token of sent(asker).tokens) asker.emit('token:appeared', { token, mapId });
      if (asker.userId) noteTokensGiven(asker.userId);
      return told;
    })),
    missed: () => keepNews(io, campaignId, mapId, FOG_AND_MAP),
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

/** What a change of the fog makes of one token for a member: it is theirs as it stands, or it is covered and was in their sight. */
type Crossed = { appears: Token } | { covered: string };

/** What a change of a map's fog makes of what a player or a spectator is sent, as the map stands: each token it comes off or goes over, and the lights they now have where it may change those. */
function* crossingsFor(
  map: MapSeen, role = 'PLAYER', spiritVisible: boolean, userId: string | undefined, { uncovered, covered, before }: FogCrossings
): InSteps<{ tokens: Crossed[]; lights: LightSource[] | null }> {
  const viewer = viewerIdFor(role, userId);
  const { tokens, sees, lights } = yield* tokensAndLightsSentTo(map, role, spiritVisible, userId);
  const sent = new Map(tokens.map((t) => [t.id, t]));
  // Only tokens the role filter keeps for them: no word names a hidden one,
  // or one on the other plane. Their own they had all along. One covered out
  // of their sight on a lit map they never had.
  const crossed: Crossed[] = [];
  for (const held of filterTokensByRole(map.tokens, role, spiritVisible, userId)) {
    const { id } = held;
    if ((!uncovered.has(id) && !covered.has(id)) || (viewer !== undefined && held.controlledBy === viewer)) continue;
    const token = sent.get(id);
    if (token) {
      crossed.push({ appears: token });
      continue;
    }
    if (!covered.has(id)) continue;
    yield* sees.ahead();
    if (sees(held)) crossed.push({ covered: id });
    yield;
  }
  return { tokens: crossed, lights: before && map.lightingEnabled ? yield* lights() : null };
}

/** Tell one player or spectator of the tokens the fog came off or went over. */
function tellCrossings(member: AuthenticatedSocket, map: MapSeen, crossed: readonly Crossed[]): void {
  // The map on its way for one of these takes it from those who had it, and
  // says nothing to those who never did. So does one on its way for a change
  // of a lit map's walls or lights, whichever token it is.
  const due = tokensToTell.get(map.id) ?? [];
  const leftToMap = map.lightingEnabled && sightIsToTell(map.id, member.id) ? () => true : (id: string) => due.some((changed) => changed.id === id);
  for (const one of crossed) {
    if ('appears' in one) member.emit('token:appeared', { token: one.appears, mapId: map.id });
    else if (!leftToMap(one.covered)) member.emit('token:disappeared', { tokenId: one.covered, mapId: map.id });
  }
}
