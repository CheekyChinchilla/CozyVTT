import { Router, Response } from 'express';
import { AuthenticatedRequest } from '../middleware/rbac';
import { authenticated } from '../middleware/compose';
import { prisma } from '../config/database';
import { ownerStillIn, mayReadCharacter } from '../utils/characterCampaign';
import { holdCharacter, addToMemberCharacters, removeFromMemberCharacters, removeFromEveryMemberCharacters } from '../utils/memberCharacters';
import type { Prisma } from '@prisma/client';
import { normalizeAssetUrl } from '../utils/asset-urls';
import { canReferenceAsset, isTokenPicture } from '../services/permissions';
import {
  GAME_SYSTEM_NOT_AVAILABLE, GAME_SYSTEM_NOT_SUPPORTED, isSupportedGameSystem,
} from '../game-systems';
import {
  validateCharacterData,
  validateFlexibleSheet,
  validateStoredSheet,
  sheetIssues,
  applyIdentityToSheet,
  sheetNameFor,
} from '../validators/game-systems';
import { CreateCharacterSchema, UpdateCharacterSchema } from '../validators/characters';
import { TOKEN_IMAGE_NOT_A_TOKEN_PICTURE_MESSAGE } from '../validators/tokens';
import { roleNow } from '../websocket/mapAccess';
import { JudgedByWhatWas, judgedAsItIsNow } from '../services/judgedAgain';
import { broadcastToCampaign, emitCharacterUpdated, emitTokenPicturesChanged, getSocketInstance, hasSocketInstance } from '../websocket/utils';
import { tellingNews, type Token, type TokenNews } from '../websocket/shared';
import { tokenNews } from '../websocket/fogTokens';
import {
  characterForReader, clearGmNotes, hasGmNotes, isGmOf, sheetKeepingGmNotes, sheetUnavailable, sheetWithGmDefaults, sheetWithoutGmNotes,
} from '../utils/gmNotes';
import { resendInitiative } from '../websocket/handlers/initiative';
import logger from '../utils/logger';
import { unknownGameSystemRefusal } from '../game-systems/unknownSystem';
import { flexibleKeepingRecord, flexibleWithoutRecord } from '../game-systems/packageConversion';
import { cutText } from '../utils/cutText';
import { changeTokens, toJson, readJsonObject } from '../utils/prisma-json';
import { extractCharacterHp, sameCharacterHp } from '../utils/characterHp';
import { migrateLegacySheetFields } from '../utils/sheetFieldMigrations';
import { withMapsLocked } from '../utils/mapTokens';
import { systemsCompatible } from '../utils/gameSystemCompatibility';
import { WAITING_TRANSACTION } from '../services/gmNow';
import { holdOwnerCreates } from '../utils/ownerLimit';
import { getCharacterTemplate } from '../utils/character-templates';
import { FLEXIBLE_TEMPLATES } from '../utils/character-templates/flexible-templates';
import { normaliseGameSystem } from '../legacy/gameSystemAliases';
import { heldPackage, systemEntry, systemIsOffered } from '../game-systems/registry';
import { DRAWN_ON_AN_EARLIER_SYSTEM, GAME_SYSTEM_CHANGED, GameSystemChanged, drawnOn, holdToLoadedPackage, mayReadPackage } from '../services/gameSystemAccess';
import { sheetKeepingRetired, sheetWithoutRetiredEntry } from '../game-systems/retiredValues';
import { TOO_MUCH_WITHOUT_PLACE, sheetToCreate } from '../game-systems/createdSheet';
import { PACKAGE_RETIRED_KEY } from '../utils/rules/packageRetired';
import { PACKAGE_FIELD_ID_PATTERN } from '../validators/game-systems/sheetLimits';

const router = Router();

/**
 * Ask, in a transaction that has the row of `character` it waited for, that
 * the character is in the campaign the request was judged by, and that
 * `userId` may do there what `role` lets them (roleNow). Throws
 * JudgedByWhatWas otherwise.
 */
async function holdToJudgement(tx: Prisma.TransactionClient, { id, campaignId }: { id: string; campaignId: string | null }, userId: string, role: string | undefined): Promise<void> {
  const now = await tx.character.findUnique({ where: { id }, select: { campaignId: true } });
  if (now === null) return;
  if (now.campaignId !== campaignId) throw new JudgedByWhatWas();
  if (campaignId !== null && (await roleNow(tx, { campaignId, userId, role })) !== role) throw new JudgedByWhatWas();
}

/**
 * A character as its change leaves it, and the campaign that is told of it:
 * its own, while its owner is a member there. Read in the change's
 * transaction. A read that failed after it answered that nothing was saved,
 * left the table untold, and had a second try refused as out of date.
 */
async function asSaved(tx: Prisma.TransactionClient, id: string) {
  const saved = await tx.character.findUniqueOrThrow({ where: { id }, include: { campaign: { select: { id: true, name: true } } } });
  return { saved, tableId: saved.campaignId && (await ownerStillIn(saved.userId, saved.campaignId, tx)) ? saved.campaignId : null };
}

/**
 * Tell a campaign's open pages that one of its characters came, went or was
 * deleted; they refetch the roster. A character whose owner, `userId`, is not
 * in the campaign was not on its roster and is not told of: that is read in
 * the change's transaction (ownerStillIn), so nothing is read once it is
 * saved that could keep the news from them. Never throws: the change is saved.
 */
function announceCharacter(
  campaignId: string,
  action: 'character.assigned' | 'character.unassigned' | 'character.deleted',
  characterId: string,
  userId: string,
): void {
  try {
    // campaignId as every roster.updated carries it: a page follows the event
    // only for its own campaign.
    broadcastToCampaign(campaignId, 'roster.updated', { action, characterId, userId, campaignId });
  } catch (error) {
    logger.error('Failed to broadcast roster update', { err: error });
  }
}

/**
 * The answer for a sheet of an installed game system the server cannot read
 * at the moment: it can neither check the sheet nor tell which of its keys
 * are the GM's alone, so nothing changes, copies or moves it into a campaign.
 */
function systemNotAvailable(res: Response): Response {
  return res.status(503).json({ error: 'Service Unavailable', message: GAME_SYSTEM_NOT_AVAILABLE });
}

/** What a save of a version of a character that has changed since it was loaded answers. */
function characterChanged(res: Response): Response {
  return res.status(409).json({
    error: 'Conflict',
    code: 'CHARACTER_CHANGED',
    message: 'This character was changed after you loaded it. Load it again and make your change on the new version.',
  });
}

/** What a create in a campaign answers where its maker's place there changed each time the character was about to be made. */
function placeChanged(res: Response): Response {
  return res.status(409).json({
    error: 'Conflict',
    code: 'MEMBERSHIP_CHANGED',
    message: 'Your place in this campaign changed while the character was being created, so nothing was created. Try again.',
  });
}

/** What a refused Flexible sheet answers, beside the list of its problems. */
const FLEXIBLE_SHEET_REFUSED = 'Character data does not match the Flexible sheet layout';

/**
 * The most characters one account may own, copies included. Each one can be
 * up to the 1 MB body limit. A player keeps a handful and a GM who builds
 * sheets for a table in advance a few dozen; 1,000 is far above either.
 */
export const MAX_CHARACTERS_PER_USER = 1000;
const CHARACTER_LIMIT_REACHED =
  `You already have ${MAX_CHARACTERS_PER_USER} characters, the most one account can. ` +
  'Delete one you no longer need to make room.';

/** Refused inside a create's transaction when the owner is at the ceiling. */
class CharacterLimitReached extends Error {}

