/**
 * The settings of the whole instance, for a test that depends on one.
 *
 * They are one row, which every test file of a run shares and which a new
 * database does not have. A file whose tests need a value sets it itself:
 * one that some other file left there is gone when the files are divided
 * differently, or when it is run alone on an empty database.
 */

import { getSystemSettings } from '../../services/systemSettings';
import { prisma } from './db';

/**
 * Let personal API keys be used, which a new instance does not. A row that
 * lets them already is not written, so this never waits for a test that holds
 * it. A test that turns them off does so in a schema of its own
 * (onOwnSchema.ts).
 */
export async function turnApiKeysOn(): Promise<void> {
  // Made where there is none yet: an update of no rows changes nothing, and says nothing.
  await getSystemSettings(prisma);
  await prisma.systemSettings.updateMany({ where: { apiKeysEnabled: false }, data: { apiKeysEnabled: true } });
}
