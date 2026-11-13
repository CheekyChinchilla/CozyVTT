/**
 * The rows of the game systems CozyVTT ships.
 *
 * A campaign, a character, a template and a creature name their game system
 * by the id of an InstalledGameSystem row. The migration that made the table
 * inserts a row for each built-in system; a database laid out without the
 * migrations (`prisma db push`, as the test database is) has the table and
 * no row. This inserts whichever is missing, so every system the rules file
 * lists has its row wherever the code runs. Rows already there, a package's
 * among them, are left as they are.
 */
import type { PrismaClient } from '@prisma/client';
import logger from '../utils/logger';
import { BUILT_IN_SYSTEM_IDS } from '../utils/rules/systemRules';

/** Inserts the row of each built-in system that has none. */
export async function ensureBuiltInSystems(db: Pick<PrismaClient, 'installedGameSystem'>): Promise<void> {
  await db.installedGameSystem.createMany({
    data: BUILT_IN_SYSTEM_IDS.map((id) => ({ id, builtIn: true })),
    skipDuplicates: true,
  });
}

/**
 * The same, for the server's start. A failure is logged and the server
 * starts all the same: on a database the migrations laid out the rows are
 * already there, and the database refuses a system that has no row.
 */
export async function ensureBuiltInSystemsAtStart(db: Pick<PrismaClient, 'installedGameSystem'>): Promise<void> {
  try {
    await ensureBuiltInSystems(db);
  } catch (err: unknown) {
    logger.error('Could not check the rows of the built-in game systems at start', { err });
  }
}