/** Inside a create's transaction: refuse when the owner already has the most characters allowed. */
async function roomForCharacter(tx: Prisma.TransactionClient, userId: string): Promise<void> {
  await holdOwnerCreates(tx, 'characters', userId);
  if ((await tx.character.count({ where: { userId } })) >= MAX_CHARACTERS_PER_USER) {
    throw new CharacterLimitReached();
  }
}

/** The longest a character name may be, as the create and update schemas hold it. */
const MAX_CHARACTER_NAME_LENGTH = 200;
const COPY_SUFFIX = ' (Copy)';

/** A copy's name: the original's with " (Copy)", cut so the whole stays a name the editor can save. */
export function copyName(original: string): string {
  return `${cutText(original, MAX_CHARACTER_NAME_LENGTH - COPY_SUFFIX.length)}${COPY_SUFFIX}`;
}

/** The 400 body for a character of one game system joining a campaign of another. */
function gameSystemMismatch(characterSystem: string | null | undefined, campaignSystem: string | null | undefined) {
  return {
    error: 'Game System Mismatch',
    message: `Cannot assign a ${characterSystem ?? 'flexible'} character to a ${campaignSystem ?? 'flexible'} campaign. ` +
      'Character and campaign game systems must match.',
  };
}

/**
 * What the list returns for each character: everything but the sheet, which
 * GET /:id serves. The list is unpaged, and every sheet can be up to the 1 MB
 * body limit.
 */
const CHARACTER_SUMMARY_SELECT = {
  id: true,
  userId: true,
  campaignId: true,
  gameSystem: true,
  name: true,
  tokenImageUrl: true,
  createdAt: true,
  updatedAt: true,
  campaign: { select: { id: true, name: true } },
} as const;



/**
 * Character Management Routes
 * Character Management
 */

/**
 * POST /api/characters
 * Create a new character
 * Requires: Authentication
 */
router.post('/', authenticated, judgedAsItIsNow(async (req, res) => {
  try {
    const userId = req.session.userId!;

    const parsed = CreateCharacterSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Validation Error',
        message: parsed.error.issues[0]?.message ?? 'Invalid character data',
      });
    }
    const { name, data, tokenImageUrl, gameSystem, campaignId, packageVersion } = parsed.data;

    // Determine final gameSystem value
    let finalGameSystem: string | null | undefined = gameSystem;

    // Creating straight into a campaign. The membership has to be checked here
    // and updated below, because campaign membership is recorded in two places:
    // `Character.campaignId`, and the `characterIds` array on the member's
    // `CampaignMembership`. Nearly everything a player sees reads the second —
    // the roster is built from it, and services/permissions.ts asks it whether
    // a player may move a token. Writing only the column left a character that
    // was in the campaign but invisible in it, and whose own owner could not
    // move its token. POST /:id/assign has always written both; this mirrors it.
    let membershipToJoin: { role: string } | null = null;

    if (campaignId) {
      const campaign = await prisma.campaign.findUnique({
        where: { id: campaignId },
        select: { gameSystem: true },
      });

      if (!campaign) {
        return res.status(404).json({
          error: 'Not Found',
          message: 'Campaign not found',
        });
      }

      membershipToJoin = await prisma.campaignMembership.findUnique({
        where: { userId_campaignId: { userId, campaignId } },
        select: { role: true },
      });

      // A campaign the caller is not in answers as one that is not there.
      if (!membershipToJoin) {
        return res.status(404).json({
          error: 'Not Found',
          message: 'Campaign not found',
        });
      }

      const campaignSystem = campaign.gameSystem;
      if (!gameSystem) {
        finalGameSystem = campaignSystem;
      }

      // A package that is not offered may be named only for the campaign
      // that is on it already; anywhere else it is answered as a package
      // that is not installed, before the two systems are compared.
      if (gameSystem && gameSystem !== campaignSystem && !systemIsOffered(gameSystem)) {
        return res.status(400).json({ error: 'Validation Error', message: GAME_SYSTEM_NOT_SUPPORTED });
      }

      // Created into a campaign, it joins it, so it is held to the rule that
      // assigning and accepting an invitation apply.
      if (!systemsCompatible(finalGameSystem, campaignSystem)) {
        return res.status(400).json(gameSystemMismatch(finalGameSystem, campaignSystem));
      }
    }

    // In no campaign, a character takes only a system that is offered: one
    // CozyVTT ships, or an enabled package.
    if (!campaignId && gameSystem && !systemIsOffered(gameSystem)) {
      return res.status(400).json({ error: 'Validation Error', message: GAME_SYSTEM_NOT_SUPPORTED });
    }

    if (sheetUnavailable(finalGameSystem)) return systemNotAvailable(res);

    const entry = systemEntry(finalGameSystem);
    // A package's sheet is an object keyed by the ids of its parts. Anything
    // else is refused here: the identity step below would make an object of it.
    if (entry.kind === 'package' && data !== undefined && (typeof data !== 'object' || data === null || Array.isArray(data))) {
      return res.status(400).json({
        error: 'Validation Error',
        message: 'Character data does not match game system schema',
        validationErrors: [{ path: '', message: 'A sheet is an object', code: 'custom' }],
      });
    }

    // GM's Notes, and a package's parts for the GM alone, are written only by
    // the GM of the campaign the character is created in.
    const isGm = membershipToJoin?.role === 'GM';

    // A create from a character file, which names the version of the package
    // it was exported under (`packageVersion`), keeps what the installed
    // version has no place for in the sheet's record of values no longer on
    // the sheet, so it loses nothing. Any other create is held to the schema,
    // as a save is.
    let retired: Record<string, unknown> | null = null;
    let received: unknown = data;
    const fromFile = entry.kind === 'package' && data !== undefined && packageVersion !== undefined;
    if (entry.kind === 'package' && data !== undefined && packageVersion !== undefined) {
      const created = sheetToCreate({
        definition: entry.definition, sent: data, version: packageVersion, kind: 'character', mayWriteGmOnly: isGm, now: new Date().toISOString(),
      });
      if (!created.ok) return res.status(400).json({ error: 'Validation Error', message: TOO_MUCH_WITHOUT_PLACE });
      received = created.sheet;
      retired = created.retired;
    }

    // Put the name the user typed, and their display name, into the sheet
    // itself. The sheet blob carries its own name field separate from the
    // `name` column, and nothing joined the two — so a character created as
    // "Aldra" opened showing the factory placeholder "New Character" with an
    // empty player name. Done here rather than in the modal so it also covers
    // copying a template and any API client.
    const owner = await prisma.user.findUnique({
      where: { id: userId },
      select: { displayName: true },
    });
    // A Horror d100 sheet in the shape before 1.7.0, a character file an
    // older version exported among them, is converted to the rebuilt sheet.
    // A sheet in the shape of a version before 1.3.0 has its older fields
    // moved where the sheet reads them first, since validation drops them.
    const sent = entry.sheetConversion?.asSent(received) ?? received;
    const dataWithIdentity = applyIdentityToSheet(
      finalGameSystem,
      migrateLegacySheetFields(finalGameSystem, sent) as Record<string, unknown> | undefined,
      name,
      owner?.displayName ?? ''
    );
    // What gets stored: the schema's parsed output once validated, so a key
    // the sheet does not declare never reaches the database.
    let sheetData: unknown = dataWithIdentity;

    // Validate gameSystem if provided
    if (finalGameSystem !== undefined && finalGameSystem !== null) {
      // Validate character data against schema if gameSystem is specified
      const validationResult = validateCharacterData(finalGameSystem, dataWithIdentity);
      if (!validationResult.success) {
        return res.status(400).json({
          error: 'Validation Error',
          message: 'Character data does not match game system schema',
          validationErrors: validationResult.errors.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
            code: issue.code,
          })),
        });
      }
      // A conversion record is kept as validated: the one this conversion
      // wrote, or the one the request carries, as a character file exported
      // from 1.7.0 does (legacy/sheetConversion.ts).
      sheetData = validationResult.data;
    } else if (data !== undefined) {
      // A Flexible sheet, checked as sent: the identity step above would turn
      // a string or a list into an object before it could be refused. A
      // record of a conversion is written by the server alone, so what the
      // request holds there is left out before it is checked.
      const flexible = validateFlexibleSheet(flexibleWithoutRecord(data));
      if (!flexible.success) {
        return res.status(400).json({
          error: 'Validation Error',
          message: FLEXIBLE_SHEET_REFUSED,
          validationErrors: sheetIssues(flexible.errors),
        });
      }
      sheetData = flexible.data;
    }

    // Normalize tokenImageUrl to full path if provided
    const normalizedTokenImageUrl = tokenImageUrl ? normalizeAssetUrl(tokenImageUrl, 'tokens') : null;

    // The image has to be one the caller may read. Storing an unchecked
    // reference is what let a member read a fellow member's private asset:
    // a character pointing at it counted as the campaign using it.
    if (!(await canReferenceAsset(normalizedTokenImageUrl, req.session.userId!))) {
      return res.status(403).json({ error: 'Forbidden', message: 'You do not have access to that image' });
    }
    // And only a token picture, which is what the sheet editors upload (isTokenPicture).
    if (!(await isTokenPicture(normalizedTokenImageUrl))) {
      return res.status(400).json({ error: 'Validation Error', message: TOKEN_IMAGE_NOT_A_TOKEN_PICTURE_MESSAGE });
    }

    // Anyone else's GM's Notes are not stored. A package's GM-only numbers
    // start at its defaults, whoever makes the character and from whatever.
    if (!isGm) sheetData = sheetWithoutGmNotes(finalGameSystem ?? null, sheetData);
    sheetData = sheetWithGmDefaults(entry, sheetData);
    if (retired !== null && typeof sheetData === 'object' && sheetData !== null) sheetData = { ...sheetData, [PACKAGE_RETIRED_KEY]: retired };

    // Both halves in one transaction. Written separately, a failure between
    // them would produce exactly the state this fixes: a character carrying a
    // campaignId that the campaign itself does not know about.
    const character = await prisma.$transaction(async (tx) => {
      await roomForCharacter(tx, userId);
      const created = await tx.character.create({
        data: {
          userId,
          name,
          data: toJson(sheetData),
          tokenImageUrl: normalizedTokenImageUrl,
          campaignId: campaignId || null,
          gameSystem: finalGameSystem || null,
        },
      });

      if (campaignId && membershipToJoin) {
        await addToMemberCharacters(tx, userId, campaignId, created.id);
        // Their membership's row is held from here: one taken out while this waited has none, and one who is not the GM any more writes no GM's Notes.
        const { role } = membershipToJoin;
        if ((await roleNow(tx, { campaignId, userId, role })) !== role) throw new JudgedByWhatWas();
      }
      // A package replaced while this was checked against it: nothing is created.
      await holdToLoadedPackage(tx, entry);

      return created;
    });

    // The campaign's open pages bring the new character into their roster.
    if (campaignId) announceCharacter(campaignId, 'character.assigned', character.id, userId);

    return res.status(201).json({
      message: 'Character created successfully',
      character: characterForReader(character, isGm),
      // How many values of a character file went to the record.
      ...(fromFile ? { valuesMoved: retired === null ? 0 : Object.keys(retired).length } : {}),
    });
  } catch (error) {
    if (error instanceof JudgedByWhatWas) throw error;
    if (error instanceof CharacterLimitReached) {
      return res.status(400).json({ error: 'Validation Error', message: CHARACTER_LIMIT_REACHED });
    }
    if (error instanceof GameSystemChanged) return res.status(409).json(GAME_SYSTEM_CHANGED);
    const unknownSystem = unknownGameSystemRefusal(error);
    if (unknownSystem) return res.status(400).json(unknownSystem);
    logger.error('Error creating character', { err: error });
    return res.status(500).json({
      error: 'Internal Server Error',
      message: 'Failed to create character',
    });
  }
}, placeChanged));

