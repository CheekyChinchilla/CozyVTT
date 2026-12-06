/**
 * The installed game system packages, loaded into the registry
 * (game-systems/registry.ts), which answers for a package only while it
 * holds its entry.
 *
 * Every package row is loaded, enabled or not: a disabled package is left
 * out of what a new campaign or character may choose, and everything
 * already on it works. A row's definition is read as a stored package
 * (readStoredPackage, every check an import makes but those on a file's
 * bytes) and its entry built from what the reader accepted. The entry
 * builder alone would take a package the reader refuses, such as one with
 * hit points on a part only the GM reads, so nothing is built from a
 * definition the reader has not passed.
 *
 * A row that cannot be read, or whose definition is of another id, is left
 * out and written to the log with its reasons. The registry then holds
 * nothing for it, and every character and template on it is closed
 * (`sheetUnavailable` in utils/gmNotes.ts): sent empty to everyone but the
 * GM, and changed by nobody. Nothing is written to them.
 *
 * When it runs:
 *   - before the server listens, after the rows of the built-in systems
 *     are ensured (server.ts);
 *   - after each change an administrator makes, once it is committed, for
 *     the one system changed (services/installedGameSystems.ts);
 *   - after a restore has replaced the database (routes/admin.ts), which
 *     first forgets every package, so nothing of the replaced database
 *     answers for a row of the restored one.
 *
 * Loads run one after another, each reading the database when its turn
 * comes, so the registry ends as the last change left the rows. The
 * registry swaps what it holds in one step: a request reads a package as
 * it was or as it is.
 *
 * One process holds the registry. A script run beside the server holds its
 * own, and loads it itself if it reads packages.
 */

import type { PrismaClient } from '@prisma/client';
import { prisma } from '../config/database';
import logger from '../utils/logger';
import { holdPackage, holdPackages, type HeldPackage } from '../game-systems/registry';
import { packageEntry } from '../game-systems/packageEntry';
import { isBuiltInSystemId } from '../utils/rules/systemRules';
import { readStoredPackage, type PackageIssue } from '../validators/systemPackage/read';

type Db = Pick<PrismaClient, 'installedGameSystem'>;

/** How many of a row's reasons the log carries. */
const REASONS_LOGGED = 5;

/** The longest an id is written to the log: a package id is at most 40 characters, and a row may have been written by hand. */
const ID_LOGGED_MAX = 64;

/** What a load found: the ids held, and those of the rows left out, each in order. */
export interface LoadedSystems {
  held: string[];
  leftOut: string[];
}

interface PackageRow {
  id: string;
  enabled: boolean;
  definition: unknown;
  checksum: string | null;
}

function leftOut(id: string, reasons: PackageIssue[]): null {
  // A reason is a place in the definition and a fixed sentence: nothing else of the row is logged.
  logger.error('An installed game system could not be loaded. Its characters and templates stay closed until an administrator updates or removes it, which goes ahead without it', {
    gameSystem: id.slice(0, ID_LOGGED_MAX),
    reasons: reasons.slice(0, REASONS_LOGGED).map(({ path, reason }) => ({ path, reason })),
  });
  return null;
}

/** The package a row holds, as the registry keeps it; null, and a line in the log, for a row that cannot be read. */
function heldFrom(row: PackageRow): HeldPackage | null {
  if (row.definition === null || row.definition === undefined) {
    return leftOut(row.id, [{ path: '', reason: 'The row holds no definition.' }]);
  }
  const read = readStoredPackage(row.definition);
  if (!read.ok) return leftOut(row.id, read.issues);
  if (read.definition.id !== row.id) return leftOut(row.id, [{ path: 'id', reason: 'The definition is of another id than its row.' }]);
  const built = packageEntry(read.definition);
  if (!built.ok) return leftOut(row.id, built.issues);
  return { entry: built.entry, enabled: row.enabled, rowChecksum: row.checksum };
}

/** Loads run one after another: each starts when the one before it has ended, however that ended. */
let queue: Promise<unknown> = Promise.resolve();

function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const run = queue.then(work, work);
  queue = run.catch(() => undefined);
  return run;
}

const ROW = { id: true, enabled: true, definition: true, checksum: true } as const;

async function loadAll(db: Db): Promise<LoadedSystems> {
  const ids = await db.installedGameSystem.findMany({ where: { builtIn: false }, select: { id: true }, orderBy: { id: 'asc' } });
  const held: HeldPackage[] = [];
  const result: LoadedSystems = { held: [], leftOut: [] };
  // A definition can be 1 MB, so the rows are read one at a time.
  for (const { id } of ids) {
    if (isBuiltInSystemId(id)) continue;
    const row = await db.installedGameSystem.findUnique({ where: { id }, select: { ...ROW, builtIn: true } });
    if (row === null || row.builtIn) continue;
    const one = heldFrom(row);
    if (one === null) result.leftOut.push(id);
    else {
      held.push(one);
      result.held.push(id);
    }
  }
  holdPackages(held);
  return result;
}

/**
 * Loads every package row and puts what could be read in the place of
 * everything the registry held. Rejects when the database cannot be read,
 * leaving the registry as it was.
 */
export function loadInstalledSystems(db: Db = prisma): Promise<LoadedSystems> {
  return inTurn(() => loadAll(db));
}

/**
 * Loads one system's row again: its entry is replaced, or dropped when the
 * row is gone, cannot be read, or is a system CozyVTT ships. The other
 * packages stay as they are. Rejects when the database cannot be read,
 * leaving the registry as it was.
 */
export function reloadInstalledSystem(id: string, db: Db = prisma): Promise<void> {
  return inTurn(async () => {
    if (isBuiltInSystemId(id)) return;
    const row = await db.installedGameSystem.findUnique({ where: { id }, select: { ...ROW, builtIn: true } });
    holdPackage(id, row === null || row.builtIn ? null : heldFrom(row));
  });
}

/**
 * Holds no package from here on, once any load under way has ended: every
 * character and template of one is closed until they are loaded again.
 */
export function forgetInstalledSystems(): Promise<void> {
  return inTurn(async () => {
    holdPackages([]);
  });
}

/**
 * The load before the server listens. A failure is logged and the server
 * starts all the same, holding no package: each one's characters and
 * templates are closed until a restart loads them.
 */
export async function loadInstalledSystemsAtStart(db: Db = prisma): Promise<void> {
  try {
    const { held, leftOut: notLoaded } = await loadInstalledSystems(db);
    if (held.length > 0 || notLoaded.length > 0) {
      logger.info('Installed game systems loaded', { held: held.length, leftOut: notLoaded.length });
    }
  } catch (err: unknown) {
    holdPackages([]);
    logger.error('Could not load the installed game systems at start. Their characters and templates stay closed until a restart loads them', { err });
  }
}

/**
 * The same for one system after an administrator's change to it was
 * committed. The change stands whatever happens here, so a failure is
 * logged and the system dropped from the registry: its sheets are closed
 * until a restart, where they would otherwise be read by a definition the
 * row no longer holds.
 */
export async function reloadAfterChange(id: string, db: Db = prisma): Promise<void> {
  try {
    await reloadInstalledSystem(id, db);
  } catch (err: unknown) {
    if (!isBuiltInSystemId(id)) holdPackage(id, null);
    logger.error('An installed game system was changed and could not be loaded again. Its characters and templates stay closed until a restart', {
      gameSystem: id.slice(0, ID_LOGGED_MAX),
      err,
    });
  }
}
