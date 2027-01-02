// ============================================
// Light source handlers: light:add / light:remove / light:update /
// lights:replace / lights:request
// ============================================

import { Server } from 'socket.io';
import { AuthenticatedSocket } from '../auth';
import { prisma } from '../../config/database';
import { LightSourceSchema, LightSourcesArraySchema, DUPLICATE_LIGHT_ID_MESSAGE, MAX_LIGHT_SOURCES, TOO_MANY_LIGHTS_MESSAGE } from '../../validators/walls';
import logger from '../../utils/logger';
import { mapEditLimiter, MAP_EDITS_PER_SECOND, TOO_MANY_MAP_EDITS_MESSAGE, limiterKey, stateRequestAllowed, toldNotMade } from '../shared';
import { answerLightsAsked, tellingLights } from '../lightNews';
import { emitNewestState } from '../outgoingQueue';
import { readJsonArray, readLights, replaceStored, toJson, withoutStored } from '../../utils/prisma-json';
import { canReadMap } from '../../services/permissions';
import { lightOutsideMap, LIGHT_OUTSIDE_MAP_MESSAGE } from '../../validators/maps';
import { roleIn, sentOn, withMapLockedFor } from '../mapAccess';
import { echoedOpId } from '../opId';
import { ackFrom, refuseRequest } from '../ack';
import { firstIssueMessage } from '../../validators/issueMessages';
import { failedTo } from '../../utils/failedTo';

/** What a light edit reads of the map to check it: whose it is, and its extent. */
const EXTENT = { campaignId: true, width: true, height: true, gridSize: true } as const;

/**
 * Every edit below reads the map's whole light list, changes it and writes it
 * back, under the map's lock and reading the list after taking it, so edits
 * sent together apply one after another instead of each overwriting the
 * last. Each is told in the same turn (tellingLights), and answers the list
 * it changed. A refusal is returned as its message.
 */
type Locked = { refused: string } | { list: unknown };

/** What anyone but the GM is answered. */
const GM_ONLY = {
  add: 'Only GMs can add light sources',
  remove: 'Only GMs can remove light sources',
  update: 'Only GMs can update light sources',
  replace: 'Only GMs can replace light sources',
} as const;

