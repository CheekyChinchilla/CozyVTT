// ============================================
// Light source handlers: light:add / light:remove / light:update /
// lights:replace / lights:request
// ============================================

import { Server } from 'socket.io';
import { AuthenticatedSocket } from '../auth';
import { prisma } from '../../config/database';
import { LightSourceSchema, LightSourcesArraySchema, DUPLICATE_LIGHT_ID_MESSAGE, MAX_LIGHT_SOURCES, TOO_MANY_LIGHTS_MESSAGE } from '../../validators/walls';
import type { LightSource } from '../../types/walls';
import logger from '../../utils/logger';
import {
  lightChangeReachesPlayers, lightChangeSentTo, lightListChangeReachesPlayers, lightReachesPlayers, lightRemovalSentTo,
  lightsReplacedSentTo, lightsSentTo,
} from '../../utils/spirit-layer';
import { mapEditLimiter, MAP_EDITS_PER_SECOND, TOO_MANY_MAP_EDITS_MESSAGE, limiterKey, stateRequestAllowed, tellingChange, toldNotMade } from '../shared';
import { resendSightAfterChange } from '../sightResend';
import { emitNewestState } from '../outgoingQueue';
import { readJsonArray, readLights, replaceStored, toJson, withoutStored } from '../../utils/prisma-json';
import { canReadMap } from '../../services/permissions';
import { lightOutsideMap, LIGHT_OUTSIDE_MAP_MESSAGE } from '../../validators/maps';
import { roleIn, withMapLockedFor } from '../mapAccess';
import { echoedOpId } from '../opId';
import { ackFrom, refuseRequest } from '../ack';
import { firstIssueMessage } from '../../validators/issueMessages';

/** What a light edit reads of the map to check it: whose it is, and its extent. */
const EXTENT = { campaignId: true, width: true, height: true, gridSize: true } as const;

/**
 * Every edit below reads the map's whole light list, changes it and writes it
 * back, under the map's lock and reading the list after taking it, so edits
 * sent together apply one after another instead of each overwriting the
 * last. Each is told in the same turn, and answers the list it changed, as a
 * wall edit does (walls.ts). A refusal is returned as its message.
 */
type Locked<T = object> = { refused: string } | ({ list: unknown } & T);

/** What anyone but the GM is answered. */
const GM_ONLY = {
  add: 'Only GMs can add light sources',
  remove: 'Only GMs can remove light sources',
  update: 'Only GMs can update light sources',
  replace: 'Only GMs can replace light sources',
} as const;

