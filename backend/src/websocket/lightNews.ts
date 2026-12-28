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
import type { MapTelling } from '../utils/mapTokens';
import { planesOn, TOKEN_SIGHT_SELECT } from '../utils/spirit-layer';
import type { AuthenticatedSocket } from './auth';
import { forgetLights, lightsHeldBy, lightsOf, tellLights } from './lightsHeld';
import { emitNewestState } from './outgoingQueue';
import { sendAsRead, tableOf } from './readAgain';
import { keepNews, tellingOr } from './shared';
import { noteSightChange } from './sightChanges';
import { resendSightAfterChange } from './sightResend';
import { asPage, campaignSockets, stillInCampaign, workOutAhead } from './utils';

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
  return tellingOr(io, campaignId, mapId, { lights: { before } }, (turn) => sendAsRead([tableOf(campaignId)], async (first) => {
    const members = await campaignSockets(io, campaignId);
    const map = await prisma.map.findUnique({ where: { id: mapId, campaignId }, select: TOKEN_SIGHT_SELECT });
    if (!map) return null;
    const seesSpirits = planesOn(map.tokens, map.campaign);
    const [has, had] = [lightsOf(map, seesSpirits), lightsOf(map, seesSpirits, before)];
    if (first) {
      await workOutAhead(turn, members, campaignId, mapId, map.campaign.currentMapId, function* (page) {
        yield* has.ahead(page);
        if (!lightsHeldBy(page, mapId)) yield* had.ahead(page);
      });
    }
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
      } else if (tellLights(page, mapId, has(page), { had: () => had(page), extra })) {
        changedFor.add(page.id);
      } else continue;
      if (page.userId) told.add(page.userId);
    }
    resendSightAfterChange(io, campaignId, mapId, changedFor);
    return told;
  })));
}

/**
 * How a page that asks for a map's lights, for anyone but the GM, is
 * answered: with all it is sent of them, whatever it was sent before, since a
 * page asks when it has just loaded or lost its connection. Read and sent in
 * the map's turn, so it has every change told after it.
 */
export function tellingLightsAsked(io: Server, campaignId: string, mapId: string, asker: AuthenticatedSocket): MapTelling {
  return {
    tell: (turn) => sendAsRead([tableOf(campaignId)], async (first) => {
      const map = await prisma.map.findUnique({ where: { id: mapId, campaignId }, select: TOKEN_SIGHT_SELECT });
      if (!map) return null;
      const has = lightsOf(map, planesOn(map.tokens, map.campaign));
      if (first && canReadMap(asker.role, mapId, map.campaign.currentMapId)) await turn.workOut(has.ahead(asker), campaignId);
      return { currentMapId: map.campaign.currentMapId, has };
    }, (read) => turn.send(() => {
      if (!read || asker.campaignId !== campaignId || !canReadMap(asker.role, mapId, read.currentMapId)) return new Set();
      forgetLights(asker);
      tellLights(asker, mapId, read.has(asker));
      return new Set(asker.userId ? [asker.userId] : []);
    })),
    missed: () => keepNews(io, campaignId, mapId, { lightsAsked: asker.userId ? [asker.userId] : [] }),
  };
}
