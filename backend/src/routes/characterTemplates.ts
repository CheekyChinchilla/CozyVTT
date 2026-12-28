/**
 * Character Template API Routes
 *
 * Shareable starter sheets. Any authenticated user can publish one and any
 * authenticated user can browse and copy from it — there is no scope column
 * because every template is visible to everyone by design.
 *
 * Mounted under /api/character-templates. Note this is deliberately distinct
 * from GET /api/characters/templates/:system/:name, which serves the hardcoded
 * starter presets compiled into the source.
 */

import { TOO_MUCH_WITHOUT_PLACE, sheetToCreate } from '../game-systems/createdSheet';
import { PACKAGE_RETIRED_KEY } from '../utils/rules/packageRetired';
import { Router, Response } from 'express';
import { randomUUID } from 'crypto';
import type { Prisma } from '@prisma/client';
import { AuthenticatedRequest } from '../middleware/rbac';
import { authenticated } from '../middleware/compose';
import { prisma } from '../config/database';
import {
  GAME_SYSTEM_NOT_AVAILABLE, GAME_SYSTEM_NOT_SUPPORTED, SUPPORTED_GAME_SYSTEMS,
} from '../game-systems';
import { readEnumQuery } from '../utils/queryEnum';
import { normaliseGameSystem } from '../legacy/gameSystemAliases';
import { systemEntry, type SystemEntry } from '../game-systems/registry';
import {
  validateCharacterData,
  validateFlexibleSheet,
  sheetIssues,
  sheetWithoutPlayerName,
} from '../validators/game-systems';
import { sheetUnavailable, sheetWithoutGmNotes } from '../utils/gmNotes';
import { convertedFrom, flexibleKeepingRecord, flexibleWithoutRecord } from '../game-systems/packageConversion';
import { heldPackage, heldPackages, systemIsOffered } from '../game-systems/registry';
import { changeThatWaits, notMadeAnswer } from '../services/changeThatWaits';
import { DRAWN_ON_AN_EARLIER_SYSTEM, GAME_SYSTEM_CHANGED, GameSystemChanged, drawnOn, holdToLoadedPackage, mayReadPackage } from '../services/gameSystemAccess';
import { sheetKeepingRetired, sheetWithoutRetiredEntry } from '../game-systems/retiredValues';
import { PACKAGE_FIELD_ID_PATTERN } from '../validators/game-systems/sheetLimits';
import { RETIRED_NOT_KEPT, RETIRED_PART_REFUSED } from './characters';
import { migrateLegacySheetFields } from '../utils/sheetFieldMigrations';
import {
  CreateCharacterTemplateSchema,
  UpdateCharacterTemplateSchema,
} from '../validators/characterTemplates';
import { extractAssetId, isExactAssetAddress, normalizeAssetUrl } from '../utils/asset-urls';
import { takeSheet } from '../utils/keptMeanwhile';
import { toJson } from '../utils/prisma-json';
import { TOKEN_IMAGE_NOT_A_TOKEN_PICTURE_MESSAGE } from '../validators/tokens';
import { holdOwnerCreates } from '../utils/ownerLimit';
import logger from '../utils/logger';
import { unknownGameSystemRefusal } from '../game-systems/unknownSystem';
import { escapeLikePattern } from '../utils/likePattern';
import { firstIssueMessage } from '../validators/issueMessages';

const router = Router();

/** Author fields returned alongside a template, minus anything private. */
const AUTHOR_SELECT = { id: true, displayName: true } as const;

/**
 * What the list returns for each template: everything but the sheet, which
 * GET /:id serves. A page holds up to 100 templates and every user's browser
 * loads it, so it carried up to 100 full sheets.
 */
const TEMPLATE_SUMMARY_SELECT = {
  id: true,
  name: true,
  description: true,
  gameSystem: true,
  tokenImageUrl: true,
  createdById: true,
  createdAt: true,
  updatedAt: true,
  createdBy: { select: AUTHOR_SELECT },
} as const;

/**
 * The most templates one account may publish. Every template is shown to
 * every user, so this bounds what one account can add to everyone's list. A
 * user curating a library for their table publishes tens; 500 is far above
 * that, and a template editor can still edit and delete anyone's.
 */