/**
 * GET /api/characters
 * List all characters owned by the authenticated user, without their sheets
 * (GET /:id returns one with its sheet).
 * Requires: Authentication
 */
router.get('/', authenticated, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.session.userId!;

    const characters = await prisma.character.findMany({
      where: { userId },
      select: CHARACTER_SUMMARY_SELECT,
      orderBy: {
        createdAt: 'desc',
      },
    });

    return res.status(200).json({ characters });
  } catch (error) {
    logger.error('Error fetching characters', { err: error });
    return res.status(500).json({
      error: 'Internal Server Error',
      message: 'Failed to fetch characters',
    });
  }
});

/**
 * GET /api/characters/templates/:gameSystem/:templateName
 * Get a specific character template for a game system
 * Requires: Authentication
 * NOTE: This route MUST come before GET /:id to avoid route conflicts
 */
router.get(
  '/templates/:gameSystem/:templateName',
  authenticated,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { templateName } = req.params;
      // A system's value from an older version is read as its new one.
      const gameSystem = normaliseGameSystem(req.params.gameSystem) ?? req.params.gameSystem;

      // Handle flexible templates (no game system)
      if (!gameSystem || gameSystem === 'null' || gameSystem === 'undefined') {
        // Only the names defined there: the list is a plain object, so
        // `constructor` or `__proto__` would otherwise find an inherited one.
        const template = Object.hasOwn(FLEXIBLE_TEMPLATES, templateName)
          ? FLEXIBLE_TEMPLATES[templateName]()
          : undefined;

        if (!template) {
          return res.status(404).json({
            error: 'Template Not Found',
            message: `Template '${templateName}' not found for flexible characters`,
          });
        }

        return res.status(200).json({
          message: 'Template retrieved successfully',
          ...template,
        });
      }

      // A package's starting sheets: the blank one and its presets. A
      // disabled package is answered as one that is not installed, but for
      // those whose sheets are on it.
      const held = heldPackage(gameSystem);
      if (held !== undefined) {
        if (!(await mayReadPackage({ userId: req.session.userId!, platformRole: req.session.platformRole }, held))) {
          return res.status(400).json({ error: 'Validation Error', message: GAME_SYSTEM_NOT_SUPPORTED });
        }
        const starting = held.entry.templates.all().find((template) => template.key === templateName);
        if (starting === undefined) {
          return res.status(404).json({
            error: 'Template Not Found',
            message: 'This game system has no starting sheet of that name',
          });
        }
        return res.status(200).json({
          message: 'Template retrieved successfully',
          name: starting.name,
          description: starting.description,
          gameSystem: starting.gameSystem,
          data: starting.data,
        });
      }

      // Validate game system
      if (!isSupportedGameSystem(gameSystem)) {
        return res.status(400).json({ error: 'Validation Error', message: GAME_SYSTEM_NOT_SUPPORTED });
      }

      // Get the template
      const template = getCharacterTemplate(gameSystem, templateName);

      return res.status(200).json({
        message: 'Template retrieved successfully',
        ...template,
      });
    } catch (error) {
      logger.error('Error fetching character template', { err: error });
      return res.status(500).json({
        error: 'Internal Server Error',
        message: 'Failed to fetch character template',
      });
    }
  }
);

/**
 * GET /api/characters/:id
 * Get a specific character
 * Requires: Authentication
 * Authorization: Character owner OR campaign GM (if character is in a campaign)
 */
