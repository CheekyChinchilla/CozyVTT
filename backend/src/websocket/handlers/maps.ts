// ============================================
// Map switch handler: map.change
// ============================================

import { Server } from 'socket.io';
import { AuthenticatedSocket } from '../auth';
import { prisma } from '../../config/database';
import { broadcastMapData, withinCeiling } from '../shared';
import logger from '../../utils/logger';
import { getState as getCombatState } from '../initiativeState';
import { resendInitiativeState } from './initiative';
import { failedTo } from '../../utils/failedTo';

export function registerMapHandlers(io: Server, socket: AuthenticatedSocket): void {
  /**
   * MAP.CHANGE - GM switches to a different map.
   * Broadcasts role-filtered map data to all campaign members.
   */
  socket.on('map.change', async (data: { mapId: string }) => {
    try {
      if (!socket.campaignId) return;
      if (!withinCeiling(socket, 'map.change')) return;

      // GM only
      if (socket.role !== 'GM') {
        socket.emit('error', { message: 'Only GMs can change the map' });
        return;
      }

      const { mapId } = data;
      if (!mapId) {
        socket.emit('error', { message: 'mapId required' });
        return;
      }

      const { campaignId, userId } = socket;

      // Verify map belongs to this campaign
      const map = await prisma.map.findUnique({ where: { id: mapId, campaignId }, select: { campaignId: true } });
      if (!map || map.campaignId !== campaignId) {
        socket.emit('error', { message: 'Map not found' });
        return;
      }

      // map.changed puts every client onto the map it carries, so only the
      // map the campaign is showing may be sent: a token moved to another
      // map used to switch the whole table onto that map.
      const campaign = await prisma.campaign.findUnique({ where: { id: campaignId }, select: { currentMapId: true } });
      if (campaign?.currentMapId !== mapId) {
        socket.emit('error', { message: 'Only the current map can be sent to the table; set it current first' });
        return;
      }

      // Each member gets the map as they may see it; the payload says whether
      // the spirit overlay applies to that viewer.
      await broadcastMapData(io, campaignId, mapId);
      // The plane each player is on follows the current map, and with it
      // which combatants they are sent.
      if (getCombatState(campaignId).combatants.length > 0) {
        await resendInitiativeState(io, campaignId);
      }

      logger.info('map.change', { mapId, userId, campaignId });
    } catch (error) {
      logger.error('map.change failed', { err: error });
      socket.emit('error', { message: failedTo('broadcast map change') });
    }
  });
}