export const MAX_TEMPLATES_PER_USER = 500;
const TEMPLATE_LIMIT_REACHED =
  `You have already published ${MAX_TEMPLATES_PER_USER} character templates, the most one account can. ` +
  'Delete one you no longer need to make room.';

/** Refused inside the create's transaction when the author is at the ceiling. */
class TemplateLimitReached extends Error {}

/** What a save of a version of a template that has changed since it was loaded answers. */
const TEMPLATE_CHANGED = {
  error: 'Conflict',
  code: 'TEMPLATE_CHANGED',
  message: 'This template was changed after you loaded it. Load it again and make your change on the new version.',
} as const;

/**
 * May this user modify this template?
 *
 * The author always may. Otherwise an admin or a template editor may, which is
 * what makes curation possible.
 *
 * Asked as the request arrives and again in the change, which can wait
 * (holdToEditor), so both are read from the database; one who came in as no
 * administrator, as an API key does, becomes none here.
 */
async function canModifyTemplate(
  req: AuthenticatedRequest,
  createdById: string | null,
  db: Prisma.TransactionClient = prisma
): Promise<boolean> {
  const userId = req.session.userId!;
  if (createdById === userId) return true;

  const user = await db.user.findUnique({
    where: { id: userId },
    select: { templateEditor: true, platformRole: true },
  });
  return user !== null && (user.templateEditor || (req.session.platformRole === 'ADMIN' && user.platformRole === 'ADMIN'));
}

/** Thrown where one who may not modify a template any more has a change of it waiting. */
class NotItsEditorNow extends Error {}

/** Ask, in a change that has written the template, that its sender still may. Throws NotItsEditorNow otherwise. */
async function holdToEditor(tx: Prisma.TransactionClient, req: AuthenticatedRequest, createdById: string | null): Promise<void> {
  if (!(await canModifyTemplate(req, createdById, tx))) throw new NotItsEditorNow();
}

const MAY_NOT_EDIT = { error: 'Forbidden', message: 'You do not have permission to edit this template' } as const;
const MAY_NOT_DELETE = { error: 'Forbidden', message: 'You do not have permission to delete this template' } as const;

/**
 * Resolve a template's token image, rejecting anything not globally readable.
 *
 * A template is visible to every user, so its image has to be too. A USER- or
 * CAMPAIGN-scoped asset would 403 for everyone but its owner or that campaign's
 * members, leaving a broken image on a template other people are copying.
 *
 * It must be a token picture as well, as a character's must, unless it is
 * the address already stored on the template (`stored`), sent back as it is.
 *
 * Returns the normalised URL, or an error message to send back as a 400.
 */
async function resolveTemplateImage(
  tokenImageUrl: string | null | undefined,
  stored?: string | null
): Promise<{ url: string | null } | { error: string }> {
  if (!tokenImageUrl) return { url: null };

  // Every viewer's browser requests the stored address with their own
  // session, so it is an asset's own address and nothing more, or the bare id
  // it is built from: dot segments or a query could send it to another page.
  const assetId = extractAssetId(tokenImageUrl);
  if (!assetId || (assetId !== tokenImageUrl && !isExactAssetAddress(tokenImageUrl))) {
    return { error: "Token image must be an uploaded asset's own address, such as /api/assets/tokens/<id>" };
  }

  const asset = await prisma.asset.findUnique({
    where: { id: assetId },
    select: { scope: true, type: true },
  });

  if (!asset) {
    return { error: 'Token image references an asset that does not exist' };
  }

  if (asset.scope !== 'GLOBAL') {
    return {
      error:
        'A template image must be a global asset, because everyone who can see the template needs to be able to load it. Choose a global asset or leave the image empty.',
    };
  }

  const url = normalizeAssetUrl(tokenImageUrl, 'tokens');
  if (asset.type !== 'TOKEN' && !(stored !== undefined && url === stored)) {
    return { error: TOKEN_IMAGE_NOT_A_TOKEN_PICTURE_MESSAGE };
  }
  return { url };
}

/**
 * A template as it is sent: without the player's name and the GM's Notes,
 * which one published before they were left out may still hold (the name
 * also among what its conversion record kept), and a
 * Horror d100 sheet still in the shape before 1.7.0 converted, nothing
 * written, with the record that conversion gives. One of an installed game
 * system the server cannot read at the moment is sent with an empty sheet,
 * to everyone: nothing says which of its keys are a GM's or a player's name.
 */
