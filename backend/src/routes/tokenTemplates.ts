/**
 * Token Template API Routes
 * CRUD endpoints for reusable token templates (objects, pre-configured NPCs, etc.).
 * Mounted under /api/campaigns/:campaignId/token-templates
 */

import { Router, Response } from 'express';
import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import { AuthenticatedRequest } from '../middleware/rbac';
import { campaignGM } from '../middleware/compose';
import { oneAfterAnother } from '../middleware/oneAfterAnother';
import { prisma } from '../config/database';
import {
  CreateTokenTemplateSchema,
  UpdateTokenTemplateSchema,
  SaveTokenAsTemplateSchema,
} from '../validators/tokenTemplates';
import { TOKEN_TYPES, TOKEN_IMAGE_NOT_A_TOKEN_PICTURE_MESSAGE } from '../validators/tokens';
import { issueMessages } from '../validators/issueMessages';
import {
  campaignSystemOf, drawnOnRefused, labelledFor, packageHold, refuseDrawnEarlier, refuseLosing, statBlockConflict, statBlockCopyIn, statBlockRequest, writeHolding,
} from '../services/statBlockInCampaign';
import { hitPointsKept } from '../game-systems/registry';
import { jsonOrNull } from '../utils/prisma-json';
import { normalizeAssetUrl } from '../utils/asset-urls';
import { canReferenceAsset, isTokenPicture } from '../services/permissions';
import { gmRefusal, senderOf, writeAsGm } from '../services/gmNow';
import { answerWithLibrary } from '../services/libraryAnswer';
import { roleNow } from '../websocket/mapAccess';
import logger from '../utils/logger';
import { escapeLikePattern } from '../utils/likePattern';

const router = Router({ mergeParams: true });

const NOT_THE_TARGETS_GM = { error: 'Forbidden', message: 'You must be a GM in the target campaign to copy templates there' } as const;

/** Thrown in a copy's transaction, which it undoes, where the sender is not the target campaign's GM any more. */
class NotTheTargetsGmNow extends Error {}

// ============================================
// LIST — GET /
// Returns token templates for this campaign with search/pagination.
// GM only, like every other route here: a template carries the notes, stat
// block and hit points the map keeps from players.
// ============================================

router.get('/', campaignGM, oneAfterAnother(async (req, res) => {
  try {
    const { campaignId } = req.params;
    const { search, type, limit = '50', offset = '0' } = req.query;

    const take = Math.min(100, Math.max(1, parseInt(limit as string, 10) || 50));
    const skip = Math.max(0, parseInt(offset as string, 10) || 0);

    const where: Prisma.TokenTemplateWhereInput = { campaignId };

    if (search && typeof search === 'string') {
      // Matched as typed: a % or _ in it is not a wildcard.
      where.name = { contains: escapeLikePattern(search), mode: 'insensitive' };
    }
    if (type && typeof type === 'string' && (TOKEN_TYPES as readonly string[]).includes(type)) {
      where.type = type;
    }

    const [listed, total] = await Promise.all([
      prisma.tokenTemplate.findMany({
        where,
        orderBy: { name: 'asc' },
        take,
        skip,
        select: { id: true },
      }),
      prisma.tokenTemplate.count({ where }),
    ]);

    await answerWithLibrary(req, res, {
      table: Prisma.sql`"TokenTemplate"`,
      ids: listed.map(({ id }) => id),
      read: (batch) => prisma.tokenTemplate.findMany({ where: { id: { in: batch } } }),
      name: 'templates',
      after: { total, limit: take, offset: skip },
    });
    return res;
  } catch (error) {
    logger.error('Error listing token templates:', error);
    return res.status(500).json({ error: 'Internal Server Error', message: 'Failed to list token templates' });
  }
}, 'libraries'));

// ============================================
// GET ONE — GET /:id
// ============================================

router.get('/:id', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { campaignId, id } = req.params;

    // Another campaign's template answers as one that is not there, so the
    // answer cannot confirm an id exists.
    const template = await prisma.tokenTemplate.findFirst({ where: { id, campaignId } });
    if (!template) {
      return res.status(404).json({ error: 'Not Found', message: 'Token template not found' });
    }

    return res.json(template);
  } catch (error) {
    logger.error('Error getting token template:', error);
    return res.status(500).json({ error: 'Internal Server Error', message: 'Failed to get token template' });
  }
});

// ============================================
// CREATE — POST /
// GM only.
// ============================================