router.get('/:id', authenticated, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.session.userId!;
    const { id } = req.params;

    const character = await prisma.character.findUnique({
      where: { id },
      include: {
        campaign: {
          select: {
            id: true,
            name: true,
          },
        },
        user: {
          select: {
            id: true,
            displayName: true,
            avatarUrl: true,
            // SECURITY: never embed `email` — this endpoint can be hit by
            // any campaign member viewing another player's character.
          },
        },
      },
    });

    if (!character) {
      return res.status(404).json({
        error: 'Not Found',
        message: 'Character not found',
      });
    }

    // The reader's place in the character's campaign: whether they may read
    // it there, and whether they are its GM, who alone is sent
    // the GM's Notes.
    const membership = character.campaignId
      ? await prisma.campaignMembership.findUnique({
          where: {
            userId_campaignId: {
              userId,
              campaignId: character.campaignId,
            },
          },
        })
      : null;
    const isGm = membership?.role === 'GM';

    // Check authorization: owner can always view
    if (character.userId === userId) {
      return res.status(200).json({ character: characterForReader(character, isGm) });
    }

    // If character is in a campaign, check if requester is a campaign member
    // All campaign members can VIEW characters, but only owner/GM can EDIT
    // Any campaign member (GM, player or spectator) can view characters in
    // the campaign, while the owner is still a member of it.
    if (character.campaignId && membership && (await ownerStillIn(character.userId, character.campaignId))) {
      return res.status(200).json({ character: characterForReader(character, isGm) });
    }

    // Anyone else is answered as if it were not there.
    return res.status(404).json({
      error: 'Not Found',
      message: 'Character not found',
    });
  } catch (error) {
    logger.error('Error fetching character', { err: error });
    return res.status(500).json({
      error: 'Internal Server Error',
      message: 'Failed to fetch character',
    });
  }
});

/**
 * GET /api/characters/:id/validate
 * Validate character data against game system schema
 * Requires: Authentication
 * Authorization: Character owner only
 */
router.get('/:id/validate', authenticated, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.session.userId!;
    const { id } = req.params;

    const character = await prisma.character.findUnique({
      where: { id },
      select: {
        id: true,
        userId: true,
        gameSystem: true,
        campaignId: true,
        data: true,
      },
    });

    if (!character) {
      return res.status(404).json({
        error: 'Not Found',
        message: 'Character not found',
      });
    }

    if (!(await mayReadCharacter(character, userId))) {
      return res.status(404).json({
        error: 'Not Found',
        message: 'Character not found',
      });
    }

    // Only character owner can validate (prevent info leakage)
    if (character.userId !== userId) {
      return res.status(403).json({
        error: 'Forbidden',
        message: 'You do not have permission to validate this character',
      });
    }

    if (sheetUnavailable(character.gameSystem)) return systemNotAvailable(res);

    // The validator reports rather than throws; a bad sheet is a 200 with
    // the reasons, as documented, since asking is not an error.
    const system = character.gameSystem;
    // Judged on the sheet as its owner is sent it: a report on the GM's
    // Notes would tell a player something of what is written there, and a
    // Horror d100 sheet still in the shape before 1.7.0 is judged converted.
    // A Flexible character (no game system) is held to the Flexible layout.
    const sentSheet = systemEntry(system).sheetConversion?.asRead(character.data) ?? character.data;
    const ownSheet = (await isGmOf(userId, character.campaignId))
      ? sentSheet
      : sheetWithoutGmNotes(system, sentSheet);
    const result = validateStoredSheet(system, ownSheet);
    if (result.success) {
      return res.status(200).json({ isValid: true });
    }
    return res.status(200).json({
      isValid: false,
      errors: result.errors.issues.map((issue) => ({
        path: issue.path.join('.') || 'root',
        message: issue.message,
        code: issue.code,
      })),
    });
  } catch (error) {
    logger.error('Error validating character', { err: error });
    return res.status(500).json({
      error: 'Internal Server Error',
      message: 'Failed to validate character',
    });
  }
});

/**
 * PUT /api/characters/:id
 * Update a character
 * Requires: Authentication
 * Authorization: Character owner OR campaign GM (if character is in a campaign)
 */
