import { extractAssetId } from './asset-urls';

/**
 * The pictures of tokens that a drag has shown to a member. Who may fetch a
 * token's picture is answered by the map as it is stored
 * (assetUsedInUserCampaign in services/permissions.ts), and a token being
 * carried is stored where it was picked up until it is put down: a player it
 * was carried into the sight of is sent it there, and would be refused its
 * picture. So each one a frame sends with its token is noted here for that
 * member, in that campaign, for long enough to load it.
 *
 * It is kept by the picture and not the token, so it opens nothing they were
 * not just given the address of, and tells nothing of where the token has gone
 * since.
 */
const KEPT_MS = 10 * 60_000;
/** Until when, the one noted longest ago first. */
const shownUntil = new Map<string, number>();
const keyOf = (userId: string, campaignId: string, assetId: string) => JSON.stringify([userId, campaignId, assetId]);

/** Note that a member is being sent a token with this picture by a drag's frame. */
export function noteCarriedPicture({ userId, campaignId }: { userId?: string; campaignId?: string }, imageUrl: string | null | undefined): void {
  const now = Date.now();
  for (const [key, until] of shownUntil) {
    if (until > now) break;
    shownUntil.delete(key);
  }
  const assetId = extractAssetId(imageUrl);
  if (!userId || !campaignId || !assetId) return;
  const key = keyOf(userId, campaignId, assetId);
  shownUntil.delete(key);
  shownUntil.set(key, now + KEPT_MS);
}

/** Whether a member was shown this picture so, a moment ago, in one of these campaigns. */
export function wasCarriedPicture(userId: string, campaignIds: readonly string[], assetId: string): boolean {
  return campaignIds.some((campaignId) => (shownUntil.get(keyOf(userId, campaignId, assetId)) ?? 0) > Date.now());
}
