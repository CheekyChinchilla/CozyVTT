/**
 * Taking a member out of a campaign, and telling everyone it has happened.
 *
 * The GM's Remove (`DELETE /api/campaigns/:campaignId/members/:userId`) and
 * a member's own leave (`POST /api/campaigns/:campaignId/leave`) do the same
 * two things: one serializable transaction that takes the member out, then
 * the notices to their open connections and to the table. Each route says
 * its own refusals in its own words; the rules are these.
 */

import { clearCampaignFromLiveSockets, announceRosterChange, broadcastPresence, type MemberLeftReason } from '../websocket/utils';
import { rememberDeparture } from '../websocket/memberDepartures';
import type { AuthenticatedRequest } from '../middleware/rbac';
import { holdToSignIn } from '../middleware/stillAllowed';
import { changeThatWaits } from './changeThatWaits';
import { holdToGm, senderOf } from './gmNow';
import logger from '../utils/logger';

/** Why a member was not taken out: not a member, the GM, or the campaign's owner. */
export type TakeOutRefusal = 'not-member' | 'gm' | 'owner';

/**
 * Take `userId` out of the campaign: their characters in it go back to
 * their own list, and the membership is deleted. Refused, with nothing
 * changed, for someone who is not a member, for the GM, and for the owner.
 * Returns the refusal, or null once it is done.
 *
 * `reason` is the GM removing them (`removed`) or the member leaving
 * (`left`). It decides which refusal an owner sitting as GM is given: the GM
 * removing someone is told about the seat; a member leaving is told about
 * owning the campaign, since handing the seat over and asking again would
 * only be refused for that. It is also recorded, just before the delete, as
 * why they went out (websocket/memberDepartures.ts), so a tab of theirs
 * whose join reads the membership as soon as the delete is committed is told
 * it.
 *
 * Who the member is, and the change, are one serializable transaction
 * (utils/serializable.ts): a GM hand-over landing in between could otherwise
 * give this member the seat just before they were taken out, leaving the
 * campaign with no GM. Whoever asked for it with `req` is asked there to be
 * signed in still, and the GM who removes someone to be the GM
 * (services/gmNow.ts). It waits for whoever has the membership or a character
 * holding nothing (services/changeThatWaits.ts).
 */
export async function takeMemberOut(
  campaignId: string,
  userId: string,
  reason: MemberLeftReason,
  req?: AuthenticatedRequest,
): Promise<TakeOutRefusal | null> {
  const checkFirst = reason === 'left' ? 'owner' : 'gm';
  return changeThatWaits(req ? req.session.userId : userId, async (tx): Promise<TakeOutRefusal | null> => {
    if (req && reason === 'removed') await holdToGm(tx, senderOf(req));
    const membership = await tx.campaignMembership.findUnique({
      where: { userId_campaignId: { userId, campaignId } },
      select: { role: true },
    });
    if (!membership) return 'not-member';

    // The owner stays too, who is often sitting as a player after handing the
    // seat over. Taking the seat back needs a membership, and only the GM can
    // add one, so taking the owner out would shut them out of their own
    // campaign with no way in except deleting it.
    const owns = async () =>
      (await tx.campaign.findUnique({ where: { id: campaignId }, select: { ownerId: true } }))?.ownerId === userId;

    if (checkFirst === 'owner' && (await owns())) return 'owner';
    // CRITICAL: the campaign keeps its GM.
    if (membership.role === 'GM') return 'gm';
    if (checkFirst === 'gm' && (await owns())) return 'owner';

    // Delete the membership, and take their characters out of the campaign
    // with it: a character that still named the campaign stayed readable by
    // every member and editable by the GM, and each save the owner made was
    // still sent to the table they had left. In SQL, which leaves `updatedAt`
    // as it is: nothing on the sheet changes, so a save by its owner, who may
    // have it open, is not one of an older version.
    await tx.$executeRaw`UPDATE "Character" SET "campaignId" = NULL WHERE "userId" = ${userId} AND "campaignId" = ${campaignId}`;
    // Before the delete commits. Read only while the membership is absent,
    // so a transaction that is refused or run again leaves nothing wrong.
    rememberDeparture(userId, campaignId, reason);
    await tx.campaignMembership.delete({ where: { userId_campaignId: { userId, campaignId } } });
    // Their characters may have been held by a save of one for a while.
    if (req) await holdToSignIn(req, tx, { bySnapshot: true });
    return null;
  }, { serializable: true });
}

/**
 * Tell everyone a member taken out of the campaign is gone: their open
 * connections to it leave it, each told why (`reason`: the GM removed them,
 * or they left), the table is sent who is online now, and its pages refresh
 * their member lists (`roster.updated`, `member.left`). Never throws: the
 * membership is already gone.
 */
export async function tellTableMemberLeft(userId: string, campaignId: string, reason: MemberLeftReason): Promise<void> {
  // A socket caches the campaign from when it authenticated, so without this
  // the person carries on playing until they close the tab. Best-effort: a
  // socket layer that is not up must not fail the request.
  try {
    await clearCampaignFromLiveSockets(userId, campaignId, reason);
  } catch (error) {
    logger.error('A member left the campaign but their live sockets were not updated', { err: error, userId, campaignId, reason });
  }
  // Worked out after the clear, so the set no longer counts them.
  await broadcastPresence(campaignId);
  announceRosterChange(userId, [campaignId], 'member.left');
}
