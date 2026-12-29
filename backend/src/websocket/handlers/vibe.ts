// ============================================
// Vibe tracker handler: vibe.update
// ============================================

import { Server } from 'socket.io';
import { AuthenticatedSocket } from '../auth';
import { prisma } from '../../config/database';
import { findVibePeriod, normalizeVibeSettings } from '../../utils/vibe-presets';
import { vibePeriodAudioAssetId } from '../../utils/vibeAudio';
import { lastAmbientVolume, setCampaignAmbientAudio } from '../../services/atmosphereAudio';
import { sendSystemMessage } from '../utils';
import { sentOn } from '../mapAccess';
import { toldNotMade, withinCeiling } from '../shared';
import { LIVE_CHANGE } from '../../services/changeThatWaits';
import { changeCampaignAsGm, gmEventRefusal } from '../../services/gmNow';
import logger from '../../utils/logger';
import { failedTo } from '../../utils/failedTo';

const VIBE_GM_ONLY = 'Only the GM can change the vibe';

export function registerVibeHandlers(io: Server, socket: AuthenticatedSocket): void {
  /**
   * VIBE.UPDATE - GM changes the current vibe period and its audio follows.
   * Updates campaign.currentVibe, broadcasts period data to all members, and
   * sets the period's track as the table's ambient audio (none means silence).
   */
  socket.on('vibe.update', async (data: { period: string }) => {
    let changed = false;
    try {
      if (!socket.campaignId || !socket.userId) {
        socket.emit('error', { message: 'Not authenticated to a campaign' });
        return;
      }
      if (!withinCeiling(socket, 'vibe.update')) return;

      // GM only
      if (socket.role !== 'GM') {
        socket.emit('error', { message: VIBE_GM_ONLY });
        return;
      }

      const { period } = data;

      if (!period || typeof period !== 'string') {
        socket.emit('error', { message: 'period (string) is required' });
        return;
      }

      const { campaignId, userId, role } = socket;
      const sender = sentOn(socket, { campaignId, role });

      // Fetch campaign vibe settings
      const campaign = await prisma.campaign.findUnique({
        where: { id: campaignId },
        select: { vibeSettings: true, currentVibe: true },
      });

      if (!campaign) {
        socket.emit('error', { message: 'Campaign not found' });
        return;
      }

      // Normalize settings to handle old and new formats
      const vibeSettings = normalizeVibeSettings(campaign.vibeSettings);

      // Check if vibe tracker is enabled
      if (!vibeSettings.enabled) {
        socket.emit('error', { message: 'Vibe tracker is not enabled for this campaign' });
        return;
      }

      // Find the requested period in settings
      const vibePeriod = findVibePeriod(vibeSettings, period);

      if (!vibePeriod) {
        const availablePeriods = vibeSettings.periods.map((p: { name: string }) => p.name).join(', ');
        socket.emit('error', {
          message: `Unknown vibe period '${period}'. Available: ${availablePeriods}`,
        });
        return;
      }

      // Update campaign currentVibe
      await changeCampaignAsGm(sender, (tx) =>
        tx.campaign.update({ where: { id: campaignId }, data: { currentVibe: vibePeriod.name } }), LIVE_CHANGE);
      changed = true;

      // Broadcast to all campaign members (including sender for confirmation)
      io.to(campaignId).emit('vibe.updated', {
        period: vibePeriod.name,
        hue: vibePeriod.hue,
        filter: vibePeriod.filter,
        audio: vibePeriod.audio,
        updatedBy: userId,
        timestamp: new Date().toISOString(),
      });

      // The vibe owns the soundtrack: a period with a track starts it for
      // the table, one without silences it. Older settings carried free-text
      // notes in this field; those count as no track. A dead or forbidden id
      // silences the table and tells the GM, but never blocks the switch.
      const requestedAudio = vibePeriodAudioAssetId(vibePeriod.audio);
      const volume = await lastAmbientVolume(campaignId);
      const audioResult = await setCampaignAmbientAudio(io, campaignId, userId, requestedAudio, { volume });
      if (!audioResult.ok) {
        await setCampaignAmbientAudio(io, campaignId, userId, null, { volume });
        socket.emit('error', {
          message: `The "${vibePeriod.name}" period's audio track is unavailable, so the vibe changed without audio`,
        });
      }

      // Send system message
      const periodDisplayName = vibePeriod.name.charAt(0).toUpperCase() + vibePeriod.name.slice(1);
      await sendSystemMessage(
        campaignId,
        `Time advances to ${periodDisplayName}.`,
        { userId, action: 'vibe.update', period: vibePeriod.name }
      );

      logger.info('vibe.update', { period: vibePeriod.name, userId, campaignId });
    } catch (error) {
      // Its track may have been given up on once the vibe was stored.
      if (!changed && toldNotMade(socket, null, 'vibe.update', error)) return;
      const refused = gmEventRefusal(error, VIBE_GM_ONLY);
      if (refused) {
        socket.emit('error', { message: refused });
        return;
      }
      logger.error('vibe.update failed', { err: error });
      socket.emit('error', { message: changed ? 'The vibe changed, but its audio track may not have. Choose the vibe again to set it.' : failedTo('update vibe') });
    }
  });
}
