/**
 * The game system package a campaign archive is on, as an import reads it.
 *
 * An export of a campaign on a package writes the package's definition into
 * the archive (ARCHIVE_PACKAGE_FILE). The file is a stranger's: an import
 * reads it through the reader an administrator's upload goes through, held
 * to the package format's size, and never installs it. It tells the import
 * which version and copy the campaign was exported with, and gives the
 * labels its creature values had there. A file that cannot be read, is too
 * large, or is another package is treated as absent, with a line in the
 * report, and the campaign's package is then known by its id alone.
 *
 * The campaign keeps its package when the package is installed and enabled
 * here, whichever version: one that is not, or is disabled, refuses the
 * import before anything is written, as a character file of it is refused.
 */

import { ArchiveLimitError, ArchiveRefusedError, readArchiveEntry, type ArchiveEntry, type UnpackedTotal } from '../utils/archive';
import { ARCHIVE_PACKAGE_FILE } from '../validators/campaignImport';
import { PACKAGE_MAX_BYTES } from '../validators/game-systems/sheetLimits';
import { isPackageId, type SystemPackage } from '../validators/systemPackage/schema';
import { isBuiltInSystemId } from '../utils/rules/systemRules';
import { normaliseGameSystem } from '../legacy/gameSystemAliases';
import { heldPackage, type PackageSystemEntry } from '../game-systems/registry';
import { megabytes } from '../utils/campaignArchiveSize';
import { readPackageFile, type AcceptedPackage } from './installedGameSystems';
import type { ImportReport } from './campaignImportContent';

/** What an archive's package file is. */
export type ArchivePackage =
  | { kind: 'absent' }
  /** Larger than a package may be: never unpacked past that. */
  | { kind: 'tooLarge' }
  /** Damaged, or not a package the reader takes. */
  | { kind: 'unreadable' }
  | { kind: 'accepted'; accepted: AcceptedPackage };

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

/**
 * The archive's package file (packageEntryOf), read as an administrator's
 * upload is read. Only the archive's own limit passed stops the import: it
 * throws that ArchiveLimitError on.
 */
export async function readArchivePackage(archivePath: string, entry: ArchiveEntry | undefined, total: UnpackedTotal): Promise<ArchivePackage> {
  if (entry === undefined) return { kind: 'absent' };
  let bytes: Buffer;
  try {
    bytes = await readPackageEntry(archivePath, entry, total);
  } catch (error) {
    if (error instanceof ArchiveLimitError && error.limit === 'entry') return { kind: 'tooLarge' };
    if (error instanceof ArchiveLimitError) throw error;
    if (error instanceof ArchiveRefusedError) return { kind: 'unreadable' };
    throw error;
  }
  const read = readPackageFile(bytes);
  return read.ok ? { kind: 'accepted', accepted: read.accepted } : { kind: 'unreadable' };
}

/**
 * Whether a campaign's `gameSystem` from an archive is one a package can
 * have (isPackageId): never a system CozyVTT ships, under its value of any
 * version, nor a word no package may take.
 */
export function namesPackage(value: unknown): value is string {
  return typeof value === 'string' && !isBuiltInSystemId(normaliseGameSystem(value) ?? value) && isPackageId(value);
}

/** The campaign's package, as the import keeps it. */
export interface CampaignPackage {
  /** The package's entry the campaign was checked against, which the write holds it to. */
  entry: PackageSystemEntry;
  /** The definition the archive carries for it, whose labels name creature values written into notes; null without one. */
  labels: SystemPackage | null;
}

const NOT_READ = "so it was not read; the campaign's game system was checked by its id alone.";

/** Why the archive's package file was not read, for the report. */
function notReadSentence(found: ArchivePackage, id: string): string | null {
  switch (found.kind) {
    case 'tooLarge':
      return `${ARCHIVE_PACKAGE_FILE} in the archive is larger than ${megabytes(PACKAGE_MAX_BYTES)}, the most a game system package can be, ${NOT_READ}`;
    case 'unreadable':
      return `${ARCHIVE_PACKAGE_FILE} in the archive is not a game system package CozyVTT can read, ${NOT_READ}`;
    case 'accepted':
      return found.accepted.definition.id === id
        ? null
        : `${ARCHIVE_PACKAGE_FILE} in the archive is the game system "${found.accepted.definition.id}", not the campaign's, ${NOT_READ}`;
    case 'absent':
      return null;
  }
}

/**
 * What is said of a campaign on package `id` this server does not have
 * installed and enabled, for the archive's copy of it at `version`, where
 * the archive carries a readable one: `refused`, the import's refusal;
 * `ahead`, the window's warning before the import is sent, saying what
 * importing would do.
 */
export function packageMissingMessage(id: string, version: string | null, mode: 'refused' | 'ahead'): string {
  const named = version === null ? `"${id}"` : `"${id}", version ${version}`;
  const after = version === null
    ? "An administrator can install or enable it in the Admin Panel's Game Systems tab."
    : "An administrator can install it from this archive in the Admin Panel's Game Systems tab, or enable it there.";
  return mode === 'refused'
    ? `This campaign is for the game system package ${named}, which is not installed on this server or is disabled, so nothing was imported. ${after}`
    : `Importing will be refused: this campaign is for the game system package ${named}, which is not installed on this server or is disabled. ${after}`;
}

/**
 * What the window that previews an archive says, before the archive is
 * sent, of a campaign on package `id` an import would refuse; null where
 * it would not refuse for the package: `id` is no package's, or this
 * server has the package installed and enabled.
 */
export function packageUnavailableMessage(id: unknown, version: string | null): string | null {
  if (!namesPackage(id)) return null;
  const held = heldPackage(id);
  return held === undefined || !held.enabled ? packageMissingMessage(id, version, 'ahead') : null;
}

/**
 * The package a campaign from an archive is imported on: the one its
 * `gameSystem` names, installed and enabled here. Refuses, with
 * ArchiveRefusedError, a package that is not, before anything is written.
 * Says in the report when the archive's package file was not read, and
 * when it is another version or copy than the one installed.
 */
export function campaignPackage(id: string, found: ArchivePackage, report: ImportReport): CampaignPackage {
  const notRead = notReadSentence(found, id);
  const carried = found.kind === 'accepted' && notRead === null ? found.accepted : null;
  const held = heldPackage(id);
  if (held === undefined || !held.enabled) throw new ArchiveRefusedError(packageMissingMessage(id, carried?.definition.version ?? null, 'refused'));
  if (notRead !== null) report.warn(notRead);
  if (carried !== null && carried.checksum !== held.entry.checksum) {
    const exported = carried.definition.version;
    const installed = held.entry.definition.version;
    report.warn(
      exported === installed
        ? `The campaign was exported with a different copy of version ${exported} of its game system "${id}" than this server has, so it was imported on this server's copy.`
        : `The campaign was exported with version ${exported} of its game system "${id}", and this server has version ${installed}, so it was imported on version ${installed}.`
    );
  }
  return { entry: held.entry, labels: carried?.definition ?? null };
}
