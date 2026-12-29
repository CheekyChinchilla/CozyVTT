/**
 * Creature Library API Routes
 * CRUD endpoints for creature templates — both SRD (global) and campaign-specific homebrew.
 * Mounted under /api/campaigns/:campaignId/creatures
 */

import { Router, Response, NextFunction } from 'express';
import { randomUUID } from 'crypto';
import { AuthenticatedRequest } from '../middleware/rbac';
import { campaignMember, campaignGM } from '../middleware/compose';
import { oneAfterAnother, sendRefusal, signInRefusalOf } from '../middleware/oneAfterAnother';
import { requireAuth } from '../middleware/auth';
import { prisma } from '../config/database';
import { Prisma } from '@prisma/client';
import { seedSrdCreatures, getSrdSeedStatus, SeedSourceError, type SeedResult } from '../services/creatureSeed';
import { normalizeAssetUrl } from '../utils/asset-urls';
import { canReferenceAsset, isTokenPicture } from '../services/permissions';
import { createCreatureSchema, updateCreatureSchema } from '../validators/creatures';
import { TOKEN_IMAGE_NOT_A_TOKEN_PICTURE_MESSAGE } from '../validators/tokens';
import {
  campaignSystemOf, checkedBy, labelledFor, packageHold, refuseLosing, statBlockConflict, statBlockCopyIn, statBlockWrite, writeHolding,
} from '../services/statBlockInCampaign';
import { toJson } from '../utils/prisma-json';
import { lockWaitRanOut } from '../utils/errors';
import { NOT_MADE, notMade } from '../services/changeThatWaits';
import { NotAnAdminNow } from '../services/platformAdmins';
import { readEnumQuery, readStringQueries } from '../utils/queryEnum';
import { normaliseGameSystem } from '../legacy/gameSystemAliases';
import { GAME_SYSTEM_NOT_SUPPORTED, SUPPORTED_GAME_SYSTEMS, isSupportedGameSystem } from '../game-systems';
import { refusalOf, senderOf, whoSent, writeAsGm } from '../services/gmNow';
import { answerWithLibrary } from '../services/libraryAnswer';
import logger from '../utils/logger';
import { unknownGameSystemRefusal } from '../game-systems/unknownSystem';
import { heldPackage } from '../game-systems/registry';
import { escapeLikePattern } from '../utils/likePattern';
import { failedTo, MAY_BE_MADE } from '../utils/failedTo';

const router = Router({ mergeParams: true });

/**
 * Whether this process is running a seed, so a second request answers 409
 * at once instead of fetching from Open5e again. Two seeds in different
 * processes (the command-line script, or a second backend) are kept from
 * writing a creature twice by the lock inside seedSrdCreatures.
 */
let seedInProgress = false;

/**
 * How the last seed of this process ended, and whose it was. One may take
 * longer than a proxy waits, and then goes on with nobody to answer: whoever
 * started it asks the status how it ended.
 */
let lastSeed: { userId: string | undefined; endedAt: number; outcome: ({ ok: true; message: string } & SeedResult) | { ok: false; message: string } } | null = null;

// ============================================
// SEED STATUS — GET /seed/status
// Returns whether SRD creatures have been seeded, whether the caller may
// run the import, and how the last one they started ended. Any campaign
// member can check.
// ============================================

router.get('/seed/status', campaignMember, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const status = await getSrdSeedStatus(prisma, req.params.campaignId);
    return res.json({
      ...status,
      seedInProgress,
      // Whether the caller may run the import: platform admins only.
      canSeed: req.session.platformRole === 'ADMIN',
      lastSeed: lastSeed && req.session.platformRole === 'ADMIN' && lastSeed.userId === req.session.userId
        ? { ...lastSeed.outcome, endedMsAgo: Date.now() - lastSeed.endedAt }
        : null,
    });
  } catch (error) {
    logger.error('Error checking seed status:', error);
    return res.status(500).json({ error: 'Internal Server Error', message: failedTo('check whether the SRD creatures have been imported') });
  }
});

// ============================================
// SEED SRD — POST /seed
// Fetches SRD creatures from Open5e and populates the library.
// Platform admins only. Safe to call multiple times.
// ============================================

export const SEED_ADMIN_ONLY =
  'Only an administrator can import the SRD creatures, because every campaign on this server shares them. ' +
  'Ask an administrator to import them.';

