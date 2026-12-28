// ============================================
// Wall handlers: wall:add / wall:remove / wall:split / wall:update /
// walls:replace / walls:request
// ============================================

import { Server } from 'socket.io';
import { AuthenticatedSocket } from '../auth';
import { prisma } from '../../config/database';
import { WallPartsSchema, WallSegmentSchema, WallSegmentsArraySchema, DUPLICATE_WALL_ID_MESSAGE, MAX_WALL_SEGMENTS, TOO_MANY_WALLS_MESSAGE } from '../../validators/walls';
import type { FogState, WallSegment } from '../../types/walls';
import { doorBesideRevealed } from '../../utils/doorFog';
import { wallMiddle } from '../../utils/storedGeometry';
import logger from '../../utils/logger';
import {
  filterTokensByRole, getSpiritVisibility, playerSightOnLitMap, viewerIdFor, wallChangeReachesPlayers, wallChangeSentTo,
  wallListChangeReachesPlayers, wallSentTo, wallsReplacedSentTo, wallsSentTo, type PlayerSight,
} from '../../utils/spirit-layer';
import { mapEditLimiter, MAP_EDITS_PER_SECOND, TOO_MANY_MAP_EDITS_MESSAGE, limiterKey, stateRequestAllowed, loadFogState, FogTooLargeError, tellingChange, toldNotMade } from '../shared';
import { resendSightAfterChange } from '../sightResend';
import { emitNewestState } from '../outgoingQueue';
import { readJsonArray, readWalls, replaceStored, toJson, withoutStored } from '../../utils/prisma-json';
import { canReadMap, canToggleDoor } from '../../services/permissions';
import { wallOutsideMap, WALL_OUTSIDE_MAP_MESSAGE } from '../../validators/maps';
import { roleIn, withMapLockedFor } from '../mapAccess';
import { echoedOpId } from '../opId';
import { ackFrom, refuseRequest } from '../ack';
import { firstIssueMessage } from '../../validators/issueMessages';

/** What a wall edit reads of the map to check it: whose it is, and its extent. */
const EXTENT = { campaignId: true, width: true, height: true, gridSize: true } as const;

/**
 * Whether a door on a map with manual fog is beside a revealed square
 * (utils/doorFog.ts). A map too large for fog has none revealed: its players
 * are sent no revealed squares, so their whole screen is covered.
 */
function doorBesideRevealedFog(
  door: WallSegment,
  map: { width: number; height: number; gridSize: number; fogData: unknown }
): boolean {
  let fog: FogState;
  try {
    fog = loadFogState(map, map.fogData);
  } catch (error) {
    if (error instanceof FogTooLargeError) return false;
    throw error;
  }
  return doorBesideRevealed(door, fog, (cell) => fog.revealed[cell] === true);
}

/**
 * Every edit below reads the map's whole wall list, changes it and writes it
 * back. They run under the map's lock and read the list after taking it, so
 * edits sent together apply one after another instead of each overwriting the
 * last. Each is told in the same turn (withMapsLocked's `telling`), so no page
 * is left on an older list by news that overtook it, and answers the list it
 * changed, for the pages that could not be told (keepNews). A refusal is
 * returned as its message.
 */
type Locked<T = object> = { refused: string; current?: WallSegment } | ({ list: unknown } & T);

/**
 * What a player's tokens can see of a lit map, for which doors they may open
 * or close: null on a map without dynamic lighting, where every door is
 * theirs to try, and on one they may not read, which the toggle then refuses.
 * Read without the map's lock: it reads the player's plane, which is a
 * database read of its own, and casts rays from each of their tokens, and a
 * player can send forty toggles a second.
 */