function servedTemplate<T extends { gameSystem: string | null; data: Prisma.JsonValue }>(template: T): T {
  const { gameSystem } = template;
  if (sheetUnavailable(gameSystem)) return { ...template, data: {} };
  const conversion = systemEntry(gameSystem).sheetConversion;
  const data = conversion?.asRead(template.data) ?? template.data;
  const withoutNames = sheetWithoutPlayerName(gameSystem, sheetWithoutGmNotes(gameSystem, data));
  return { ...template, data: conversion?.withoutKeptPlayerName(withoutNames) ?? withoutNames };
}

/**
 * Validate sheet data against its game system, mirroring how characters are
 * checked, and return the sheet to store: the schema's parsed output, so a key
 * the sheet does not declare never reaches the database. A Flexible template
 * (gameSystem null) is checked against the Flexible layout, as a Flexible
 * character is; no sheet at all is an empty one.
 *
 * A Horror d100 sheet in the shape before 1.7.0 is converted to the rebuilt
 * sheet first. A template takes no conversion record from a request, whether
 * the request sent one or the conversion of what it sent wrote one: it is
 * every user's starting point, and holds no character's original values. An
 * update puts back the record of the stored template, which one an older
 * version stored keeps from its own conversion.
 *
 * Templates were published before 1.3.0, and `migrate:sheet-fields` moves only
 * characters, so a sheet still carrying that version's fields has them moved
 * where the sheet reads them first, as a character's are. Validation would
 * otherwise drop their content.
 *
 * Every user can read a template, so it never keeps the GM's Notes, which
 * are the GM's alone, or the player's name, which is the character
 * owner's: whoever saves one, a template editor included, both are left out.
 */
function validateSheet(
  gameSystem: string | null | undefined,
  data: unknown
): { ok: true; data: unknown } | { ok: false; message: string; issues?: unknown[] } {
  if (gameSystem === null || gameSystem === undefined) {
    // A record of a conversion is written by the server alone, so what the
    // request holds there is left out before it is checked; an update puts
    // back the stored one.
    const flexible = validateFlexibleSheet(flexibleWithoutRecord(data === undefined ? {} : data));
    if (flexible.success) return { ok: true, data: flexible.data };
    return {
      ok: false,
      message: 'Template data does not match the Flexible sheet layout',
      issues: sheetIssues(flexible.errors),
    };
  }

  const conversion = systemEntry(gameSystem).sheetConversion;
  const sent = conversion?.asSent(data || {}) ?? (data || {});
  const result = validateCharacterData(gameSystem, migrateLegacySheetFields(gameSystem, sent));
  if (result.success) {
    const sheet = conversion?.withoutRecord(result.data) ?? result.data;
    return { ok: true, data: sheetWithoutPlayerName(gameSystem, sheetWithoutGmNotes(gameSystem, sheet)) };
  }

  return {
    ok: false,
    message: 'Template data does not match game system schema',
    issues: result.errors.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
      code: issue.code,
    })),
  };
}

/**
 * The sheet a new template is stored with, made of the one sent (undefined for
 * none), and the record of what its package has no place for: a create from a
 * character file keeps that, as a character's does, and a template's never
 * holds a value of a part only the GM reads. Any other create is held to the
 * schema, as a save is.
 */
function sheetOfNew(
  sent: unknown, gameSystem: string | null | undefined, entry: SystemEntry, packageVersion: string | undefined,
): { ok: true; data: unknown; retired: Record<string, unknown> | null } | { ok: false; message: string; issues?: unknown[] } {
  if (entry.kind !== 'package' || sent === undefined || packageVersion === undefined) {
    const sheet = validateSheet(gameSystem, sent);
    return sheet.ok ? { ...sheet, retired: null } : sheet;
  }
  const created = sheetToCreate({
    definition: entry.definition, sent, version: packageVersion, kind: 'characterTemplate', mayWriteGmOnly: false, now: new Date().toISOString(),
  });
  if (!created.ok) return { ok: false, message: TOO_MUCH_WITHOUT_PLACE };
  const sheet = validateSheet(gameSystem, created.sheet);
  return sheet.ok ? { ...sheet, retired: created.retired } : sheet;
}

// ============================================
// LIST — GET /
// Any authenticated user. Every template is visible to everyone.
// ============================================