/**
 * The import writes creatures every campaign shares and fetches from Open5e
 * each time, so it is the instance's administrators' to run, not any GM's:
 * any user can be the GM of a campaign of their own. The campaign in the
 * address plays no part.
 */
function adminToSeed(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (req.session.platformRole !== 'ADMIN') {
    res.status(403).json({ error: 'Forbidden', message: SEED_ADMIN_ONLY });
    return;
  }
  next();
}

router.post('/seed', requireAuth, adminToSeed, async (req: AuthenticatedRequest, res: Response) => {
  if (seedInProgress) {
    return res.status(409).json({
      error: 'Conflict',
      message: 'The SRD creatures are already being imported. Please wait.',
    });
  }

  seedInProgress = true;
  const { userId } = req.session;
  const ended = (outcome: NonNullable<typeof lastSeed>['outcome']) => { lastSeed = { userId, endedAt: Date.now(), outcome }; };
  const failed = (status: number, error: string, message: string) => {
    ended({ ok: false, message });
    return res.status(status).json({ error, message });
  };
  try {
    const result = { message: 'SRD creatures imported', ...await seedSrdCreatures(prisma, { admin: whoSent(req) }) };
    ended({ ok: true, ...result });
    return res.json(result);
  } catch (error) {
    if (error instanceof SeedSourceError) {
      logger.warn('SRD creature import stopped', { reason: error.message });
      return failed(502, 'Bad Gateway', error.message);
    }
    if (error instanceof NotAnAdminNow) return failed(403, 'Forbidden', SEED_ADMIN_ONLY);
    const signedOut = signInRefusalOf(error);
    if (signedOut) {
      ended({ ok: false, message: signedOut.message });
      return sendRefusal(res, signedOut);
    }
    const overtaken = notMade(error);
    if (overtaken !== null) return failed(503, 'Service Unavailable', overtaken);
    logger.error('Error seeding SRD creatures:', error);
    if (lockWaitRanOut(error)) return failed(503, 'Service Unavailable', NOT_MADE.tooLong);
    return failed(500, 'Internal Server Error', 'The SRD creatures could not be imported. Check that the server can reach api.open5e.com.');
  } finally {
    seedInProgress = false;
  }
});

// ============================================
// LIST — GET /
// Returns SRD + campaign-specific templates, with search/filter support.
// GM only: a template carries the GM's notes, stat block and hit points.
// ============================================

/** Creatures whole, as each list of them has them. */
const readCreatures = (ids: string[]) => prisma.creatureTemplate.findMany({ where: { id: { in: ids } } });
const CREATURES = Prisma.sql`"CreatureTemplate"`;

router.get('/', campaignGM, oneAfterAnother('gm', async (req, res, mayStill) => {
  try {
    const { campaignId } = req.params;
    const text = readStringQueries(req.query, ['search', 'source', 'cr', 'limit', 'offset'] as const);
    if (!text.ok) {
      return res.status(400).json({ error: 'Validation Error', message: text.message });
    }
    const { search, source, cr, limit = '50', offset = '0' } = text.values;
    // A system's value from an older version is read as its new one. A
    // package is taken only when it is the campaign's own and the server
    // holds it, enabled or not: the only package a creature here may name.
    const asked = normaliseGameSystem(req.query.gameSystem) ?? req.query.gameSystem;
    const system = readEnumQuery(asked, 'gameSystem', [...SUPPORTED_GAME_SYSTEMS, ...(await campaignsOwnPackage(campaignId, asked))]);
    if (!system.ok) {
      return res.status(400).json({ error: 'Validation Error', message: GAME_SYSTEM_NOT_SUPPORTED });
    }
    const gameSystem = system.value;

    const take = Math.min(100, Math.max(1, parseInt(limit, 10) || 50));
    const skip = Math.max(0, parseInt(offset, 10) || 0);

    // Two independent scopes, so they are ANDed rather than sharing one OR:
    //  - visibility: global creatures (campaignId null) plus this campaign's own
    //  - game system: the requested system plus system-agnostic creatures
    const scopes: Array<Record<string, unknown>> = [
      { OR: [{ campaignId: null }, { campaignId }] },
    ];

    if (gameSystem) {
      // Creatures with no system recorded are usable anywhere, so they are
      // never filtered out — only creatures belonging to a *different* system
      // are excluded.
      scopes.push({ OR: [{ gameSystem }, { gameSystem: null }] });
    }

    const where: Prisma.CreatureTemplateWhereInput = { AND: scopes };

    if (search) {
      // Matched as typed: a % or _ in it is not a wildcard.
      where.name = { contains: escapeLikePattern(search), mode: 'insensitive' };
    }
    if (source) {
      where.source = source;
    }
    if (cr) {
      where.challengeRating = cr;
    }

    const [listed, total] = await Promise.all([
      prisma.creatureTemplate.findMany({
        where,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take,
        skip,
        select: { id: true },
      }),
      prisma.creatureTemplate.count({ where }),
    ]);

    await answerWithLibrary(req, res, mayStill, {
      table: CREATURES, ids: listed.map(({ id }) => id), read: readCreatures, name: 'creatures', after: { total, limit: take, offset: skip },
    });
    return res;
  } catch (error) {
    logger.error('Error listing creature templates:', error);
    return res.status(500).json({ error: 'Internal Server Error', message: failedTo('list creature templates') });
  }
}, 'libraries'));

