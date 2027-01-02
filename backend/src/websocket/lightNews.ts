// ============================================
// A map's lights, told to those who may read it
//
// The GM is told of every change as it was made. A player is told what
// became of the lights they are sent (lightsSentTo): one may come, change or
// go for them, or, where the GM changed a light they are not sent, nothing.
// Neither are they sent the map again then: it arriving would tell them that
// something had changed.
// ============================================

import type { Server } from 'socket.io';
import { prisma } from '../config/database';
import { canReadMap } from '../services/permissions';
import type { LightSource } from '../types/walls';
import { inBackground } from '../utils/backgroundWork';
import { tellInMapTurn, type MapTelling } from '../utils/mapTokens';
import { lightsSentTo, planesOn, TOKEN_SIGHT_SELECT } from '../utils/spirit-layer';
import logger from '../utils/logger';
import { answerAsRead } from './answerAsRead';
import type { AuthenticatedSocket } from './auth';
import { answerLights, lightsHeldBy, lightsOf, lightsToldTo, sameLights, tellLights } from './lightsHeld';
import { oneForMember, roleIn } from './mapAccess';
import { emitNewestState } from './outgoingQueue';
import { sendAsRead, tableOf, tellAsRead } from './readAgain';
import { keepNews, pagesOf, tellingOr, type MapNews } from './shared';
import { noteSightChange, sightChangesOf } from './sightChanges';
import { resendSightAfterChange } from './sightResend';
import { asPage, bestEffort, campaignSockets, stillInCampaign, workOutAhead } from './utils';

/**
 * How those who may read a map are told that the GM changed its lights, which
 * were `before`: the GM by `toGm`, the change's own event, and everyone else
 * by what it made of their lights, each with `extra` (an operation id) on it.
 * On a lit map those it changed anything for are sent the map again, with the
 * tokens they now see (resendSightAfterChange). Asked for as soon as the
 * lights are saved, and told in the map's turn.
 */
export function tellingLights(io: Server, campaignId: string, mapId: string, before: unknown, toGm: { event: string; data: Record<string, unknown> }, extra: Record<string, unknown> = {}): MapTelling {
  noteSightChange(mapId);
  const orElse: MapNews = { lights: { before } };
  return tellingOr(io, campaignId, mapId, orElse, (turn) => tellAsRead(pagesOf(io, campaignId, mapId, orElse), async (members) => {
    const map = await prisma.map.findUnique({ where: { id: mapId, campaignId }, select: TOKEN_SIGHT_SELECT });
    if (!map) return null;
    const seesSpirits = planesOn(map.tokens, map.campaign);
    const [has, had] = [lightsOf(map, seesSpirits), lightsOf(map, seesSpirits, before)];
    await workOutAhead(turn, members, campaignId, mapId, map.campaign.currentMapId, function* (page) {
      yield* has.ahead(page);
      if (!lightsToldTo(page, mapId)) yield* had.ahead(page);
    });
    return { members, map, has, had };
  }, (read) => turn.send(() => {
    /** Whom it was told, by their user ids, and the connections of those it changed anything for. */
    const [told, changedFor] = [new Set<string>(), new Set<string>()];
    if (!read) return told;
    const { members, map, has, had } = read;
    for (const page of stillInCampaign(members, campaignId).map(asPage)) {
      if (!canReadMap(page.role, mapId, map.campaign.currentMapId)) continue;
      if (page.role === 'GM') {
        const data = { ...toGm.data, ...extra };
        if (toGm.event === 'lights:replaced') emitNewestState(page, 'lights:replaced', data, mapId);
        else page.emit(toGm.event, data);
      } else {
        const were = lightsToldTo(page, mapId) ?? had(page);
        const isTold = tellLights(page, mapId, has(page), { had: () => were, extra });
        if (isTold || !sameLights(were, has(page))) changedFor.add(page.id);
        if (!isTold) continue;
      }
      if (page.userId) told.add(page.userId);
    }
    resendSightAfterChange(io, campaignId, mapId, changedFor);
    return told;
  })));
}

/**
 * Answer a page that asks for a map's lights, for anyone but the GM, with all
 * it is sent of them, whatever it was sent before, since a page asks when it
 * has just loaded or lost its connection. It is answered as a request for the
 * map is (answerAsRead), outside the map's turn unless they were told of
 * changes meanwhile: how long it waited there would tell a player that the GM
 * was changing something. Where it cannot be, or the member has too many
 * waiting (oneForMember), it is sent the list with the map's next news.
 */