router.get('/', authenticated, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.session.userId!;
    const { search, mine, limit = '50', offset = '0' } = req.query;
    // 'flexible' selects the system-agnostic templates, which store null. A
    // system's value from an older version is read as its new one.
    const asked = normaliseGameSystem(req.query.gameSystem) ?? req.query.gameSystem;
    // Any system the registry holds. A disabled package is asked after below, as an id that is not installed.
    const system = readEnumQuery(asked, 'gameSystem', [...SUPPORTED_GAME_SYSTEMS, 'flexible', ...heldPackages().map(({ entry }) => entry.id)]);
    if (!system.ok) {
      return res.status(400).json({ error: 'Validation Error', message: GAME_SYSTEM_NOT_SUPPORTED });
    }
    const gameSystem = system.value;
    const held = gameSystem === undefined ? undefined : heldPackage(gameSystem);
    if (held !== undefined && !(await mayReadPackage({ userId, platformRole: req.session.platformRole }, held))) {
      return res.status(400).json({ error: 'Validation Error', message: GAME_SYSTEM_NOT_SUPPORTED });
    }

    const take = Math.min(100, Math.max(1, parseInt(limit as string, 10) || 50));
    const skip = Math.max(0, parseInt(offset as string, 10) || 0);

    const where: Record<string, unknown> = {};

    if (search && typeof search === 'string') {
      // Matched as typed: a % or _ in it is not a wildcard.
      where.name = { contains: escapeLikePattern(search), mode: 'insensitive' };
    }
    if (gameSystem !== undefined) {
      where.gameSystem = gameSystem === 'flexible' ? null : gameSystem;
    }
    if (mine === 'true') {
      where.createdById = userId;
    }

    const [templates, total] = await Promise.all([
      prisma.characterTemplate.findMany({
        where: where as never,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take,
        skip,
        select: TEMPLATE_SUMMARY_SELECT,
      }),
      prisma.characterTemplate.count({ where: where as never }),
    ]);

    return res.json({ templates, total, limit: take, offset: skip });
  } catch (error) {
    logger.error('Error listing character templates', { err: error });
    return res
      .status(500)
      .json({ error: 'Internal Server Error', message: 'Failed to list character templates' });
  }
});

// ============================================
// GET ONE — GET /:id
// ============================================

router.get('/:id', authenticated, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const template = await prisma.characterTemplate.findUnique({
      where: { id: req.params.id },
      include: { createdBy: { select: AUTHOR_SELECT } },
    });

    if (!template) {
      return res.status(404).json({ error: 'Not Found', message: 'Character template not found' });
    }

    return res.json(servedTemplate(template));
  } catch (error) {
    logger.error('Error getting character template', { err: error });
    return res
      .status(500)
      .json({ error: 'Internal Server Error', message: 'Failed to get character template' });
  }
});

// ============================================
// CREATE — POST /
// Any authenticated user may publish a template.
// ============================================

