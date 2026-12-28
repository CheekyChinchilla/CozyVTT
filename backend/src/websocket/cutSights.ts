// ============================================
// Telling the GM whose sight was given up on
//
// Casting the rays of a token or a light past thousands of walls close
// together may cost more than the server spends on one, and all of one
// player's tokens more than it spends on a player (SIGHT_LIMITS). The token
// then sees nothing and the light lights nothing, and only the GM can put it
// right: so the GM's pages are told which they are, and the log says so. Nobody else is: a player would learn of a light or walls out of sight.
//
// The GM is told of all of them as the map stands, and again only where that
// has changed, however often the players' tokens move. It is looked up
// apart from what set it off, so nobody waits for it.
// ============================================

import type { Server } from 'socket.io';
import { prisma } from '../config/database';
import logger from '../utils/logger';
import { cutShortOn, onSightWorkedOut, TOKEN_SIGHT_SELECT } from '../utils/spirit-layer';
import type { AuthenticatedSocket } from './auth';
import { asPage, campaignSockets, stillInCampaign } from './utils';

/** How soon a map is looked at after players' sight of it was worked out, which is done for many of them at once, and how long after the last time at the least. */
export const CUT_SIGHT_WAITS = { firstMs: 1000, againMs: 10_000 };

/** A map with sight given up on, as it was when it was last looked at. */
interface Followed { campaignId: string | null; tokens: ReadonlySet<string>; lights: ReadonlySet<string>; lookedAt: number; waiting: ReturnType<typeof setTimeout> | null }
const followed = new Map<string, Followed>();
/** At most so many maps are followed; past that the one followed longest is let go, and is followed again when a player next looks at it. */
const MAPS_FOLLOWED = 500;

/** What each GM's connection was last told, as text, and of which map: its page keeps that alone, so it is told of a map again once it has been told of another. */
const toldTo = new WeakMap<AuthenticatedSocket, { mapId: string; cut: string }>();
const NOTHING_CUT = JSON.stringify({ tokens: [], lights: [] });

/** The maps followed, for the tests. */
export const mapsWithCutSights = (): string[] => [...followed.keys()];

function follow(mapId: string): Followed {
  const known = followed.get(mapId);
  if (known) return known;
  const now: Followed = { campaignId: null, tokens: new Set(), lights: new Set(), lookedAt: -Infinity, waiting: null };
  followed.set(mapId, now);
  if (followed.size > MAPS_FOLLOWED) {
    const [oldest] = followed.keys();
    letGo(oldest);
  }
  return now;
}

function letGo(mapId: string): void {
  const waiting = followed.get(mapId)?.waiting;
  if (waiting) clearTimeout(waiting);
  followed.delete(mapId);
}

function lookSoon(io: Server, mapId: string): void {
  const map = follow(mapId);
  if (map.waiting) return;
  map.waiting = setTimeout(() => {
    map.waiting = null;
    map.lookedAt = performance.now();
    look(io, mapId, map).catch((err: unknown) => {
      logger.warn('Whose sight was given up on could not be looked up; it is again when a player next looks at the map', { err, mapId });
    });
  }, Math.max(CUT_SIGHT_WAITS.firstMs, map.lookedAt + CUT_SIGHT_WAITS.againMs - performance.now()));
  // The server does not stay up for it.
  map.waiting.unref();
}

async function look(io: Server, mapId: string, map: Followed): Promise<void> {
  const row = await prisma.map.findUnique({ where: { id: mapId }, select: { ...TOKEN_SIGHT_SELECT, campaignId: true } });
  if (!row) return letGo(mapId);
  const { campaignId } = row;
  // Players look at the table's map alone.
  const cut = row.campaign.currentMapId === mapId ? cutShortOn(row) : { tokens: [], lights: [] };
  const told = {
    tokens: cut.tokens.map(({ id, name }) => ({ id, name })),
    lights: cut.lights.map(({ id, x, y }) => ({ id, x, y })),
  };
  const [tokenIds, lightIds] = [told.tokens.map(({ id }) => id), told.lights.map(({ id }) => id)];
  if (tokenIds.some((id) => !map.tokens.has(id)) || lightIds.some((id) => !map.lights.has(id))) {
    logger.warn('Tokens see nothing or lights light nothing: too many walls lie close together near them, or one player has too many tokens on the map', { mapId, tokenIds, lightIds });
  }
  Object.assign(map, { campaignId, tokens: new Set(tokenIds), lights: new Set(lightIds) });
  if (tokenIds.length + lightIds.length === 0 && !map.waiting) letGo(mapId);

  const now = JSON.stringify(told);
  for (const page of stillInCampaign(await campaignSockets(io, campaignId), campaignId).map(asPage)) {
    if (page.role !== 'GM') continue;
    const last = toldTo.get(page);
    if ((last?.mapId === mapId ? last.cut : NOTHING_CUT) === now) continue;
    toldTo.set(page, { mapId, cut: now });
    page.emit('sight:limited', { mapId, ...told });
  }
}

/** Have the GM's pages told, from now on, each time what players' sight comes to changes whose was given up on. */
export function tellGmsOfCutSights(io: Server): void {
  for (const mapId of mapsWithCutSights()) letGo(mapId);
  onSightWorkedOut((mapId, isCutShort) => {
    if (isCutShort || followed.has(mapId)) lookSoon(io, mapId);
  });
}

/** A GM's page has opened the campaign, and has been told nothing yet. */
export function tellGmWhoJoined(io: Server, page: AuthenticatedSocket, campaignId: string): void {
  toldTo.delete(page);
  for (const [mapId, map] of followed) if (map.campaignId === campaignId) lookSoon(io, mapId);
}