router.post('/', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { campaignId } = req.params;
    const userId = req.session.userId!;

    // A stat block names the campaign's own package or none (statBlockInCampaign).
    const campaignSystem = await campaignSystemOf(campaignId);
    const hold = packageHold(campaignSystem);
    const sent = statBlockRequest(req.body, campaignSystem);
    const refusedField = drawnOnRefused(sent, hold);
    if (refusedField !== null) return res.status(400).json(refusedField);
    const sentBlock = (sent.body as { statBlock?: unknown }).statBlock;
    refuseDrawnEarlier(hold, sentBlock, sent.drawn);
    const parsed = CreateTokenTemplateSchema.safeParse(sent.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Validation Error',
        message: issueMessages(parsed.error),
      });
    }

    const data = parsed.data;
    // An asset's address, as the creature and character routes make it, so an
    // outside address is refused here and a bare id stored in full.
    const imageUrl = data.imageUrl ? normalizeAssetUrl(data.imageUrl, 'tokens') : null;
    // A picture the GM may read: a template's picture counts as the campaign using it.
    if (!(await canReferenceAsset(imageUrl, req.session.userId!, undefined, campaignId))) {
      return res.status(403).json({ error: 'Forbidden', message: 'You do not have access to that image' });
    }
    // And only a token picture (isTokenPicture).
    if (!(await isTokenPicture(imageUrl))) {
      return res.status(400).json({ error: 'Validation Error', message: TOKEN_IMAGE_NOT_A_TOKEN_PICTURE_MESSAGE });
    }
    const template = await writeHolding(senderOf(req), hold, labelledFor(hold, sentBlock), async (db) => {
      return db.tokenTemplate.create({ data: {
        id: randomUUID(),
        name: data.name,
        imageUrl,
        type: data.type,
        disposition: data.disposition ?? null,
        displayMode: data.displayMode,
        size: data.size,
        notes: data.notes ?? null,
        // No temporary hit points where its stat block keeps none, so the template is placed as it is.
        hp: jsonOrNull(hitPointsKept(data.hp, campaignSystem, sent.stored(data.statBlock))),
        showHpBar: data.showHpBar,
        statBlock: jsonOrNull(sent.stored(data.statBlock)),
        sightRadius: data.sightRadius ?? null,
        createdById: userId,
        campaignId,
      } });
    });

    return res.status(201).json(template);
  } catch (error) {
    const refused = gmRefusal(error);
    if (refused) return res.status(refused.status).json({ error: refused.error, message: refused.message });
    const conflict = statBlockConflict(error);
    if (conflict !== null) return res.status(409).json(conflict);
    logger.error('Error creating token template:', error);
    return res.status(500).json({ error: 'Internal Server Error', message: 'Failed to create token template' });
  }
});

// ============================================
// UPDATE — PUT /:id
// GM only.
// ============================================

router.put('/:id', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { campaignId, id } = req.params;

    const existing = await prisma.tokenTemplate.findFirst({ where: { id, campaignId } });
    if (!existing) {
      return res.status(404).json({ error: 'Not Found', message: 'Token template not found' });
    }

    // Read against the stat block stored, which may name another package from before the rule (statBlockInCampaign).
    const campaignSystem = await campaignSystemOf(campaignId);
    const hold = packageHold(campaignSystem);
    const sent = statBlockRequest(req.body, campaignSystem, existing.statBlock);
    const refusedField = drawnOnRefused(sent, hold);
    if (refusedField !== null) return res.status(400).json(refusedField);
    const sentBlock = (sent.body as { statBlock?: unknown }).statBlock;
    refuseDrawnEarlier(hold, sentBlock, sent.drawn);
    const parsed = UpdateTokenTemplateSchema.safeParse(sent.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Validation Error',
        message: issueMessages(parsed.error),
      });
    }

    const data = parsed.data;
    // As on create; empty or null clears the picture.
    const nextImageUrl = data.imageUrl === undefined ? undefined : data.imageUrl ? normalizeAssetUrl(data.imageUrl, 'tokens') : null;
    // A new picture the GM may read; the one already stored may stay.
    if (nextImageUrl !== undefined && !(await canReferenceAsset(nextImageUrl, req.session.userId!, existing.imageUrl, campaignId))) {
      return res.status(403).json({ error: 'Forbidden', message: 'You do not have access to that image' });
    }
    if (nextImageUrl !== undefined && !(await isTokenPicture(nextImageUrl, existing.imageUrl))) {
      return res.status(400).json({ error: 'Validation Error', message: TOKEN_IMAGE_NOT_A_TOKEN_PICTURE_MESSAGE });
    }
    // The hit points it will have, with no temporary ones where the stat block it will have keeps none.
    const nextStatBlock = data.statBlock !== undefined ? sent.stored(data.statBlock) : existing.statBlock;
    const keptHp = hitPointsKept(data.hp !== undefined ? data.hp : existing.hp, campaignSystem, nextStatBlock);
    const updated = await writeHolding(senderOf(req), hold, labelledFor(hold, sentBlock) || labelledFor(hold, existing.statBlock), async (db) => {
      if (labelledFor(hold, sentBlock)) {
        // What it would lose, of the stat block as it is now that nothing can change it but this save.
        const now = await db.tokenTemplate.findUnique({ where: { id }, select: { statBlock: true } });
        refuseLosing(hold, sentBlock, sent.drawn, now?.statBlock);
      }
      return db.tokenTemplate.update({ where: { id }, data: {
        ...(data.name !== undefined && { name: data.name }),
        ...(nextImageUrl !== undefined && { imageUrl: nextImageUrl }),
        ...(data.type !== undefined && { type: data.type }),
        ...(data.disposition !== undefined && { disposition: data.disposition }),
        ...(data.displayMode !== undefined && { displayMode: data.displayMode }),
        ...(data.size !== undefined && { size: data.size }),
        ...(data.notes !== undefined && { notes: data.notes }),
        ...((data.hp !== undefined || keptHp !== existing.hp) && { hp: jsonOrNull(keptHp) }),
        ...(data.showHpBar !== undefined && { showHpBar: data.showHpBar }),
        ...(data.statBlock !== undefined && { statBlock: jsonOrNull(sent.stored(data.statBlock)) }),
        ...(data.sightRadius !== undefined && { sightRadius: data.sightRadius }),
      } });
    });

    return res.json(updated);
  } catch (error) {
    const refused = gmRefusal(error);
    if (refused) return res.status(refused.status).json({ error: refused.error, message: refused.message });
    const conflict = statBlockConflict(error);
    if (conflict !== null) return res.status(409).json(conflict);
    logger.error('Error updating token template:', error);
    return res.status(500).json({ error: 'Internal Server Error', message: 'Failed to update token template' });
  }
});