router.put('/:id', authenticated, judgedAsItIsNow(async (req, res) => {
  try {
    const userId = req.session.userId!;
    const { id } = req.params;

    const parsed = UpdateCharacterSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Validation Error',
        message: parsed.error.issues[0]?.message ?? 'Invalid character data',
      });
    }
    const { name, data, tokenImageUrl, gameSystem, systemChecksum, updatedAt: loadedAt } = parsed.data;

    // Find character first to check authorization
    const character = await prisma.character.findUnique({
      where: { id },
    });

    if (!character) {
      return res.status(404).json({
        error: 'Not Found',
        message: 'Character not found',
      });
    }

    if (!(await mayReadCharacter(character, userId))) {
      return res.status(404).json({
        error: 'Not Found',
        message: 'Character not found',
      });
    }

    // Check authorization: the owner, or the GM of the character's campaign.
    // A spectator in that campaign may not edit even their own character: a
    // token bound to it follows the sheet on every screen (its bar, its
    // downed fade, its picture), and spectators change nothing at the table.
    const membership = character.campaignId
      ? await prisma.campaignMembership.findUnique({
          where: { userId_campaignId: { userId, campaignId: character.campaignId } },
        })
      : null;
    if (membership?.role === 'SPECTATOR') {
      return res.status(403).json({
        error: 'Forbidden',
        message: 'Spectators cannot edit a character in this campaign',
      });
    }
    const isAuthorized =
      character.userId === userId ||
      (membership?.role === 'GM' && character.campaignId !== null && (await ownerStillIn(character.userId, character.campaignId)));
    // The GM of the character's campaign alone reads and writes
    // the GM's Notes.
    const isGm = membership?.role === 'GM';

    if (!isAuthorized) {
      return res.status(403).json({
        error: 'Forbidden',
        message: 'You do not have permission to edit this character',
      });
    }

    // A save names the game system its sheet was drawn on, and for a package
    // the version of the definition. Checked after the permission check, so
    // the answer tells a stranger nothing about the character. A sheet drawn
    // before an administrator removed or updated its package is answered as
    // such, for the page to carry its changes over or open the sheet again;
    // naming a system the character was never on is a change of system,
    // which no save makes. The version matters only to a sheet sent.
    const drawn = drawnOn(character, gameSystem, data === undefined ? undefined : systemChecksum);
    if (drawn === 'anotherSystem') {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'Cannot change game system after character creation. Create a new character instead.',
      });
    }
    if (drawn === 'earlier') return res.status(409).json(DRAWN_ON_AN_EARLIER_SYSTEM);

    // A sheet the server cannot read is not replaced, by the GM either. The
    // name and the picture are the row's own and may still change.
    if (data !== undefined && sheetUnavailable(character.gameSystem)) return systemNotAvailable(res);

    // A save of a version that has changed since it was loaded is answered
    // as one before its sheet is checked: an update of its package may have
    // moved a value it still holds, and the page carries its own changes
    // onto the newest version. The write checks the version again.
    if (loadedAt !== undefined && character.updatedAt.getTime() !== new Date(loadedAt).getTime()) return characterChanged(res);

    const sheetSystem = character.gameSystem;
    const entry = systemEntry(sheetSystem);
    const conversion = entry.sheetConversion;
    // A package's sheet keeps the record of values no longer on the sheet as
    // stored when the write is made, and is written only under the package it
    // was checked by: an update brings every sheet to its new version in its
    // transaction, and a sheet checked by the one it replaced is not stored.
    const isPackageSheet = data !== undefined && entry.kind === 'package';

    // Validate the sheet against its game system's schema, or the Flexible
    // layout when it has none. What gets stored is the schema's parsed output,
    // so a key the sheet does not declare never reaches the database. A sheet
    // still carrying fields from before 1.3.0 has them moved where the sheet
    // reads them first, or that would drop their content before
    // `migrate:sheet-fields` could move it.
    // A Horror d100 sheet in the shape before 1.7.0, from a tab opened
    // before the upgrade or a script, is converted to the rebuilt sheet first.
    let sheetData: unknown = data;
    // A Flexible sheet's record of a conversion is the server's: what the
    // request holds there is left out before the sheet is checked, and the
    // stored one put back below.
    const sent = conversion?.asSent(data) ?? (sheetSystem === null ? flexibleWithoutRecord(data) : data);
    if (data !== undefined) {
      const validationResult = validateStoredSheet(sheetSystem, migrateLegacySheetFields(sheetSystem, sent));
      if (!validationResult.success) {
        return res.status(400).json({
          error: 'Validation Error',
          message: sheetSystem ? 'Character data does not match game system schema' : FLEXIBLE_SHEET_REFUSED,
          validationErrors: sheetIssues(validationResult.errors),
        });
      }
      sheetData = validationResult.data;
    }

    // Build update data
    const updateData: {
      name?: string;
      data?: Prisma.InputJsonValue;
      tokenImageUrl?: string | null;
    } = {};
    if (name !== undefined) updateData.name = name;
    // A save by anyone but the GM keeps the GM's Notes as stored,
    // whatever it sent for them.
    const keepsGmNotes = data !== undefined && !isGm && hasGmNotes(character.gameSystem);
    // Every save keeps the stored conversion record (an older version's,
    // legacy/sheetConversion.ts, or a Flexible sheet's from a removed game
    // system package, game-systems/packageConversion.ts), and a package
    // sheet's record of values no longer on the sheet, whoever saves and
    // whatever the request sent for it, and writes none the stored sheet does
    // not have.
    const sheetToStore = (storedData: Prisma.JsonValue) => {
      const withRecord = conversion?.keepingRecord(sheetData, storedData)
        ?? (sheetSystem === null ? flexibleKeepingRecord(sheetData, storedData) : sheetData);
      const withNotes = keepsGmNotes ? sheetKeepingGmNotes(character.gameSystem, withRecord, storedData) : withRecord;
      return isPackageSheet ? sheetKeepingRetired(withNotes, storedData) : withNotes;
    };
    if (data !== undefined) {
      updateData.data = toJson(sheetToStore(character.data));
    }

    // Keep the `name` column in step with the name typed on the sheet.
    //
    // A character carries its name twice — the column, which the gallery, the
    // roster and the editor's title bar read, and a field inside the sheet blob,
    // which is what the sheet's own input edits. Renaming on the sheet updated
    // only the blob, so everything outside the sheet went on showing the name
    // the character was created with. The sheet is the thing the user typed
    // into, so it wins; an explicit `name` in the request still takes priority.
    if (name === undefined && data !== undefined && character.gameSystem) {
      const sheetName = sheetNameFor(character.gameSystem, sheetData as Record<string, unknown>);
      if (sheetName && sheetName !== character.name) {
        updateData.name = sheetName;
      }
    }
    if (tokenImageUrl !== undefined) {
      // Normalize tokenImageUrl to full path (or null), and check what is stored
      const normalizedTokenImageUrl = tokenImageUrl ? normalizeAssetUrl(tokenImageUrl, 'tokens') : null;
      // The picture already on the sheet may be sent back as it is.
      if (!(await canReferenceAsset(normalizedTokenImageUrl, req.session.userId!, character.tokenImageUrl))) {
        return res.status(403).json({ error: 'Forbidden', message: 'You do not have access to that image' });
      }
      if (!(await isTokenPicture(normalizedTokenImageUrl, character.tokenImageUrl))) {
        return res.status(400).json({ error: 'Validation Error', message: TOKEN_IMAGE_NOT_A_TOKEN_PICTURE_MESSAGE });
      }
      updateData.tokenImageUrl = normalizedTokenImageUrl;
    }

    // Each write is made only while the character is on the game system its
    // sheet was checked against: an administrator removing the system
    // converts it to a Flexible sheet, and a save of the old sheet that
    // reached the write after that is refused, as a stale one is. And only
    // while the character is in the campaign, and the sender has the role
    // there, that the request was judged by (holdToJudgement).
    const stillOnSystem = { id, gameSystem: character.gameSystem };
    let change: Awaited<ReturnType<typeof asSaved>> | null;
    if (loadedAt !== undefined) {
      // Saved only if the character is still the version the caller loaded.
      // Checked in the write itself, so a change landing after the read above
      // is caught too. Without it, a sheet open while the GM took hit points
      // put the old number back on its next save.
      change = await prisma.$transaction(async (tx) => {
        const written = await tx.character.updateMany({
          where: { ...stillOnSystem, updatedAt: new Date(loadedAt) },
          data: updateData,
        });
        await holdToJudgement(tx, character, userId, membership?.role);
        if (written.count === 0) return null;
        if (isPackageSheet) await holdToLoadedPackage(tx, entry);
        return asSaved(tx, id);
      });
    } else if (keepsGmNotes || isPackageSheet || (data !== undefined && conversion !== null)) {
      // Saved whatever changed in between, so the GM's notes and the records
      // kept are the ones stored at the moment of the write, under the row's
      // lock: a GM's edit, the conversion of the stored sheet or an update of
      // its package landing after the read above is not put back.
      change = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Character" WHERE id = ${id} FOR UPDATE`;
        await holdToJudgement(tx, character, userId, membership?.role);
        const fresh = await tx.character.findUniqueOrThrow({ where: { id }, select: { data: true, gameSystem: true } });
        if (fresh.gameSystem !== character.gameSystem) return null;
        await tx.character.update({
          where: { id },
          data: data === undefined ? updateData : { ...updateData, data: toJson(sheetToStore(fresh.data)) },
        });
        if (isPackageSheet) await holdToLoadedPackage(tx, entry);
        return asSaved(tx, id);
      });
    } else {
      change = await prisma.$transaction(async (tx) => {
        const { count } = await tx.character.updateMany({ where: stillOnSystem, data: updateData });
        await holdToJudgement(tx, character, userId, membership?.role);
        return count === 0 ? null : asSaved(tx, id);
      }, WAITING_TRANSACTION);
    }
    if (change === null) return characterChanged(res);
    const { saved: updatedCharacter, tableId } = change;

    // A map token stores its own COPY of the character's image, taken when it
    // was placed — there is no Token table, tokens live as JSON on the map. So
    // changing the sheet's token image left every placed token showing the old
    // picture until the GM removed and re-added it.
    //
    // This has to happen here rather than from the client: `imageUrl` is a
    // GM-only field on PUT /maps/:id/tokens/:tokenId, so a player editing their
    // own character would be refused.
    //
    // Only the image is synced. A token's NAME is deliberately left alone: the
    // GM may have renamed it ("Aldra (charmed)", or A/B for duplicates) and
    // silently overwriting that on the player's next save would be its own bug.
    let tokensChanged = false;
    let sheetCampaignId = tableId;
    const campaignsWithChangedTokens = new Set<string>();
    const newPicture = updateData.tokenImageUrl !== undefined && updateData.tokenImageUrl !== character.tokenImageUrl;
    if (newPicture) {
      try {
        // Maps are found by the binding itself — a token carrying this
        // `characterId` — rather than by the character's own `campaignId`.
        //
        // Scoping by campaignId silently missed most of the cases it needed to
        // cover, because a character reaches a mismatched state easily:
        // unassigning it nulls `campaignId` and leaves its tokens where they
        // were, a character with tokens in two campaigns can only point at one
        // of them, and a GM placing a player's character writes the token's
        // `characterId` without touching the character. In every one of those
        // the player saw their new picture on the sheet while the token kept the
        // old one, and only removing and re-adding the token helped.
        //
        // `@>` is jsonb containment, so this is one indexable query rather than
        // reading every map in the campaign.
        // Only where the sender is a member, which is asked in the same
        // query: tokens left in a campaign they are out of are not found, and
        // change nothing about how the save goes.
        const boundMaps = await prisma.$queryRaw<Array<{ id: string; campaignId: string; role: string }>>`
          SELECT m.id, m."campaignId", cm.role::text AS role
          FROM "Map" m
          JOIN "CampaignMembership" cm ON cm."campaignId" = m."campaignId" AND cm."userId" = ${userId}
          WHERE m.tokens @> ${JSON.stringify([{ characterId: updatedCharacter.id }])}::jsonb
        `;

        // Whose tokens this edit may repaint. The owner's: every campaign
        // bound to the character that the owner plays in or runs. Spectators
        // change nothing at the table, and the tokens left in a campaign the
        // owner has gone out of are that table's. A GM editing
        // a player's character: only the campaigns that GM runs. The tokens a
        // character left in another campaign are that campaign's, and its GM
        // did not choose the picture.
        const editorRoles = new Map<string, string | undefined>(boundMaps.map((m) => [m.campaignId, m.role]));
        const isOwner = character.userId === userId;
        const mayRepaint = (role: string | undefined) => role === 'GM' || (isOwner && role === 'PLAYER');

        for (const map of boundMaps) {
          const role = editorRoles.get(map.campaignId);
          if (!mayRepaint(role)) continue;
          // Rewritten from the list as it is under the map's lock, like every
          // other write to a map's tokens; the list the query above returned
          // only says which maps to visit. Players who are sent one of these
          // tokens are sent the map again, as for any other change of a token,
          // and the GM is told below.
          const repainted = await withMapsLocked([map.id], async (tx): Promise<TokenNews | null> => {
            // Asked again of who they are by then: another change of the map may have been ahead of this one.
            // What they are is kept for the campaign's other maps, which one taken out does not wait for.
            const now = await roleNow(tx, { campaignId: map.campaignId, userId, role });
            editorRoles.set(map.campaignId, now);
            if (!mayRepaint(now)) return null;
            const fresh = await tx.map.findUniqueOrThrow({
              where: { id: map.id }, select: { tokens: true, fogEnabled: true, fogData: true, width: true, height: true },
            });
            const changed: Token[] = [];
            const nextTokens = changeTokens(fresh.tokens, (token) => {
              if (token.characterId !== updatedCharacter.id) return token;
              changed.push(token);
              return { ...token, imageUrl: updateData.tokenImageUrl ?? '' };
            });
            if (changed.length === 0) return null;
            await tx.map.update({ where: { id: map.id }, data: { tokens: toJson(nextTokens) } });
            return tokenNews(fresh, changed);
          }, {
            telling: (news) => (news && hasSocketInstance()
              ? tellingNews(getSocketInstance(), map.campaignId, map.id, { map: { ...news, gm: false } }) : null),
          });

          if (repainted) {
            tokensChanged = true;
            campaignsWithChangedTokens.add(map.campaignId);
          }
        }
      } catch (error) {
        // The character update itself already succeeded and is what the user
        // asked for; a failure to repaint tokens must not fail the request.
        logger.error('Failed to sync token images after character update', { err: error });
      }
    }

    // A combatant bound to this character shows the token's picture, which
    // the sync above may just have changed.
    for (const affectedCampaignId of campaignsWithChangedTokens) {
      await resendInitiative(affectedCampaignId);
    }

    // The maps may have been waited for, and the order's tables read, and the
    // owner have gone from the campaign meanwhile. Where that cannot be read,
    // it is as at the save.
    if (newPicture && tableId) {
      const stillIn = await ownerStillIn(updatedCharacter.userId, tableId).catch((error: unknown) => {
        logger.warn('Whether a saved character is still its table’s could not be read; the table is told as at the save', { err: error, characterId: id });
        return true;
      });
      if (!stillIn) sheetCampaignId = null;
    }

    // Broadcast character update to campaign if character is in a campaign,
    // and its owner is still a member there: a character a removal left
    // naming the campaign is not that table's to read (asSaved, and again above).
    if (sheetCampaignId) {
      try {
        await emitCharacterUpdated(sheetCampaignId, updatedCharacter, {
          characterId: updatedCharacter.id,
          userId,
          // Lets the GM's map refetch only when a token actually changed,
          // rather than on every sheet save — HP edits broadcast through here
          // too. Players are never told (emitCharacterUpdated).
          tokensChanged,
        });

        // Hit points additionally go out as `character.hp.updated`, the narrow
        // event the campaign screen's HP cache is built on — it feeds both the
        // roster cards and the HP bars drawn on map tokens.
        //
        // Until this was added, only the roster's own +/- control emitted it,
        // from a WebSocket handler. Editing HP on the sheet took this route
        // instead, so the new value reached the database and the broadcast above
        // but never the cache, and the campaign screen went on showing the old
        // number until the page was refreshed and the roster refetched.
        //
        // Sent only when the value really moved: every roster card and token bar
        // re-renders on this, and most sheet saves do not touch hit points.
        const { rules } = systemEntry(updatedCharacter.gameSystem);
        const previousHp = extractCharacterHp(rules, readJsonObject(character.data));
        const currentHp = extractCharacterHp(rules, readJsonObject(updatedCharacter.data));
        if (currentHp && !sameCharacterHp(previousHp, currentHp)) {
          broadcastToCampaign(sheetCampaignId, 'character.hp.updated', {
            characterId: updatedCharacter.id,
            hp: currentHp,
          });
        }
      } catch (error) {
        logger.error('Failed to broadcast character update', { err: error });
        // Don't fail the request if broadcast fails
      }
    }

    // The GM of a campaign whose map holds a token for this character still
    // needs to repaint it, even when the character does not belong to that
    // campaign — which is the ordinary case once `campaignId` is null, and the
    // reason the token used to sit on the old picture until it was removed and
    // re-added.
    //
    // The sheet itself is deliberately NOT sent here. Membership of the
    // character's campaign is what entitles someone to read it, and these
    // campaigns are by definition not that one; the GM gets the id and the fact
    // that a token moved on, which is all a repaint needs.
    try {
      for (const affectedCampaignId of campaignsWithChangedTokens) {
        if (affectedCampaignId === sheetCampaignId) continue;
        await emitTokenPicturesChanged(affectedCampaignId, updatedCharacter.id);
      }
    } catch (error) {
      logger.error('Failed to broadcast token repaint', { err: error });
    }

    return res.status(200).json({
      message: 'Character updated successfully',
      character: characterForReader(updatedCharacter, isGm),
    });
  } catch (error) {
    if (error instanceof JudgedByWhatWas) throw error;
    if (error instanceof GameSystemChanged) return res.status(409).json(GAME_SYSTEM_CHANGED);
    logger.error('Error updating character', { err: error });
    return res.status(500).json({
      error: 'Internal Server Error',
      message: 'Failed to update character',
    });
  }
}, characterChanged));

