// ============================================
// Admin: the game systems this instance holds
//
// Mounted under /api/admin beside routes/admin.ts. Platform ADMIN only.
// A game system package is a JSON file that describes a game system; an
// administrator imports, updates, enables, disables and removes one here.
// What each step checks and holds is in services/installedGameSystems.ts.
//
// The file is hostile whoever uploads it. It is taken into memory only, the
// upload stops at the size limit, and nothing of it reaches an answer or a
// log but what the reader's issues carry: a place in the file and a fixed
// sentence.
//
// Each change is the registry's when its route answers: an imported package
// can be chosen at once (services/loadedGameSystems.ts).
// ============================================

import multer from 'multer';
import { Router, type Request, type RequestHandler, type Response } from 'express';
import { requireAuth, requireAdmin } from '../middleware/auth';
import { refuseNulCharacters } from '../middleware/nulCharacter';
import { sendRefusal, signInRefusalOf } from '../middleware/oneAfterAnother';
import { refuseWhereDatabaseWasReplaced } from '../middleware/restoreGate';
import { bodyKeptUntilAChange, keepsToo } from '../utils/keptMeanwhile';
import { MULTIPART_FIELD_LIMITS, MULTIPART_NAME_CHARSET } from '../utils/multipartLimits';
import { oneAtATime } from '../utils/oneAtATime';
import { isBuiltInSystemId } from '../utils/rules/systemRules';
import { PACKAGE_ID_PATTERN, PACKAGE_MAX_BYTES } from '../validators/game-systems/sheetLimits';
import {
  RemoveGameSystemSchema, REMOVE_GAME_SYSTEM_MESSAGE, SetGameSystemEnabledSchema, SET_GAME_SYSTEM_ENABLED_MESSAGE,
} from '../validators/installedGameSystems';
import { placedIssues } from '../validators/systemPackage/places';
import { packageTooLarge, type PackageIssue } from '../validators/systemPackage/read';
import {
  campaignsOn, compareWithInstalled, findGameSystem, heaviestAccountsOn, importGameSystem, listGameSystems, previewRemoval, previousOf, readPackageFile, removeGameSystem,
  restoreGameSystem, setGameSystemEnabled, updateGameSystem, type AcceptedPackage, type PackageFileResult, type PackageVersion, type RestoreRefusal,
  type UpdateOutcome,
} from '../services/installedGameSystems';
import type { ConvertedCampaign } from '../services/gameSystemRemoval';
import type { UpdateRefusal } from '../services/installedGameSystems';
import type { RetiredValueCounts } from '../services/retiredSheetValues';
import type { CreatureValueCounts } from '../services/storedCreatureValues';
import { notMadeAnswer } from '../services/changeThatWaits';
import { whoSent } from '../services/gmNow';
import { NOT_AN_ADMIN_MESSAGE, NotAnAdminNow, readAsAdmin } from '../services/platformAdmins';
import { writeAdminLog } from '../services/systemLog';
import { GAME_SYSTEM_BUSY } from '../services/gameSystemAccess';
import { broadcastToCampaign } from '../websocket/utils';
import type { CampaignSettingsUpdatedBroadcast } from './campaigns';
import logger from '../utils/logger';
import { failedTo } from '../utils/failedTo';

const router = Router();

router.use('/game-systems', requireAuth, requireAdmin);