// ============================================
// DELETE — DELETE /:id
// GM only.
// ============================================

router.delete('/:id', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { campaignId, id } = req.params;

    const existing = await prisma.tokenTemplate.findFirst({ where: { id, campaignId } });
    if (!existing) {
      return res.status(404).json({ error: 'Not Found', message: 'Token template not found' });
    }

    // It may wait for a change of the template being made, and ends as nothing where the sender is not the GM by then.
    await writeAsGm(senderOf(req), (tx) => tx.tokenTemplate.delete({ where: { id } }));
    return res.json({ message: 'Token template deleted' });
  } catch (error) {
    const refused = gmRefusal(error);
    if (refused) return res.status(refused.status).json({ error: refused.error, message: refused.message });
    logger.error('Error deleting token template:', error);
    return res.status(500).json({ error: 'Internal Server Error', message: 'Failed to delete token template' });
  }
});

// ============================================
// SAVE TOKEN AS TEMPLATE — POST /from-token
// GM only. Saves an existing map token's configuration as a reusable template.
// ============================================

router.post('/from-token', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { campaignId } = req.params;
    const userId = req.session.userId!;

    const campaignSystem = await campaignSystemOf(campaignId);
    const hold = packageHold(campaignSystem);
    const sent = statBlockRequest(req.body, campaignSystem);
    const refusedField = drawnOnRefused(sent, hold);
    if (refusedField !== null) return res.status(400).json(refusedField);
    const sentBlock = (sent.body as { statBlock?: unknown }).statBlock;
    refuseDrawnEarlier(hold, sentBlock, sent.drawn);
    const parsed = SaveTokenAsTemplateSchema.safeParse(sent.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Validation Error',
        message: issueMessages(parsed.error),
      });
    }

    const data = parsed.data;
    // An asset's address, as the creature and character routes make it, so an
    // outside address is refused here and a bare id stored in full.
    const imageUrl = data.imageUrl ? normalizeAssetUrl(data.imageUrl, 'tokens') : null;
    // A picture the GM may read: a template's picture counts as the campaign using it.
    if (!(await canReferenceAsset(imageUrl, req.session.userId!, undefined, campaignId))) {
      return res.status(403).json({ error: 'Forbidden', message: 'You do not have access to that image' });
    }
    // And only a token picture (isTokenPicture).
    if (!(await isTokenPicture(imageUrl))) {
      return res.status(400).json({ error: 'Validation Error', message: TOKEN_IMAGE_NOT_A_TOKEN_PICTURE_MESSAGE });
    }
    const template = await writeHolding(senderOf(req), hold, labelledFor(hold, sentBlock), async (db) => {
      return db.tokenTemplate.create({ data: {
        id: randomUUID(),
        name: data.name,
        imageUrl,
        type: data.type,
        disposition: data.disposition ?? null,
        displayMode: data.displayMode,
        size: data.size,
        notes: data.notes ?? null,
        // No temporary hit points where its stat block keeps none, so the template is placed as it is.
        hp: jsonOrNull(hitPointsKept(data.hp, campaignSystem, sent.stored(data.statBlock))),
        showHpBar: data.showHpBar,
        statBlock: jsonOrNull(sent.stored(data.statBlock)),
        sightRadius: data.sightRadius ?? null,
        createdById: userId,
        campaignId,
      } });
    });

    return res.status(201).json(template);
  } catch (error) {
    const refused = gmRefusal(error);
    if (refused) return res.status(refused.status).json({ error: refused.error, message: refused.message });
    const conflict = statBlockConflict(error);
    if (conflict !== null) return res.status(409).json(conflict);
    logger.error('Error saving token as template:', error);
    return res.status(500).json({ error: 'Internal Server Error', message: 'Failed to save token as template' });
  }
});

