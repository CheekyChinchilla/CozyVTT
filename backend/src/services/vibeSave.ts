// ============================================
// What saving the vibe periods does to the table
// ============================================
//
// Every member's page shows the periods and the vibe's tint, so a save sends
// each of them the periods as saved and the vibe they leave. The vibe owns the
// soundtrack (see atmosphereAudio), so its track follows the period in force:
// an edited period's new track plays, and a vibe that ends takes its track
// with it. A track the GM put on over the vibe from the Atmosphere panel is
// left playing.

import { Server } from 'socket.io';
import type { Prisma } from '@prisma/client';
import { prisma } from '../config/database';
import { findVibePeriod, normalizeVibeSettings } from '../utils/vibe-presets';
import { vibePeriodAudioAssetId } from '../utils/vibeAudio';
import { readJsonObject } from '../utils/prisma-json';
import { getSocketInstance } from '../websocket/utils';
import logger from '../utils/logger';
import type { VibeSettingsInput } from '../validators/campaigns';
import { lastAmbientVolume, setCampaignAmbientAudio } from './atmosphereAudio';
import { canReadAsset } from './permissions';
import { MAX_OTHER_VIBE_SETTINGS_BYTES, otherVibeSettingsBytes, replaceVibeSettingsKeepingLive } from './vibeSettingsColumn';

const VIBE_SETTINGS_TOO_LARGE = `The vibe settings may hold at most ${MAX_OTHER_VIBE_SETTINGS_BYTES / 1024} KB beside their periods`;

/**
 * Why a campaign's vibe settings are too large to save, or null when they are
 * not. Settings from before there was a limit may hold more, and are saved as
 * long as they do not grow.
 */
export async function vibeSizeRefusal(campaignId: string, settings: VibeSettingsInput): Promise<string | null> {
  const size = otherVibeSettingsBytes(settings);
  if (size <= MAX_OTHER_VIBE_SETTINGS_BYTES) return null;
  const stored = await prisma.campaign.findUnique({ where: { id: campaignId }, select: { vibeSettings: true } });
  return size <= otherVibeSettingsBytes(readJsonObject(stored?.vibeSettings) ?? {}) ? null : VIBE_SETTINGS_TOO_LARGE;
}

/**
 * Why a period's track cannot be saved, or null when each can be. A period's
 * audio names an asset the whole table fetches while that period is the vibe,
 * so the save asks the same question the ambient setter asks: may this GM
 * open this track to the room? Never as an admin, for the same reason the
 * setter refuses that.
 */
export async function vibeAudioRefusal(
  campaignId: string,
  actingUserId: string,
  settings: Pick<VibeSettingsInput, 'periods'>,
): Promise<string | null> {
  const checked = new Map<string, boolean>();
  for (const period of settings.periods) {
    if (period.audio === null) continue;
    const assetId = vibePeriodAudioAssetId(period.audio);
    let allowed = false;
    if (assetId) {
      if (checked.has(assetId)) {
        allowed = checked.get(assetId) === true;
      } else {
        const asset = await prisma.asset.findUnique({ where: { id: assetId } });
        allowed = !!asset
          && asset.type === 'AUDIO'
          && !(asset.scope === 'CAMPAIGN' && asset.campaignId !== campaignId)
          && (await canReadAsset(asset, actingUserId, false));
        checked.set(assetId, allowed);
      }
    }
    if (!allowed) return `The "${period.name}" period's audio must be an audio track available to this campaign, or none`;
  }
  return null;
}

/** A campaign's vibe and its settings, before a save and as it left them. */
interface VibeSave {
  before: { vibeSettings: Prisma.JsonValue; currentVibe: string | null };
  saved: { vibeSettings: Prisma.JsonValue; currentVibe: string | null };
}

/**
 * Store a campaign's vibe settings, for both routes that take them, in a
 * transaction that holds the campaign's row, so no switch of the vibe lands
 * between its read and its write. The stored track and weather are kept
 * (replaceVibeSettingsKeepingLive); the period in force stays the vibe under
 * its saved spelling, and the vibe ends once that period is renamed or
 * deleted. The periods' tracks must have passed vibeAudioRefusal. The caller
 * tells the table once it is saved (tellOfVibeSave).
 */