async function doorSightFor(
  mapId: string,
  campaignId: string,
  role: string | undefined,
  userId: string
): Promise<PlayerSight | null> {
  const map = await prisma.map.findUnique({
    where: { id: mapId, campaignId },
    select: {
      ...EXTENT, wallSegments: true, tokens: true, lightingEnabled: true, lights: true, globalIllumination: true,
      campaign: { select: { currentMapId: true } },
    },
  });
  if (!map || map.campaignId !== campaignId || !map.lightingEnabled) return null;
  if (!canReadMap(role, mapId, map.campaign.currentMapId)) return null;
  const spiritVisible = await getSpiritVisibility(campaignId, userId);
  return playerSightOnLitMap(
    filterTokensByRole(map.tokens, role ?? 'PLAYER', spiritVisible, userId), viewerIdFor(role, userId), map.wallSegments,
    map.width, map.height, map.gridSize, map.lights, map.globalIllumination
  );
}

/** What anyone but the GM is answered. */
const GM_ONLY = {
  add: 'Only GMs can add wall segments',
  remove: 'Only GMs can remove wall segments',
  split: 'Only GMs can split wall segments',
  replace: 'Only GMs can replace wall segments',
} as const;
const SPECTATORS_LEAVE_DOORS = 'Spectators cannot open or close doors';

