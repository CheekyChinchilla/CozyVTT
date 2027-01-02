// ============================================
// Atmosphere handlers: atmosphere.effect.set / atmosphere.audio.set
// ============================================

import { Server } from 'socket.io';
import { AuthenticatedSocket } from '../auth';
import logger from '../../utils/logger';
import { setCampaignAmbientAudio, setCampaignAtmosphereEffect } from '../../services/atmosphereAudio';
import { ATMOSPHERE_EFFECTS } from '../../services/vibeSettingsColumn';
import { sentOn } from '../mapAccess';
import { toldNotMade, withinCeiling } from '../shared';
import { gmEventRefusal } from '../../services/gmNow';
import { ackFrom, refuseRequest } from '../ack';
import { failedTo } from '../../utils/failedTo';

const EFFECT_GM_ONLY = 'Only the GM can set atmosphere effects';
const AUDIO_GM_ONLY = 'Only the GM can control ambient audio';

export function registerAtmosphereHandlers(io: Server, socket: AuthenticatedSocket): void {
  /**
   * ATMOSPHERE.EFFECT.SET — GM sets a visual particle overlay on the map canvas.
   * Valid: 'rain' | 'mist' | 'leaves' | 'sparkles' | 'snow' | 'wind' | null (clear)
   */
  socket.on('atmosphere.effect.set', async (data: { effect: string | null }) => {
    try {
      if (!socket.campaignId) return;
      if (!withinCeiling(socket, 'atmosphere.effect.set')) return;

      if (socket.role !== 'GM') {
        socket.emit('error', { message: EFFECT_GM_ONLY });
        return;
      }

      const effect = ATMOSPHERE_EFFECTS.includes(data.effect) ? data.effect : null;

      const { campaignId, userId, role } = socket;
      await setCampaignAtmosphereEffect(sentOn(socket, { campaignId, role }), effect);

      io.to(campaignId).emit('atmosphere.effect.updated', {
        effect,
        setBy: userId,
        timestamp: new Date().toISOString(),
      });

      logger.info('atmosphere.effect.set', { effect: effect ?? 'none', userId, campaignId });
    } catch (error) {
      if (toldNotMade(socket, null, 'atmosphere.effect.set', error)) return;
      const refused = gmEventRefusal(error, EFFECT_GM_ONLY);
      if (refused) {
        socket.emit('error', { message: refused });
        return;
      }
      logger.error('atmosphere.effect.set failed', { err: error });
      socket.emit('error', { message: failedTo('set atmosphere effect') });
    }
  });

  /**
   * ATMOSPHERE.AUDIO.SET — GM queues or stops ambient audio for all players.
   * assetId: UUID of an AUDIO asset, or null to stop. Answered through an
   * acknowledgement where it has one, as the panel shows a change of the
   * volume or the loop before it is made.
   *
   * Setting a track is what opens it to the campaign: the read rule lets a
   * member fetch whatever their campaign is playing, because the sound is not
   * relayed through here, each player's browser fetches the file itself. So
   * this handler asks the same question the serving route asks, of the GM. A
   * track the GM cannot read answers the same as one that does not exist, so
   * the reply cannot be used to discover which ids are real.
   */
  socket.on('atmosphere.audio.set', async (data: { assetId: string | null; volume?: number; loop?: boolean }, ackArg?: unknown) => {
    const ack = ackFrom(ackArg);
    const refuse = (message: string) => refuseRequest(socket, ack, message);
    try {
      if (!socket.campaignId || !socket.userId) return;
      if (!withinCeiling(socket, 'atmosphere.audio.set', ack)) return;

      if (socket.role !== 'GM') {
        refuse(AUDIO_GM_ONLY);
        return;
      }

      const { campaignId, userId, role } = socket;
      const result = await setCampaignAmbientAudio(io, campaignId, userId, data.assetId ?? null, {
        sender: sentOn(socket, { campaignId, role }),
        volume: data.volume,
        loop: data.loop,
      });
      if (result.ok) ack?.({ ok: true });
      else refuse(result.message ?? failedTo('set atmosphere audio'));
    } catch (error) {
      if (toldNotMade(socket, ack, 'atmosphere.audio.set', error)) return;
      const refused = gmEventRefusal(error, AUDIO_GM_ONLY);
      if (refused) {
        refuse(refused);
        return;
      }
      logger.error('atmosphere.audio.set failed', { err: error });
      refuse(failedTo('set atmosphere audio'));
    }
  });
}