/** What a discard answers for an entry that is not kept, and for one the caller may not discard: alike, so nothing tells that it is there. */
export const RETIRED_NOT_KEPT = { error: 'Not Found', message: 'No such value is kept on this sheet.' } as const;

/** What a discard answers for a part id that cannot be a part's. */
export const RETIRED_PART_REFUSED = { error: 'Validation Error', message: 'That is not the id of a part of a sheet.' } as const;

/**
 * DELETE /api/characters/:id/retired/:partId
 * Discards an entry of a package character's values no longer on the sheet
 * (game-systems/retiredValues.ts). Authorization: the character's owner, or
 * the GM of its campaign, as for a save; a value of a part only the GM read
 * is the GM's alone to discard, and the owner's discard leaves it. Anyone
 * else, and an entry not kept, is answered as one that is not there. Made
 * under the row's lock; the answer is the sheet as the reader reads it,
 * with its new version, and the campaign is told as for a save.
 */
router.delete('/:id/retired/:partId', authenticated, judgedAsItIsNow(async (req, res) => {
  try {
    const userId = req.session.userId!;
    const { id, partId } = req.params;
    if (typeof partId !== 'string' || !PACKAGE_FIELD_ID_PATTERN.test(partId)) return res.status(400).json(RETIRED_PART_REFUSED);

    const character = await prisma.character.findUnique({ where: { id } });
    if (!character || !(await mayReadCharacter(character, userId))) {
      return res.status(404).json({ error: 'Not Found', message: 'Character not found' });
    }
    const membership = character.campaignId
      ? await prisma.campaignMembership.findUnique({ where: { userId_campaignId: { userId, campaignId: character.campaignId } } })
      : null;
    const isGm = membership?.role === 'GM';
    // Who may save the sheet may discard from it: not a spectator, not another player.
    const mayDiscard = membership?.role !== 'SPECTATOR' && (character.userId === userId
      || (isGm && character.campaignId !== null && (await ownerStillIn(character.userId, character.campaignId))));
    if (!mayDiscard) return res.status(404).json(RETIRED_NOT_KEPT);
    if (sheetUnavailable(character.gameSystem)) return systemNotAvailable(res);
    // Only a package's sheet keeps values no longer on it. A Flexible sheet,
    // one converted from a removed package among them, may hold a key of the
    // same name as a key of its own, which is not discarded here.
    if (systemEntry(character.gameSystem).kind !== 'package') return res.status(404).json(RETIRED_NOT_KEPT);

    const change = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Character" WHERE id = ${id} FOR UPDATE`;
      await holdToJudgement(tx, character, userId, membership?.role);
      const fresh = await tx.character.findUniqueOrThrow({ where: { id }, select: { data: true, gameSystem: true } });
      // Converted meanwhile by the removal of its package: nothing is kept any more.
      if (fresh.gameSystem !== character.gameSystem) return null;
      const discarded = sheetWithoutRetiredEntry(fresh.data, partId, isGm);
      if (!discarded.found) return null;
      await tx.character.update({ where: { id }, data: { data: toJson(discarded.sheet) } });
      return asSaved(tx, id);
    });
    if (change === null) return res.status(404).json(RETIRED_NOT_KEPT);

    const { saved: updated, tableId } = change;
    if (tableId) {
      try {
        await emitCharacterUpdated(tableId, updated, { characterId: updated.id, userId, tokensChanged: false });
      } catch (error) {
        logger.error('Failed to broadcast character update', { err: error });
      }
    }
    return res.status(200).json({ message: 'Value discarded', character: characterForReader(updated, isGm) });
  } catch (error) {
    if (error instanceof JudgedByWhatWas) throw error;
    logger.error('Error discarding a value no longer on the sheet', { err: error });
    return res.status(500).json({ error: 'Internal Server Error', message: 'Failed to discard the value' });
  }
}, characterChanged));