export async function answerLightsAsked(io: Server, campaignId: string, mapId: string, asker: AuthenticatedSocket): Promise<void> {
  const { userId } = asker;
  if (userId === undefined) return;
  const isGone = () => asker.connected === false || roleIn(asker, campaignId) === undefined;
  const isAnswered = await oneForMember(userId, () => answerAsRead({ userId, campaignId, mapId, isGone }, async () => {
    const map = await prisma.map.findUnique({ where: { id: mapId, campaignId }, select: TOKEN_SIGHT_SELECT });
    const role = roleIn(asker, campaignId);
    return map && role !== undefined && canReadMap(role, mapId, map.campaign.currentMapId) ? { map, role } : null;
  }, ({ map, role }) => lightsSentTo(map, role, planesOn(map.tokens, map.campaign)(userId), userId), (lights) => answerLights(asker, mapId, lights))
    .catch((err: unknown) => {
      logger.warn('A page that asked for the lights of a map could not be answered; it is sent them later', { err, mapId });
      return false;
    }), isGone);
  if (isAnswered !== true && !isGone()) keepNews(io, campaignId, mapId, { lightsAsked: [userId] });
}

/** The lights a member's request over REST was answered with, null for several that were answered with different ones, and the map's count of changes (sightChangesOf) from before it was read. */
export interface LightsAnswered { lights: readonly LightSource[] | null; readAt: number }

/** What each member's requests for a map were answered with since their pages were last told of it, by both: null where that is nothing, while they are being told. */
const answeredSince = new Map<string, LightsAnswered | null>();

/**
 * A member's request over REST was just answered with `answered`: their pages
 * are told what is theirs by now (tellLightsSince), in the background, since it
 * waits for the map's turn and their next request would wait with it. It is
 * done once at a time for a member and a map, and once more for all that was
 * answered meanwhile, so that however often they ask, one waits.
 */
export function noteLightsAnswered(io: Server, campaignId: string, mapId: string, userId: string, answered: LightsAnswered): void {
  const theirs = `${userId} ${mapId}`;
  const waiting = answeredSince.get(theirs);
  answeredSince.set(theirs, waiting ? {
    lights: waiting.lights && answered.lights && sameLights(waiting.lights, answered.lights) ? answered.lights : null,
    readAt: Math.min(waiting.readAt, answered.readAt),
  } : answered);
  if (waiting !== undefined) return;
  inBackground('Telling a page of lights that changed since its request', async () => {
    for (let next = answeredSince.get(theirs); next; next = answeredSince.get(theirs)) {
      const since = next;
      answeredSince.set(theirs, null);
      await bestEffort('Telling a page of lights that changed since its request', () => tellLightsSince(io, campaignId, mapId, userId, since));
    }
    answeredSince.delete(theirs);
  });
}

/**
 * Tell a member's pages the lights they have now, where a request of theirs
 * was just answered with others, as a door opened and closed again leaves it:
 * a page is told only of what became of the lights it was last sent itself,
 * which may be nothing, and whoever goes by the answer would keep one that is
 * no longer theirs. Asked where the map has changed since it was read, or where
 * the answer is not what a page was last sent, and told in the map's turn.
 * Nobody knows which of several different answers a page goes by, so all of
 * them are told then.
 */
export async function tellLightsSince(io: Server, campaignId: string, mapId: string, userId: string, { lights, readAt }: LightsAnswered): Promise<void> {
  const theirs = async () => stillInCampaign(await campaignSockets(io, campaignId), campaignId).map(asPage).filter((page) => page.userId === userId && page.role !== 'GM');
  const pages = await theirs();
  const isAsAnswered = (page: AuthenticatedSocket) => lights !== null && sameLights(lightsHeldBy(page, mapId) ?? lights, lights);
  if (pages.length === 0 || (sightChangesOf(mapId) === readAt && pages.every(isAsAnswered))) return;
  await tellInMapTurn(mapId, {
    campaignId,
    tell: (turn) => sendAsRead([tableOf(campaignId)], async () => {
      const members = await theirs();
      const map = await prisma.map.findUnique({ where: { id: mapId, campaignId }, select: TOKEN_SIGHT_SELECT });
      if (!map) return null;
      const has = lightsOf(map, planesOn(map.tokens, map.campaign));
      await workOutAhead(turn, members, campaignId, mapId, map.campaign.currentMapId, has.ahead);
      return { members, map, has };
    }, (read) => turn.send(() => {
      const told = new Set<string>();
      if (!read) return told;
      for (const page of stillInCampaign(read.members, campaignId)) {
        if (page.role === 'GM' || !canReadMap(page.role, mapId, read.map.campaign.currentMapId)) continue;
        const now = read.has(page);
        if (lights !== null && sameLights(lights, now) && isAsAnswered(page)) continue;
        answerLights(page, mapId, now);
        told.add(userId);
      }
      return told;
    })),
    missed: () => keepNews(io, campaignId, mapId, { lightsAsked: [userId] }),
  });
}