const NOT_AN_ADMIN = { error: 'Forbidden', message: NOT_AN_ADMIN_MESSAGE } as const;
const NOT_FOUND = { error: 'Not Found', message: 'Game system not found' } as const;
const BUILT_IN = { error: 'Conflict', message: 'This game system is part of CozyVTT and cannot be changed or removed.' } as const;
const ALREADY_INSTALLED = { error: 'Conflict', message: 'A game system with this id is already installed. Update it instead.' } as const;
const BUSY = GAME_SYSTEM_BUSY;
/** What a refused update answers, by why it was refused (heldBack in services/installedGameSystems.ts). */
const UPDATE_REFUSED: Record<UpdateRefusal, string> = {
  retiredFull: 'This update would move values from characters or character templates on this game system into their values no longer on the sheet, and some of them already keep as many there as a sheet can. Nothing was changed.',
};
const TIMED_OUT = { error: 'Conflict', message: 'Bringing the characters, character templates and creatures on this game system to this version took longer than the server allows. Nothing was changed.' } as const;
/** What a preview of an update or a restore answers when working out what it would change runs past its time. */
const PREVIEW_TIMED_OUT = { error: 'Conflict', message: 'Working out what this would change for the characters, character templates and creatures on this game system took longer than the server allows. Nothing was changed.' } as const;
/** What the removal's preview answers when counting what is on the package runs past its time. */
const REMOVAL_PREVIEW_TIMED_OUT = { error: 'Conflict', message: 'Counting what is on this game system took longer than the server allows.' } as const;
/** What a restore answers when there is nothing to restore, by why (services/installedGameSystems.ts). */
const RESTORE_REFUSED: Record<RestoreRefusal['kind'], { error: string; message: string }> = {
  noPrevious: { error: 'Conflict', message: 'This game system has no earlier version to restore. Nothing was changed.' },
  previousUnreadable: { error: 'Conflict', message: 'The earlier version kept for this game system cannot be read, so it cannot be restored. Nothing was changed.' },
};
const NO_FILE = { error: 'Validation Error', message: 'Send the package as one file, in a form field called "file".' } as const;
/** What a removal answers when something is on the system and the administrator has not confirmed with its id. */
const IN_USE = 'This game system is in use. Nothing was removed. To convert everything on it and remove it, send its id as confirmId.';
const WRONG_CONFIRM = { error: 'Validation Error', message: 'The id given to confirm the removal is not this game system\'s id. Nothing was removed.' } as const;
const REMOVAL_TIMED_OUT = { error: 'Conflict', message: 'Converting what is on this game system took longer than the server allows. Nothing was changed.' } as const;

const NOT_A_PACKAGE = 'This file is not a game system package CozyVTT can read.';

/**
 * The upload: one file, held in memory and never written to disk. Multer
 * stops reading it at the package limit, so a larger body is refused
 * without being taken whole.
 */
const packageUpload = multer({
  ...MULTIPART_NAME_CHARSET,
  storage: multer.memoryStorage(),
  limits: { fileSize: PACKAGE_MAX_BYTES, files: 1, ...MULTIPART_FIELD_LIMITS },
});

/** What the upload gave a route: the file's bytes, or the issue of a file over the limit. */
interface PackageUpload {
  bytes: Buffer | null;
}

const uploads = new WeakMap<Request, PackageUpload>();

/**
 * Reads the upload. A file over the limit goes on to the route as one the
 * reader refused for its size; a body with no file called "file", or one
 * that cannot be read as a form, is answered here.
 */
const takePackageUpload: RequestHandler = (req, res, next) => {
  packageUpload.single('file')(req, res, (error?: unknown) => {
    if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
      uploads.set(req, { bytes: null });
      next();
      return;
    }
    if (error instanceof multer.MulterError) {
      res.status(400).json(NO_FILE);
      return;
    }
    if (error) {
      res.status(400).json({ error: 'Upload Error', message: 'The upload could not be read.' });
      return;
    }
    if (!req.file) {
      res.status(400).json(NO_FILE);
      return;
    }
    uploads.set(req, { bytes: req.file.buffer });
    next();
  });
};

/** The uploaded file read as a package; a refused one's issues each with the place a person reads it by (places.ts). */
function readUpload(req: Request): PackageFileResult {
  const bytes = uploads.get(req)?.bytes ?? null;
  if (bytes === null) return { ok: false, issues: placedIssues([packageTooLarge()], Buffer.alloc(0)) };
  const read = readPackageFile(bytes);
  if (!read.ok) return { ok: false, issues: placedIssues(read.issues, bytes) };
  // Both are kept while the change that stores the package waits.
  keepsToo([bytes, read.accepted]);
  return read;
}

/**
 * One package file of an administrator's at a time: reading a large one
 * takes many times its size in memory for a moment.
 */
const onePackageAtATime = oneAtATime(
  (req) => req.session?.userId,
  'Another game system package of yours is still being read. Try again when it has finished.'
);

