/**
 * The game system package a campaign archive carries.
 *
 * An export of a campaign on a package writes the package's definition into
 * the archive (ARCHIVE_PACKAGE_FILE). The file is a stranger's: it is
 * unpacked within the package format's size, and read only by the package
 * routes an administrator sends it to.
 */

import { readArchiveEntry, type ArchiveEntry, type UnpackedTotal } from '../utils/archive';
import { ARCHIVE_PACKAGE_FILE } from '../validators/campaignImport';
import { PACKAGE_MAX_BYTES } from '../validators/game-systems/sheetLimits';

/** The archive's package file, where it lists one. */
export function packageEntryOf(files: readonly ArchiveEntry[]): ArchiveEntry | undefined {
  return files.find((file) => file.path === ARCHIVE_PACKAGE_FILE && file.type === 'File');
}

/**
 * The package file's bytes, unpacked within the package format's size and
 * the archive's running total. Throws ArchiveLimitError ('entry' past the
 * package's size, 'total' past the archive's) and ArchiveRefusedError for
 * an entry that cannot be read.
 */
export function readPackageEntry(archivePath: string, entry: ArchiveEntry, total: UnpackedTotal): Promise<Buffer> {
  return readArchiveEntry(archivePath, entry, { maxEntryBytes: PACKAGE_MAX_BYTES, total });
}