/**
 * Whether a template may be used from this campaign.
 *
 * A template with no campaign is shipped SRD content and belongs to everyone.
 * Any other template belongs to exactly one campaign. These routes are mounted
 * under a campaign and the middleware proves only that the caller is in the
 * campaign named in the URL, so the template's own campaign has to be compared
 * as well. An id is not evidence: every token placed from a template carries
 * one.
 */
function isVisibleFromCampaign(
  template: { campaignId: string | null },
  campaignId: string
): boolean {
  return template.campaignId === null || template.campaignId === campaignId;
}

/**
 * The campaign's own package, as a list of one, when `asked` names it and
 * the server holds it, enabled or not; empty for anything else. The
 * campaign is read only for a package the server holds.
 */
async function campaignsOwnPackage(campaignId: string, asked: unknown): Promise<string[]> {
  if (heldPackage(asked) === undefined) return [];
  const campaign = await prisma.campaign.findUnique({ where: { id: campaignId }, select: { gameSystem: true } });
  return typeof asked === 'string' && campaign?.gameSystem === asked ? [asked] : [];
}

// ============================================
// GET ONE — GET /:creatureId
// ============================================

router.get('/:creatureId', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { campaignId, creatureId } = req.params;

    const template = await prisma.creatureTemplate.findUnique({
      where: { id: creatureId },
    });

    // 404 for a template of another campaign as well as one that is not there,
    // so the answer cannot confirm an id exists.
    if (!template || !isVisibleFromCampaign(template, campaignId)) {
      return res.status(404).json({ error: 'Not Found', message: 'Creature template not found' });
    }

    return res.json(template);
  } catch (error) {
    logger.error('Error getting creature template:', error);
    return res.status(500).json({ error: 'Internal Server Error', message: failedTo('get creature template') });
  }
});

// ============================================
// CREATE — POST /
// GM only. Creates a campaign-specific custom creature.
// ============================================

router.post('/', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { campaignId } = req.params;
    const userId = req.session.userId!;

    // A stat block names the campaign's own package or none (statBlockInCampaign).
    const campaignSystem = await campaignSystemOf(campaignId);
    // The package it holds to, as the registry holds it before the stat block is checked by it.
    const hold = packageHold(campaignSystem);
    // Its game system is one CozyVTT ships, the campaign's own package or none (createCreatureSchema).
    const asked = statBlockWrite(req.body, { campaignSystem, hold }, checkedBy(createCreatureSchema(campaignSystem)));
    if ('refused' in asked) return res.status(400).json(asked.refused);
    const { data, stored, carried } = asked.write;
    // A picture the GM may read: a creature's picture counts as the campaign using it.
    const imageUrl = normalizeAssetUrl(data.imageUrl || null, 'tokens');
    if (!(await canReferenceAsset(imageUrl, req.session.userId!, undefined, campaignId))) {
      return res.status(403).json({ error: 'Forbidden', message: 'You do not have access to that image' });
    }
    // And only a token picture (isTokenPicture).
    if (!(await isTokenPicture(imageUrl))) {
      return res.status(400).json({ error: 'Validation Error', message: TOKEN_IMAGE_NOT_A_TOKEN_PICTURE_MESSAGE });
    }

    const template = await writeHolding(senderOf(req), hold, carried !== null, async (db) => {
      return db.creatureTemplate.create({ data: {
        id: randomUUID(),
        name: data.name,
        gameSystem: data.gameSystem || null,
        source: 'custom',
        challengeRating: data.challengeRating || null,
        creatureType: data.creatureType || null,
        alignment: data.alignment || null,
        // Stored as the canonical /api/assets/tokens/{uuid}, matching characters
        // and maps. Clients may send either a bare asset id or a full path.
        imageUrl,
        statBlock: toJson(stored(data.statBlock)),
        size: data.size || { width: 1, height: 1 },
        disposition: data.disposition || 'hostile',
        displayMode: data.displayMode || 'pog',
        createdById: userId,
        campaignId,
      } });
    });

    return res.status(201).json(template);
  } catch (error) {
    const refused = refusalOf(error);
    if (refused) return sendRefusal(res, refused);
    const conflict = statBlockConflict(error);
    if (conflict !== null) return res.status(409).json(conflict);
    const unknownSystem = unknownGameSystemRefusal(error);
    if (unknownSystem) return res.status(400).json(unknownSystem);
    logger.error('Error creating creature template:', error);
    return res.status(500).json({ error: 'Internal Server Error', message: failedTo('create creature template', MAY_BE_MADE) });
  }
});

