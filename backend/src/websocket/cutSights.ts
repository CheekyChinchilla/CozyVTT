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

import { createHash } from 'crypto';
import type { Server } from 'socket.io';
import { prisma } from '../config/database';
import logger from '../utils/logger';
import { cutShortOn, onSightWorkedOut, TOKEN_SIGHT_SELECT } from '../utils/spirit-layer';
import type { AuthenticatedSocket } from './auth';
import { asPage, campaignSockets, stillInCampaign } from './utils';

/** How soon a map is looked at after players' sight of it was worked out, which is done for many of them at once, and how long after the last time at the least. */
export const CUT_SIGHT_WAITS = { firstMs: 1000, againMs: 10_000 };

/** A map with sight given up on, and the mark of all it was when it was last looked at (markOf). */
interface Followed { campaignId: string | null; cut: string; lookedAt: number; waiting: ReturnType<typeof setTimeout> | null }
const followed = new Map<string, Followed>();
/** At most so many maps are followed; past that the one followed longest is let go, and is followed again when a player next looks at it. */
const MAPS_FOLLOWED = 500;
/** The log names so many of the tokens, and of the lights. */
const IDS_LOGGED = 100;

/** The mark of what each GM's connection was last told (markOf), and of which map: its page keeps that alone, so it is told of a map again once it has been told of another. */
const toldTo = new WeakMap<AuthenticatedSocket, { mapId: string; cut: string }>();
/** What tells one list of tokens and lights from another, in a few bytes: a map may have any number of tokens. */
const markOf = (cut: { tokens: readonly unknown[]; lights: readonly unknown[] }): string => createHash('sha256').update(JSON.stringify(cut)).digest('base64');
const NOTHING_CUT = markOf({ tokens: [], lights: [] });

/** The maps followed, for the tests. */
export const mapsWithCutSights = (): string[] => [...followed.keys()];

function follow(mapId: string): Followed {
  const known = followed.get(mapId);
  if (known) return known;
  const now: Followed = { campaignId: null, cut: NOTHING_CUT, lookedAt: -Infinity, waiting: null };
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

/** Whose sight of a map is given up on now, as its GM is told; null where the map is gone. Of the map nothing else is kept. */
async function cutOn(mapId: string) {
  const row = await prisma.map.findUnique({ where: { id: mapId }, select: { ...TOKEN_SIGHT_SELECT, campaignId: true } });
  if (!row) return null;
  // Players look at the table's map alone.
  const cut = row.campaign.currentMapId === mapId ? cutShortOn(row) : { tokens: [], lights: [] };
  return {
    campaignId: row.campaignId,
    told: {
      tokens: cut.tokens.map(({ id, name }) => ({ id, name })),
      lights: cut.lights.map(({ id, x, y }) => ({ id, x, y })),
    },
  };
}

async function look(io: Server, mapId: string, map: Followed): Promise<void> {
  const found = await cutOn(mapId);
  if (!found) return letGo(mapId);
  const { campaignId, told } = found;
  const now = markOf(told);
  if (now !== map.cut && now !== NOTHING_CUT) {
    logger.warn('Tokens see nothing or lights light nothing: too many walls lie close together near them, or one player has too many tokens on the map', {
      mapId, tokens: told.tokens.length, lights: told.lights.length, tokenIds: told.tokens.slice(0, IDS_LOGGED).map(({ id }) => id), lightIds: told.lights.slice(0, IDS_LOGGED).map(({ id }) => id),
    });
  }
  Object.assign(map, { campaignId, cut: now });
  if (now === NOTHING_CUT && !map.waiting) letGo(mapId);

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
