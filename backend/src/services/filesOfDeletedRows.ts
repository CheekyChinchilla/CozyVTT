import type { Asset } from '@prisma/client';
import { deleteFile } from '../utils/fileUtils';
import logger from '../utils/logger';
import { noteDone } from '../utils/whoseWork';
import { aRestoreOvertook } from './changeThatWaits';

/**
 * Delete the file of an asset whose row was just deleted, and its thumbnail.
 * Answers false where a restore has begun since, and leaves what is still
 * there: its backup may name them, and may have put them there. Those are left
 * for the Admin Panel's leftover files check, and so is one that cannot be
 * removed, which is logged.
 */
export async function deleteFilesOf({ id, filePath, thumbnailPath }: Pick<Asset, 'id' | 'filePath' | 'thumbnailPath'>): Promise<boolean> {
  for (const file of [filePath, thumbnailPath]) {
    if (!file) continue;
    if (aRestoreOvertook()) {
      logger.warn('A restore began before the files of a deleted asset were deleted, so they are still on disk', { assetId: id });
      return false;
    }
    noteDone();
    await deleteFile(file).catch((error: unknown) => logger.error('A file of a deleted asset is still on disk', { err: error, assetId: id }));
  }
  return true;
}