/**
 * DELETE /api/characters/:id
 * Delete a character
 * Requires: Authentication
 * Authorization: Character owner only
 */
router.delete('/:id', authenticated, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.session.userId!;
    const { id } = req.params;

    const character = await prisma.character.findUnique({
      where: { id },
    });

    if (!character) {
      return res.status(404).json({
        error: 'Not Found',
        message: 'Character not found',
      });
    }

    if (!(await mayReadCharacter(character, userId))) {
      return res.status(404).json({
        error: 'Not Found',
        message: 'Character not found',
      });
    }

    // Only owner can delete
    if (character.userId !== userId) {
      return res.status(403).json({
        error: 'Forbidden',
        message: 'Only the character owner can delete this character',
      });
    }

    // Off every member's list as it goes, so no list names a character that
    // is not there, and the campaign's open pages take it off their roster.
    const deletedFrom = await prisma.$transaction(async (tx) => {
      const campaignId = (await holdCharacter(tx, id))?.campaignId;
      const onRoster = campaignId && (await ownerStillIn(userId, campaignId, tx));
      await removeFromEveryMemberCharacters(tx, id);
      await tx.character.delete({ where: { id } });
      return onRoster ? campaignId : null;
    });
    if (deletedFrom) announceCharacter(deletedFrom, 'character.deleted', id, userId);

    return res.status(200).json({
      message: 'Character deleted successfully',
    });
  } catch (error) {
    logger.error('Error deleting character', { err: error });
    return res.status(500).json({
      error: 'Internal Server Error',
      message: 'Failed to delete character',
    });
  }
});

/**
 * POST /api/characters/:id/assign
 * Assign a character to a campaign (or unassign if campaignId is null/empty)
 * Requires: Authentication
 * Authorization: Character owner only
 * Validation: User must be a member of the target campaign (if assigning)
 */
