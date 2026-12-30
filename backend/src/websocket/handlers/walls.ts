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
import { inRoom, type WorkOut } from '../../utils/longWork';
import {
  filterTokensByRole, getSpiritVisibility, playerSightInSteps, viewerIdFor, wallChangeReachesPlayers, wallChangeSentTo,
  playersWallsMark, wallSentTo, wallsSentTo,
} from '../../utils/spirit-layer';
import { mapEditLimiter, MAP_EDITS_PER_SECOND, TOO_MANY_MAP_EDITS_MESSAGE, limiterKey, stateRequestAllowed, loadFogState, FogTooLargeError, tellingChange, tellingWallsReplaced, toldNotMade } from '../shared';
import { resendSightAfterChange } from '../sightResend';
import { emitNewestState } from '../outgoingQueue';
import { readJsonArray, readWalls, replaceStored, toJson, withoutStored } from '../../utils/prisma-json';
import { canReadMap, canToggleDoor } from '../../services/permissions';
import { wallOutsideMap, WALL_OUTSIDE_MAP_MESSAGE } from '../../validators/maps';
import { isRefused, JUDGED_AGAIN_AT_MOST, oneForMember, roleIn, sentOn, withMapLockedFor } from '../mapAccess';
import { echoedOpId } from '../opId';
import { ackFrom, refuseRequest } from '../ack';
import { firstIssueMessage } from '../../validators/issueMessages';
import { failedTo } from '../../utils/failedTo';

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
 * is left on an older list by news that overtook it, and answers the mark of
 * the list it changed (playersWallsMark), for the pages that could not be told
 * (keepNews). A refusal is returned as its message.
 */
type Locked<T = object> = { refused: string; current?: WallSegment } | ({ walls: { before: string } } & T);
/** The role a player's change of a door is to be asked again as, and the door as it is now where that is because it was moved. */
interface AskedAgain { nowA: string | undefined; moved?: WallSegment }

/** Whether a player sees a door of a lit map, and where its middle was when that was worked out. */
interface DoorSeen { x: number; y: number; isSeen: boolean }

/**
 * Whether a player's tokens see a door of a lit map, for whether they may open
 * or close it: null on a map without dynamic lighting, where every door is
 * theirs to try, and of one that is not there, or on a map they may not read,
 * which the toggle then refuses. Read without the map's lock: it reads the
 * player's plane, which is a database read of its own, and casts rays from each
 * of their tokens, with the thread given back now and then. A player can send
 * forty toggles a second, so one of theirs is worked out at a time
 * (oneForMember). What they see is as large as the map, and the toggle waits for
 * the map's turn after this, so it is asked of the one door here.
 */