const takesPackage: RequestHandler[] = [onePackageAtATime, takePackageUpload, refuseWhereDatabaseWasReplaced, refuseNulCharacters, bodyKeptUntilAChange];

/** The id in the address, when it could be a system's: a built-in's value or a package id. */
function systemIdOf(req: Request): string | null {
  const { id } = req.params;
  return typeof id === 'string' && (isBuiltInSystemId(id) || PACKAGE_ID_PATTERN.test(id)) ? id : null;
}

/**
 * Answers an id that is not installed (404) and a system CozyVTT ships
 * (409) before anything else of the request is looked at: an upload is not
 * read for either, and no lock is waited for.
 */
const installedPackage: RequestHandler = (req, res, next) => {
  const id = systemIdOf(req);
  if (id === null) {
    res.status(404).json(NOT_FOUND);
    return;
  }
  findGameSystem(id).then((row) => {
    if (row === null) res.status(404).json(NOT_FOUND);
    else if (row.builtIn) res.status(409).json(BUILT_IN);
    else next();
  }, next);
};

/** Notes a refused file in the server log: where it was refused, and nothing of what it holds. */
function logRefusal(req: Request, action: 'preview' | 'import' | 'update', issues: readonly PackageIssue[]): void {
  logger.warn('Game system package refused', {
    userId: req.session.userId,
    action,
    issues: issues.length,
    paths: issues.map((issue) => issue.path),
  });
}

const invalidPackage = (issues: readonly PackageIssue[], nothing: string): { error: string; message: string; issues: readonly PackageIssue[] } => ({
  error: 'Invalid Package',
  message: `${NOT_A_PACKAGE} ${nothing}`,
  issues,
});

/** What an answer says of a package beside its row's fields. */
const summaryOf = ({ definition, checksum, startingSheets }: AcceptedPackage) => ({
  id: definition.id,
  name: definition.name,
  version: definition.version,
  authors: definition.authors ?? [],
  licenceName: definition.licence.name,
  description: definition.description ?? null,
  checksum,
  startingSheets,
});

const logContext = (id: string, { version, checksum }: PackageVersion) => ({ packageId: id, version, checksum });

/** What an update's or a restore's log line counts of the sheets it brought to the new version. */
const movedContext = ({ characters, characterTemplates }: RetiredValueCounts) => ({
  charactersMoved: characters.moved,
  charactersBack: characters.back,
  templatesMoved: characterTemplates.moved,
  templatesBack: characterTemplates.back,
});

/** What an update's or a restore's log line counts of the creatures whose values it wrote into their notes. */
const creaturesMovedContext = ({ creatures, tokenTemplates, tokens }: CreatureValueCounts) => ({
  creaturesMoved: creatures.moved,
  tokenTemplatesMoved: tokenTemplates.moved,
  tokensMoved: tokens.moved,
  creatureValuesCut: creatures.cut + tokenTemplates.cut + tokens.cut,
});

/**
 * The answer to an update or a restore, and its line in the activity log
 * once one is made. Both are an update to a definition: a file's, or the
 * previous one.
 */