export function registerWallHandlers(io: Server, socket: AuthenticatedSocket): void {
  /**
   * wall:add — GM adds a single wall segment. Sent with an acknowledgement,
   * it is answered once, `{ ok: true }` or `{ ok: false, error }`, the edit
   * ceiling included, so the page can take back a wall it drew and the
   * server refused.
   */
  socket.on('wall:add', async (data: { mapId: string; segment: unknown; opId?: unknown }, ackArg?: unknown) => {
    const ack = ackFrom(ackArg);
    const refuse = (message: string) => refuseRequest(socket, ack, message);
    try {
      if (!socket.campaignId) return;
      if (!mapEditLimiter.check(limiterKey(socket), MAP_EDITS_PER_SECOND, 1000)) {
        // Flood ceiling, per user: dropped without a word unless it asked for an answer.
        ack?.({ ok: false, error: TOO_MANY_MAP_EDITS_MESSAGE });
        return;
      }
      if (socket.role !== 'GM') {
        refuse(GM_ONLY.add);
        return;
      }

      const { mapId } = data;
      if (typeof mapId !== 'string' || !mapId) { refuse('mapId required'); return; }

      const parsed = WallSegmentSchema.safeParse(data.segment);
      if (!parsed.success) {
        refuse(firstIssueMessage(parsed.error, 'Invalid wall segment', 'segment'));
        return;
      }

      const campaignId = socket.campaignId;
      const echoed = echoedOpId(data);
      const added = parsed.data;
      const outcome = await withMapLockedFor(mapId, { campaignId, userId: socket.userId, role: socket.role }, async (tx): Promise<Locked> => {
        const map = await tx.map.findUnique({ where: { id: mapId }, select: { ...EXTENT, wallSegments: true } });
        if (!map || map.campaignId !== campaignId) return { refused: 'Map not found' };
        if (wallOutsideMap([added], map)) return { refused: WALL_OUTSIDE_MAP_MESSAGE };

        const existing = readWalls(map.wallSegments);
        if (existing.length >= MAX_WALL_SEGMENTS) return { refused: TOO_MANY_WALLS_MESSAGE };
        if (existing.some((w) => w.id === added.id)) return { refused: DUPLICATE_WALL_ID_MESSAGE };

        await tx.map.update({ where: { id: mapId }, data: { wallSegments: toJson([...readJsonArray(map.wallSegments), added]) } });
        return { list: map.wallSegments };
      }, {
        gmOnly: GM_ONLY.add,
        // Stored: answered now, whatever becomes of telling the table.
        saved: (edit) => { if (!('refused' in edit)) ack?.({ ok: true }); },
        telling: (edit) => 'refused' in edit ? null : tellingChange(io, campaignId, mapId, 'wall:added', (role) => ({
          event: 'wall:added', data: { mapId, segment: wallSentTo(role, added), ...echoed },
        }), { walls: { before: edit.list } }),
      });
      if ('refused' in outcome) {
        refuse(outcome.refused);
        return;
      }
      resendSightAfterChange(io, campaignId, mapId);
    } catch (error) {
      if (toldNotMade(socket, ack, 'wall:add', error)) return;
      logger.error('wall:add failed', { err: error });
      refuse('Failed to add wall segment');
    }
  });

  /**
   * wall:remove — GM removes a wall segment by id. Answered through an
   * acknowledgement as wall:add is, so the page can put the wall back.
   */
  socket.on('wall:remove', async (data: { mapId: string; segmentId: string; opId?: unknown }, ackArg?: unknown) => {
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

      const { mapId, segmentId } = data;
      if (typeof mapId !== 'string' || !mapId || typeof segmentId !== 'string' || !segmentId) { refuse('mapId and segmentId required'); return; }

      const campaignId = socket.campaignId;
      const echoed = echoedOpId(data);
      const outcome = await withMapLockedFor(mapId, { campaignId, userId: socket.userId, role: socket.role }, async (tx): Promise<Locked> => {
        const map = await tx.map.findUnique({ where: { id: mapId }, select: { campaignId: true, wallSegments: true } });
        if (!map || map.campaignId !== campaignId) return { refused: 'Map not found' };

        const existing = readWalls(map.wallSegments);
        // As the REST route answers 404: a wall the map does not have is not
        // written over, and nobody is told it went.
        if (!existing.some((s) => s.id === segmentId)) return { refused: 'Wall segment not found' };
        await tx.map.update({ where: { id: mapId }, data: { wallSegments: toJson(withoutStored(map.wallSegments, segmentId)) } });
        return { list: map.wallSegments };
      }, {
        gmOnly: GM_ONLY.remove,
        saved: (edit) => { if (!('refused' in edit)) ack?.({ ok: true }); },
        telling: (edit) => 'refused' in edit ? null : tellingChange(io, campaignId, mapId, 'wall:removed', () => ({
          event: 'wall:removed', data: { mapId, segmentId, ...echoed },
        }), { walls: { before: edit.list } }),
      });
      if ('refused' in outcome) {
        refuse(outcome.refused);
        return;
      }

      resendSightAfterChange(io, campaignId, mapId);
    } catch (error) {
      if (toldNotMade(socket, ack, 'wall:remove', error)) return;
      logger.error('wall:remove failed', { err: error });
      refuse('Failed to remove wall segment');
    }
  });

  /**
   * wall:split — GM puts up to three walls in the place of one: a wall split
   * where it is clicked, or a door or a window put in it. One change, so the
   * wall is never gone with a part of it refused, and one that every page is
   * told of at once, with the walls as they are then. Answered through an
   * acknowledgement as wall:add is.
   */
  socket.on('wall:split', async (data: { mapId: string; segmentId: string; segments: unknown; opId?: unknown }, ackArg?: unknown) => {
    const ack = ackFrom(ackArg);
    const refuse = (message: string) => refuseRequest(socket, ack, message);
    try {
      if (!socket.campaignId) return;
      if (!mapEditLimiter.check(limiterKey(socket), MAP_EDITS_PER_SECOND, 1000)) {
        ack?.({ ok: false, error: TOO_MANY_MAP_EDITS_MESSAGE });
        return;
      }
      if (socket.role !== 'GM') {
        refuse(GM_ONLY.split);
        return;
      }

      const { mapId, segmentId } = data;
      if (typeof mapId !== 'string' || !mapId || typeof segmentId !== 'string' || !segmentId) { refuse('mapId and segmentId required'); return; }

      const parsed = WallPartsSchema.safeParse(data.segments);
      if (!parsed.success) {
        refuse(firstIssueMessage(parsed.error, 'Invalid segments array', 'segments'));
        return;
      }

      const campaignId = socket.campaignId;
      const echoed = echoedOpId(data);
      const parts = parsed.data;
      const outcome = await withMapLockedFor(mapId, { campaignId, userId: socket.userId, role: socket.role }, async (tx): Promise<Locked<{ next: unknown[] }>> => {
        const map = await tx.map.findUnique({ where: { id: mapId }, select: { ...EXTENT, wallSegments: true } });
        if (!map || map.campaignId !== campaignId) return { refused: 'Map not found' };
        if (wallOutsideMap(parts, map)) return { refused: WALL_OUTSIDE_MAP_MESSAGE };

        const existing = readWalls(map.wallSegments);
        const others = existing.filter((w) => w.id !== segmentId);
        if (others.length === existing.length) return { refused: 'Wall segment not found' };
        if (parts.length > 1 && others.length + parts.length > MAX_WALL_SEGMENTS) return { refused: TOO_MANY_WALLS_MESSAGE };
        if (others.some((w) => parts.some((part) => part.id === w.id))) return { refused: DUPLICATE_WALL_ID_MESSAGE };

        const next = [...withoutStored(map.wallSegments, segmentId), ...parts];
        await tx.map.update({ where: { id: mapId }, data: { wallSegments: toJson(next) } });
        return { list: map.wallSegments, next };
      }, {
        gmOnly: GM_ONLY.split,
        saved: (edit) => { if (!('refused' in edit)) ack?.({ ok: true }); },
        telling: (edit) => 'refused' in edit ? null : tellingChange(io, campaignId, mapId, 'walls:replaced', (role) =>
          wallsReplacedSentTo(role, mapId, edit.list, edit.next, echoed), { walls: { before: edit.list } }),
      });
      if ('refused' in outcome) {
        refuse(outcome.refused);
        return;
      }
      if (wallListChangeReachesPlayers(outcome.list, outcome.next)) resendSightAfterChange(io, campaignId, mapId);
    } catch (error) {
      if (toldNotMade(socket, ack, 'wall:split', error)) return;
      logger.error('wall:split failed', { err: error });
      refuse('Failed to split wall segment');
    }
  });

  /**
   * wall:update — Update a wall segment; a player may only open or close an unlocked door, and cannot move it.
   * Players may only toggle unlocked doors. Answered through an
   * acknowledgement as wall:add is.
   */
  socket.on('wall:update', async (data: { mapId: string; segment: unknown; opId?: unknown }, ackArg?: unknown) => {
    const ack = ackFrom(ackArg);
    const refuse = (message: string) => refuseRequest(socket, ack, message);
    try {
      if (!socket.campaignId) return;
      if (!canToggleDoor(socket.role)) {
        refuse(SPECTATORS_LEAVE_DOORS);
        return;
      }
      if (!mapEditLimiter.check(limiterKey(socket), MAP_EDITS_PER_SECOND, 1000)) {
        ack?.({ ok: false, error: TOO_MANY_MAP_EDITS_MESSAGE });
        return;
      }

      const { mapId } = data;
      if (typeof mapId !== 'string' || !mapId) { refuse('mapId required'); return; }

      const parsed = WallSegmentSchema.safeParse(data.segment);
      if (!parsed.success) {
        refuse(firstIssueMessage(parsed.error, 'Invalid wall segment', 'segment'));
        return;
      }

      const campaignId = socket.campaignId;
      const echoed = echoedOpId(data);
      const userId = socket.userId!;
      const sent = parsed.data;
      const updateAs = async (role: string | undefined): Promise<Locked<{ before: WallSegment; after: WallSegment }> | { nowA: string | undefined }> => {
        // A player's sight on a lit map, worked out before the lock is taken,
        // so no edit of this map waits on it; the door is judged against it
        // under the lock, where it is and as it is then.
        const sight = role === 'GM' ? null : await doorSightFor(mapId, campaignId, role, userId);
        return withMapLockedFor(mapId, { campaignId, userId, role }, async (tx, now): Promise<Locked<{ before: WallSegment; after: WallSegment }> | { nowA: string | undefined }> => {
          // No longer the GM, or a spectator by now: asked again as that, with
          // the sight that takes.
          if (now !== role) return { nowA: now };
          // A player may toggle doors only on the map the campaign is showing;
          // a prepared map is the GM's until they switch to it.
          const map = await tx.map.findUnique({
            where: { id: mapId },
            select: { ...EXTENT, wallSegments: true, lightingEnabled: true, fogEnabled: true, fogData: true, campaign: { select: { currentMapId: true } } },
          });
          if (!map || map.campaignId !== campaignId || !canReadMap(role, mapId, map.campaign.currentMapId)) {
            return { refused: 'Map not found' };
          }

          const existing = readWalls(map.wallSegments);
          const idx = existing.findIndex((s) => s.id === sent.id);
          if (idx === -1) return { refused: 'Wall segment not found' };

          // Non-GM users may only toggle unlocked doors (door-closed ↔ door-open),
          // and only that: the segment they send is otherwise ignored, so the door
          // stays where the GM drew it. Storing the whole segment let a player
          // move or stretch any unlocked door across the map by toggling it.
          let updated: WallSegment;
          if (role !== 'GM') {
            const isDoor = ['door-open', 'door-closed', 'door-locked'].includes(existing[idx].type);
            if (!isDoor) return { refused: 'Players may only toggle doors', current: existing[idx] };
            // On a lit map, only a door one of their tokens can see, by the rule
            // the map shows doors by; asked before whether it is locked, so a
            // door in the dark tells them nothing. The door is judged where it
            // is now, so one the GM moved since the sight was worked out is
            // refused if it went out of it, and on a map lit since then, with
            // no sight worked out, no door is seen yet. One with no place is
            // drawn nowhere, so on no map is it seen.
            const door = existing[idx];
            const middle = wallMiddle(door);
            if (!middle || (map.lightingEnabled && !(sight?.seesPoint(middle.x, middle.y) ?? false))) {
              return { refused: 'You cannot see that door', current: door };
            }
            // Under manual fog, only a door beside a revealed square: one
            // wholly under fog is covered on their screen. Same answer as a
            // door in the dark, and also asked before the lock.
            if (map.fogEnabled && !doorBesideRevealedFog(door, map)) {
              return { refused: 'You cannot see that door', current: door };
            }
            const targetType = sent.type;
            const currentType = existing[idx].type;
            // Locked doors cannot be opened by players. The refusal carries the
            // segment, so the player's page, which drew the door open as it
            // asked, is put back.
            if (currentType === 'door-locked') return { refused: 'That door is locked', current: existing[idx] };
            const isDoorToggle = targetType === 'door-open' || targetType === 'door-closed';
            const currentIsDoor = currentType === 'door-open' || currentType === 'door-closed';
            if (!isDoorToggle || !currentIsDoor) return { refused: 'Players may only toggle doors', current: existing[idx] };
            updated = { ...existing[idx], type: targetType };
          } else {
            // The GM may move a wall, within the map's bounds. One stored outside
            // them before they existed may stay where it is.
            if (wallOutsideMap([sent], map, [existing[idx]])) return { refused: WALL_OUTSIDE_MAP_MESSAGE };
            updated = sent;
          }

          await tx.map.update({ where: { id: mapId }, data: { wallSegments: toJson(replaceStored(map.wallSegments, updated)) } });
          return { list: map.wallSegments, before: existing[idx], after: updated };
        }, {
          saved: (edit) => { if (!('refused' in edit || 'nowA' in edit)) ack?.({ ok: true }); },
          // A member whose copy of the wall is unchanged, a player's of a closed
          // door locked or unlocked, is told nothing, and is not sent the map again.
          telling: (edit) => 'refused' in edit || 'nowA' in edit ? null : tellingChange(io, campaignId, mapId, 'wall:updated', (reader) =>
            wallChangeSentTo(reader, mapId, edit.before, edit.after, echoed), { walls: { before: edit.list } }),
        });
      };
      let role = socket.role;
      let outcome = await updateAs(role);
      while ('nowA' in outcome) {
        role = outcome.nowA;
        if (!canToggleDoor(role)) {
          refuse(SPECTATORS_LEAVE_DOORS);
          return;
        }
        outcome = await updateAs(role);
      }
      if ('refused' in outcome) {
        refuse(outcome.refused);
        // The wall as this socket may see it, with no operation id, so its page
        // takes it in place of what it drew; a locked door stays closed to
        // anyone but the GM. Not to a connection that has joined another campaign.
        if (outcome.current && roleIn(socket, campaignId) !== undefined) socket.emit('wall:updated', { mapId, segment: wallSentTo(role, outcome.current) });
        return;
      }

      const { before, after } = outcome;
      if (wallChangeReachesPlayers(before, after)) resendSightAfterChange(io, campaignId, mapId);
    } catch (error) {
      if (toldNotMade(socket, ack, 'wall:update', error)) return;
      logger.error('wall:update failed', { err: error });
      refuse('Failed to update wall segment');
    }
  });

  /**
   * walls:replace — GM bulk-replaces all wall segments. Answered through an
   * acknowledgement as wall:add is.
   */
  socket.on('walls:replace', async (data: { mapId: string; segments: unknown; opId?: unknown }, ackArg?: unknown) => {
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

      const parsed = WallSegmentsArraySchema.safeParse(data.segments);
      if (!parsed.success) {
        refuse(firstIssueMessage(parsed.error, 'Invalid segments array', 'segments'));
        return;
      }

      const campaignId = socket.campaignId;
      const echoed = echoedOpId(data);
      const next = parsed.data;
      // Answers the list it replaced, so each member is told only of a change to their copy.
      const outcome = await withMapLockedFor(mapId, { campaignId, userId: socket.userId, role: socket.role }, async (tx): Promise<Locked> => {
        const map = await tx.map.findUnique({ where: { id: mapId }, select: { ...EXTENT, wallSegments: true } });
        if (!map || map.campaignId !== campaignId) return { refused: 'Map not found' };
        if (wallOutsideMap(next, map, map.wallSegments)) return { refused: WALL_OUTSIDE_MAP_MESSAGE };

        await tx.map.update({ where: { id: mapId }, data: { wallSegments: toJson(next) } });
        return { list: map.wallSegments };
      }, {
        gmOnly: GM_ONLY.replace,
        saved: (edit) => { if (!('refused' in edit)) ack?.({ ok: true }); },
        // A player whose walls are as they were, closed doors locked or
        // unlocked, is told nothing, and is not sent the map again.
        telling: (edit) => 'refused' in edit ? null : tellingChange(io, campaignId, mapId, 'walls:replaced', (role) =>
          wallsReplacedSentTo(role, mapId, edit.list, next, echoed), { walls: { before: edit.list } }),
      });
      if ('refused' in outcome) {
        refuse(outcome.refused);
        return;
      }
      if (wallListChangeReachesPlayers(outcome.list, next)) resendSightAfterChange(io, campaignId, mapId);
    } catch (error) {
      if (toldNotMade(socket, ack, 'walls:replace', error)) return;
      logger.error('walls:replace failed', { err: error });
      refuse('Failed to replace wall segments');
    }
  });

  /**
   * walls:request — Any campaign member requests current wall segments on (re)join.
   */
  socket.on('walls:request', async (data: { mapId: string }) => {
    try {
      if (!socket.campaignId) return;
      if (!stateRequestAllowed(socket, 'walls:request')) return;
      const { mapId } = data;
      if (!mapId) return;

      const { campaignId } = socket;
      const map = await prisma.map.findUnique({
        where: { id: mapId, campaignId },
        select: { campaignId: true, wallSegments: true, campaign: { select: { currentMapId: true } } },
      });
      const role = roleIn(socket, campaignId);
      if (!map || map.campaignId !== campaignId || role === undefined) return;
      // A prepared map is the GM's alone; a player is answered only about
      // the map the campaign is showing.
      if (!canReadMap(role, mapId, map.campaign.currentMapId)) return;

      // A locked door goes to anyone but the GM as a closed one.
      emitNewestState(socket, 'walls:replaced', { mapId, segments: wallsSentTo(role, map.wallSegments) }, mapId);
    } catch (error) {
      logger.error('walls:request failed', { err: error });
    }
  });
}
