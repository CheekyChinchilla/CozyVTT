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
import { MULTIPART_FIELD_LIMITS, MULTIPART_NAME_CHARSET } from '../utils/multipartLimits';
import { oneAtATime } from '../utils/oneAtATime';
import { isBuiltInSystemId } from '../utils/rules/systemRules';
import { PACKAGE_ID_PATTERN, PACKAGE_MAX_BYTES } from '../validators/game-systems/sheetLimits';
import { SetGameSystemEnabledSchema, SET_GAME_SYSTEM_ENABLED_MESSAGE } from '../validators/installedGameSystems';
import { packageTooLarge, type PackageIssue } from '../validators/systemPackage/read';
import {
  compareWithInstalled, findGameSystem, importGameSystem, listGameSystems, readPackageFile, removeGameSystem, setGameSystemEnabled,
  updateGameSystem, type AcceptedPackage, type PackageFileResult, type PackageVersion,
} from '../services/installedGameSystems';
import type { UpdateRefusal } from '../services/installedGameSystems';
import { writeAdminLog } from '../services/systemLog';
import logger from '../utils/logger';

const router = Router();

router.use('/game-systems', requireAuth, requireAdmin);

const NOT_FOUND = { error: 'Not Found', message: 'Game system not found' } as const;
const BUILT_IN = { error: 'Conflict', message: 'This game system is part of CozyVTT and cannot be changed or removed.' } as const;
const ALREADY_INSTALLED = { error: 'Conflict', message: 'A game system with this id is already installed. Update it instead.' } as const;
const BUSY = { error: 'Conflict', message: 'Something on this game system is being saved right now. Nothing was changed. Try again in a moment.' } as const;
/** What a refused update answers, by why it was refused (heldBack in services/installedGameSystems.ts). */
const UPDATE_REFUSED: Record<UpdateRefusal, string> = {
  unreadable: 'The installed package cannot be read, so what this update would change for the characters, templates and creatures on this game system cannot be worked out. Nothing was changed.',
  sheets: 'This update takes away or changes parts of the sheet that characters or character templates on this game system may hold values for. Nothing was changed.',
  gmOnly: 'This update lets everyone read parts of the sheet that only the GM reads now, and characters or character templates on this game system may hold text there. Nothing was changed.',
  creatures: "This update takes away or changes parts of a creature that creatures, token templates or tokens with this game system's stat blocks may hold values for. Nothing was changed.",
};
const NO_FILE = { error: 'Validation Error', message: 'Send the package as one file, in a form field called "file".' } as const;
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

/** The uploaded file read as a package. */
function readUpload(req: Request): PackageFileResult {
  const bytes = uploads.get(req)?.bytes ?? null;
  return bytes === null ? { ok: false, issues: [packageTooLarge()] } : readPackageFile(bytes);
}

/**
 * One package file of an administrator's at a time: reading a large one
 * takes many times its size in memory for a moment.
 */
const onePackageAtATime = oneAtATime(
  (req) => req.session?.userId,
  'Another game system package of yours is still being read. Try again when it has finished.'
);

const takesPackage: RequestHandler[] = [onePackageAtATime, takePackageUpload, refuseNulCharacters];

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

function failed(res: Response, what: string, message: string, error: unknown): Response {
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
    return failed(res, 'Error listing game systems', 'Failed to list the game systems', error);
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
    const installed = await compareWithInstalled(file.accepted);
    // The reader lets no file name a system CozyVTT ships; a row that says otherwise is not offered for update.
    if (installed === 'builtIn') return res.status(409).json(BUILT_IN);
    return res.status(200).json({ ok: true, summary: { ...summaryOf(file.accepted), installed } });
  } catch (error) {
    return failed(res, 'Error previewing a game system package', 'Failed to read the package', error);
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
    const outcome = await importGameSystem(file.accepted, req.session.userId!);
    if (outcome.kind === 'builtIn') return res.status(409).json(BUILT_IN);
    if (outcome.kind === 'installed') return res.status(409).json(ALREADY_INSTALLED);

    const { id, version, checksum } = outcome.row;
    await writeAdminLog(req.session.userId!, `Imported the game system package ${id}, version ${version}`, 'INFO', logContext(id, { version, checksum }));
    return res.status(201).json({ message: 'Game system imported', system: outcome.row });
  } catch (error) {
    return failed(res, 'Error importing a game system package', 'Failed to import the game system', error);
  }
});