/**
 * What a change of a creature writes, judged against the creature as it is, or
 * what it is refused with. The write waits for the creature, whose stat block
 * may be large, so the route has only what this answers.
 */
async function creatureEdit(req: AuthenticatedRequest) {
  const { campaignId, creatureId } = req.params;

  const existing = await prisma.creatureTemplate.findUnique({
    where: { id: creatureId },
  });

  // Another campaign's creature answers as one that is not there, as the
  // GET does.
  if (!existing || !isVisibleFromCampaign(existing, campaignId)) {
    return { refused: { status: 404, body: { error: 'Not Found', message: 'Creature template not found' } } };
  }

  // Read against the stat block stored, which may name another package from before the rule (statBlockInCampaign).
  const campaignSystem = await campaignSystemOf(campaignId);
  const hold = packageHold(campaignSystem);
  const asked = statBlockWrite(req.body, { campaignSystem, hold, stored: existing.statBlock }, checkedBy(updateCreatureSchema(campaignSystem)));
  if ('refused' in asked) return { refused: { status: 400, body: asked.refused } };
  const { data, stored, drawn, carried } = asked.write;

  // Prevent editing SRD creatures
  if (existing.source === 'srd') {
    return { refused: { status: 403, body: {
      error: 'Forbidden',
      message: 'Cannot edit SRD creatures. Duplicate it first to create a custom version.',
    } } };
  }

  // Prevent editing another campaign's creatures
  if (existing.campaignId !== campaignId) {
    return { refused: { status: 403, body: { error: 'Forbidden', message: 'Cannot edit creatures from another campaign' } } };
  }

  // A new picture the GM may read; the one already stored may stay.
  const nextImageUrl = data.imageUrl === undefined ? undefined : data.imageUrl ? normalizeAssetUrl(data.imageUrl, 'tokens') : null;
  if (nextImageUrl !== undefined && !(await canReferenceAsset(nextImageUrl, req.session.userId!, existing.imageUrl, campaignId))) {
    return { refused: { status: 403, body: { error: 'Forbidden', message: 'You do not have access to that image' } } };
  }
  if (nextImageUrl !== undefined && !(await isTokenPicture(nextImageUrl, existing.imageUrl))) {
    return { refused: { status: 400, body: { error: 'Validation Error', message: TOKEN_IMAGE_NOT_A_TOKEN_PICTURE_MESSAGE } } };
  }

  const changes: Prisma.CreatureTemplateUpdateInput = {
    ...(data.name !== undefined && { name: data.name }),
    ...(data.gameSystem !== undefined && { gameSystem: data.gameSystem }),
    ...(data.challengeRating !== undefined && { challengeRating: data.challengeRating }),
    ...(data.creatureType !== undefined && { creatureType: data.creatureType }),
    ...(data.alignment !== undefined && { alignment: data.alignment }),
    // Empty string clears the image; anything else normalises to a full path.
    ...(nextImageUrl !== undefined && { imageUrl: nextImageUrl }),
    ...(data.statBlock !== undefined && { statBlock: toJson(stored(data.statBlock)) }),
    ...(data.size !== undefined && { size: data.size }),
    ...(data.disposition !== undefined && { disposition: data.disposition }),
    ...(data.displayMode !== undefined && { displayMode: data.displayMode }),
  };
  return { creatureId, hold, holds: carried !== null || labelledFor(hold, existing.statBlock), carried, drawn, changes };
}

// ============================================
// UPDATE — PUT /:creatureId
// GM only. Can only update campaign-specific creatures (not SRD).
// ============================================