router.post('/:id/assign', authenticated, judgedAsItIsNow(async (req, res) => {
  try {
    const userId = req.session.userId!;
    const { id } = req.params;
    const { campaignId } = req.body;

    // A campaign id, or null, "" or nothing to unassign.
    if (campaignId !== undefined && campaignId !== null && typeof campaignId !== 'string') {
      return res.status(400).json({
        error: 'Validation Error',
        message: 'campaignId must be a campaign id, or null to unassign',
      });
    }

    const character = await prisma.character.findUnique({
      where: { id },
    });

    if (!character) {
      return res.status(404).json({
        error: 'Not Found',
        message: 'Character not found',
      });
    }

    if (!(await mayReadCharacter(character, userId))) {
      return res.status(404).json({
        error: 'Not Found',
        message: 'Character not found',
      });
    }

    const unassigning = !campaignId || campaignId === '';

    // The owner assigns and unassigns their character. The GM of the
    // campaign it is in may also take it out of that campaign, as the GM
    // guide says; it stays with its owner. A character still naming a
    // campaign its owner has left is the owner's alone, as for reading and
    // editing it. Nobody else may do either.
    if (character.userId !== userId) {
      const runsItsCampaign = unassigning && character.campaignId !== null
        && (await prisma.campaignMembership.findUnique({
          where: { userId_campaignId: { userId, campaignId: character.campaignId } },
          select: { role: true },
        }))?.role === 'GM'
        && (await ownerStillIn(character.userId, character.campaignId));
      if (!runsItsCampaign) {
        return res.status(403).json({
          error: 'Forbidden',
          message: unassigning
            ? 'Only the character owner, or the GM of its campaign, can take it out of a campaign'
            : 'Only the character owner can assign this character to a campaign',
        });
      }
    }
    const ownerId = character.userId;

    // Handle unassignment (campaignId is null, empty string, or undefined)
    if (unassigning) {
      // Out of the campaign the character is in as it stands under its lock,
      // and off the owner's list there, whoever asked.
      const { updatedCharacter, leftRosterOf } = await prisma.$transaction(async (tx) => {
        const held = await holdCharacter(tx, id);
        // Its owner may, wherever it is by now; anyone else asked as the GM of the campaign it was in.
        if (ownerId !== userId) await holdToJudgement(tx, character, userId, 'GM');
        const leftCampaignId = held?.campaignId ?? null;
        const leftRosterOf = leftCampaignId && (await ownerStillIn(ownerId, leftCampaignId, tx)) ? leftCampaignId : null;
        if (leftCampaignId) await removeFromMemberCharacters(tx, ownerId, leftCampaignId, id);
        const updatedCharacter = await tx.character.update({
          where: { id },
          data: { campaignId: null },
          include: {
            campaign: {
              select: {
                id: true,
                name: true,
                gameSystem: true,
              },
            },
          },
        });
        return { updatedCharacter, leftRosterOf };
      });

      if (leftRosterOf) announceCharacter(leftRosterOf, 'character.unassigned', id, ownerId);

      return res.status(200).json({
        message: 'Character unassigned from campaign successfully',
        character: characterForReader(updatedCharacter, false),
      });
    }

    // Handle assignment - validate campaign exists and user is a member
    const campaign = await prisma.campaign.findUnique({
      where: { id: campaignId },
      select: {
        id: true,
        name: true,
        gameSystem: true,
      },
    });

    if (!campaign) {
      return res.status(404).json({
        error: 'Not Found',
        message: 'Campaign not found',
      });
    }

    // Check if user is a member of the campaign
    const membership = await prisma.campaignMembership.findUnique({
      where: {
        userId_campaignId: {
          userId,
          campaignId,
        },
      },
    });

    // A campaign the caller is not in answers as one that is not there.
    if (!membership) {
      return res.status(404).json({
        error: 'Not Found',
        message: 'Campaign not found',
      });
    }

    // Enforce game system compatibility:
    // flexible character (null) only goes to flexible campaigns (null), and vice versa.
    // typed characters must match the campaign's game system exactly.
    const charSystem = character.gameSystem;
    const campSystem = campaign.gameSystem;

    if (!systemsCompatible(charSystem, campSystem)) {
      return res.status(400).json(gameSystemMismatch(charSystem, campSystem));
    }

    // Entering a campaign clears what was the last GM's, which cannot be
    // told from the rest of a sheet the server cannot read.
    if (sheetUnavailable(charSystem)) return systemNotAvailable(res);

    // Moved under the character's lock, from the campaign it is in as it
    // stands then: off the owner's list there, onto the new one's. Read
    // before the lock, a move made meanwhile left it listed in both. Coming
    // from another campaign, or from none, it leaves the GM's Notes
    // behind: they are the last GM's, and the owner may be this
    // campaign's GM.
    const { updatedCharacter, leftRosterOf } = await prisma.$transaction(async (tx) => {
      const held = await holdCharacter(tx, id);
      const fromCampaignId = held?.campaignId ?? null;
      const leftRosterOf = fromCampaignId && fromCampaignId !== campaignId && (await ownerStillIn(userId, fromCampaignId, tx)) ? fromCampaignId : null;
      if (fromCampaignId && fromCampaignId !== campaignId) await removeFromMemberCharacters(tx, userId, fromCampaignId, id);
      await addToMemberCharacters(tx, userId, campaignId, id);
      // Listed on their membership, whose row is held from here: one taken out while this waited has none.
      if ((await roleNow(tx, { campaignId, userId, role: membership.role })) !== membership.role) throw new JudgedByWhatWas();
      if (fromCampaignId !== campaignId) await clearGmNotes(tx, id);
      const updatedCharacter = await tx.character.update({
        where: { id },
        data: { campaignId },
        include: {
          campaign: {
            select: {
              id: true,
              name: true,
              gameSystem: true,
            },
          },
        },
      });
      return { updatedCharacter, leftRosterOf };
    });

    // Both campaigns' open pages follow: the one it left, and the one it joined.
    if (leftRosterOf) announceCharacter(leftRosterOf, 'character.unassigned', id, userId);
    announceCharacter(campaignId, 'character.assigned', id, userId);

    return res.status(200).json({
      message: 'Character assigned to campaign successfully',
      character: characterForReader(updatedCharacter, membership.role === 'GM'),
    });
  } catch (error) {
    if (error instanceof JudgedByWhatWas) throw error;
    logger.error('Error assigning character to campaign', { err: error });
    return res.status(500).json({
      error: 'Internal Server Error',
      message: 'Failed to assign character to campaign',
    });
  }
}, characterChanged));

/**
 * POST /api/characters/:id/copy
 * Create a copy of an existing character
 * Requires: Authentication
 * Authorization: Character owner only
 */
router.post('/:id/copy', authenticated, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.session.userId!;
    const { id } = req.params;

    // Fetch the original character
    const originalCharacter = await prisma.character.findUnique({
      where: { id },
    });

    if (!originalCharacter) {
      return res.status(404).json({
        error: 'Not Found',
        message: 'Character not found',
      });
    }

    if (!(await mayReadCharacter(originalCharacter, userId))) {
      return res.status(404).json({
        error: 'Not Found',
        message: 'Character not found',
      });
    }

    // Check ownership
    if (originalCharacter.userId !== userId) {
      return res.status(403).json({
        error: 'Forbidden',
        message: 'You do not have permission to copy this character',
      });
    }

    // A copy leaves out what is the GM's, which cannot be told from the rest
    // of a sheet the server cannot read.
    if (sheetUnavailable(originalCharacter.gameSystem)) return systemNotAvailable(res);

    // Create a copy with modified name. Not the GM's Notes: they are the
    // GM's, and the copy is in no campaign. The copy's name goes into the
    // sheet too: a save takes the sheet's name for the record.
    // A Horror d100 sheet still in the shape before 1.7.0 is copied converted.
    const name = copyName(originalCharacter.name);
    const readSheet = systemEntry(originalCharacter.gameSystem).sheetConversion?.asRead(originalCharacter.data) ?? originalCharacter.data;
    const sheet = sheetWithGmDefaults(originalCharacter.gameSystem, sheetWithoutGmNotes(originalCharacter.gameSystem, readSheet));
    const stored = readJsonObject(sheet);
    const copiedSheet = originalCharacter.gameSystem && stored
      ? applyIdentityToSheet(originalCharacter.gameSystem, stored, name, '')
      : sheet;
    const copiedEntry = systemEntry(originalCharacter.gameSystem);
    const copiedCharacter = await prisma.$transaction(async (tx) => {
      await roomForCharacter(tx, userId);
      const copy = await tx.character.create({
        data: {
          userId,
          name,
          data: toJson(copiedSheet),
          tokenImageUrl: originalCharacter.tokenImageUrl,
          gameSystem: originalCharacter.gameSystem,
          campaignId: null, // Copies are unassigned by default
        },
      });
      // The GM's parts were left out by the package as it was loaded.
      await holdToLoadedPackage(tx, copiedEntry);
      return copy;
    });

    return res.status(201).json({
      message: 'Character copied successfully',
      // In no campaign, nobody is its GM: a package's GM-only defaults stay stored.
      character: characterForReader(copiedCharacter, false, copiedEntry),
    });
  } catch (error) {
    if (error instanceof CharacterLimitReached) {
      return res.status(400).json({ error: 'Validation Error', message: CHARACTER_LIMIT_REACHED });
    }
    if (error instanceof GameSystemChanged) return res.status(409).json(GAME_SYSTEM_CHANGED);
    const unknownSystem = unknownGameSystemRefusal(error);
    if (unknownSystem) return res.status(400).json(unknownSystem);
    logger.error('Error copying character', { err: error });
    return res.status(500).json({
      error: 'Internal Server Error',
      message: 'Failed to copy character',
    });
  }
});

export default router;
