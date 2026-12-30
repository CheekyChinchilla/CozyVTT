// ============================================
// Spirit layer handlers:
// spirit_layer.toggle / spirit_layer.style_change / spirit_layer.token.toggle
// ============================================

import { Server } from 'socket.io';
import { AuthenticatedSocket } from '../auth';
import { prisma } from '../../config/database';
import { sendSystemMessage } from '../utils';
import logger from '../../utils/logger';
import { LIVE_CHANGE } from '../../services/changeThatWaits';
import { changeCampaignAsGm, gmEventRefusal } from '../../services/gmNow';
import { isValidSpiritStyle } from '../../utils/styleAllowlists';
import { Token, broadcastMapData, keepNews, tellMap, withinCeiling, type TokenNews, toldNotMade } from '../shared';
import { readTokens, replaceToken, toJson } from '../../utils/prisma-json';
import { asItStood, type TokenAsItStood } from '../../utils/spirit-layer';
import { sentOn, withMapLockedFor, type EventRefusal } from '../mapAccess';
import { getState as getCombatState } from '../initiativeState';
import { orderFollows, resendInitiativeSoon, resendInitiativeState } from './initiative';
import { tokenNews } from '../fogTokens';
import { tableOf, toldApart } from '../readAgain';
import { noteSightChange } from '../sightChanges';
import { asPage, bestEffort } from '../utils';
import { MAP_TURN_LIMITS } from '../../utils/mapTokens';
import { createTurnQueue } from '../../utils/turnQueue';
import { within } from '../../utils/within';
import { failedTo } from '../../utils/failedTo';

const LAYER_GM_ONLY = 'Only the GM can toggle the spirit layer';
const TOGGLE_GM_ONLY = 'Only the GM can toggle token visibility';

/** The turns of the tellings of a campaign's layer: what one reads is sent before another reads it. */
const layerTellings = createTurnQueue();

/**
 * Tell a campaign's table that its spirit layer was just shown or hidden, by
 * the live switch or by the campaign's settings: the switch itself, then the
 * map and the order again, as which plane a player sees decides the tokens and
 * the combatants they are sent, and a notice in the chat. `currentMapId` is
 * the table's map as the change was saved. It never fails: the change stands.
 *
 * The switch is sent as the campaign has it by then. It may have been changed
 * again before this was told, and the pages keep what they are sent last. A
 * change that no longer stands gets no notice.
 */
export async function tellOfSpiritLayer(io: Server, campaignId: string, { visible, by, currentMapId }: { visible: boolean; by: string | undefined; currentMapId: string | null }): Promise<void> {
  // First, so that no frame of a drag goes by the plane as it was, and nothing
  // told of a map from a read made before.
  if (currentMapId) noteSightChange(currentMapId);
  toldApart(tableOf(campaignId));
  const next = await layerTellings.askFor(campaignId).turn;
  let stands: boolean;
  try {
    // For so long and no longer, as everyone who tells of the layer after this one waits for it.
    const stored = await within(
      MAP_TURN_LIMITS.tellMs, 'Reading the spirit layer again',
      prisma.campaign.findUnique({ where: { id: campaignId }, select: { spiritLayerEnabled: true } })
    ).catch((error: unknown) => {
      logger.warn('The spirit layer could not be read again; the table is told of it as it was saved', { err: error, campaignId });
      return undefined;
    });
    if (stored === null) return;
    stands = stored === undefined || stored.spiritLayerEnabled === visible;
    // The sender included, as confirmation.
    io.to(campaignId).emit('spirit_layer.toggled', { visible: stands ? visible : !visible, toggledBy: by, timestamp: new Date().toISOString() });
  } finally {
    next();
  }
  await bestEffort('spirit layer re-send', async () => {
    const campaign = await prisma.campaign.findUnique({ where: { id: campaignId }, select: { currentMapId: true } });
    if (!campaign?.currentMapId) return;
    await broadcastMapData(io, campaignId, campaign.currentMapId);
    if (getCombatState(campaignId).combatants.length > 0) await resendInitiativeState(io, campaignId);
  });
  if (!stands) return;
  await sendSystemMessage(
    campaignId,
    visible ? 'The spirit layer has been revealed...' : 'The spirit layer has been hidden.',
    { userId: by, action: 'spirit_layer.toggle', visible }
  );
}

