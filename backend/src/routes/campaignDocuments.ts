// ============================================
// Campaign documents: rulebooks and handouts a GM shares with one table.
//
// Moved out of routes/campaigns.ts, which had grown to 38 endpoints. Mounted
// under /api/campaigns beside it; the paths are exactly what they were.
// ============================================

import { Router, Response } from 'express';
import { AuthenticatedRequest } from '../middleware/rbac';
import { campaignMember, campaignGM } from '../middleware/compose';
import { prisma } from '../config/database';
import { canReadAsset, mayChangeAsset } from '../services/permissions';
import { refusalOf, senderOf, writeAsGm } from '../services/gmNow';
import { LinkDocumentSchema } from '../validators/campaignDocuments';
import logger from '../utils/logger';
import { firstIssueMessage } from '../validators/issueMessages';

const router = Router();

/**
 * GET /api/campaigns/:campaignId/documents
 * The documents shared with this campaign, each with `canEdit`: whether the
 * caller may rewrite it, by the rule the edit route applies (mayChangeAsset),
 * so the page offers Edit exactly when a save would be taken.
 * Requires: Campaign membership (any role)
 */
router.get('/:campaignId/documents', campaignMember, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { campaignId } = req.params;
    const assetFields = {
      id: true,
      name: true,
      description: true,
      // How the document is shown: the server serves it by this name's
      // extension, set from what the file's bytes are.
      filename: true,
      originalName: true,
      mimeType: true,
      fileSize: true,
      createdAt: true,
      uploadedBy: { select: { id: true, displayName: true } },
      // For canEdit below; not sent.
      scope: true,
      campaignId: true,
      uploadedById: true,
    } as const;

    // Two ways a document can belong here, and the list has to show both or
    // it does not match what canReadAsset lets a member read: a document
    // shared into the campaign by link, and one created or uploaded at
    // CAMPAIGN scope for this campaign in the first place.
    const [links, own] = await Promise.all([
      prisma.campaignDocument.findMany({
        where: { campaignId },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        include: {
          asset: { select: assetFields },
          linkedBy: { select: { id: true, displayName: true } },
        },
      }),
      prisma.asset.findMany({
        where: { type: 'DOCUMENT', scope: 'CAMPAIGN', campaignId },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: assetFields,
      }),
    ]);

    const linkedIds = new Set(links.map((l) => l.assetId));
    const listed = [
      ...links.map((link) => ({
        ...link.asset,
        linkedAt: link.createdAt,
        linkedBy: link.linkedBy,
        // Shared in from elsewhere: the GM can stop sharing it.
        shared: true,
      })),
      ...own
        .filter((a) => !linkedIds.has(a.id))
        .map((a) => ({
          ...a,
          linkedAt: a.createdAt,
          linkedBy: a.uploadedBy,
          // The campaign's own document: there is no link to remove.
          shared: false,
        })),
    ];
    const userId = req.session.userId!;
    const isAdmin = req.session.platformRole === 'ADMIN';
    const documents = await Promise.all(
      listed.map(async ({ scope, campaignId: assetCampaignId, uploadedById, ...doc }) => ({
        ...doc,
        canEdit: await mayChangeAsset({ scope, campaignId: assetCampaignId, uploadedById }, userId, isAdmin),
      }))
    );

    return res.status(200).json({ documents });
  } catch (error) {
    logger.error('Error listing campaign documents', { err: error });
    return res.status(500).json({ error: 'Internal Server Error', message: 'Failed to list documents' });
  }
});

/**
 * POST /api/campaigns/:campaignId/documents
 * Share a document with this campaign. Requires: Campaign GM role
 *
 * Two checks. The GM must be able to read the asset, or linking would be a way
 * to grant a whole table access to a stranger's private file from nothing but
 * its id. And reading is not enough: the document must be the GM's own, or
 * global. A document shared into a campaign is readable by its members, and a
 * member who runs another campaign could otherwise pass it on to a table the
 * uploader never chose. That holds for an admin too: an admin can read every
 * file, so an admin who runs a table could otherwise hand anyone's private
 * document to it.
 */
router.post('/:campaignId/documents', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const parsed = LinkDocumentSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Validation Error',
        message: firstIssueMessage(parsed.error, 'Invalid request'),
      });
    }

    const { campaignId } = req.params;
    const userId = req.session.userId!;
    const { assetId } = parsed.data;

    const asset = await prisma.asset.findUnique({
      where: { id: assetId },
      select: { id: true, type: true, scope: true, uploadedById: true, campaignId: true },
    });

    // 404 for both a missing asset and one the caller may not read: the reply
    // must not confirm that a private id exists.
    if (!asset || asset.type !== 'DOCUMENT') {
      return res.status(404).json({ error: 'Not Found', message: 'Document not found' });
    }
    const isAdmin = req.session.platformRole === 'ADMIN';
    if (!(await canReadAsset(asset, userId, isAdmin))) {
      return res.status(404).json({ error: 'Not Found', message: 'Document not found' });
    }
    // 403 here, not 404: the caller can already read this one, so the id is no
    // secret from them, and the refusal should say what would be allowed.
    if (asset.scope !== 'GLOBAL' && asset.uploadedById !== userId) {
      return res.status(403).json({
        error: 'Forbidden',
        message: 'Only the person who uploaded a document can share it with a campaign',
      });
    }

    const link = await writeAsGm(senderOf(req), (tx) => tx.campaignDocument.upsert({
      where: { campaignId_assetId: { campaignId, assetId } },
      create: { campaignId, assetId, linkedById: userId },
      // Already shared: nothing to change, and not an error worth surfacing.
      update: {},
    }));

    return res.status(201).json({ link });
  } catch (error) {
    const refused = refusalOf(error);
    if (refused) return res.status(refused.status).json({ error: refused.error, message: refused.message });
    logger.error('Error linking document to campaign', { err: error });
    return res.status(500).json({ error: 'Internal Server Error', message: 'Failed to share document' });
  }
});

/**
 * DELETE /api/campaigns/:campaignId/documents/:assetId
 * Stop sharing a document with this campaign. Requires: Campaign GM role
 *
 * The document itself is untouched; only the link goes.
 */
router.delete('/:campaignId/documents/:assetId', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { count } = await writeAsGm(senderOf(req), (tx) => tx.campaignDocument.deleteMany({
      where: { campaignId: req.params.campaignId, assetId: req.params.assetId },
    }));

    if (count === 0) {
      return res.status(404).json({ error: 'Not Found', message: 'That document is not shared with this campaign' });
    }

    return res.status(200).json({ message: 'Document unshared' });
  } catch (error) {
    const refused = refusalOf(error);
    if (refused) return res.status(refused.status).json({ error: refused.error, message: refused.message });
    logger.error('Error unlinking document from campaign', { err: error });
    return res.status(500).json({ error: 'Internal Server Error', message: 'Failed to unshare document' });
  }
});

export default router;
