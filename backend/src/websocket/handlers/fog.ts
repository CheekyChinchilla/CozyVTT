// ============================================
// Fog of war handlers: fog:operation / fog:request_state
// ============================================

import { Server } from 'socket.io';
import { AuthenticatedSocket } from '../auth';
import { prisma } from '../../config/database';
import { FogOperationSchema, fogOperationFits, isOfMapAsItIs, SeenMapSchema } from '../../validators/walls';
import logger from '../../utils/logger';
import { fogOperationLimiter, limiterKey, stateRequestAllowed, loadFogState, applyWsFogOperation, sendFogTo, FogTooLargeError, toldNotMade } from '../shared';
import { fogCrossings, orderCrosses, tellingFogChange, tellingFogAsked, type FogCrossings } from '../fogTokens';
import { resendInitiativeSoon } from './initiative';
import { toJson } from '../../utils/prisma-json';
import { canReadMap } from '../../services/permissions';
import { tellInMapTurn } from '../../utils/mapTokens';
import { sendMapToGm } from '../mapNews';
import { roleIn, sentOn, withMapLockedFor } from '../mapAccess';
import { ackFrom, refuseRequest } from '../ack';
import { firstIssueMessage } from '../../validators/issueMessages';
import { failedTo } from '../../utils/failedTo';

/** What anyone but the GM is answered. */
const GM_ONLY = 'Only GMs can modify fog of war';
/** What an operation past its ceiling, and one of a map that has changed since, is answered through its acknowledgement. */
export const TOO_MANY_FOG_OPERATIONS_MESSAGE = 'Too many fog changes at once. Wait a moment, then try again.';
export const FOG_OF_ANOTHER_MAP_MESSAGE = 'The map has changed since you drew this, so the fog was left as it was. Draw it again.';

