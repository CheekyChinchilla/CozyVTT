// ============================================
// Drawing handlers: drawing:add / drawing:remove / drawing:clear_mine /
// drawing:clear / drawing:preview / drawings:request
//
// A drawing is a row of MapDrawing. Every write takes the map's lock and
// reads the map, its campaign and the drawing under it, so a write that
// arrives with an Edit Map, or with other writes to the same map, applies
// one after another; the count and the points a map's markup layer holds
// are taken there too. Who may draw, erase and be sent a drawing is
// utils/drawingRules.ts, the file the draw tool offers by. Every event is
// answered through its acknowledgement when one is passed (see ../ack.ts),
// except the preview, which is dropped without a word when refused, as a
// drag frame is. Drawing text is never logged.
// ============================================

import { Server } from 'socket.io';
import type { MapDrawing, Prisma } from '@prisma/client';
import { AuthenticatedSocket } from '../auth';
import { prisma } from '../../config/database';
import logger from '../../utils/logger';
import { NOT_THEIR_MAP, roleIn, sentOn, withMapLockedFor, type MapMember } from '../mapAccess';
import { ackFrom, refuseRequest } from '../ack';
import { echoedOpId } from '../opId';
import { campaignSockets } from '../utils';
import { withinCeiling, stateRequestAllowed, drawingPreviewLimiter, DRAWING_PREVIEWS_PER_SECOND, limiterKey, tellingChange, toldNotMade } from '../shared';
import { emitNewestState } from '../outgoingQueue';
import { tableOf, toldApart } from '../readAgain';
import {
  canReadMap, canDraw, drawRefusal, canDrawOnLayer, canEraseDrawing, eraseRefusal, drawingSentTo, DRAW_LAYER_REFUSAL,
} from '../../services/permissions';
import {
  DrawingAddEventSchema, DrawingRemoveEventSchema, DrawingClearMineEventSchema, DrawingClearEventSchema,
  DrawingPreviewEventSchema, DrawingsRequestEventSchema, drawingOutsideMap, markupLimitReached, drawingShare,
  DRAWING_OUTSIDE_MAP_MESSAGE, MARKUP_SHARE_FULL,
} from '../../validators/drawings';
import {
  campaignGmId, drawingSent, drawingsFor, markupHeld,
  type DrawingAddedBroadcast, type DrawingRemovedBroadcast, type DrawingsClearedBroadcast, type DrawingPreviewedBroadcast,
  type DrawingsStateBroadcast,
} from '../../services/mapDrawings';
import { firstIssueMessage } from '../../validators/issueMessages';
import { failedTo } from '../../utils/failedTo';

/** What a drawing write reads of the map under its lock: whose it is, its extent, and its campaign's state. */
const LOCKED_MAP = {
  campaignId: true, width: true, height: true, gridSize: true,
  campaign: { select: { status: true, playersMayDraw: true, currentMapId: true } },
} as const satisfies Prisma.MapSelect;

type LockedMap = Prisma.MapGetPayload<{ select: typeof LOCKED_MAP }>;
type Locked<T> = { refused: string } | { done: T };
/** Whether a stroke's frames go on, and the map the campaign was showing when that was decided. */
type PreviewDecision = { allowed: boolean; currentMapId: string | null };

/**
 * How many times each campaign's current map has changed in this process.
 * A preview decision made before the last change is made again, so a
 * stroke under way on the map the table has left stops reaching players at
 * the next frame.
 */
const currentMapChanges = new Map<string, number>();

/** The campaign has switched maps (PUT .../maps/:id/set-current): every stroke under way is decided again, and what is being told of a map is read again. */
export function currentMapChanged(campaignId: string): void {
  toldApart(tableOf(campaignId));
  currentMapChanges.set(campaignId, (currentMapChanges.get(campaignId) ?? 0) + 1);
}

const MAP_NOT_FOUND = NOT_THEIR_MAP.refused;
const DRAWING_NOT_FOUND = 'Drawing not found';
const CLEAR_GM_ONLY = 'Only the GM can clear the drawings';

/**
 * How long a preview's decision, whether its sender may draw there and the
 * map the campaign is showing, is reused, at most. Frames come up to 20 a
 * second per stroke; each would otherwise read the map and its campaign.
 * A pause, Players may draw turned off or a map switch reaches a stroke
 * already under way within this long.
 */
const PREVIEW_DECISION_MS = 1000;