async function doorSeenBy(
  mapId: string,
  doorId: string,
  campaignId: string,
  role: string | undefined,
  userId: string,
  workOut: WorkOut
): Promise<DoorSeen | null> {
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
  const sight = await workOut(playerSightInSteps(
    filterTokensByRole(map.tokens, role ?? 'PLAYER', spiritVisible, userId), viewerIdFor(role, userId), map.wallSegments,
    map.width, map.height, map.gridSize, map.lights, map.globalIllumination
  ));
  // Worked out whichever door it is, one that is not there included.
  const door = readWalls(map.wallSegments).find((wall) => wall.id === doorId);
  const middle = door && wallMiddle(door);
  return middle ? { x: middle.x, y: middle.y, isSeen: sight.seesPoint(middle.x, middle.y) } : null;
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
   * server refused. So is every other edit below.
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
      const added = parsed.data;
      const opId = echoedOpId(data);
      const outcome = await withMapLockedFor(mapId, sentOn(socket, { campaignId, role: socket.role }), async (tx): Promise<Locked> => {
        const map = await tx.map.findUnique({ where: { id: mapId }, select: { ...EXTENT, wallSegments: true } });
        if (!map || map.campaignId !== campaignId) return { refused: 'Map not found' };
        if (wallOutsideMap([added], map)) return { refused: WALL_OUTSIDE_MAP_MESSAGE };

        const existing = readWalls(map.wallSegments);
        if (existing.length >= MAX_WALL_SEGMENTS) return { refused: TOO_MANY_WALLS_MESSAGE };
        if (existing.some((w) => w.id === added.id)) return { refused: DUPLICATE_WALL_ID_MESSAGE };

        await tx.map.update({ where: { id: mapId }, data: { wallSegments: toJson([...readJsonArray(map.wallSegments), added]) } });
        return { walls: { before: playersWallsMark(map.wallSegments) } };
      }, {
        gmOnly: GM_ONLY.add,
        // Stored: answered now, whatever becomes of telling the table.
        saved: (edit) => { if (!('refused' in edit)) ack?.({ ok: true }); },
        telling: (edit) => 'refused' in edit ? null : tellingChange(io, campaignId, mapId, 'wall:added', (role) => ({
          event: 'wall:added', data: { mapId, segment: wallSentTo(role, added), ...opId },
        }), { walls: edit.walls }),
      });
      if ('refused' in outcome) {
        refuse(outcome.refused);
        return;
      }
      resendSightAfterChange(io, campaignId, mapId);
    } catch (error) {
      if (toldNotMade(socket, ack, 'wall:add', error)) return;
      logger.error('wall:add failed', { err: error });
      refuse(failedTo('add wall segment'));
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
      const opId = echoedOpId(data);
      const outcome = await withMapLockedFor(mapId, sentOn(socket, { campaignId, role: socket.role }), async (tx): Promise<Locked> => {
        const map = await tx.map.findUnique({ where: { id: mapId }, select: { campaignId: true, wallSegments: true } });
        if (!map || map.campaignId !== campaignId) return { refused: 'Map not found' };

        const existing = readWalls(map.wallSegments);
        // As the REST route answers 404: a wall the map does not have is not
        // written over, and nobody is told it went.
        if (!existing.some((s) => s.id === segmentId)) return { refused: 'Wall segment not found' };
        await tx.map.update({ where: { id: mapId }, data: { wallSegments: toJson(withoutStored(map.wallSegments, segmentId)) } });
        return { walls: { before: playersWallsMark(map.wallSegments) } };
      }, {
        gmOnly: GM_ONLY.remove,
        saved: (edit) => { if (!('refused' in edit)) ack?.({ ok: true }); },
        telling: (edit) => 'refused' in edit ? null : tellingChange(io, campaignId, mapId, 'wall:removed', () => ({
          event: 'wall:removed', data: { mapId, segmentId, ...opId },
        }), { walls: edit.walls }),
      });
      if ('refused' in outcome) {
        refuse(outcome.refused);
        return;
      }

      resendSightAfterChange(io, campaignId, mapId);
    } catch (error) {
      if (toldNotMade(socket, ack, 'wall:remove', error)) return;
      logger.error('wall:remove failed', { err: error });
      refuse(failedTo('remove wall segment'));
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
      const opId = echoedOpId(data);
      const parts = parsed.data;
      const outcome = await withMapLockedFor(mapId, sentOn(socket, { campaignId, role: socket.role }), async (tx): Promise<Locked<{ reachesPlayers: boolean }>> => {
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
        const before = playersWallsMark(map.wallSegments);
        return { walls: { before }, reachesPlayers: before !== playersWallsMark(next) };
      }, {
        gmOnly: GM_ONLY.split,
        saved: (edit) => { if (!('refused' in edit)) ack?.({ ok: true }); },
        telling: (edit) => 'refused' in edit ? null : tellingWallsReplaced(io, campaignId, mapId, edit.walls, opId),
      });
      if ('refused' in outcome) {
        refuse(outcome.refused);
        return;
      }
      if (outcome.reachesPlayers) resendSightAfterChange(io, campaignId, mapId);
    } catch (error) {
      if (toldNotMade(socket, ack, 'wall:split', error)) return;
      logger.error('wall:split failed', { err: error });
      refuse(failedTo('split wall segment'));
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
      const userId = socket.userId!;
      const sent = parsed.data;
      const opId = echoedOpId(data);
      const sender = sentOn(socket, { campaignId, role: socket.role });
      const updateAs = async (role: string | undefined): Promise<Locked<{ before: WallSegment; after: WallSegment }> | AskedAgain> => {
        // Whether a player sees it on a lit map, worked out before the lock is
        // taken, so no edit of this map waits on it; the door is judged by it
        // under the lock, as it is then.
        const seen = role === 'GM' ? null : await oneForMember(userId, () => inRoom(campaignId, (workOut) => doorSeenBy(mapId, sent.id, campaignId, role, userId, workOut)));
        return withMapLockedFor(mapId, { ...sender, role }, async (tx, now): Promise<Locked<{ before: WallSegment; after: WallSegment }> | AskedAgain> => {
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
            // Too many of theirs waited for their sight to be worked out.
            if (isRefused(seen)) return { refused: seen.refused, current: existing[idx] };
            // On a lit map, only a door one of their tokens can see, by the rule
            // the map shows doors by; asked before whether it is locked, so a
            // door in the dark tells them nothing. One the GM moved since that
            // was worked out is asked about again where it is now, and on a map
            // lit since then, with nothing worked out, no door is seen yet. One
            // with no place is drawn nowhere, so on no map is it seen.
            const door = existing[idx];
            const middle = wallMiddle(door);
            if (middle && map.lightingEnabled && seen && (seen.x !== middle.x || seen.y !== middle.y)) return { nowA: role, moved: door };
            if (!middle || (map.lightingEnabled && !seen?.isSeen)) {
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
          return { walls: { before: playersWallsMark(map.wallSegments) }, before: existing[idx], after: updated };
        }, {
          saved: (edit) => { if ('walls' in edit) ack?.({ ok: true }); },
          // A member whose copy of the wall is unchanged, a player's of a closed
          // door locked or unlocked, is told nothing, and is not sent the map again.
          telling: (edit) => 'refused' in edit || 'nowA' in edit ? null : tellingChange(io, campaignId, mapId, 'wall:updated', (reader) =>
            wallChangeSentTo(reader, mapId, edit.before, edit.after, opId), { walls: edit.walls }),
        });
      };
      let role = socket.role;
      let outcome = await updateAs(role);
      for (let again = 1; 'nowA' in outcome; again += 1) {
        role = outcome.nowA;
        if (!canToggleDoor(role)) {
          refuse(SPECTATORS_LEAVE_DOORS);
          return;
        }
        // Moved, or the member's role changed, each time it was to be stored.
        if (again === JUDGED_AGAIN_AT_MOST) outcome = { refused: 'You cannot see that door', current: outcome.moved };
        else outcome = await updateAs(role);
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
      refuse(failedTo('update wall segment'));
    }
  });

  /**
   * walls:replace — GM bulk-replaces all wall segments.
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
      const next = parsed.data;
      const opId = echoedOpId(data);
      // Answers the mark of the list it replaced, so each member is told only of a change to their copy.
      const outcome = await withMapLockedFor(mapId, sentOn(socket, { campaignId, role: socket.role }), async (tx): Promise<Locked<{ reachesPlayers: boolean }>> => {
        const map = await tx.map.findUnique({ where: { id: mapId }, select: { ...EXTENT, wallSegments: true } });
        if (!map || map.campaignId !== campaignId) return { refused: 'Map not found' };
        if (wallOutsideMap(next, map, map.wallSegments)) return { refused: WALL_OUTSIDE_MAP_MESSAGE };

        await tx.map.update({ where: { id: mapId }, data: { wallSegments: toJson(next) } });
        const before = playersWallsMark(map.wallSegments);
        return { walls: { before }, reachesPlayers: before !== playersWallsMark(next) };
      }, {
        gmOnly: GM_ONLY.replace,
        saved: (edit) => { if (!('refused' in edit)) ack?.({ ok: true }); },
        // A player whose walls are as they were, closed doors locked or
        // unlocked, is told nothing, and is not sent the map again.
        telling: (edit) => 'refused' in edit ? null : tellingWallsReplaced(io, campaignId, mapId, edit.walls, opId),
      });
      if ('refused' in outcome) {
        refuse(outcome.refused);
        return;
      }
      if (outcome.reachesPlayers) resendSightAfterChange(io, campaignId, mapId);
    } catch (error) {
      if (toldNotMade(socket, ack, 'walls:replace', error)) return;
      logger.error('walls:replace failed', { err: error });
      refuse(failedTo('replace wall segments'));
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