export async function storeVibeSettings(tx: Prisma.TransactionClient, campaignId: string, settings: VibeSettingsInput): Promise<VibeSave> {
  const stored = { where: { id: campaignId }, select: { vibeSettings: true, currentVibe: true } } as const;
  const before = await tx.campaign.findUniqueOrThrow(stored);
  await replaceVibeSettingsKeepingLive(tx, campaignId, settings);
  const vibeAfter = vibeAfterSave(settings, before.currentVibe);
  if (vibeAfter !== before.currentVibe) await tx.campaign.update({ where: { id: campaignId }, data: { currentVibe: vibeAfter } });
  return { before, saved: await tx.campaign.findUniqueOrThrow(stored) };
}

/** Tell the table of a save (announceVibeSave). A failure is logged: the save is stored, and the pages catch up when they next load the campaign. */
export async function tellOfVibeSave(campaignId: string, actingUserId: string, { before, saved }: VibeSave): Promise<void> {
  try {
    await announceVibeSave(getSocketInstance(), campaignId, actingUserId, before, saved);
  } catch (err) {
    logger.warn('Vibe save not broadcast', { err, campaignId });
  }
}

/**
 * The vibe a save leaves: the period in force under its saved spelling, or
 * none once it is renamed or deleted. Periods are matched ignoring case, as
 * a switch matches them, so a change only to a period's capitals keeps it in
 * force; pages match the stored name exactly, so it takes the new spelling.
 */
export function vibeAfterSave(saved: { periods: readonly { name: string }[] }, currentVibe: string | null): string | null {
  if (!currentVibe) return null;
  return findVibePeriod(saved, currentVibe)?.name ?? null;
}

/** The track the table is playing, from a campaign's stored vibe settings. */
function playingTrack(vibeSettings: Prisma.JsonValue): string | null {
  const audio = readJsonObject(vibeSettings)?.atmosphereAudio;
  if (!audio || typeof audio !== 'object' || Array.isArray(audio)) return null;
  const assetId = (audio as Record<string, unknown>).assetId;
  return typeof assetId === 'string' ? assetId : null;
}

/**
 * Tell the table about a save, and move the soundtrack with the vibe.
 *
 * `before` is the campaign as it was stored before the save, `saved` as it
 * is stored after it: its vibe and what is playing are read fresh, so a
 * switch that landed meanwhile, and the track that switch started, are left
 * as they are. Every period's track was checked before the save was stored,
 * so a refusal here is a track removed in between: the table is then
 * silenced, as a switch to that period would.
 */
export async function announceVibeSave(
  io: Server,
  campaignId: string,
  actingUserId: string,
  before: { currentVibe: string | null; vibeSettings: Prisma.JsonValue },
  saved: { currentVibe: string | null; vibeSettings: Prisma.JsonValue },
): Promise<void> {
  io.to(campaignId).emit('vibe.settings.updated', {
    campaignId,
    vibeSettings: saved.vibeSettings,
    currentVibe: saved.currentVibe,
    updatedBy: actingUserId,
    timestamp: new Date().toISOString(),
  });

  if (!before.currentVibe) return;
  const was = findVibePeriod(normalizeVibeSettings(before.vibeSettings), before.currentVibe);
  const now = saved.currentVibe ? findVibePeriod(normalizeVibeSettings(saved.vibeSettings), saved.currentVibe) : null;
  const oldTrack = was ? vibePeriodAudioAssetId(was.audio) : null;
  const newTrack = now ? vibePeriodAudioAssetId(now.audio) : null;
  const playing = playingTrack(saved.vibeSettings);
  const vibeHasTheSoundtrack = playing === null || playing === oldTrack;
  if (newTrack === oldTrack || !vibeHasTheSoundtrack || playing === newTrack) return;

  const volume = await lastAmbientVolume(campaignId);
  const result = await setCampaignAmbientAudio(io, campaignId, actingUserId, newTrack, { volume });
  if (!result.ok) await setCampaignAmbientAudio(io, campaignId, actingUserId, null, { volume });
}