async function answerReplacement(req: Request, res: Response, id: string, outcome: UpdateOutcome | RestoreRefusal, restoring: boolean): Promise<Response> {
  switch (outcome.kind) {
    case 'notFound':
      return res.status(404).json(NOT_FOUND);
    case 'builtIn':
      return res.status(409).json(BUILT_IN);
    case 'busy':
      return res.status(409).json(BUSY);
    case 'timedOut':
      return timedOut(req, res, id, TIMED_OUT);
    case 'noPrevious':
    case 'previousUnreadable':
      return res.status(409).json(RESTORE_REFUSED[outcome.kind]);
    case 'refused': {
      const { reason, changes, characters, characterTemplates, creatures, tokenTemplates, creatureTokens, retiredValues } = outcome;
      return res.status(409).json({
        error: 'Conflict', message: UPDATE_REFUSED[reason], changes, characters, characterTemplates, creatures, tokenTemplates, creatureTokens, retiredValues,
      });
    }
    case 'unchanged': {
      const { row, changes, characters, characterTemplates, creatures, tokenTemplates, creatureTokens, retiredValues, creatureValues } = outcome;
      return res.status(200).json({ message: 'This is the package already installed. Nothing was changed.', system: row, changes, characters, characterTemplates, creatures, tokenTemplates, creatureTokens, retiredValues, creatureValues });
    }
    case 'updated': {
      const { row, previous, changes, characters, characterTemplates, creatures, tokenTemplates, creatureTokens, retiredValues, creatureValues } = outcome;
      await writeAdminLog(
        req.session.userId!,
        restoring
          ? `Restored the game system package ${id} to version ${row.version}, from version ${previous.version}`
          : `Updated the game system package ${id} from version ${previous.version} to ${row.version}`,
        'INFO',
        {
          ...logContext(id, row),
          previousVersion: previous.version,
          previousChecksum: previous.checksum,
          ...(changes === null ? {} : { added: changes.added.length, removed: changes.removed.length, changed: changes.changed.length }),
          ...movedContext(retiredValues),
          ...creaturesMovedContext(creatureValues),
        }
      );
      await tellCampaignsOn(id, restoring ? 'restored' : 'updated', outcome.touchedCampaigns);
      if (restoring) {
        return res.status(200).json({ message: 'Game system restored', system: row, changes, characters, characterTemplates, creatures, tokenTemplates, creatureTokens, retiredValues, creatureValues });
      }
      return res.status(200).json({ message: 'Game system updated', system: row, changes, characters, characterTemplates, creatures, tokenTemplates, creatureTokens, retiredValues, creatureValues });
    }
  }
}

/**
 * A change or a preview that ran out of time, answered with who holds the
 * most on the package (heaviestAccountsOn), so the administrator knows whom
 * to ask; without them where that could not be counted in its time, or where
 * it could not be read whether they still are an administrator and signed in.
 * One found to be none by then is answered as anyone else, and so is one
 * whose sign-in has ended.
 */
async function timedOut(req: Request, res: Response, id: string, answer: { error: string; message: string }): Promise<Response> {
  try {
    const heaviestAccounts = await heaviestAccountsOn(id, whoSent(req));
    if (heaviestAccounts === 'notAnAdmin') return res.status(403).json(NOT_AN_ADMIN);
    return res.status(409).json(heaviestAccounts === null ? answer : { ...answer, heaviestAccounts });
  } catch (error) {
    return failed(res, 'Error naming who holds the most on a game system', answer.message, error);
  }
}

/** What a route here answers for an error it caught: that its sender is not signed in any more, or that it failed. */
function failed(res: Response, what: string, message: string, error: unknown): Response {
  if (error instanceof NotAnAdminNow) return res.status(403).json(NOT_AN_ADMIN);
  const refused = signInRefusalOf(error) ?? notMadeAnswer(error);
  if (refused) return sendRefusal(res, refused);
  logger.error(what, { err: error });
  return res.status(500).json({ error: 'Internal Server Error', message });
}

/**
 * GET /api/admin/game-systems
 * Every system: the ones CozyVTT ships and each imported package, with how
 * many campaigns, characters, character templates and creatures name it.
 * Never a definition.
 */
router.get('/game-systems', async (_req, res) => {
  try {
    return res.status(200).json({ systems: await listGameSystems() });
  } catch (error) {
    return failed(res, 'Error listing game systems', failedTo('list the game systems'), error);
  }
});

/**
 * POST /api/admin/game-systems/preview
 * Reads a package file and installs nothing. Answers 200 either way: the
 * issues of a file it refuses, or what the file holds and, when its id is
 * installed, what it would change.
 */
router.post('/game-systems/preview', ...takesPackage, async (req, res) => {
  try {
    const file = readUpload(req);
    if (!file.ok) {
      logRefusal(req, 'preview', file.issues);
      return res.status(200).json({ ok: false, issues: file.issues });
    }
    const installed = await readAsAdmin(whoSent(req), () => compareWithInstalled(file.accepted));
    // The reader lets no file name a system CozyVTT ships; a row that says otherwise is not offered for update.
    if (installed === 'builtIn') return res.status(409).json(BUILT_IN);
    if (installed === 'timedOut') return await timedOut(req, res, file.accepted.definition.id, PREVIEW_TIMED_OUT);
    return res.status(200).json({ ok: true, summary: { ...summaryOf(file.accepted), installed } });
  } catch (error) {
    return failed(res, 'Error previewing a game system package', failedTo('read the package'), error);
  }
});