// ============================================
// COPY TO CAMPAIGN — POST /:id/copy-to/:targetCampaignId
// GM only (must be GM in BOTH source and target campaigns).
// Duplicates template into another campaign as an independent copy.
// ============================================

router.post('/:id/copy-to/:targetCampaignId', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { campaignId, id, targetCampaignId } = req.params;
    const userId = req.session.userId!;

    // Prevent self-copy
    if (campaignId === targetCampaignId) {
      return res.status(400).json({
        error: 'Validation Error',
        message: 'Cannot copy a template to the same campaign. Use duplicate instead.',
      });
    }

    // Verify user is GM of target campaign
    const targetMembership = await prisma.campaignMembership.findUnique({
      where: { userId_campaignId: { userId, campaignId: targetCampaignId } },
    });
    if (!targetMembership || targetMembership.role !== 'GM') {
      return res.status(403).json(NOT_THE_TARGETS_GM);
    }

    // Verify target campaign exists
    const targetCampaign = await prisma.campaign.findUnique({ where: { id: targetCampaignId } });
    if (!targetCampaign) {
      return res.status(404).json({ error: 'Not Found', message: 'Target campaign not found' });
    }

    // Fetch source template
    const source = await prisma.tokenTemplate.findFirst({ where: { id, campaignId } });
    if (!source) {
      return res.status(404).json({ error: 'Not Found', message: 'Token template not found' });
    }

    // The copy stores the picture in the target campaign, which may not use
    // it yet: checked there, as any other new reference is.
    // A copy is a chance to store an older template's bare id in full.
    const imageUrl = normalizeAssetUrl(source.imageUrl, 'tokens');
    if (!(await canReferenceAsset(imageUrl, userId, undefined, targetCampaignId))) {
      return res.status(403).json({ error: 'Forbidden', message: 'You do not have access to that image' });
    }
    // And only a token picture: the copy is a new picture, held to the rule
    // as any other is (isTokenPicture).
    if (!(await isTokenPicture(imageUrl))) {
      return res.status(400).json({ error: 'Validation Error', message: TOKEN_IMAGE_NOT_A_TOKEN_PICTURE_MESSAGE });
    }

    // Checked as a stat block a request sends; one stored before a check existed is copied without its values,
    // and one naming a package the target campaign is not on names none (statBlockInCampaign).
    const hold = packageHold(targetCampaign.gameSystem);

    // Create the copy in the target campaign, from the source read again holding its package, as the last change of it left it.
    const sourceLabelled = labelledFor(hold, source.statBlock);
    const copy = await writeHolding(senderOf(req), hold, sourceLabelled, async (db) => {
      const fresh = sourceLabelled ? await db.tokenTemplate.findUnique({ where: { id: source.id }, select: { statBlock: true } }) : null;
      const statBlock = statBlockCopyIn((fresh ?? source).statBlock, targetCampaign.gameSystem);
      const made = await db.tokenTemplate.create({ data: {
        id: randomUUID(),
        name: source.name,
        imageUrl,
        type: source.type,
        disposition: source.disposition,
        displayMode: source.displayMode,
        size: source.size as Prisma.InputJsonValue,
        notes: source.notes,
        hp: jsonOrNull(hitPointsKept(source.hp, targetCampaign.gameSystem, statBlock)),
        showHpBar: source.showHpBar,
        statBlock: jsonOrNull(statBlock),
        sightRadius: source.sightRadius,
        createdById: userId,
        campaignId: targetCampaignId,
      } });
      // Their role in the target campaign, asked again as writeHolding asks it of this one.
      if ((await roleNow(db, { campaignId: targetCampaignId, userId, role: targetMembership.role, isSignedIn: null })) !== 'GM') throw new NotTheTargetsGmNow();
      return made;
    });

    return res.status(201).json(copy);
  } catch (error) {
    if (error instanceof NotTheTargetsGmNow) return res.status(403).json(NOT_THE_TARGETS_GM);
    const refused = gmRefusal(error);
    if (refused) return res.status(refused.status).json({ error: refused.error, message: refused.message });
    const conflict = statBlockConflict(error);
    if (conflict !== null) return res.status(409).json(conflict);
    logger.error('Error copying token template:', error);
    return res.status(500).json({ error: 'Internal Server Error', message: 'Failed to copy token template' });
  }
});

export default router;