router.post('/', authenticated, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.session.userId!;

    const parsed = CreateCharacterTemplateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Validation Error',
        message: firstIssueMessage(parsed.error, 'Invalid template data'),
      });
    }
    const { name, description, tokenImageUrl, gameSystem, packageVersion } = parsed.data;

    // A template is everyone's starting point, so it takes only a system
    // that is offered: one CozyVTT ships, or an enabled package.
    if (gameSystem && !systemIsOffered(gameSystem)) {
      return res.status(400).json({ error: 'Validation Error', message: GAME_SYSTEM_NOT_SUPPORTED });
    }

    if (sheetUnavailable(gameSystem)) {
      return res.status(503).json({ error: 'Service Unavailable', message: GAME_SYSTEM_NOT_AVAILABLE });
    }

    const entry = systemEntry(gameSystem);
    const fromFile = entry.kind === 'package' && parsed.data.data !== undefined && packageVersion !== undefined;
    const sheet = sheetOfNew(takeSheet(parsed.data), gameSystem, entry, packageVersion);
    if (!sheet.ok) {
      return res
        .status(400)
        .json({ error: 'Validation Error', message: sheet.message, validationErrors: sheet.issues });
    }
    const { retired } = sheet;

    const image = await resolveTemplateImage(tokenImageUrl);
    if ('error' in image) {
      return res.status(400).json({ error: 'Validation Error', message: image.error });
    }

    const template = await changeThatWaits(userId, async (tx) => {
      await holdOwnerCreates(tx, 'character-templates', userId);
      if ((await tx.characterTemplate.count({ where: { createdById: userId } })) >= MAX_TEMPLATES_PER_USER) {
        throw new TemplateLimitReached();
      }
      const created = await tx.characterTemplate.create({
        data: {
          id: randomUUID(),
          name,
          description: description ?? null,
          gameSystem: gameSystem ?? null,
          tokenImageUrl: image.url,
          data: toJson(retired !== null && typeof sheet.data === 'object' && sheet.data !== null ? { ...sheet.data, [PACKAGE_RETIRED_KEY]: retired } : sheet.data),
          createdById: userId,
        },
        include: { createdBy: { select: AUTHOR_SELECT } },
      });
      // A package replaced while this was checked against it: nothing is created.
      await holdToLoadedPackage(tx, entry);
      return created;
    });

    return res.status(201).json(fromFile ? { ...template, valuesMoved: retired === null ? 0 : Object.keys(retired).length } : template);
  } catch (error) {
    if (error instanceof TemplateLimitReached) {
      return res.status(400).json({ error: 'Validation Error', message: TEMPLATE_LIMIT_REACHED });
    }
    if (error instanceof GameSystemChanged) return res.status(409).json(GAME_SYSTEM_CHANGED);
    const unknownSystem = unknownGameSystemRefusal(error);
    if (unknownSystem) return res.status(400).json(unknownSystem);
    const refused = notMadeAnswer(error);
    if (refused) return res.status(refused.status).json({ error: refused.error, message: refused.message });
    logger.error('Error creating character template', { err: error });
    return res
      .status(500)
      .json({ error: 'Internal Server Error', message: 'Failed to create character template' });
  }
});

/**
 * What a change of a template writes, judged against the template as it is, or
 * what it is refused with. The write waits for the template, whose sheet may be
 * large, so the route has only what this answers.
 */
async function templateEdit(req: AuthenticatedRequest) {
  const parsed = UpdateCharacterTemplateSchema.safeParse(req.body);
  if (!parsed.success) {
    return { refused: { status: 400, body: {
      error: 'Validation Error',
      message: firstIssueMessage(parsed.error, 'Invalid template data'),
    } } };
  }
  const data = parsed.data;

  const existing = await prisma.characterTemplate.findUnique({ where: { id: req.params.id } });
  if (!existing) {
    return { refused: { status: 404, body: { error: 'Not Found', message: 'Character template not found' } } };
  }

  if (!(await canModifyTemplate(req, existing.createdById))) return { refused: { status: 403, body: MAY_NOT_EDIT } };

  // A save drawn on a game system or a version the template is no longer
  // on, or naming one it was never on, is answered as a character's is.
  const drawn = drawnOn({ gameSystem: existing.gameSystem, cameFrom: convertedFrom(existing.data) }, data.gameSystem, data.data === undefined ? undefined : data.systemChecksum);
  if (drawn === 'anotherSystem') {
    return { refused: { status: 400, body: { error: 'Bad Request', message: 'Cannot change the game system of a template. Create a new template instead.' } } };
  }
  if (drawn === 'earlier') return { refused: { status: 409, body: DRAWN_ON_AN_EARLIER_SYSTEM } };

  // A save of a version that has changed since it was loaded is answered
  // as one before its sheet is checked, as a character's is. The write
  // checks the version again.
  if (data.updatedAt !== undefined && existing.updatedAt.getTime() !== new Date(data.updatedAt).getTime()) {
    return { refused: { status: 409, body: TEMPLATE_CHANGED } };
  }

  // The game system is fixed at creation, exactly as it is for a character —
  // the sheet data is only meaningful against the system it was built for.
  const entry = systemEntry(existing.gameSystem);
  // A package's sheet keeps the record of values no longer on the sheet as
  // stored when the write is made, under the package it was checked by, as
  // a character's does (routes/characters.ts).
  const sendsSheet = data.data !== undefined;
  const isPackageSheet = sendsSheet && entry.kind === 'package';
  let sheetData: unknown;
  if (sendsSheet) {
    // A sheet the server cannot read is not replaced.
    if (sheetUnavailable(existing.gameSystem)) {
      return { refused: { status: 503, body: { error: 'Service Unavailable', message: GAME_SYSTEM_NOT_AVAILABLE } } };
    }
    const sheet = validateSheet(existing.gameSystem, takeSheet(data));
    if (!sheet.ok) {
      return { refused: { status: 400, body: {
        error: 'Validation Error',
        message: sheet.message,
        validationErrors: sheet.issues,
      } } };
    }
    sheetData = entry.sheetConversion?.keepingRecord(sheet.data, existing.data)
      ?? (existing.gameSystem === null ? flexibleKeepingRecord(sheet.data, existing.data) : sheet.data);
  }
  /** The sheet stored with the record of the row as it is at the write. */
  const sheetToStore = (stored: Prisma.JsonValue): unknown => (isPackageSheet ? sheetKeepingRetired(sheetData, stored) : sheetData);

  let imageUrl: string | null | undefined;
  if (data.tokenImageUrl !== undefined) {
    const image = await resolveTemplateImage(data.tokenImageUrl, existing.tokenImageUrl);
    if ('error' in image) {
      return { refused: { status: 400, body: { error: 'Validation Error', message: image.error } } };
    }
    imageUrl = image.url;
  }

  const changes = {
    ...(data.name !== undefined && { name: data.name }),
    ...(data.description !== undefined && { description: data.description ?? null }),
    ...(sheetData !== undefined && { data: toJson(sheetToStore(existing.data)) }),
    ...(imageUrl !== undefined && { tokenImageUrl: imageUrl }),
  };
  const { gameSystem, createdById } = existing;
  return { changes, sheetToStore, isPackageSheet, entry, gameSystem, createdById, loadedAt: data.updatedAt };
}