export function registerFogHandlers(io: Server, socket: AuthenticatedSocket): void {
  /** Answer a request for a map's fog, or say that it is a player's, who is answered in the map's turn: by itself, so that nothing of the map is kept for the wait. */
  async function fogAskedFor(campaignId: string, mapId: string): Promise<'asked by a player' | 'done'> {
    const map = await prisma.map.findUnique({
      where: { id: mapId, campaignId },
      select: {
        campaignId: true, fogData: true, fogEnabled: true, width: true, height: true, gridSize: true,
        campaign: { select: { currentMapId: true } },
      },
    });
    const role = roleIn(socket, campaignId);
    if (!map || map.campaignId !== campaignId || role === undefined) return 'done';
    // A prepared map is the GM's alone; a player is answered only about
    // the map the campaign is showing.
    if (!canReadMap(role, mapId, map.campaign.currentMapId)) return 'done';
    // Fog off: nothing to send. A client that receives no reply draws no fog.
    if (!map.fogEnabled) return 'done';
    const fog = loadFogState(map, map.fogData);
    if (role !== 'GM') return 'asked by a player';
    sendFogTo(socket, mapId, fog);
    return 'done';
  }

  /**
   * fog:operation — GM applies a fog operation (reveal/hide cells).
   * Throttled to 10 operations/second per user, across all their sockets.
   * GM receives full fogState; players receive only revealed cell indices.
   * It may say which map the GM's page drew, as exploration:reveal does; one
   * of a map that has changed is not applied, and answered with the fog and
   * the map as they are. Sent with an acknowledgement, it is answered once,
   * `{ ok: true }` once it is stored or `{ ok: false, error }`, the ceiling
   * included, so that the GM's page, which has drawn it, never goes on showing
   * ground as covered that the players see.
   */
  socket.on('fog:operation', async (data: { mapId: string; operation: unknown }, ackArg?: unknown) => {
    const ack = ackFrom(ackArg);
    const refuse = (message: string) => refuseRequest(socket, ack, message);
    try {
      if (!socket.campaignId) return;
      if (socket.role !== 'GM') {
        refuse(GM_ONLY);
        return;
      }

      // Throttle: max 10 fog ops/second per user
      if (!fogOperationLimiter.check(limiterKey(socket), 10, 1000)) {
        // Dropped without a word unless it asked for an answer.
        ack?.({ ok: false, error: TOO_MANY_FOG_OPERATIONS_MESSAGE });
        return;
      }

      const { mapId } = data;
      if (typeof mapId !== 'string' || !mapId) { refuse('mapId required'); return; }

      const parsed = FogOperationSchema.safeParse(data.operation);
      if (!parsed.success) {
        refuse(firstIssueMessage(parsed.error, 'Invalid fog operation', 'operation'));
        return;
      }
      const seen = SeenMapSchema.safeParse(data);
      if (!seen.success) {
        refuse(firstIssueMessage(seen.error, 'Invalid fog operation'));
        return;
      }

      // The whole grid is read, changed and written back, so this runs under
      // the map's lock and reads the grid after taking it: two operations
      // that overlap apply one after the other instead of the later one
      // writing the earlier one's cells away.
      const campaignId = socket.campaignId;
      const op = parsed.data;
      const outcome = await withMapLockedFor(mapId, sentOn(socket, { campaignId, role: socket.role }), async (tx): Promise<{ refused: string } | { crossings: FogCrossings } | { stale: true }> => {
        const map = await tx.map.findUnique({
          where: { id: mapId },
          select: {
            campaignId: true, fogData: true, fogEnabled: true, width: true, height: true, gridSize: true,
            imageCellSize: true, imageOffsetX: true, imageOffsetY: true, tokens: true, lightingEnabled: true, lights: true,
          },
        });
        if (!map || map.campaignId !== campaignId) return { refused: 'Map not found' };
        // The map's flag is the single source of truth for whether fog applies.
        if (!map.fogEnabled) return { refused: 'Fog of war is off for this map' };
        const fog = loadFogState(map, map.fogData);
        // Its cells are numbered as on the map the GM's page drew. An edit it
        // had not heard of yet leaves them naming other places, which players
        // would be shown. The page has drawn it already, and may never hear
        // of the edit, so it is sent both as they are: the fog first, as an
        // edit does, then the map.
        const fits = fogOperationFits(op, seen.data, map);
        if (!fits && roleIn(socket, campaignId) === 'GM') sendFogTo(socket, mapId, fog);
        if (!isOfMapAsItIs(seen.data, map)) await sendMapToGm(tx, socket, campaignId, mapId);
        if (!fits) return { stale: true };
        applyWsFogOperation(fog, op);
        await tx.map.update({ where: { id: mapId }, data: { fogData: toJson(fog) } });
        return { crossings: fogCrossings(map, fog) };
      }, {
        gmOnly: GM_ONLY,
        // Stored: answered now, whatever becomes of telling the table.
        saved: (edit) => { if ('crossings' in edit) ack?.({ ok: true }); },
        telling: (edit) => 'crossings' in edit ? tellingFogChange(io, campaignId, mapId, edit.crossings) : null,
      });
      if ('refused' in outcome) {
        refuse(outcome.refused);
      } else if ('stale' in outcome) {
        // Without an acknowledgement nothing is said: the fog and the map as they are have been sent.
        ack?.({ ok: false, error: FOG_OF_ANOTHER_MAP_MESSAGE });
      } else if (orderCrosses(campaignId, outcome.crossings)) {
        resendInitiativeSoon(campaignId);
      }
    } catch (error) {
      if (toldNotMade(socket, ack, 'fog:operation', error)) return;
      if (error instanceof FogTooLargeError) {
        refuse(error.message);
        return;
      }
      logger.error('fog:operation failed', { err: error });
      refuse(failedTo('apply fog operation'));
    }
  });

  /**
   * fog:request_state — Any campaign member requests current fog state on (re)join.
   * GM receives full fogState; players receive revealed-cell list and
   * the tokens they are sent.
   */
  socket.on('fog:request_state', async (data: { mapId: string }) => {
    try {
      if (!socket.campaignId) return;
      if (!stateRequestAllowed(socket, 'fog:request_state')) return;
      const { mapId } = data;
      if (!mapId) return;

      const { campaignId, userId } = socket;
      // Fog hides tokens from a player, and one the GM uncovered after
      // their page read the map and before it joined the table was told to
      // everyone but them. They are given what the map sends them now.
      if (await fogAskedFor(campaignId, mapId) === 'asked by a player') await tellInMapTurn(mapId, tellingFogAsked(io, campaignId, mapId, socket), { sender: userId });
    } catch (error) {
      // A map stored before the size limits can be too large for fog. Say
      // so, once per request, rather than leaving the page without fog and
      // without a reason.
      if (error instanceof FogTooLargeError) {
        socket.emit('error', { message: error.message });
        return;
      }
      logger.error('fog:request_state failed', { err: error });
    }
  });
}