export function registerSpiritHandlers(io: Server, socket: AuthenticatedSocket): void {
  /**
   * SPIRIT_LAYER.TOGGLE - GM toggles spirit layer visibility for the campaign.
   */
  socket.on('spirit_layer.toggle', async (data: { visible: boolean }) => {
    try {
      if (!socket.campaignId) {
        socket.emit('error', { message: 'Not authenticated to a campaign' });
        return;
      }
      if (!withinCeiling(socket, 'spirit_layer.toggle')) return;

      // GM only
      if (socket.role !== 'GM') {
        socket.emit('error', { message: LAYER_GM_ONLY });
        return;
      }

      const { visible } = data;

      if (typeof visible !== 'boolean') {
        socket.emit('error', { message: 'visible must be a boolean' });
        return;
      }

      const { campaignId, userId, role } = socket;

      const { currentMapId } = await changeCampaignAsGm(sentOn(socket, { campaignId, role }), (tx) =>
        tx.campaign.update({ where: { id: campaignId }, data: { spiritLayerEnabled: visible }, select: { currentMapId: true } }), LIVE_CHANGE);
      await tellOfSpiritLayer(io, campaignId, { visible, by: userId, currentMapId });

      logger.info('spirit_layer.toggle', { visible, userId, campaignId });
    } catch (error) {
      if (toldNotMade(socket, null, 'spirit_layer.toggle', error)) return;
      const refused = gmEventRefusal(error, LAYER_GM_ONLY);
      if (refused) {
        socket.emit('error', { message: refused });
        return;
      }
      logger.error('spirit_layer.toggle failed', { err: error });
      socket.emit('error', { message: failedTo('toggle spirit layer') });
    }
  });

  /**
   * SPIRIT_LAYER.STYLE_CHANGE - GM changes the realm atmosphere style.
   * No DB write here — the REST API already persisted it.
   */
  socket.on('spirit_layer.style_change', (data: { style: string }) => {
    if (!socket.campaignId) return;
    if (!withinCeiling(socket, 'spirit_layer.style_change')) return;
    if (socket.role !== 'GM') {
      socket.emit('error', { message: 'Only GMs can change spirit layer style' });
      return;
    }
    // Same allowlist as the REST write path: a named look or custom:#RRGGBB.
    // Every client renders the value as CSS.
    if (typeof data?.style !== 'string' || !isValidSpiritStyle(data.style)) {
      socket.emit('error', { message: 'Invalid spirit layer style' });
      return;
    }
    io.to(socket.campaignId).emit('spirit_layer.style_changed', { style: data.style });
  });

  /**
   * SPIRIT_LAYER.TOKEN.TOGGLE - GM toggles visibility of a specific token.
   * Role-filtered broadcast.
   */
  socket.on('spirit_layer.token.toggle', async (data: { mapId: string; tokenId: string; visible: boolean }) => {
    try {
      if (!socket.campaignId) {
        socket.emit('error', { message: 'Not authenticated to a campaign' });
        return;
      }
      if (!withinCeiling(socket, 'spirit_layer.token.toggle')) return;

      // GM only
      if (socket.role !== 'GM') {
        socket.emit('error', { message: TOGGLE_GM_ONLY });
        return;
      }

      const { mapId, tokenId, visible } = data;

      if (typeof mapId !== 'string' || !mapId || typeof tokenId !== 'string' || !tokenId || typeof visible !== 'boolean') {
        socket.emit('error', { message: 'mapId, tokenId, and visible (boolean) required' });
        return;
      }

      // Find and update the token, in the list as it is under the map's
      // lock, like every other write to a map's tokens, so that a move or an
      // add landing meanwhile is kept.
      const campaignId = socket.campaignId;
      const updated = await withMapLockedFor(mapId, sentOn(socket, { campaignId, role: socket.role }), async (tx): Promise<{ changed: TokenAsItStood[]; lightingEnabled: boolean; news: TokenNews } | EventRefusal> => {
        const fresh = await tx.map.findUniqueOrThrow({ where: { id: mapId }, select: { tokens: true } });
        const held = readTokens(fresh.tokens).find((t) => t.id === tokenId);
        if (!held) return { refused: 'Token not found' };
        const token: Token = { ...held, visible };
        const row = await tx.map.update({ where: { id: mapId }, data: { tokens: toJson(replaceToken(fresh.tokens, token)) } });
        return { changed: [held, token].map(asItStood), lightingEnabled: row.lightingEnabled, news: tokenNews(row, [held]) };
      }, {
        gmOnly: TOGGLE_GM_ONLY,
        // The GM's own clients get the toggle with the token. Then the GM and
        // whoever was sent the token before, or is after, get the map again
        // as they may see it (tokenNews): a player is sent the token only if
        // the map fetch would send it (visible, on their plane, in their
        // sight on a lit map), and never with the GM's notes. Nobody is, when
        // this is not the map the table is on.
        telling: (toggle) => {
          if ('refused' in toggle) return null;
          noteSightChange(mapId);
          return {
            campaignId,
            tell: (turn) => tellMap(io, campaignId, mapId, turn, { map: toggle.news }, (members, map) => {
              const token = readTokens(map.tokens).find((t) => t.id === tokenId);
              const toggled = { mapId, tokenId, visible, token, toggledBy: socket.userId, timestamp: new Date().toISOString() };
              const gms = members.map(asPage).filter((page) => page.role === 'GM');
              for (const page of gms) page.emit('spirit_layer.token.toggled', toggled);
              return new Set(gms.flatMap(({ userId }) => userId ?? []));
            }),
            missed: () => keepNews(io, campaignId, mapId, { map: toggle.news, tokens: [tokenId] }),
          };
        },
      });

      if ('refused' in updated) {
        socket.emit('error', { message: updated.refused });
        return;
      }

      // A player's token too: revealing or hiding their own spirit-plane
      // token moves them between planes, which changes what they are sent
      // of the whole order, not only an entry of that token.
      if (orderFollows(campaignId, updated, updated.changed)) resendInitiativeSoon(campaignId);

      logger.debug('spirit_layer.token.toggle', { tokenId, visible, userId: socket.userId, mapId });
    } catch (error) {
      if (toldNotMade(socket, null, 'spirit_layer.token.toggle', error)) return;
      logger.error('spirit_layer.token.toggle failed', { err: error });
      socket.emit('error', { message: failedTo('toggle token visibility') });
    }
  });
}