/**
 * POST /api/admin/game-systems
 * Imports a package under its own id.
 */
router.post('/game-systems', ...takesPackage, async (req, res) => {
  try {
    const file = readUpload(req);
    if (!file.ok) {
      logRefusal(req, 'import', file.issues);
      return res.status(400).json(invalidPackage(file.issues, 'Nothing was imported.'));
    }
    const outcome = await importGameSystem(file.accepted, whoSent(req));
    if (outcome.kind === 'builtIn') return res.status(409).json(BUILT_IN);
    if (outcome.kind === 'installed') return res.status(409).json(ALREADY_INSTALLED);

    const { id, version, checksum } = outcome.row;
    await writeAdminLog(req.session.userId!, `Imported the game system package ${id}, version ${version}`, 'INFO', logContext(id, { version, checksum }));
    return res.status(201).json({ message: 'Game system imported', system: outcome.row });
  } catch (error) {
    return failed(res, 'Error importing a game system package', failedTo('import the game system'), error);
  }
});

/**
 * PUT /api/admin/game-systems/:id
 * Replaces an installed package with a new file of the same id, and keeps
 * the definition it replaces. Every character and character template on it
 * is brought to the new version: a value it has no place for moves to the
 * sheet's values no longer on the sheet, and one kept there that fits
 * again comes back. Every creature template, token template and token
 * labelled with it keeps the values the new version takes, and has the
 * rest written into its notes and traits. A part only the GM read that the
 * file opens to everyone starts empty, each character's value of it moved
 * to the record as the GM's. Refused only where a sheet's record would grow
 * past its limit.
 */
router.put('/game-systems/:id', installedPackage, ...takesPackage, async (req, res) => {
  try {
    const id = systemIdOf(req);
    if (id === null) return res.status(404).json(NOT_FOUND);

    const file = readUpload(req);
    if (!file.ok) {
      logRefusal(req, 'update', file.issues);
      return res.status(400).json(invalidPackage(file.issues, 'Nothing was changed.'));
    }
    if (file.accepted.definition.id !== id) {
      return res.status(400).json({
        error: 'Validation Error',
        message: 'This file is a different game system: its id is not the one being updated. Nothing was changed.',
      });
    }

    return await answerReplacement(req, res, id, await updateGameSystem(id, file.accepted, whoSent(req)), false);
  } catch (error) {
    return failed(res, 'Error updating a game system package', failedTo('update the game system'), error);
  }
});

/**
 * GET /api/admin/game-systems/:id/restore
 * What restoring the definition the package's last update replaced would
 * install and change, as the preview of a file answers it. Writes nothing.
 */
router.get('/game-systems/:id/restore', installedPackage, async (req, res) => {
  try {
    const id = systemIdOf(req);
    if (id === null) return res.status(404).json(NOT_FOUND);
    const previous = await previousOf(id);
    if (previous === null) return res.status(404).json(NOT_FOUND);
    if ('kind' in previous) return res.status(409).json(previous.kind === 'builtIn' ? BUILT_IN : RESTORE_REFUSED[previous.kind]);
    const installed = await readAsAdmin(whoSent(req), () => compareWithInstalled(previous));
    if (installed === null) return res.status(404).json(NOT_FOUND);
    if (installed === 'builtIn') return res.status(409).json(BUILT_IN);
    if (installed === 'timedOut') return await timedOut(req, res, id, PREVIEW_TIMED_OUT);
    return res.status(200).json({ summary: { ...summaryOf(previous), installed } });
  } catch (error) {
    return failed(res, 'Error previewing a game system restore', failedTo('read the earlier version'), error);
  }
});

/**
 * POST /api/admin/game-systems/:id/restore
 * Restores the definition the package's last update replaced, as an update
 * to it with the same rules and answers, and keeps the one it replaces as
 * the previous one: a second restore goes forward again.
 */