/** The map read under the lock, or null when it is not one of this campaign's that this member may read. */
async function readableMap(tx: Prisma.TransactionClient, mapId: string, campaignId: string, role: string | undefined): Promise<LockedMap | null> {
  const map = await tx.map.findUnique({ where: { id: mapId }, select: LOCKED_MAP });
  if (!map || map.campaignId !== campaignId || !canReadMap(role, mapId, map.campaign.currentMapId)) return null;
  return map;
}

/** What was cleared, for the GM and for everyone else. */
async function clearWhere(tx: Prisma.TransactionClient, where: Prisma.MapDrawingWhereInput): Promise<{ all: number; forEveryone: number }> {
  const forEveryone = await tx.mapDrawing.count({ where: { ...where, audience: 'ALL' } });
  const { count } = await tx.mapDrawing.deleteMany({ where });
  return { all: count, forEveryone };
}

export function registerDrawingHandlers(io: Server, socket: AuthenticatedSocket): void {
  /**
   * drawing:add — Draw on a map: the GM, or a player while Players may draw is on and the session is live.
   * The drawing is stored as the sender's, a player's for everyone; each
   * share of a map's markup layer, the GM's and the players', holds what
   * DRAWING_LIMITS.markupShares gives it, counted under the lock
   * (markupHeld, markupLimitReached). Answered
   * `{ ok: true, id, opId }`; `drawing:added` goes to each reader the
   * drawing may be sent to, the sender included, with the `opId` and the
   * `previewId` it ends.
   */
  socket.on('drawing:add', async (data: unknown, ackArg?: unknown) => {
    const ack = ackFrom(ackArg);
    const refuse = (message: string) => refuseRequest(socket, ack, message);
    try {
      if (!socket.campaignId) {
        refuse('Not authenticated to a campaign');
        return;
      }
      if (!withinCeiling(socket, 'drawing:add', ack)) return;
      const parsed = DrawingAddEventSchema.safeParse(data);
      if (!parsed.success) {
        refuse(firstIssueMessage(parsed.error, 'Invalid drawing'));
        return;
      }
      const { mapId, drawing, previewId } = parsed.data;
      const campaignId = socket.campaignId;
      const echoed = echoedOpId(data);
      const userId = socket.userId!;

      const outcome = await withMapLockedFor(mapId, sentOn(socket, { campaignId, role: socket.role }), async (tx, role): Promise<Locked<MapDrawing>> => {
        const map = await readableMap(tx, mapId, campaignId, role);
        if (!map) return { refused: MAP_NOT_FOUND };
        if (!canDraw(role, map.campaign)) return { refused: drawRefusal(role, map.campaign) };
        if (!canDrawOnLayer(role, drawing.layer)) return { refused: DRAW_LAYER_REFUSAL };
        if (drawingOutsideMap(drawing.points, map)) return { refused: DRAWING_OUTSIDE_MAP_MESSAGE };
        // A player's drawing is for everyone. The share it counts to: the
        // GM's for one for the GM alone, or by its author, the campaign's GM
        // as the membership says now.
        const audience = role === 'GM' ? drawing.audience : 'ALL';
        const gmId = await campaignGmId(tx, campaignId);
        const share = drawingShare({ authorId: userId, audience }, gmId);
        const limit = markupLimitReached(await markupHeld(tx, mapId, drawing.points.length, share, gmId), drawing.points.length);
        if (limit) return { refused: MARKUP_SHARE_FULL[share] };
        // The id is the server's, so no client's id ever meets a row of
        // another campaign's.
        const row = await tx.mapDrawing.create({
          data: {
            mapId,
            authorId: userId,
            kind: drawing.kind,
            layer: drawing.layer,
            audience,
            color: drawing.color,
            fillColor: drawing.fillColor,
            width: drawing.width,
            rotation: drawing.rotation,
            sortKey: drawing.sortKey,
            points: drawing.points,
            text: drawing.text,
          },
        });
        return { done: row };
      }, {
        // Told in the map's turn: after an edit has moved the drawings, one
        // added before it would arrive where it was drawn.
        telling: (edit) => {
          if ('refused' in edit) return null;
          const row = edit.done;
          const sent = drawingSent(row);
          const labels = { ...echoed, ...(previewId ? { previewId } : {}) };
          return tellingChange(io, campaignId, mapId, 'drawing:added', (reader) => (
            drawingSentTo(reader, row) ? { event: 'drawing:added', data: { mapId, drawing: sent, ...labels } satisfies DrawingAddedBroadcast } : null
          ), { drawings: true });
        },
      });
      if ('refused' in outcome) {
        refuse(outcome.refused);
        return;
      }
      ack?.({ ok: true, id: outcome.done.id, ...echoed });
    } catch (error) {
      if (toldNotMade(socket, ack, 'drawing:add', error)) return;
      logger.error('drawing:add failed', { err: error, userId: socket.userId });
      refuse(failedTo('add the drawing'));
    }
  });

  /**
   * drawing:remove — Erase one drawing: the GM any, a player their own, at any time.
   * A drawing the sender is not sent, or one on another map, is answered as
   * one that does not exist. `drawing:removed` goes to those who had it.
   */
  socket.on('drawing:remove', async (data: unknown, ackArg?: unknown) => {
    const ack = ackFrom(ackArg);
    const refuse = (message: string) => refuseRequest(socket, ack, message);
    try {
      if (!socket.campaignId) {
        refuse('Not authenticated to a campaign');
        return;
      }
      if (!withinCeiling(socket, 'drawing:remove', ack)) return;
      const parsed = DrawingRemoveEventSchema.safeParse(data);
      if (!parsed.success) {
        refuse(firstIssueMessage(parsed.error, DRAWING_NOT_FOUND));
        return;
      }
      const { mapId, drawingId } = parsed.data;
      const campaignId = socket.campaignId;
      const echoed = echoedOpId(data);
      const userId = socket.userId;

      const outcome = await withMapLockedFor(mapId, sentOn(socket, { campaignId, role: socket.role }), async (tx, role): Promise<Locked<MapDrawing>> => {
        if (!(await readableMap(tx, mapId, campaignId, role))) return { refused: MAP_NOT_FOUND };
        const drawing = await tx.mapDrawing.findUnique({ where: { id: drawingId } });
        if (!drawing || drawing.mapId !== mapId || !drawingSentTo(role, drawing)) return { refused: DRAWING_NOT_FOUND };
        if (!canEraseDrawing(role, userId, drawing)) return { refused: eraseRefusal(role) };
        await tx.mapDrawing.delete({ where: { id: drawingId } });
        return { done: drawing };
      }, {
        telling: (edit) => 'refused' in edit ? null : tellingChange(io, campaignId, mapId, 'drawing:removed', (reader) => (
          drawingSentTo(reader, edit.done) ? { event: 'drawing:removed', data: { mapId, drawingId, ...echoed } satisfies DrawingRemovedBroadcast } : null
        ), { drawings: true }),
      });
      if ('refused' in outcome) {
        refuse(outcome.refused);
        return;
      }
      ack?.({ ok: true, ...echoed });
    } catch (error) {
      if (toldNotMade(socket, ack, 'drawing:remove', error)) return;
      logger.error('drawing:remove failed', { err: error, userId: socket.userId });
      refuse(failedTo('erase the drawing'));
    }
  });

  /**
   * drawing:clear_mine — Erase every drawing of the sender's on a map's markup layer, at any time; never a spectator.
   * A player's clear leaves the drawings for the GM alone they wrote while in
   * the GM's seat, as drawing:remove does (canEraseDrawing).
   * `drawings:cleared`, naming the sender as `authorId`, goes to the readers
   * who had any of them.
   */
  socket.on('drawing:clear_mine', async (data: unknown, ackArg?: unknown) => {
    const ack = ackFrom(ackArg);
    const refuse = (message: string) => refuseRequest(socket, ack, message);
    try {
      if (!socket.campaignId) {
        refuse('Not authenticated to a campaign');
        return;
      }
      if (!withinCeiling(socket, 'drawing:clear_mine', ack)) return;
      const userId = socket.userId!;
      const ownDrawing = { authorId: userId, audience: 'ALL' } as const;
      if (!canEraseDrawing(socket.role, userId, ownDrawing)) {
        refuse(eraseRefusal(socket.role));
        return;
      }
      const parsed = DrawingClearMineEventSchema.safeParse(data);
      if (!parsed.success) {
        refuse(firstIssueMessage(parsed.error, MAP_NOT_FOUND));
        return;
      }
      const { mapId } = parsed.data;
      const campaignId = socket.campaignId;
      const echoed = echoedOpId(data);

      const outcome = await withMapLockedFor(mapId, sentOn(socket, { campaignId, role: socket.role }), async (tx, role): Promise<Locked<{ all: number; forEveryone: number }>> => {
        if (!canEraseDrawing(role, userId, ownDrawing)) return { refused: eraseRefusal(role) };
        if (!(await readableMap(tx, mapId, campaignId, role))) return { refused: MAP_NOT_FOUND };
        return { done: await clearWhere(tx, { mapId, layer: 'MARKUP', authorId: userId, ...(role === 'GM' ? {} : { audience: 'ALL' as const }) }) };
      }, {
        telling: (edit) => {
          if ('refused' in edit) return null;
          const { all, forEveryone } = edit.done;
          const cleared = { mapId, layer: 'MARKUP', authorId: userId, ...echoed } satisfies DrawingsClearedBroadcast;
          return tellingChange(io, campaignId, mapId, 'drawings:cleared', (reader) => (
            (reader === 'GM' ? all : forEveryone) > 0 ? { event: 'drawings:cleared', data: cleared } : null
          ), { drawings: true });
        },
      });
      if ('refused' in outcome) {
        refuse(outcome.refused);
        return;
      }
      ack?.({ ok: true, ...echoed });
    } catch (error) {
      if (toldNotMade(socket, ack, 'drawing:clear_mine', error)) return;
      logger.error('drawing:clear_mine failed', { err: error, userId: socket.userId });
      refuse(failedTo('clear your drawings'));
    }
  });

  /**
   * drawing:clear — GM erases every drawing on one layer of a map, the markup layer so far, or one member's.
   * With `authorId`, that member's drawings for everyone, as their own
   * Clear mine erases them: one for the GM alone they wrote in the GM's
   * seat goes with the seat and stays; naming the GM, every one of the
   * GM's own. `drawings:cleared` goes to the readers who had any of them,
   * with the `authorId`.
   */
  socket.on('drawing:clear', async (data: unknown, ackArg?: unknown) => {
    const ack = ackFrom(ackArg);
    const refuse = (message: string) => refuseRequest(socket, ack, message);
    try {
      if (!socket.campaignId) {
        refuse('Not authenticated to a campaign');
        return;
      }
      if (!withinCeiling(socket, 'drawing:clear', ack)) return;
      if (socket.role !== 'GM') {
        refuse(CLEAR_GM_ONLY);
        return;
      }
      const parsed = DrawingClearEventSchema.safeParse(data);
      if (!parsed.success) {
        refuse(firstIssueMessage(parsed.error, MAP_NOT_FOUND));
        return;
      }
      const { mapId, layer, authorId } = parsed.data;
      const campaignId = socket.campaignId;
      const echoed = echoedOpId(data);
      const whose: Prisma.MapDrawingWhereInput = authorId === undefined
        ? {}
        : { authorId, ...(authorId === socket.userId ? {} : { audience: 'ALL' as const }) };

      const outcome = await withMapLockedFor(mapId, sentOn(socket, { campaignId, role: socket.role }), async (tx): Promise<Locked<{ all: number; forEveryone: number }>> => {
        if (!(await readableMap(tx, mapId, campaignId, 'GM'))) return { refused: MAP_NOT_FOUND };
        return { done: await clearWhere(tx, { mapId, layer, ...whose }) };
      }, {
        gmOnly: CLEAR_GM_ONLY,
        telling: (edit) => {
          if ('refused' in edit) return null;
          const { all, forEveryone } = edit.done;
          const cleared = { mapId, layer, ...(authorId === undefined ? {} : { authorId }), ...echoed } satisfies DrawingsClearedBroadcast;
          return tellingChange(io, campaignId, mapId, 'drawings:cleared', (reader) => (
            (reader === 'GM' ? all : forEveryone) > 0 ? { event: 'drawings:cleared', data: cleared } : null
          ), { drawings: true });
        },
      });
      if ('refused' in outcome) {
        refuse(outcome.refused);
        return;
      }
      ack?.({ ok: true, ...echoed });
    } catch (error) {
      if (toldNotMade(socket, ack, 'drawing:clear', error)) return;
      logger.error('drawing:clear failed', { err: error, userId: socket.userId });
      refuse(failedTo('clear the drawings'));
    }
  });

  /**
   * Whether this socket may preview a stroke on this map now, and the map
   * the campaign is showing, decided at most once a PREVIEW_DECISION_MS per
   * stroke and reused for its frames, and made again at once when the
   * campaign switches maps (currentMapChanged). The room is read on every
   * frame, in memory, so a socket that has left the campaign since is not
   * sent one.
   */
  const previewDecisions = new Map<string, {
    campaignId: string; mapId: string; role: string | undefined; switches: number; at: number; deciding: Promise<PreviewDecision>;
  }>();
  function previewDecision(previewId: string, mapId: string, { campaignId, role }: Pick<MapMember, 'campaignId' | 'role'>): Promise<PreviewDecision> {
    const now = Date.now();
    const switches = currentMapChanges.get(campaignId) ?? 0;
    const cached = previewDecisions.get(previewId);
    if (
      cached && cached.campaignId === campaignId && cached.mapId === mapId && cached.role === role
      && cached.switches === switches && now - cached.at < PREVIEW_DECISION_MS
    ) return cached.deciding;
    for (const [id, entry] of previewDecisions) if (now - entry.at >= PREVIEW_DECISION_MS) previewDecisions.delete(id);
    const deciding = (async (): Promise<PreviewDecision> => {
      const map = await prisma.map.findUnique({ where: { id: mapId, campaignId }, select: LOCKED_MAP });
      if (!map || map.campaignId !== campaignId) return { allowed: false, currentMapId: null };
      const currentMapId = map.campaign.currentMapId;
      return { allowed: canReadMap(role, mapId, currentMapId) && canDraw(role, map.campaign), currentMapId };
    })();
    previewDecisions.set(previewId, { campaignId, mapId, role, switches, at: now, deciding });
    return deciding;
  }

  /**
   * drawing:preview — One frame of a stroke on its way, or of the laser pointer, from someone who may draw there now; nothing is stored.
   * `drawing:previewed` goes to every other socket that may read the map and
   * be sent the stroke; a player's and the laser pointer's are for
   * everyone. Frames past DRAWING_PREVIEWS_PER_SECOND a user, refused ones
   * and malformed ones are dropped without an answer.
   */
  socket.on('drawing:preview', async (data: unknown) => {
    try {
      const { campaignId, role } = socket;
      if (!campaignId) return;
      if (!drawingPreviewLimiter.check(limiterKey(socket), DRAWING_PREVIEWS_PER_SECOND, 1000)) return;
      const parsed = DrawingPreviewEventSchema.safeParse(data);
      if (!parsed.success) return;
      const { mapId, preview } = parsed.data;

      const { allowed, currentMapId } = await previewDecision(preview.previewId, mapId, { campaignId, role });
      if (preview.end) previewDecisions.delete(preview.previewId);
      // One frame of many: dropped where its sender's role or campaign changed meanwhile, as the next is judged afresh.
      if (!allowed || roleIn(socket, campaignId) !== role) return;

      const shown = { ...preview, audience: role === 'GM' && !preview.laser ? preview.audience : 'ALL' as const };
      const frame = { mapId, userId: socket.userId, preview: shown } satisfies DrawingPreviewedBroadcast;
      for (const s of await campaignSockets(io, campaignId)) {
        if (s.id === socket.id) continue;
        const reader = (s as unknown as AuthenticatedSocket).role;
        if (canReadMap(reader, mapId, currentMapId) && drawingSentTo(reader, shown)) s.emit('drawing:previewed', frame);
      }
    } catch (error) {
      logger.error('drawing:preview failed', { err: error, userId: socket.userId });
    }
  });

  socket.on('disconnect', () => {
    previewDecisions.clear();
  });

  /**
   * drawings:request — Any campaign member asks for a map's drawings, on (re)join and on opening a map.
   * Answered with `drawings:state`, the drawings the sender may be sent in
   * drawing order, decided by their role when the answer goes, after the
   * read; nothing for a map they may not read.
   */
  socket.on('drawings:request', async (data: unknown) => {
    try {
      if (!socket.campaignId) return;
      if (!stateRequestAllowed(socket, 'drawings:request')) return;
      const parsed = DrawingsRequestEventSchema.safeParse(data);
      if (!parsed.success) return;
      const { mapId } = parsed.data;
      const { campaignId } = socket;
      const map = await prisma.map.findUnique({ where: { id: mapId, campaignId }, select: { campaignId: true, campaign: { select: { currentMapId: true } } } });
      const mayRead = (role: string | undefined) => role !== undefined && canReadMap(role, mapId, map?.campaign.currentMapId);
      if (!map || map.campaignId !== campaignId || !mayRead(roleIn(socket, campaignId))) return;
      const drawings = await drawingsFor(mapId, 'GM');
      const role = roleIn(socket, campaignId);
      if (!mayRead(role)) return;
      emitNewestState(socket, 'drawings:state', { mapId, drawings: drawings.filter((d) => drawingSentTo(role, d)) } satisfies DrawingsStateBroadcast, mapId);
    } catch (error) {
      logger.error('drawings:request failed', { err: error });
    }
  });
}