router.put('/:creatureId', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const asked = await creatureEdit(req);
    if (asked.refused) return res.status(asked.refused.status).json(asked.refused.body);
    const { creatureId, hold, holds, carried, drawn, changes } = asked;

    const updated = await writeHolding(senderOf(req), hold, holds, async (db) => {
      if (carried !== null) {
        // What it would lose, of the stat block as it is now that nothing can change it but this save.
        const now = await db.creatureTemplate.findUnique({ where: { id: creatureId }, select: { statBlock: true } });
        refuseLosing(hold, carried, drawn, now?.statBlock);
      }
      return db.creatureTemplate.update({ where: { id: creatureId }, data: changes });
    });

    return res.json(updated);
  } catch (error) {
    const refused = refusalOf(error);
    if (refused) return sendRefusal(res, refused);
    const conflict = statBlockConflict(error);
    if (conflict !== null) return res.status(409).json(conflict);
    const unknownSystem = unknownGameSystemRefusal(error);
    if (unknownSystem) return res.status(400).json(unknownSystem);
    logger.error('Error updating creature template:', error);
    return res.status(500).json({ error: 'Internal Server Error', message: failedTo('update creature template') });
  }
});

// ============================================
// DELETE — DELETE /:creatureId
// GM only. Cannot delete SRD creatures.
// ============================================

router.delete('/:creatureId', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { campaignId, creatureId } = req.params;

    const existing = await prisma.creatureTemplate.findUnique({
      where: { id: creatureId },
    });

    if (!existing || !isVisibleFromCampaign(existing, campaignId)) {
      return res.status(404).json({ error: 'Not Found', message: 'Creature template not found' });
    }

    if (existing.source === 'srd') {
      return res.status(403).json({ error: 'Forbidden', message: 'Cannot delete SRD creatures' });
    }

    if (existing.campaignId !== campaignId) {
      return res.status(403).json({ error: 'Forbidden', message: 'Cannot delete creatures from another campaign' });
    }

    // It may wait for a change of the creature being made, and ends as nothing where the sender is not the GM by then.
    await writeAsGm(senderOf(req), (tx) => tx.creatureTemplate.delete({ where: { id: creatureId } }));

    return res.json({ message: 'Creature template deleted' });
  } catch (error) {
    const refused = refusalOf(error);
    if (refused) return sendRefusal(res, refused);
    logger.error('Error deleting creature template:', error);
    return res.status(500).json({ error: 'Internal Server Error', message: failedTo('delete creature template') });
  }
});

// ============================================
// DUPLICATE — POST /:creatureId/duplicate
// GM only. Copies any creature (including SRD) into a campaign-specific custom creature.
// ============================================

/** A creature to copy, without its stat block, which may be large and is read as the copy is made. */
async function creatureToCopy(creatureId: string, campaignId: string) {
  const source = await prisma.creatureTemplate.findUnique({ where: { id: creatureId } });
  if (!source || !isVisibleFromCampaign(source, campaignId)) return null;
  const campaignSystem = await campaignSystemOf(campaignId);
  const hold = packageHold(campaignSystem);
  const { statBlock, ...rest } = source;
  return { source: rest, campaignSystem, hold, labelled: labelledFor(hold, statBlock) };
}