export function registerLightHandlers(io: Server, socket: AuthenticatedSocket): void {
  /**
   * light:add — GM places a single light source. Sent with an
   * acknowledgement, it is answered once, `{ ok: true }` or
   * `{ ok: false, error }`, as wall:add is.
   */
  socket.on('light:add', async (data: { mapId: string; light: unknown; opId?: unknown }, ackArg?: unknown) => {
    const ack = ackFrom(ackArg);
    const refuse = (message: string) => refuseRequest(socket, ack, message);
    try {
      if (!socket.campaignId) return;
      if (!mapEditLimiter.check(limiterKey(socket), MAP_EDITS_PER_SECOND, 1000)) {
        ack?.({ ok: false, error: TOO_MANY_MAP_EDITS_MESSAGE });
        return;
      }
      if (socket.role !== 'GM') {
        refuse(GM_ONLY.add);
        return;
      }

      const { mapId } = data;
      if (typeof mapId !== 'string' || !mapId) { refuse('mapId required'); return; }

      const parsed = LightSourceSchema.safeParse(data.light);
      if (!parsed.success) {
        refuse(firstIssueMessage(parsed.error, 'Invalid light source', 'light'));
        return;
      }

      const campaignId = socket.campaignId;
      const echoed = echoedOpId(data);
      const added = parsed.data;
      const outcome = await withMapLockedFor(mapId, { campaignId, userId: socket.userId, role: socket.role }, async (tx): Promise<Locked> => {
        const map = await tx.map.findUnique({ where: { id: mapId }, select: { ...EXTENT, lights: true } });
        if (!map || map.campaignId !== campaignId) return { refused: 'Map not found' };
        if (lightOutsideMap([added], map)) return { refused: LIGHT_OUTSIDE_MAP_MESSAGE };

        const existing = readLights(map.lights);
        if (existing.length >= MAX_LIGHT_SOURCES) return { refused: TOO_MANY_LIGHTS_MESSAGE };
        if (existing.some((l) => l.id === added.id)) return { refused: DUPLICATE_LIGHT_ID_MESSAGE };

        await tx.map.update({ where: { id: mapId }, data: { lights: toJson([...readJsonArray(map.lights), added]) } });
        return { list: map.lights };
      }, {
        gmOnly: GM_ONLY.add,
        // Stored: answered now, whatever becomes of telling the table.
        saved: (edit) => { if (!('refused' in edit)) ack?.({ ok: true }); },
        // A light that is off goes to the GM alone, and players are not sent
        // the map again for it.
        telling: (edit) => 'refused' in edit ? null : tellingChange(io, campaignId, mapId, 'light:added', (role) => (
          role === 'GM' || lightReachesPlayers(added) ? { event: 'light:added', data: { mapId, light: added, ...echoed } } : null
        ), { lights: { before: edit.list } }),
      });
      if ('refused' in outcome) {
        refuse(outcome.refused);
        return;
      }
      if (lightReachesPlayers(added)) resendSightAfterChange(io, campaignId, mapId);
    } catch (error) {
      if (toldNotMade(socket, ack, 'light:add', error)) return;
      logger.error('light:add failed', { err: error });
      refuse('Failed to add light source');
    }
  });

  /**
   * light:remove — GM removes a light source by id. This and the two below
   * are answered through an acknowledgement as light:add is, so the page can
   * put back what it changed.
   */
  socket.on('light:remove', async (data: { mapId: string; lightId: string; opId?: unknown }, ackArg?: unknown) => {
    const ack = ackFrom(ackArg);
    const refuse = (message: string) => refuseRequest(socket, ack, message);
    try {
      if (!socket.campaignId) return;
      if (!mapEditLimiter.check(limiterKey(socket), MAP_EDITS_PER_SECOND, 1000)) {
        ack?.({ ok: false, error: TOO_MANY_MAP_EDITS_MESSAGE });
        return;
      }
      if (socket.role !== 'GM') {
        refuse(GM_ONLY.remove);
        return;
      }

      const { mapId, lightId } = data;
      if (typeof mapId !== 'string' || !mapId || typeof lightId !== 'string' || !lightId) { refuse('mapId and lightId required'); return; }

      const campaignId = socket.campaignId;
      const echoed = echoedOpId(data);
      const outcome = await withMapLockedFor(mapId, { campaignId, userId: socket.userId, role: socket.role }, async (tx): Promise<Locked<{ removed: LightSource | undefined }>> => {
        const map = await tx.map.findUnique({ where: { id: mapId }, select: { campaignId: true, lights: true } });
        if (!map || map.campaignId !== campaignId) return { refused: 'Map not found' };

        const existing = readLights(map.lights);
        await tx.map.update({ where: { id: mapId }, data: { lights: toJson(withoutStored(map.lights, lightId)) } });
        return { list: map.lights, removed: existing.find((l) => l.id === lightId) };
      }, {
        gmOnly: GM_ONLY.remove,
        saved: (edit) => { if (!('refused' in edit)) ack?.({ ok: true }); },
        // A light that was off was the GM's alone, so its going is too.
        telling: (edit) => 'refused' in edit ? null : tellingChange(io, campaignId, mapId, 'light:removed', (role) =>
          lightRemovalSentTo(role, mapId, lightId, edit.removed, echoed), { lights: { before: edit.list } }),
      });
      if ('refused' in outcome) {
        refuse(outcome.refused);
        return;
      }
      if (lightReachesPlayers(outcome.removed)) resendSightAfterChange(io, campaignId, mapId);
    } catch (error) {
      if (toldNotMade(socket, ack, 'light:remove', error)) return;
      logger.error('light:remove failed', { err: error });
      refuse('Failed to remove light source');
    }
  });

  /**
   * light:update — GM updates a light source (position, radius, color, enabled, etc.).
   */
  socket.on('light:update', async (data: { mapId: string; light: unknown; opId?: unknown }, ackArg?: unknown) => {
    const ack = ackFrom(ackArg);
    const refuse = (message: string) => refuseRequest(socket, ack, message);
    try {
      if (!socket.campaignId) return;
      if (!mapEditLimiter.check(limiterKey(socket), MAP_EDITS_PER_SECOND, 1000)) {
        ack?.({ ok: false, error: TOO_MANY_MAP_EDITS_MESSAGE });
        return;
      }
      if (socket.role !== 'GM') {
        refuse(GM_ONLY.update);
        return;
      }

      const { mapId } = data;
      if (typeof mapId !== 'string' || !mapId) { refuse('mapId required'); return; }

      const parsed = LightSourceSchema.safeParse(data.light);
      if (!parsed.success) {
        refuse(firstIssueMessage(parsed.error, 'Invalid light source', 'light'));
        return;
      }

      const campaignId = socket.campaignId;
      const echoed = echoedOpId(data);
      const updated = parsed.data;
      const outcome = await withMapLockedFor(mapId, { campaignId, userId: socket.userId, role: socket.role }, async (tx): Promise<Locked<{ before: LightSource }>> => {
        const map = await tx.map.findUnique({ where: { id: mapId }, select: { ...EXTENT, lights: true } });
        if (!map || map.campaignId !== campaignId) return { refused: 'Map not found' };

        const existing = readLights(map.lights);
        const idx = existing.findIndex((l) => l.id === updated.id);
        if (idx === -1) return { refused: 'Light source not found' };
        // Within the map's bounds; one stored outside them before they existed
        // may stay where it is.
        if (lightOutsideMap([updated], map, [existing[idx]])) return { refused: LIGHT_OUTSIDE_MAP_MESSAGE };

        await tx.map.update({ where: { id: mapId }, data: { lights: toJson(replaceStored(map.lights, updated)) } });
        return { list: map.lights, before: existing[idx] };
      }, {
        gmOnly: GM_ONLY.update,
        saved: (edit) => { if (!('refused' in edit)) ack?.({ ok: true }); },
        // Anyone but the GM has only the lights that are on: one turned on
        // appears for them, one turned off goes, and one that stays off is
        // neither sent nor followed by the map.
        telling: (edit) => 'refused' in edit ? null : tellingChange(io, campaignId, mapId, 'light:updated', (role) =>
          lightChangeSentTo(role, mapId, edit.before, updated, echoed), { lights: { before: edit.list } }),
      });
      if ('refused' in outcome) {
        refuse(outcome.refused);
        return;
      }
      if (lightChangeReachesPlayers(outcome.before, updated)) resendSightAfterChange(io, campaignId, mapId);
    } catch (error) {
      if (toldNotMade(socket, ack, 'light:update', error)) return;
      logger.error('light:update failed', { err: error });
      refuse('Failed to update light source');
    }
  });

  /**
   * lights:replace — GM bulk-replaces all light sources.
   */
  socket.on('lights:replace', async (data: { mapId: string; lights: unknown; opId?: unknown }, ackArg?: unknown) => {
    const ack = ackFrom(ackArg);
    const refuse = (message: string) => refuseRequest(socket, ack, message);
    try {
      if (!socket.campaignId) return;
      if (!mapEditLimiter.check(limiterKey(socket), MAP_EDITS_PER_SECOND, 1000)) {
        ack?.({ ok: false, error: TOO_MANY_MAP_EDITS_MESSAGE });
        return;
      }
      if (socket.role !== 'GM') {
        refuse(GM_ONLY.replace);
        return;
      }

      const { mapId } = data;
      if (typeof mapId !== 'string' || !mapId) { refuse('mapId required'); return; }

      const parsed = LightSourcesArraySchema.safeParse(data.lights);
      if (!parsed.success) {
        refuse(firstIssueMessage(parsed.error, 'Invalid lights array', 'lights'));
        return;
      }

      const campaignId = socket.campaignId;
      const echoed = echoedOpId(data);
      const next = parsed.data;
      // Answers the list it replaced, so each member is told only of a change to their copy.
      const outcome = await withMapLockedFor(mapId, { campaignId, userId: socket.userId, role: socket.role }, async (tx): Promise<Locked> => {
        const map = await tx.map.findUnique({ where: { id: mapId }, select: { ...EXTENT, lights: true } });
        if (!map || map.campaignId !== campaignId) return { refused: 'Map not found' };
        if (lightOutsideMap(next, map, map.lights)) return { refused: LIGHT_OUTSIDE_MAP_MESSAGE };

        await tx.map.update({ where: { id: mapId }, data: { lights: toJson(next) } });
        return { list: map.lights };
      }, {
        gmOnly: GM_ONLY.replace,
        saved: (edit) => { if (!('refused' in edit)) ack?.({ ok: true }); },
        // A player whose lights that are on are as they were, as after Clear
        // All on lights that are off, is told nothing, and is not sent the map again.
        telling: (edit) => 'refused' in edit ? null : tellingChange(io, campaignId, mapId, 'lights:replaced', (role) =>
          lightsReplacedSentTo(role, mapId, edit.list, next, echoed), { lights: { before: edit.list } }),
      });
      if ('refused' in outcome) {
        refuse(outcome.refused);
        return;
      }
      if (lightListChangeReachesPlayers(outcome.list, next)) resendSightAfterChange(io, campaignId, mapId);
    } catch (error) {
      if (toldNotMade(socket, ack, 'lights:replace', error)) return;
      logger.error('lights:replace failed', { err: error });
      refuse('Failed to replace light sources');
    }
  });

  /**
   * lights:request — Any campaign member requests current light sources on (re)join.
   */
  socket.on('lights:request', async (data: { mapId: string }) => {
    try {
      if (!socket.campaignId) return;
      if (!stateRequestAllowed(socket, 'lights:request')) return;
      const { mapId } = data;
      if (!mapId) return;

      const { campaignId } = socket;
      const map = await prisma.map.findUnique({
        where: { id: mapId, campaignId },
        select: { campaignId: true, lights: true, campaign: { select: { currentMapId: true } } },
      });
      const role = roleIn(socket, campaignId);
      if (!map || map.campaignId !== campaignId || role === undefined) return;
      // A prepared map is the GM's alone; a player is answered only about
      // the map the campaign is showing.
      if (!canReadMap(role, mapId, map.campaign.currentMapId)) return;

      // A light that is off goes to the GM alone.
      emitNewestState(socket, 'lights:replaced', { mapId, lights: lightsSentTo(role, map.lights) }, mapId);
    } catch (error) {
      logger.error('lights:request failed', { err: error });
    }
  });
}