/**
 * PUT /api/admin/game-systems/:id
 * Replaces an installed package with a new file of the same id, and keeps
 * the definition it replaces. Refused while a character or a character
 * template is on the system and the file would alter what a sheet stores,
 * and while a creature template or a token labelled with it is and the
 * file would alter what a creature stores.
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

    const outcome = await updateGameSystem(id, file.accepted);
    switch (outcome.kind) {
      case 'notFound':
        return res.status(404).json(NOT_FOUND);
      case 'builtIn':
        return res.status(409).json(BUILT_IN);
      case 'busy':
        return res.status(409).json(BUSY);
      case 'refused': {
        const { reason, changes, characters, characterTemplates, creatures, tokenTemplates, creatureTokens } = outcome;
        return res.status(409).json({ error: 'Conflict', message: UPDATE_REFUSED[reason], changes, characters, characterTemplates, creatures, tokenTemplates, creatureTokens });
      }
      case 'unchanged': {
        const { row, changes, characters, characterTemplates, creatures, tokenTemplates, creatureTokens } = outcome;
        return res.status(200).json({ message: 'This is the package already installed. Nothing was changed.', system: row, changes, characters, characterTemplates, creatures, tokenTemplates, creatureTokens });
      }
      case 'updated': {
        const { row, previous, changes, characters, characterTemplates, creatures, tokenTemplates, creatureTokens } = outcome;
        await writeAdminLog(
          req.session.userId!,
          `Updated the game system package ${id} from version ${previous.version} to ${row.version}`,
          'INFO',
          {
            ...logContext(id, row),
            previousVersion: previous.version,
            previousChecksum: previous.checksum,
            ...(changes === null ? {} : { added: changes.added.length, removed: changes.removed.length, changed: changes.changed.length }),
          }
        );
        return res.status(200).json({ message: 'Game system updated', system: row, changes, characters, characterTemplates, creatures, tokenTemplates, creatureTokens });
      }
    }
  } catch (error) {
    return failed(res, 'Error updating a game system package', 'Failed to update the game system', error);
  }
});

/**
 * PATCH /api/admin/game-systems/:id
 * Body: { enabled }. The value is stored and listed. Nothing reads it yet:
 * no package can be chosen, enabled or not, until installed systems are
 * loaded into the registry.
 */
router.patch('/game-systems/:id', installedPackage, async (req, res) => {
  try {
    const id = systemIdOf(req);
    if (id === null) return res.status(404).json(NOT_FOUND);
    const parsed = SetGameSystemEnabledSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Validation Error', message: SET_GAME_SYSTEM_ENABLED_MESSAGE });

    const outcome = await setGameSystemEnabled(id, parsed.data.enabled);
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
    return failed(res, 'Error enabling or disabling a game system', 'Failed to change the game system', error);
  }
});

/**
 * DELETE /api/admin/game-systems/:id
 * Removes a package that no campaign, character, character template or
 * creature names.
 */
router.delete('/game-systems/:id', installedPackage, async (req, res) => {
  try {
    const id = systemIdOf(req);
    if (id === null) return res.status(404).json(NOT_FOUND);

    const outcome = await removeGameSystem(id);
    switch (outcome.kind) {
      case 'notFound':
        return res.status(404).json(NOT_FOUND);
      case 'builtIn':
        return res.status(409).json(BUILT_IN);
      case 'busy':
        return res.status(409).json(BUSY);
      case 'inUse':
        return res.status(409).json({ error: 'Conflict', message: 'This game system is still in use. Nothing was removed.', counts: outcome.counts });
      case 'removed':
        await writeAdminLog(
          req.session.userId!,
          `Removed the game system package ${id}, version ${outcome.removed.version}`,
          'WARNING',
          logContext(id, outcome.removed)
        );
        return res.status(204).send();
    }
  } catch (error) {
    return failed(res, 'Error removing a game system', 'Failed to remove the game system', error);
  }
});

export default router;