router.post('/game-systems/:id/restore', installedPackage, async (req, res) => {
  try {
    const id = systemIdOf(req);
    if (id === null) return res.status(404).json(NOT_FOUND);
    return await answerReplacement(req, res, id, await restoreGameSystem(id, whoSent(req)), true);
  } catch (error) {
    return failed(res, 'Error restoring a game system package', failedTo('restore the game system'), error);
  }
});

/**
 * PATCH /api/admin/game-systems/:id
 * Body: { enabled }. The value is stored and listed, and the registry
 * reloads the package to hold it: a disabled package is left out of what a
 * new campaign, character or template may choose and of the list people
 * are offered, and the import of a campaign on it is refused, while
 * everything already on it works as before.
 */
router.patch('/game-systems/:id', installedPackage, async (req, res) => {
  try {
    const id = systemIdOf(req);
    if (id === null) return res.status(404).json(NOT_FOUND);
    const parsed = SetGameSystemEnabledSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Validation Error', message: SET_GAME_SYSTEM_ENABLED_MESSAGE });

    const outcome = await setGameSystemEnabled(id, parsed.data.enabled, whoSent(req));
    if (outcome.kind === 'notFound') return res.status(404).json(NOT_FOUND);
    if (outcome.kind === 'builtIn') return res.status(409).json(BUILT_IN);
    if (outcome.kind === 'busy') return res.status(409).json(BUSY);

    const done = parsed.data.enabled ? 'enabled' : 'disabled';
    if (outcome.changed) {
      await writeAdminLog(
        req.session.userId!,
        `${parsed.data.enabled ? 'Enabled' : 'Disabled'} the game system package ${id}, version ${outcome.row.version}`,
        'INFO',
        logContext(id, outcome.row)
      );
    }
    return res.status(200).json({ message: `Game system ${done}`, system: outcome.row });
  } catch (error) {
    return failed(res, 'Error enabling or disabling a game system', failedTo('change the game system'), error);
  }
});

/** What happened to a game system package, as `gameSystem.changed` says. */
export type GameSystemChange = 'removed' | 'updated' | 'restored';

/**
 * `gameSystem.changed`: what happened to the game system package a campaign
 * is on, or was on until it was removed, sent to that campaign's open
 * pages, which read again what the package decides (the campaign, its
 * roster, the map on screen and an open sheet). The frontend declares the
 * same fields (keepInStep.test.ts).
 */
export interface GameSystemChangedBroadcast {
  campaignId: string;
  /** The package's id. */
  gameSystem: string;
  change: GameSystemChange;
}

/** A campaign whose open pages are told of a change, with its Campaign Settings as stored when the change altered them. */
interface TableToTell {
  campaignId: string;
  settings: CampaignSettingsUpdatedBroadcast | null;
}

/**
 * Tells each campaign's open pages what happened to the package
 * `gameSystem`: its settings first where the change altered them (a removal
 * leaves the campaign with no game system), then `gameSystem.changed`. The
 * change stands whatever happens here, so a failure is logged and nothing
 * else.
 */
function tellTables(gameSystem: string, change: GameSystemChange, tables: readonly TableToTell[]): void {
  for (const { campaignId, settings } of tables) {
    try {
      if (settings !== null) broadcastToCampaign(campaignId, 'campaign.settings.updated', settings);
      const changed: GameSystemChangedBroadcast = { campaignId, gameSystem, change };
      broadcastToCampaign(campaignId, 'gameSystem.changed', changed);
    } catch (error) {
      logger.warn('A campaign was not told at the table of a change to its game system; the change stands', { err: error, campaignId, change });
    }
  }
}

/**
 * Tells the open pages of every campaign on the package `gameSystem` that
 * it was updated or restored, and of every other campaign whose creatures,
 * token templates or maps the change wrote (`touched`), which leaves each
 * campaign's settings as they were. The change stands whatever happens here.
 */
async function tellCampaignsOn(gameSystem: string, change: Exclude<GameSystemChange, 'removed'>, touched: readonly string[]): Promise<void> {
  let campaigns: string[];
  try {
    campaigns = await campaignsOn(gameSystem);
  } catch (error) {
    logger.warn('The campaigns on a game system were not told at the table of a change to it; the change stands', { err: error, gameSystem, change });
    campaigns = [];
  }
  const all = [...new Set([...campaigns, ...touched])];
  tellTables(gameSystem, change, all.map((campaignId) => ({ campaignId, settings: null })));
}