// ============================================
// UPDATE — PUT /:id
// Author, admin, or template editor.
// ============================================

router.put('/:id', authenticated, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const asked = await templateEdit(req);
    if (asked.refused) return res.status(asked.refused.status).json(asked.refused.body);
    const { changes, sheetToStore, isPackageSheet, entry, gameSystem, createdById, loadedAt } = asked;
    const include = { createdBy: { select: AUTHOR_SELECT } } as const;
    // Written only while the template is on the game system its sheet was
    // checked against: one an administrator converted meanwhile, removing
    // its game system, is not overwritten with the old sheet.
    const stillOnSystem = { id: req.params.id, gameSystem };

    /** Writes the changes, and says whether the template was still one they could go to. */
    const write = async (tx: Prisma.TransactionClient): Promise<boolean> => {
      if (loadedAt !== undefined || !isPackageSheet) {
        // Saved only if the template is still the version the caller loaded,
        // where they name one, checked in the write itself so that of two
        // saves made from one version only the first goes through. Without
        // it, the later of two people editing a template put back everything
        // the earlier one saved.
        const { count } = await tx.characterTemplate.updateMany({
          where: { ...stillOnSystem, ...(loadedAt !== undefined && { updatedAt: new Date(loadedAt) }) },
          data: changes,
        });
        return count > 0;
      }
      // The record as the row holds it at the write, under the row's lock:
      // an update of the package landing after the read above is not put
      // back, and a template converted meanwhile is not written over.
      await tx.$queryRaw`SELECT id FROM "CharacterTemplate" WHERE id = ${stillOnSystem.id} FOR UPDATE`;
      const fresh = await tx.characterTemplate.findUniqueOrThrow({ where: { id: stillOnSystem.id }, select: { data: true, gameSystem: true } });
      if (fresh.gameSystem !== stillOnSystem.gameSystem) return false;
      await tx.characterTemplate.update({ where: { id: stillOnSystem.id }, data: { ...changes, data: toJson(sheetToStore(fresh.data)) } });
      return true;
    };
    const written = await changeThatWaits(req.session.userId, async (tx) => {
      if (!(await write(tx))) return false;
      if (isPackageSheet) await holdToLoadedPackage(tx, entry);
      await holdToEditor(tx, req, createdById);
      return true;
    });
    if (!written) return res.status(409).json(TEMPLATE_CHANGED);
    return res.json(servedTemplate(await prisma.characterTemplate.findUniqueOrThrow({ where: { id: req.params.id }, include })));
  } catch (error) {
    if (error instanceof GameSystemChanged) return res.status(409).json(GAME_SYSTEM_CHANGED);
    if (error instanceof NotItsEditorNow) return res.status(403).json(MAY_NOT_EDIT);
    const refused = notMadeAnswer(error);
    if (refused) return res.status(refused.status).json({ error: refused.error, message: refused.message });
    logger.error('Error updating character template', { err: error });
    return res
      .status(500)
      .json({ error: 'Internal Server Error', message: 'Failed to update character template' });
  }
});