router.post('/:creatureId/duplicate', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { campaignId, creatureId } = req.params;
    const userId = req.session.userId!;

    const copied = await creatureToCopy(creatureId, campaignId);
    if (copied === null) {
      return res.status(404).json({ error: 'Not Found', message: 'Creature template not found' });
    }
    const { source, campaignSystem, hold, labelled } = copied;

    // Duplicating an older SRD row is a chance to normalise its bare id.
    const imageUrl = normalizeAssetUrl(source.imageUrl, 'tokens');
    // The copy is a new picture, held to the rule as any other is
    // (isTokenPicture), as a token template's copy is: a creature stored
    // before the rule may hold a map picture.
    if (!(await isTokenPicture(imageUrl))) {
      return res.status(400).json({ error: 'Validation Error', message: TOKEN_IMAGE_NOT_A_TOKEN_PICTURE_MESSAGE });
    }

    // Checked as a stat block a request sends; one stored before a check existed is copied without its values,
    // and one naming another package names none (statBlockInCampaign).
    // The copy names a system CozyVTT ships, the campaign's own package, or none.
    const gameSystem = source.gameSystem === null || isSupportedGameSystem(source.gameSystem) || source.gameSystem === campaignSystem ? source.gameSystem : null;

    const duplicate = await writeHolding(senderOf(req), hold, labelled, async (db) => {
      // Read holding the package, so what is copied is the stat block as the last change of the package left it.
      const now = await db.creatureTemplate.findUnique({ where: { id: creatureId }, select: { statBlock: true } });
      if (now === null) return null;
      const statBlock = statBlockCopyIn(now.statBlock, campaignSystem);
      return db.creatureTemplate.create({ data: {
        id: randomUUID(),
        name: `${source.name} (Custom)`,
        gameSystem,
        source: 'custom',
        challengeRating: source.challengeRating,
        creatureType: source.creatureType,
        alignment: source.alignment,
        imageUrl,
        statBlock: toJson(statBlock),
        size: source.size as object,
        disposition: source.disposition,
        displayMode: source.displayMode,
        createdById: userId,
        campaignId,
      } });
    });
    if (duplicate === null) return res.status(404).json({ error: 'Not Found', message: 'Creature template not found' });

    return res.status(201).json(duplicate);
  } catch (error) {
    const refused = refusalOf(error);
    if (refused) return sendRefusal(res, refused);
    const conflict = statBlockConflict(error);
    if (conflict !== null) return res.status(409).json(conflict);
    const unknownSystem = unknownGameSystemRefusal(error);
    if (unknownSystem) return res.status(400).json(unknownSystem);
    logger.error('Error duplicating creature template:', error);
    return res.status(500).json({ error: 'Internal Server Error', message: failedTo('duplicate creature template', MAY_BE_MADE) });
  }
});

// ============================================
// FAVORITES — GET /favorites
// Returns creature IDs that the current user has favorited in this campaign.
// ============================================

router.get('/favorites/list', campaignGM, oneAfterAnother('gm', async (req, res, mayStill) => {
  try {
    const { campaignId } = req.params;
    const userId = req.session.userId!;

    const favorites = await prisma.creatureFavorite.findMany({
      // The creature filter covers rows stored before the campaign was checked
      // when they were favourited.
      where: { campaignId, userId, creature: { OR: [{ campaignId: null }, { campaignId }] } },
      select: { creatureId: true },
      orderBy: [{ creature: { name: 'asc' } }, { creatureId: 'asc' }],
    });
    const ids = favorites.map(({ creatureId }) => creatureId);

    await answerWithLibrary(req, res, mayStill, { table: CREATURES, ids, read: readCreatures, before: { favoriteIds: ids }, name: 'creatures' });
    return res;
  } catch (error) {
    logger.error('Error listing creature favorites:', error);
    return res.status(500).json({ error: 'Internal Server Error', message: failedTo('list favorites') });
  }
}, 'libraries'));

// ============================================
// FAVORITE — POST /:creatureId/favorite
// Toggle favorite for the current user in this campaign.
// ============================================

router.post('/:creatureId/favorite', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { campaignId, creatureId } = req.params;
    const userId = req.session.userId!;

    const creature = await prisma.creatureTemplate.findUnique({
      where: { id: creatureId },
      select: { campaignId: true },
    });

    if (!creature || !isVisibleFromCampaign(creature, campaignId)) {
      return res.status(404).json({ error: 'Not Found', message: 'Creature template not found' });
    }

    // Check if already favorited
    const existing = await prisma.creatureFavorite.findUnique({
      where: {
        campaignId_userId_creatureId: { campaignId, userId, creatureId },
      },
    });

    // Each write leaves the state it means whatever another click did between
    // the read and here: a second remove finds nothing, a second add finds
    // the favourite already there. Both answered 500.
    if (existing) {
      await writeAsGm(senderOf(req), (tx) => tx.creatureFavorite.deleteMany({ where: { campaignId, userId, creatureId } }));
      return res.json({ favorited: false });
    }
    await writeAsGm(senderOf(req), (tx) => tx.creatureFavorite.createMany({
      data: [{ id: randomUUID(), campaignId, userId, creatureId }],
      skipDuplicates: true,
    }));
    return res.json({ favorited: true });
  } catch (error) {
    const refused = refusalOf(error);
    if (refused) return sendRefusal(res, refused);
    logger.error('Error toggling creature favorite:', error);
    return res.status(500).json({ error: 'Internal Server Error', message: failedTo('toggle favorite', 'Reload the page to see whether it is a favorite before you try again.') });
  }
});

export default router;