/** The campaigns a removal took off its package, each with its settings as they now are. */
function removedFrom(campaigns: readonly ConvertedCampaign[]): TableToTell[] {
  return campaigns.map((campaign) => ({
    campaignId: campaign.id,
    settings: {
      campaignId: campaign.id,
      name: campaign.name,
      description: campaign.description,
      gameSystem: null,
      chatCooldownEnabled: campaign.chatCooldownEnabled,
      chatCooldownSeconds: campaign.chatCooldownSeconds,
      playersMayDraw: campaign.playersMayDraw,
    },
  }));
}

/**
 * GET /api/admin/game-systems/:id/removal
 * What is on a package, and what removing it would do: every count the
 * confirmation shows. Writes nothing.
 */
router.get('/game-systems/:id/removal', installedPackage, async (req, res) => {
  try {
    const id = systemIdOf(req);
    if (id === null) return res.status(404).json(NOT_FOUND);
    const preview = await readAsAdmin(whoSent(req), () => previewRemoval(id));
    if (preview === null) return res.status(404).json(NOT_FOUND);
    if (preview === 'timedOut') return await timedOut(req, res, id, REMOVAL_PREVIEW_TIMED_OUT);
    return res.status(200).json(preview);
  } catch (error) {
    return failed(res, 'Error counting what is on a game system', failedTo('count what is on the game system'), error);
  }
});

/**
 * DELETE /api/admin/game-systems/:id
 * Body: { confirmId }, the system's own id, when something is on it.
 * Removes a package. One nothing is on goes, with no body needed. One that
 * a campaign, a character, a template, a creature or a token is on is
 * refused with what is on it, unless confirmId is its id: then everything
 * on it is converted, in one transaction, and it goes.
 */
router.delete('/game-systems/:id', installedPackage, async (req, res) => {
  const id = systemIdOf(req);
  if (id === null) return res.status(404).json(NOT_FOUND);
  const body = RemoveGameSystemSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: 'Validation Error', message: REMOVE_GAME_SYSTEM_MESSAGE });
  const { confirmId } = body.data;
  if (confirmId !== undefined && confirmId !== id) return res.status(400).json(WRONG_CONFIRM);

  let outcome: Awaited<ReturnType<typeof removeGameSystem>>;
  try {
    outcome = await removeGameSystem(id, confirmId === id, whoSent(req));
  } catch (error) {
    // Everything is done in one transaction, which a failure undoes.
    return failed(res, 'Error removing a game system', 'Failed to remove the game system. Nothing was changed.', error);
  }
  switch (outcome.kind) {
    case 'notFound':
      return res.status(404).json(NOT_FOUND);
    case 'builtIn':
      return res.status(409).json(BUILT_IN);
    case 'busy':
      return res.status(409).json(BUSY);
    case 'inUse':
      return res.status(409).json({ error: 'Conflict', message: IN_USE, counts: outcome.counts });
    case 'timedOut':
      return timedOut(req, res, id, REMOVAL_TIMED_OUT);
    case 'removed':
      await writeAdminLog(
        req.session.userId!,
        `Removed the game system package ${id}, version ${outcome.removed.version}`,
        'WARNING',
        logContext(id, outcome.removed)
      );
      return res.status(204).send();
    case 'converted': {
      await writeAdminLog(
        req.session.userId!,
        `Removed the game system package ${id}, version ${outcome.removed.version}, and converted what was on it`,
        'WARNING',
        { ...logContext(id, outcome.removed), ...outcome.counts }
      );
      // The campaigns taken off the package, and any other whose creatures, token templates or maps the removal wrote.
      const taken = new Set(outcome.campaigns.map((campaign) => campaign.id));
      tellTables(id, 'removed', [
        ...removedFrom(outcome.campaigns),
        ...outcome.touchedCampaigns.filter((campaignId) => !taken.has(campaignId)).map((campaignId) => ({ campaignId, settings: null })),
      ]);
      return res.status(200).json({ message: 'Game system removed', counts: outcome.counts });
    }
  }
});

export default router;