// ============================================
// DISCARD — DELETE /:id/retired/:partId
// Whoever may edit the template: its author, an admin, a template editor.
// An entry of a package template's values no longer on the sheet goes
// whole; a template keeps no value of the GM's (routes/characters.ts has
// the character's route). Anyone else, and an entry not kept, is answered
// as one that is not there.
// ============================================

router.delete('/:id/retired/:partId', authenticated, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id, partId } = req.params;
    if (typeof partId !== 'string' || !PACKAGE_FIELD_ID_PATTERN.test(partId)) return res.status(400).json(RETIRED_PART_REFUSED);
    const existing = await prisma.characterTemplate.findUnique({ where: { id }, select: { createdById: true, gameSystem: true } });
    if (!existing) return res.status(404).json({ error: 'Not Found', message: 'Character template not found' });
    if (!(await canModifyTemplate(req, existing.createdById))) return res.status(404).json(RETIRED_NOT_KEPT);
    if (sheetUnavailable(existing.gameSystem)) {
      return res.status(503).json({ error: 'Service Unavailable', message: GAME_SYSTEM_NOT_AVAILABLE });
    }
    // Only a package's sheet keeps values no longer on it, as for a character.
    if (systemEntry(existing.gameSystem).kind !== 'package') return res.status(404).json(RETIRED_NOT_KEPT);
    const include = { createdBy: { select: AUTHOR_SELECT } } as const;
    const updated = await changeThatWaits(req.session.userId, async (tx) => {
      await tx.$queryRaw`SELECT id FROM "CharacterTemplate" WHERE id = ${id} FOR UPDATE`;
      const fresh = await tx.characterTemplate.findUniqueOrThrow({ where: { id }, select: { data: true, gameSystem: true } });
      if (fresh.gameSystem !== existing.gameSystem) return null;
      const discarded = sheetWithoutRetiredEntry(fresh.data, partId, true);
      if (!discarded.found) return null;
      await holdToEditor(tx, req, existing.createdById);
      return tx.characterTemplate.update({ where: { id }, data: { data: toJson(discarded.sheet) }, include });
    });
    if (updated === null) return res.status(404).json(RETIRED_NOT_KEPT);
    return res.json(servedTemplate(updated));
  } catch (error) {
    if (error instanceof NotItsEditorNow) return res.status(404).json(RETIRED_NOT_KEPT);
    const refused = notMadeAnswer(error);
    if (refused) return res.status(refused.status).json({ error: refused.error, message: refused.message });
    logger.error('Error discarding a value no longer on a template', { err: error });
    return res.status(500).json({ error: 'Internal Server Error', message: 'Failed to discard the value' });
  }
});

// ============================================
// DELETE — DELETE /:id
// Author, admin, or template editor.
// ============================================

router.delete('/:id', authenticated, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const existing = await prisma.characterTemplate.findUnique({ where: { id: req.params.id } });
    if (!existing) {
      return res.status(404).json({ error: 'Not Found', message: 'Character template not found' });
    }

    const { createdById } = existing;
    if (!(await canModifyTemplate(req, createdById))) return res.status(403).json(MAY_NOT_DELETE);

    await changeThatWaits(req.session.userId, async (tx) => {
      await tx.characterTemplate.delete({ where: { id: req.params.id } });
      await holdToEditor(tx, req, createdById);
    });
    return res.json({ message: 'Character template deleted' });
  } catch (error) {
    if (error instanceof NotItsEditorNow) return res.status(403).json(MAY_NOT_DELETE);
    const refused = notMadeAnswer(error);
    if (refused) return res.status(refused.status).json({ error: refused.error, message: refused.message });
    logger.error('Error deleting character template', { err: error });
    return res
      .status(500)
      .json({ error: 'Internal Server Error', message: 'Failed to delete character template' });
  }
});

export default router;
