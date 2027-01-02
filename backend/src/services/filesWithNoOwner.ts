/**
 * The personal files of deleted accounts that no administrator was told of.
 *
 * An account's deletion leaves its personal files with no owner, and removes
 * the ones nothing uses once it has answered (accountDeletion.ts), naming in
 * the activity log each that stays. A server stopped in between names none,
 * and nobody but an administrator is shown such a file. So the server looks
 * for them as it starts, and writes one line for those no line has named.
 * Deleting nothing here leaves what becomes of them to an administrator.
 */

import { Prisma } from '@prisma/client';
import { prisma } from '../config/database';
import { errorMessage } from '../utils/errors';
import logger from '../utils/logger';

/** The most files one line keeps the ids of, since the Activity tab is sent them; the next start names the rest. */
export const FILES_IN_A_LINE = 200;

/** The most of them a line gives by name. */
const NAMES_IN_A_LINE = 10;

/** Those no line names, by `assetId` (one file) or `assetIds` (this one's), the newest first, each with how many there are. */
const unnamedFiles = (db: Prisma.TransactionClient) => db.$queryRaw<{ id: string; name: string; total: number }[]>`
  WITH named AS (
    SELECT context->>'assetId' AS id FROM "SystemLog"
    UNION
    SELECT jsonb_path_query(context, '$.assetIds[*]') #>> '{}' FROM "SystemLog"
  )
  SELECT id, name, (COUNT(*) OVER ())::int AS total FROM "Asset"
  WHERE "uploadedById" IS NULL AND scope = 'USER' AND NOT EXISTS (SELECT 1 FROM named WHERE named.id = "Asset".id)
  ORDER BY "createdAt" DESC, id
  LIMIT ${FILES_IN_A_LINE}`;

/** Name them in the activity log. Never rejects: the server starts whatever comes of it. */
export async function nameFilesWithNoOwner(db: Prisma.TransactionClient = prisma): Promise<void> {
  try {
    const files = await unnamedFiles(db);
    if (files.length === 0) return;
    const total = files[0].total;
    const names = files.slice(0, NAMES_IN_A_LINE).map(({ name }) => `"${name}"`).join(', ');
    const more = total > NAMES_IN_A_LINE ? ` and ${total - NAMES_IN_A_LINE} more` : '';
    await db.systemLog.create({
      data: {
        level: 'WARNING',
        message: `Personal files left with no owner by deleted accounts, not named here before (${total}): ${names}${more}. ` +
          'Only an admin can see such a file, on the Assets tab under No Uploader (account deleted)',
        context: { assetIds: files.map(({ id }) => id) },
      },
    });
  } catch (error) {
    logger.error('Could not look for the files of deleted accounts', { error: errorMessage(error) });
  }
}