export function registerLightHandlers(io: Server, socket: AuthenticatedSocket): void {
  /** The maps whose lights this connection has asked for and is yet to be sent. */
  const asked = new Set<string>();

  /**
   * light:add — GM places a single light source. This and the edits below,
   * sent with an acknowledgement, are answered once, `{ ok: true }` or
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
      const opId = echoedOpId(data);
      const added = parsed.data;
      const outcome = await withMapLockedFor(mapId, sentOn(socket, { campaignId, role: socket.role }), async (tx): Promise<Locked> => {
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
        telling: (edit) => 'refused' in edit ? null : tellingLights(io, campaignId, mapId, edit.list, {
          event: 'light:added', data: { mapId, light: added },
        }, opId),
      });
      if ('refused' in outcome) {
        refuse(outcome.refused);
        return;
      }
    } catch (error) {
      if (toldNotMade(socket, ack, 'light:add', error)) return;
      logger.error('light:add failed', { err: error });
      refuse(failedTo('add light source'));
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
      const opId = echoedOpId(data);
      const outcome = await withMapLockedFor(mapId, sentOn(socket, { campaignId, role: socket.role }), async (tx): Promise<Locked> => {
        const map = await tx.map.findUnique({ where: { id: mapId }, select: { campaignId: true, lights: true } });
        if (!map || map.campaignId !== campaignId) return { refused: 'Map not found' };

        await tx.map.update({ where: { id: mapId }, data: { lights: toJson(withoutStored(map.lights, lightId)) } });
        return { list: map.lights };
      }, {
        gmOnly: GM_ONLY.remove,
        saved: (edit) => { if (!('refused' in edit)) ack?.({ ok: true }); },
        telling: (edit) => 'refused' in edit ? null : tellingLights(io, campaignId, mapId, edit.list, {
          event: 'light:removed', data: { mapId, lightId },
        }, opId),
      });
      if ('refused' in outcome) {
        refuse(outcome.refused);
      }
    } catch (error) {
      if (toldNotMade(socket, ack, 'light:remove', error)) return;
      logger.error('light:remove failed', { err: error });
      refuse(failedTo('remove light source'));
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
      const opId = echoedOpId(data);
      const updated = parsed.data;
      const outcome = await withMapLockedFor(mapId, sentOn(socket, { campaignId, role: socket.role }), async (tx): Promise<Locked> => {
        const map = await tx.map.findUnique({ where: { id: mapId }, select: { ...EXTENT, lights: true } });
        if (!map || map.campaignId !== campaignId) return { refused: 'Map not found' };

        const existing = readLights(map.lights);
        const idx = existing.findIndex((l) => l.id === updated.id);
        if (idx === -1) return { refused: 'Light source not found' };
        // Within the map's bounds; one stored outside them before they existed
        // may stay where it is.
        if (lightOutsideMap([updated], map, [existing[idx]])) return { refused: LIGHT_OUTSIDE_MAP_MESSAGE };

        await tx.map.update({ where: { id: mapId }, data: { lights: toJson(replaceStored(map.lights, updated)) } });
        return { list: map.lights };
      }, {
        gmOnly: GM_ONLY.update,
        saved: (edit) => { if (!('refused' in edit)) ack?.({ ok: true }); },
        telling: (edit) => 'refused' in edit ? null : tellingLights(io, campaignId, mapId, edit.list, {
          event: 'light:updated', data: { mapId, light: updated },
        }, opId),
      });
      if ('refused' in outcome) {
        refuse(outcome.refused);
      }
    } catch (error) {
      if (toldNotMade(socket, ack, 'light:update', error)) return;
      logger.error('light:update failed', { err: error });
      refuse(failedTo('update light source'));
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
      const opId = echoedOpId(data);
      const next = parsed.data;
      const outcome = await withMapLockedFor(mapId, sentOn(socket, { campaignId, role: socket.role }), async (tx): Promise<Locked> => {
        const map = await tx.map.findUnique({ where: { id: mapId }, select: { ...EXTENT, lights: true } });
        if (!map || map.campaignId !== campaignId) return { refused: 'Map not found' };
        if (lightOutsideMap(next, map, map.lights)) return { refused: LIGHT_OUTSIDE_MAP_MESSAGE };

        await tx.map.update({ where: { id: mapId }, data: { lights: toJson(next) } });
        return { list: map.lights };
      }, {
        gmOnly: GM_ONLY.replace,
        saved: (edit) => { if (!('refused' in edit)) ack?.({ ok: true }); },
        telling: (edit) => 'refused' in edit ? null : tellingLights(io, campaignId, mapId, edit.list, {
          event: 'lights:replaced', data: { mapId, lights: next },
        }, opId),
      });
      if ('refused' in outcome) {
        refuse(outcome.refused);
      }
    } catch (error) {
      if (toldNotMade(socket, ack, 'lights:replace', error)) return;
      logger.error('lights:replace failed', { err: error });
      refuse(failedTo('replace light sources'));
    }
  });

  /**
   * lights:request — Any campaign member requests current light sources on (re)join.
   * One answer does for however many a connection sends before it is worked
   * out: it has the lights as they are then.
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

      if (role === 'GM') {
        emitNewestState(socket, 'lights:replaced', { mapId, lights: readLights(map.lights) }, mapId);
        return;
      }
      if (asked.has(mapId)) return;
      asked.add(mapId);
      try {
        await answerLightsAsked(io, campaignId, mapId, socket);
      } finally {
        asked.delete(mapId);
      }
    } catch (error) {
      logger.error('lights:request failed', { err: error });
    }
  });
}
