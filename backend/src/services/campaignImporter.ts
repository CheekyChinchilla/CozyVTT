/**
 * Campaign Import Service
 * Securely imports a .cozyvtt archive into a new campaign.
 *
 * Security mitigations:
 * - Path traversal: every entry path is checked, and files are written under
 *   new names of the importer's choosing
 * - Zip bombs: the archive is read from disk, and each entry is unpacked
 *   through a counter that stops it at its own limit (10 MB for a data file,
 *   the upload limit of its type for a picture or track) and stops the import
 *   once everything unpacked passes the archive limit
 * - Resource exhaustion: the entry count is read from the archive's end and
 *   refused before its directory is read; manifest counts are capped
 * - Malicious files: every asset must be a MAP, TOKEN or AUDIO file whose
 *   bytes are a format the upload route allows for that type, and is stored
 *   under the format and extension its bytes show
 * - Pictures that unpack to gigabytes in a browser: a map or token picture
 *   over the picture limits (utils/pictureLimits.ts) is left out
 * - JSON injection: size limits, Zod schema validation, and a limit on how
 *   deeply a data file nests (IMPORT_LIMITS.MAX_JSON_DEPTH), checked on its
 *   text before it is parsed
 * - Scope isolation: new IDs for everything, no references to existing data
 * - A game system package the archive carries is only read, never installed
 *   (services/archiveSystemPackage.ts)
 *
 * All or nothing: the pictures and tracks are unpacked into a staging folder,
 * every row is written in one transaction, and the files are moved to where
 * the upload system keeps them only once that has committed. An import that
 * fails at any point leaves no campaign and no files. A campaign on a game
 * system package this server does not have installed and enabled is refused
 * before any of that starts.
 */

import { randomUUID } from 'crypto';
import { z } from 'zod';
import path from 'path';
import { shortenFileName, MAX_ORIGINAL_NAME_LENGTH } from '../validators/assets';
import { ASSET_LIMITS } from '../validators/assetLimits';
import { cutText } from '../utils/cutText';
import { bytesOnceRead } from '../utils/bytesOnceRead';
import { jsonHoldsMoreValuesThan, jsonNestsDeeperThan } from '../utils/jsonDepth';
import { removeNulCharacters } from '../validators/nulCharacter';
import fs from 'fs';
import { Prisma } from '@prisma/client';
import { prisma } from '../config/database';
import { fileTypeFromFile } from 'file-type';
import {
  ManifestSchema,
  CampaignSettingsSchema,
  AssetManifestSchema,
  AssetEntrySchema,
  IMPORT_LIMITS,
  IMPORTABLE_ASSET_TYPES,
} from '../validators/campaignImport';
import type { AssetEntryData, CampaignSettingsData } from '../validators/campaignImport';
import {
  ImportReport,
  prepareMap,
  prepareCreature,
  prepareTokenTemplate,
  importedGameSystem,
  label,
  type PreparedMap,
  type SkippedItem,
  type SkippedKind,
} from './campaignImportContent';
import { preserveAtmosphereAudio, DEFAULT_VIBE_SETTINGS } from '../utils/vibe-presets';
import { ATMOSPHERE_EFFECTS, MAX_OTHER_VIBE_SETTINGS_BYTES, otherVibeSettingsBytes } from './vibeSettingsColumn';
import { vibePeriodAudioAssetId } from '../utils/vibeAudio';
import { inBatches } from '../utils/writeBatches';
import {
  isSafeArchivePath,
  openArchiveFile,
  readArchiveEntry,
  writeArchiveEntry,
  ArchiveLimitError,
  ArchiveRefusedError,
  type ArchiveEntry,
  UnpackedTotal,
} from '../utils/archive';
import { getFileSizeLimit, getTempDirectory, isAcceptedContent, isAllowedExtension, moveFile, storedFileType, ALLOWED_EXTENSIONS, uploadsDirectorySetting } from '../utils/fileUtils';
import { errorMessage } from '../utils/errors';
import { changeThatWaits, DatabaseReplaced, notMade } from './changeThatWaits';
import { keepsToo } from '../utils/keptMeanwhile';
import { namesUnknownGameSystem } from '../game-systems/unknownSystem';
import { GameSystemChanged, holdToLoadedPackage } from './gameSystemAccess';
import { writeSystemLog } from './systemLog';
import { campaignPackage, namesPackage, packageEntryOf, readArchivePackage, readPackageEntry, type ArchivePackage, type CampaignPackage } from './archiveSystemPackage';
import { PACKAGE_MAX_BYTES } from '../validators/game-systems/sheetLimits';
import { startsWithMp3Header } from '../middleware/fileValidation';
import { SentByNobodyNow } from '../middleware/oneAfterAnother';
import { isPictureAssetType, pictureLimitProblem } from '../utils/pictureLimits';
import { getCampaignArchiveSizeLimit, megabytes } from '../utils/campaignArchiveSize';
import logger from '../utils/logger';
import { parseJsonExactly } from '../utils/jsonExact';

// Unresolved: the paths built from it are stored (utils/fileUtils.ts).
const UPLOADS_BASE = uploadsDirectorySetting();

type ImportableAssetType = (typeof IMPORTABLE_ASSET_TYPES)[number];

/**
 * Where an import keeps what it is still working on: the uploaded archive,
 * and a staging folder for the files it unpacks. Inside the uploads volume,
 * so moving a file into place is a rename, never a copy.
 */
export function importTempDirectory(): string {
  return path.join(getTempDirectory(), 'campaign-imports');
}

/**
 * How long the transaction that writes an import may stay open. It reads
 * each map from the archive as it writes it, so a large archive's maps are
 * never held in memory together; fifty 10 MB maps take well under a minute.
 */
const IMPORT_TRANSACTION_TIMEOUT_MS = 5 * 60 * 1000;

/** What an import that failed for a reason of the server's own answers. */
export const IMPORT_FAILED_MESSAGE =
  'The campaign could not be saved, so nothing was imported. The server log has the details.';

/** What an import answers that failed once its campaign was saved, where the campaign could not be removed again. */
const importLeftBehind = (name: string): string =>
  'The campaign was not imported whole, and what had been saved of it could not be removed. ' +
  `It is among your campaigns as "${name}", with pictures or sounds missing. ` +
  'Delete it under Danger Zone in its Campaign Settings, then import the archive again. The server log has the details.';

/** What an import answers when its campaign's package was updated or disabled while it was being written. */
export const IMPORT_SYSTEM_CHANGED_MESSAGE =
  "The campaign's game system was updated or disabled while the campaign was being imported, so nothing was imported. Try again.";

/**
 * An administrator updated or disabled the campaign's package while the
 * import was being written, and nothing of it was kept. The route answers
 * it as a save on a package replaced meanwhile is answered (409,
 * GAME_SYSTEM_CHANGED).
 */
export class CampaignSystemChangedError extends Error {
  constructor() {
    super(IMPORT_SYSTEM_CHANGED_MESSAGE);
    this.name = 'CampaignSystemChangedError';
  }
}

/**
 * The import failed for a reason the archive did not cause, such as a
 * database or disk error. Nothing of it was kept, unless the message says
 * that it was.
 */
export class CampaignImportFailedError extends Error {
  constructor(message = IMPORT_FAILED_MESSAGE) {
    super(message);
    this.name = 'CampaignImportFailedError';
  }
}

// ── Types ───────────────────────────────────────────────────────────────────

export interface CampaignImportPreview {
  formatVersion: number;
  exportedAt: string;
  exportedFrom: string;
  campaignName: string;
  gameSystem: string;
  mapCount: number;
  tokenCount: number;
  creatureCount: number;
  tokenTemplateCount: number;
  assetCount: number;
  includesAudio: boolean;
  totalSizeBytes: number;
}

export interface ImportOptions {
  importTokens?: boolean;
  campaignName?: string;
  /** Asked before the archive is read, and again before what it became is kept: throws where whoever sent it may not send it any more. */
  stillSentBy?: (db: Prisma.TransactionClient) => Promise<void>;
}

export interface ImportResult {
  campaignId: string;
  campaignName: string;
  /** What was created, which may be fewer than the archive held. */
  mapCount: number;
  tokenCount: number;
  creatureCount: number;
  tokenTemplateCount: number;
  /** What was imported in a changed form, in words. */
  warnings: string[];
  /** What was left out, and why. */
  skipped: SkippedItem[];
}

// ── Security helpers ────────────────────────────────────────────────────────

/**
 * Unpack one of the archive's data files and parse it, within the data-file
 * limit and the archive's running total.
 */
async function readEntryText(archivePath: string, entry: ArchiveEntry, total: UnpackedTotal): Promise<string> {
  let bytes: Buffer;
  try {
    bytes = await readArchiveEntry(archivePath, entry, { maxEntryBytes: IMPORT_LIMITS.MAX_JSON_SIZE_BYTES, total });
  } catch (error) {
    throw describeLimit(error, entry, total);
  }
  const text = bytes.toString('utf-8');
  // Checked on the text, before parsing: nothing that walks the parsed data
  // later, the validation or the database's own encoder, then meets more
  // levels than an export ever writes.
  if (jsonNestsDeeperThan(text, IMPORT_LIMITS.MAX_JSON_DEPTH)) throw new LeftUnreadError(entry.path, NESTS_TOO_DEEP);
  if (bytesOnceRead(text, IMPORT_LIMITS.MAX_JSON_BYTES_ONCE_READ) > IMPORT_LIMITS.MAX_JSON_BYTES_ONCE_READ) {
    throw new LeftUnreadError(entry.path, HOLDS_TOO_MUCH);
  }
  return text;
}

/**
 * A data file's text, parsed. U+0000 is taken out of every text in it, keys
 * included, as it is read: PostgreSQL cannot store the character
 * (validators/nulCharacter.ts), and one anywhere in an archive failed the
 * whole import. The report, when there is one, says how many were taken.
 */
function parseEntryText(text: string, entry: ArchiveEntry, report?: ImportReport): unknown {
  let data: unknown;
  try {
    data = parseJsonExactly(text);
  } catch {
    throw new ArchiveRefusedError(`${entry.path} in the archive is damaged: it is not readable data.`);
  }
  const { value, removed } = removeNulCharacters(data);
  if (removed > 0) {
    report?.warn(
      `${entry.path}: removed ${removed.toLocaleString('en-US')} null ${removed === 1 ? 'character' : 'characters'} (U+0000) from its text, which the app cannot store.`
    );
  }
  return value;
}

/** Why a map holding more values than an export ever writes is left out. */
const TOO_MANY_VALUES_REASON = `It holds more than ${IMPORT_LIMITS.MAX_MAP_VALUES.toLocaleString('en-US')} values, far more than CozyVTT ever writes for one map.`;

async function readJsonEntry(archivePath: string, entry: ArchiveEntry, total: UnpackedTotal, report?: ImportReport): Promise<unknown> {
  return parseEntryText(await readEntryText(archivePath, entry, total), entry, report);
}

/** What is wrong with a data file that is not read, in words that follow its name. */
const NESTS_TOO_DEEP = `nests more than ${IMPORT_LIMITS.MAX_JSON_DEPTH} levels deep, far deeper than CozyVTT ever writes`;
const HOLDS_TOO_MUCH = 'holds far more than CozyVTT ever writes in one file';

/**
 * A data file nests deeper than an export ever writes, or would come to more
 * in memory. Refuses the archive, unless the file holds one map, or the
 * creatures or templates, which are then left out, with `reason`.
 */
class LeftUnreadError extends ArchiveRefusedError {
  readonly reason: string;
  constructor(file: string, what: string) {
    super(`${file} in the archive ${what}. It may be damaged, or not a CozyVTT export.`);
    this.name = 'LeftUnreadError';
    this.reason = `Its data ${what}.`;
  }
}

/**
 * How many items JSON text's top-level list holds, and where the `max`th one
 * ends (the comma after it), when there are more; null when the text is not a
 * list. Read without parsing, as jsonNestsDeeperThan reads: a list of tens of
 * thousands of items costs far more parsed than its text.
 */
export function jsonListCut(text: string, max: number): { items: number; cutAt: number | null } | null {
  let i = 0;
  while (i < text.length && /\s/.test(text[i])) i++;
  if (text.charCodeAt(i) !== 0x5b) return null;
  let depth = 0;
  let inString = false;
  let items = 0;
  let holdsValue = false;
  let cutAt: number | null = null;
  for (; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (inString) {
      if (c === 0x5c) i++; // a backslash escapes the next character
      else if (c === 0x22) inString = false;
      continue;
    }
    if (c === 0x22) {
      inString = true;
      holdsValue = true;
    } else if (c === 0x7b || c === 0x5b) {
      depth++;
      if (depth > 1) holdsValue = true;
    } else if (c === 0x7d || c === 0x5d) {
      depth--;
      if (depth === 0) {
        if (holdsValue) items++;
        break;
      }
    } else if (depth === 1) {
      if (c === 0x2c) {
        items++;
        holdsValue = false;
        if (items === max && cutAt === null) cutAt = i;
      } else if (c !== 0x20 && c !== 0x0a && c !== 0x0d && c !== 0x09) {
        holdsValue = true;
      }
    }
  }
  return { items, cutAt: items > max ? cutAt : null };
}

/**
 * Read the archive's creatures or templates, or nothing, listed as left
 * out, when the file is left unread (LeftUnreadError). Only the first
 * `max` items are parsed; the rest are listed as left out.
 */
async function readListEntry(
  archivePath: string,
  entry: ArchiveEntry,
  total: UnpackedTotal,
  kind: SkippedKind,
  what: string,
  report: ImportReport,
  limit: { max: number; one: string; many: string }
): Promise<unknown> {
  let text: string;
  try {
    text = await readEntryText(archivePath, entry, total);
  } catch (error) {
    if (!(error instanceof LeftUnreadError)) throw error;
    report.skip(kind, `${what} in the archive`, error.reason);
    return [];
  }
  const cut = jsonListCut(text, limit.max);
  if (cut?.cutAt == null) return parseEntryText(text, entry, report);
  const over = cut.items - limit.max;
  report.skip(
    kind,
    `${over.toLocaleString('en-US')} ${over === 1 ? limit.one : limit.many}`,
    `An archive can carry ${limit.max.toLocaleString('en-US')} ${limit.many}. These were the last in its list.`
  );
  // In place of the whole text, which is let go of before this is parsed.
  text = `${text.slice(0, cut.cutAt)}]`;
  return parseEntryText(text, entry, report);
}

/** Say in words which limit an archive passed, or pass any other error on. */
function describeLimit(error: unknown, entry: ArchiveEntry, total: UnpackedTotal): unknown {
  if (!(error instanceof ArchiveLimitError)) return error;
  if (error.limit === 'total') {
    return new ArchiveRefusedError(
      `The archive unpacks to more than ${megabytes(total.maxBytes)}, the most this server accepts for one campaign. ` +
        'It may be damaged, or not a CozyVTT export.'
    );
  }
  return new ArchiveRefusedError(
    `${entry.path} in the archive unpacks to more than ${megabytes(IMPORT_LIMITS.MAX_JSON_SIZE_BYTES)}, ` +
      'more than a campaign archive ever holds there. It may be damaged, or not a CozyVTT export.'
  );
}

/** Parse one of the archive's own files with `schema`, refusing the archive in words when it does not fit. */
function parseArchiveFile<T>(schema: z.ZodType<T>, value: unknown, file: string): T {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  const where = issue?.path.length ? ` (${issue.path.join('.')})` : '';
  throw new ArchiveRefusedError(`${file} in the archive is not one CozyVTT can read${where}: ${issue?.message ?? 'invalid'}`);
}

/** The archive's size on disk, refused when it is over the limit. */
async function checkArchiveSize(archivePath: string, maxSize: number): Promise<void> {
  const { size } = await fs.promises.stat(archivePath);
  if (size > maxSize) {
    throw new ArchiveRefusedError(`The archive is ${megabytes(size)}, more than the ${megabytes(maxSize)} this server accepts.`);
  }
}

/**
 * What an imported asset file is, by its bytes, when that is a format the
 * upload route accepts for its type; null otherwise. The same rule as an
 * upload (middleware/fileValidation.ts): the detected type, and the extension
 * it is stored under, must be ones the type allows (isAcceptedContent), and
 * an MP3 the detector does not know is accepted on its header when its name
 * says it is one.
 */
async function identifyAsset(
  filePath: string,
  type: ImportableAssetType,
  originalName: string
): Promise<{ mime: string; ext: string } | null> {
  const found = await fileTypeFromFile(filePath);
  if (found) {
    const detected = storedFileType(found);
    return isAcceptedContent(type, detected) ? detected : null;
  }
  const named = path.extname(originalName).toLowerCase();
  if (type === 'AUDIO' && named === '.mp3' && (await startsWithMp3Header(filePath))) return { mime: 'audio/mpeg', ext: 'mp3' };
  return null;
}

/**
 * The name an imported asset is shown and downloaded under: the archive's,
 * unless its extension is not one its type allows, when the extension its
 * bytes call for replaces it. A picture named `rules.exe` downloads as
 * `rules.png`.
 */
function displayName(originalName: string, type: ImportableAssetType, ext: string): string {
  // Cut to what an upload keeps, extension kept: the archive allows longer.
  if (isAllowedExtension(type, path.extname(originalName))) return shortenFileName(originalName, MAX_ORIGINAL_NAME_LENGTH);
  const base = originalName.replace(/\.[^.]*$/, '') || 'asset';
  return shortenFileName(`${base}.${ext}`, MAX_ORIGINAL_NAME_LENGTH);
}

// ── Preview ───────────────────────────────────────────────────────

/**
 * Point each vibe period's audio at the imported copy of its asset.
 *
 * Returns the settings to store, or null when the archive's settings name no
 * audio at all (nothing to change). A value that is not an asset id, or an
 * id the archive's asset manifest does not carry, becomes no audio.
 */
export function remapVibePeriodAudio(
  vibeSettings: unknown,
  assetIdMap: Map<string, string>,
): Record<string, unknown> | null {
  if (!vibeSettings || typeof vibeSettings !== 'object' || Array.isArray(vibeSettings)) return null;
  const settings = vibeSettings as Record<string, unknown>;
  if (!Array.isArray(settings.periods)) return null;

  let touched = false;
  const periods = settings.periods.map((period) => {
    if (!period || typeof period !== 'object' || Array.isArray(period)) return period;
    const p = period as Record<string, unknown>;
    if (p.audio == null) return period;
    touched = true;
    const oldId = vibePeriodAudioAssetId(p.audio);
    return { ...p, audio: (oldId && assetIdMap.get(oldId)) ?? null };
  });

  return touched ? { ...settings, periods } : null;
}

/**
 * The campaign's ambient track, pointed at the imported copy of its file,
 * with its volume and looping as the Atmosphere panel stores them; or
 * undefined when the archive names no track this import brought in.
 */
export function remapAtmosphereAudio(
  vibeSettings: unknown,
  audioIdMap: Map<string, string>,
): { assetId: string; volume: number; loop: boolean } | undefined {
  if (!vibeSettings || typeof vibeSettings !== 'object' || Array.isArray(vibeSettings)) return undefined;
  const ambient = (vibeSettings as Record<string, unknown>).atmosphereAudio;
  if (!ambient || typeof ambient !== 'object' || Array.isArray(ambient)) return undefined;
  const { assetId, volume, loop } = ambient as Record<string, unknown>;
  const oldId = vibePeriodAudioAssetId(assetId);
  const newId = oldId ? audioIdMap.get(oldId) : undefined;
  if (!newId) return undefined;
  return {
    assetId: newId,
    volume: typeof volume === 'number' && Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 0.5,
    loop: loop !== false,
  };
}

/**
 * An archive's vibe settings, or, where they hold more beside their periods
 * than a campaign may keep, what the server writes there itself: the periods,
 * whether the vibe is on and the weather. A weather that is none is left out.
 */
function vibeWithinLimit(vibeSettings: unknown, report: ImportReport): Record<string, unknown> | undefined {
  if (!vibeSettings || typeof vibeSettings !== 'object' || Array.isArray(vibeSettings)) return undefined;
  const { atmosphereEffect, ...settings } = vibeSettings as Record<string, unknown>;
  const weather = (atmosphereEffect === null || ATMOSPHERE_EFFECTS.includes(atmosphereEffect)) && { atmosphereEffect };
  if (otherVibeSettingsBytes(settings) <= MAX_OTHER_VIBE_SETTINGS_BYTES) return { ...settings, ...weather };
  report.warn('The atmosphere settings held more than a campaign may keep, so only their periods, weather and sound were brought in.');
  return { periods: settings.periods, ...(typeof settings.enabled === 'boolean' && { enabled: settings.enabled }), ...weather };
}

/** An archive's vibe settings within that limit, with the ambient track they name as remapAtmosphereAudio reads it and nothing else of it. */
function vibeToKeep(vibeSettings: CampaignSettingsData['vibeSettings'], report: ImportReport): unknown {
  const kept = vibeWithinLimit(preserveAtmosphereAudio(vibeSettings), report);
  const ambient = vibeSettings?.atmosphereAudio;
  if (!kept || !ambient || typeof ambient !== 'object' || Array.isArray(ambient)) return kept;
  const { assetId, volume, loop } = ambient as Record<string, unknown>;
  return {
    ...kept,
    atmosphereAudio: { assetId: vibePeriodAudioAssetId(assetId), ...(typeof volume === 'number' && { volume }), loop: loop !== false },
  };
}

/**
 * Say which atmosphere tracks the archive names but does not hold: an
 * export made without "Include audio assets", or by a version whose export
 * never included sound.
 */
function sayMissingTracks(vibeSettings: unknown, audioIdMap: Map<string, string>, ambientKept: boolean, report: ImportReport): void {
  if (!vibeSettings || typeof vibeSettings !== 'object' || Array.isArray(vibeSettings)) return;
  const settings = vibeSettings as Record<string, unknown>;
  const periods = Array.isArray(settings.periods) ? settings.periods : [];
  const missing = periods
    .filter((p): p is Record<string, unknown> => p !== null && typeof p === 'object' && !Array.isArray(p))
    .filter((p) => {
      const id = vibePeriodAudioAssetId(p.audio);
      return id !== null && !audioIdMap.has(id);
    })
    .map((p) => label(p.name, 'unnamed'));
  if (missing.length > 0) {
    const names = missing.length === 1 ? missing[0] : `${missing.slice(0, -1).join(', ')} and ${missing[missing.length - 1]}`;
    report.warn(
      `The archive holds no track for the atmosphere's ${names} ${missing.length === 1 ? 'period' : 'periods'}, so ${missing.length === 1 ? 'it has' : 'they have'} none. ` +
        'Export with Include audio assets ticked to bring tracks across.'
    );
  }
  const ambient = settings.atmosphereAudio;
  const ambientId = ambient && typeof ambient === 'object' ? vibePeriodAudioAssetId((ambient as Record<string, unknown>).assetId) : null;
  if (ambientId && !ambientKept) {
    report.warn('The archive holds no file for the ambient track, so none is playing. Export with Include audio assets ticked to bring it across.');
  }
}

export async function previewCampaignImport(
  archivePath: string
): Promise<CampaignImportPreview> {
  const maxSize = await getCampaignArchiveSizeLimit();
  await checkArchiveSize(archivePath, maxSize);

  // Extract only manifest.json
  const directory = await openArchiveFile(archivePath, IMPORT_LIMITS.MAX_FILE_COUNT);
  const manifestEntry = directory.files.find((f) => f.path === 'manifest.json');
  if (!manifestEntry) {
    throw new ArchiveRefusedError('Invalid archive: missing manifest.json');
  }

  const manifestRaw = await readJsonEntry(archivePath, manifestEntry, new UnpackedTotal(maxSize));
  const parsed = ManifestSchema.safeParse(manifestRaw);
  if (!parsed.success) {
    throw new ArchiveRefusedError(`Invalid manifest: ${parsed.error.issues.map((i) => i.message).join('; ')}`);
  }

  return parsed.data;
}

// ── Import ────────────────────────────────────────────────────────

/** A picture or track unpacked into the staging folder, waiting for the campaign to be saved. */
interface StagedAsset {
  oldId: string;
  newId: string;
  type: ImportableAssetType;
  /** The folder its kind lives in under the uploads folder, and in its address. */
  typeDir: 'maps' | 'tokens' | 'audio';
  stagedPath: string;
  /** Where it is moved once the campaign is saved, as the asset row records it. */
  finalPath: string;
  filename: string;
  originalName: string;
  mimeType: string;
  fileSize: number;
  /** Its own name and description, when its entry gives them. */
  name?: string;
  description?: string;
  tags: string[];
}

/** Each kind of asset an archive carries, in words. */
const ASSET_KIND_WORDS: Record<ImportableAssetType, string> = {
  MAP: 'a map picture',
  TOKEN: 'a token picture',
  AUDIO: 'a sound file',
};

/** The folder each kind of imported asset is kept in, as uploads keep them. */
function folderFor(type: ImportableAssetType): StagedAsset['typeDir'] {
  return type === 'MAP' ? 'maps' : type === 'AUDIO' ? 'audio' : 'tokens';
}

/**
 * Unpack every asset the manifest lists into `staging`, identify each by its
 * bytes, and name it after what it is. An asset that is missing, over its
 * type's upload limit, not a format its type allows, or a picture over the
 * picture limits (utils/pictureLimits.ts) is left out.
 */
async function stageAssets(
  archivePath: string,
  files: ArchiveEntry[],
  total: UnpackedTotal,
  staging: string,
  campaignId: string,
  report: ImportReport
): Promise<StagedAsset[]> {
  const staged: StagedAsset[] = [];
  const manifestEntry = files.find((f) => f.path === 'assets/asset-manifest.json');
  if (!manifestEntry) return staged;
  const assetManifest = parseArchiveFile(AssetManifestSchema, await readJsonEntry(archivePath, manifestEntry, total, report), 'assets/asset-manifest.json');
  for (const [oldId, rawInfo] of Object.entries(assetManifest)) {
    const fields = rawInfo !== null && typeof rawInfo === 'object' ? (rawInfo as Record<string, unknown>) : {};
    const parsedInfo = AssetEntrySchema.safeParse(rawInfo);
    if (!parsedInfo.success) {
      const notCarried = typeof fields.type === 'string' && !(IMPORTABLE_ASSET_TYPES as readonly string[]).includes(fields.type);
      report.skip(
        'asset',
        label(fields.originalName, oldId),
        notCarried
          ? 'A campaign archive carries map pictures, token pictures and audio, and this is none of them.'
          : 'Its entry in the archive cannot be read.'
      );
      continue;
    }
    const assetInfo: AssetEntryData = parsedInfo.data;
    const assetEntry = files.find((f) => f.path.startsWith(`assets/${oldId}`));
    if (!assetEntry) {
      report.skip('asset', label(assetInfo.originalName, oldId), 'Its file is missing from the archive.');
      continue;
    }

    const newId = randomUUID();
    // Unpacked under a name with no extension a serving route knows, and
    // named after its content once that is known.
    const unpackedPath = path.join(staging, `${newId}.importing`);

    // A picture or track may be as large as an upload of its type, and no larger.
    let fileSize: number;
    try {
      fileSize = await writeArchiveEntry(archivePath, assetEntry, unpackedPath, {
        maxEntryBytes: getFileSizeLimit(assetInfo.type),
        total,
      });
    } catch (error) {
      if (error instanceof ArchiveLimitError && error.limit === 'entry') {
        report.skip(
          'asset',
          label(assetInfo.originalName, oldId),
          `It is larger than the ${megabytes(getFileSizeLimit(assetInfo.type))} an upload of its kind may be.`
        );
        continue;
      }
      throw describeLimit(error, assetEntry, total);
    }

    const content = await identifyAsset(unpackedPath, assetInfo.type, assetInfo.originalName);
    if (!content) {
      logger.warn('Skipping asset whose content is not a format its type allows', { oldId, type: assetInfo.type, declaredMime: assetInfo.mimeType });
      report.skip(
        'asset',
        label(assetInfo.originalName, oldId),
        `Its content is not a format ${ASSET_KIND_WORDS[assetInfo.type]} can be (${ALLOWED_EXTENSIONS[assetInfo.type].join(', ')}).`
      );
      await fs.promises.rm(unpackedPath, { force: true });
      continue;
    }
    // A picture is held to the limits an upload of its kind is.
    const tooLarge = isPictureAssetType(assetInfo.type) ? await pictureLimitProblem(unpackedPath, assetInfo.type) : null;
    if (tooLarge) {
      report.skip('asset', label(assetInfo.originalName, oldId), tooLarge);
      await fs.promises.rm(unpackedPath, { force: true });
      continue;
    }
    const filename = `${newId}.${content.ext}`;
    const stagedPath = path.join(staging, filename);
    await fs.promises.rename(unpackedPath, stagedPath);
    const typeDir = folderFor(assetInfo.type);
    // Its own name and description, held to what an upload may set: one an
    // older release stored longer is cut to fit, and the import says so.
    const fit = (text: string | undefined, max: number, what: string): string | undefined => {
      if (text === undefined || text.length <= max) return text;
      report.warn(`Asset "${label(assetInfo.originalName, oldId)}": shortened its ${what} to ${max.toLocaleString('en-US')} characters.`);
      return cutText(text, max);
    };
    staged.push({
      oldId,
      newId,
      type: assetInfo.type,
      typeDir,
      stagedPath,
      // Stored under uploads/{type}/campaigns/{campaignId}/, as the upload system stores them.
      finalPath: path.join(UPLOADS_BASE, typeDir, 'campaigns', campaignId, filename),
      filename,
      originalName: displayName(assetInfo.originalName, assetInfo.type, content.ext),
      mimeType: content.mime,
      fileSize,
      name: fit(assetInfo.name, ASSET_LIMITS.maxNameLength, 'name'),
      description: fit(assetInfo.description, ASSET_LIMITS.maxDescriptionLength, 'description'),
      tags: assetInfo.tags ?? [],
    });
  }
  return staged;
}

/** Move every staged file to where its asset row says it is. */
async function moveIntoPlace(assets: StagedAsset[]): Promise<void> {
  for (const asset of assets) {
    await fs.promises.mkdir(path.resolve(path.dirname(asset.finalPath)), { recursive: true });
    await moveFile(asset.stagedPath, path.resolve(asset.finalPath));
  }
}

/**
 * Take back a campaign whose rows were saved but whose files could not be
 * put in place: its asset rows (which outlive a deleted campaign), the
 * campaign with everything that cascades from it, and its folders. False where
 * the rows could not be removed: the campaign stays then, and so do the files
 * it has. Throws DatabaseReplaced where a restore has replaced the database that
 * has the campaign.
 */
async function undoImport(campaignId: string, importingUserId: string): Promise<boolean> {
  try {
    await changeThatWaits(importingUserId, async (tx) => {
      await tx.asset.deleteMany({ where: { campaignId } });
      await tx.campaign.deleteMany({ where: { id: campaignId } });
    }, { neverRefused: true });
  } catch (error) {
    logger.error('Could not remove a campaign whose import failed after it was saved', { campaignId, error: errorMessage(error) });
    if (error instanceof DatabaseReplaced) throw error;
    return false;
  }
  for (const typeDir of ['maps', 'tokens', 'audio'] as const) {
    await fs.promises
      .rm(path.resolve(UPLOADS_BASE, typeDir, 'campaigns', campaignId), { recursive: true, force: true })
      .catch(() => undefined);
  }
  return true;
}

/** The game system a campaign from an archive is imported on, and its package where it is on one. */
interface CampaignSystem {
  gameSystem: string | null;
  package: CampaignPackage | null;
}

/**
 * The campaign's game system: a system CozyVTT ships as importedGameSystem
 * reads it, or a package as campaignPackage decides, reading the archive's
 * package file only then.
 */
async function campaignSystem(
  archivePath: string,
  files: ArchiveEntry[],
  value: unknown,
  total: UnpackedTotal,
  report: ImportReport
): Promise<CampaignSystem> {
  if (!namesPackage(value)) {
    const gameSystem = importedGameSystem(value, "The campaign's", "The archive's game system is no longer supported, so the campaign has none.", report);
    return { gameSystem: gameSystem ?? null, package: null };
  }
  const entry = packageEntryOf(files);
  let found: ArchivePackage;
  try {
    found = await readArchivePackage(archivePath, entry, total);
  } catch (error) {
    throw entry === undefined ? error : describeLimit(error, entry, total);
  }
  return { gameSystem: value, package: campaignPackage(value, found, report) };
}

/**
 * The campaign as its own file has it, without what it does not keep of that
 * file, and the game system it is on.
 */
async function readCampaignSettings(archivePath: string, files: ArchiveEntry[], total: UnpackedTotal, report: ImportReport) {
  const entry = files.find((f) => f.path === 'campaign.json');
  if (!entry) throw new ArchiveRefusedError('Invalid archive: missing campaign.json');
  const { gameSystem, vibeSettings, ...settings } = parseArchiveFile(CampaignSettingsSchema, await readJsonEntry(archivePath, entry, total, report), 'campaign.json');
  // Decided before anything is written: a package this server does not have
  // installed and enabled refuses the archive.
  const system = await campaignSystem(archivePath, files, gameSystem, total, report);
  return { ...settings, vibeSettings: vibeToKeep(vibeSettings, report), system };
}

/** What the Admin Panel's Game Systems tab is told of an archive that carries no package. */
export const NO_PACKAGE_IN_ARCHIVE =
  'This campaign archive carries no game system package. Only an archive exported from a campaign on an installed game system package has one.';

/**
 * The package file a campaign archive carries, as bytes, for an
 * administrator to preview and install as they would the file itself.
 * Nothing else in the archive is read: its directory, within the campaign
 * import's limits, and that one entry, within the package format's size.
 * Refuses, with ArchiveRefusedError, an archive the import would refuse
 * before reading it, one that carries no package file, and a package file
 * that is too large or cannot be read.
 */
export async function packageFileOfArchive(archivePath: string): Promise<Buffer> {
  const maxSize = await getCampaignArchiveSizeLimit();
  await checkArchiveSize(archivePath, maxSize);
  const directory = await openArchiveFile(archivePath, IMPORT_LIMITS.MAX_FILE_COUNT);
  const entry = packageEntryOf(directory.files);
  if (entry === undefined) throw new ArchiveRefusedError(NO_PACKAGE_IN_ARCHIVE);
  const total = new UnpackedTotal(maxSize);
  try {
    return await readPackageEntry(archivePath, entry, total);
  } catch (error) {
    if (error instanceof ArchiveLimitError && error.limit === 'entry') {
      throw new ArchiveRefusedError(`The game system package in this archive is larger than ${megabytes(PACKAGE_MAX_BYTES)}, the most a package can be.`);
    }
    throw describeLimit(error, entry, total);
  }
}

export async function importCampaign(
  archivePath: string,
  importingUserId: string,
  options: ImportOptions = {}
): Promise<ImportResult> {
  const { importTokens = true, campaignName, stillSentBy } = options;
  await stillSentBy?.(prisma);
  const maxSize = await getCampaignArchiveSizeLimit();
  await checkArchiveSize(archivePath, maxSize);

  // 1. Open ZIP and validate structure
  const directory = await openArchiveFile(archivePath, IMPORT_LIMITS.MAX_FILE_COUNT);

  // Enforce max file count
  if (directory.files.length > IMPORT_LIMITS.MAX_FILE_COUNT) {
    throw new ArchiveRefusedError(`Archive contains too many files (${directory.files.length}, max ${IMPORT_LIMITS.MAX_FILE_COUNT})`);
  }

  // Validate all paths are safe
  for (const file of directory.files) {
    if (!isSafeArchivePath(file.path)) {
      throw new ArchiveRefusedError(`Unsafe file path detected: ${file.path}`);
    }
  }

  // 2. Extract and validate manifest
  const manifestEntry = directory.files.find((f) => f.path === 'manifest.json');
  if (!manifestEntry) throw new ArchiveRefusedError('Invalid archive: missing manifest.json');

  // Everything unpacked from the archive, against its limit (zip bomb protection).
  const total = new UnpackedTotal(maxSize);
  const report = new ImportReport();

  const manifestData = parseArchiveFile(ManifestSchema, await readJsonEntry(archivePath, manifestEntry, total, report), 'manifest.json');

  // Each data file is read by a function of its own, which gives back what is
  // kept of it. This one waits many times, and holds whatever it has had in
  // hand while it does: one file beside the next is more than an import is
  // counted for (memoryLimits.test.ts).

  // 3. Extract campaign settings
  const campaignSettings = await readCampaignSettings(archivePath, directory.files, total, report);
  const { system } = campaignSettings;
  const gameSystem = system.gameSystem;
  const carriedPackage = system.package?.labels ?? null;

  const newCampaignId = randomUUID();
  const staging = path.join(importTempDirectory(), `${newCampaignId}.staging`);
  await fs.promises.mkdir(path.resolve(staging), { recursive: true });

  try {
    // 4. Unpack the pictures and tracks, so their new ids are known.
    const assets = await stageAssets(archivePath, directory.files, total, path.resolve(staging), newCampaignId, report);
    const assetRefMap = new Map(assets.map((a) => [a.oldId, `/api/assets/${a.typeDir}/${a.newId}`])); // old id → new address
    // Old id → new id, for the sound files this import brought in: the only
    // assets the atmosphere may name.
    const audioIdMap = new Map(assets.filter((a) => a.type === 'AUDIO').map((a) => [a.oldId, a.newId]));

    /** Remap an asset reference from the archive to the new URL. */
    const remapAsset = (ref: string | null | undefined): string | null => (ref ? (assetRefMap.get(ref) ?? null) : null);
    const mapPictureIds = new Set(assets.filter((a) => a.type === 'MAP').map((a) => a.oldId));
    const isMapPicture = (ref: string): boolean => mapPictureIds.has(ref);
    const tokenPictureIds = new Set(assets.filter((a) => a.type === 'TOKEN').map((a) => a.oldId));
    const isTokenPicture = (ref: string): boolean => tokenPictureIds.has(ref);

    // The same presets a new campaign gets, so an archive with no atmosphere
    // settings imports with the atmosphere the allowlists accept.
    const defaultVibeSettings = JSON.parse(JSON.stringify(DEFAULT_VIBE_SETTINGS)) as Prisma.InputJsonValue;
    // Vibe periods name audio assets by id; point them at the imported copies.
    // A track the archive does not carry becomes no audio, so an old note or a
    // reference to an asset left out of the export never dangles.
    const periodsRemapped =
      remapVibePeriodAudio(campaignSettings.vibeSettings, audioIdMap) ?? campaignSettings.vibeSettings;
    // The archive is a file the importer chose, so its ambient track is a
    // client-supplied asset id like any other and is never kept as it is.
    // It is pointed at this import's own copy of the file instead, an asset
    // of the new campaign, or dropped.
    const ambient = remapAtmosphereAudio(campaignSettings.vibeSettings, audioIdMap);
    sayMissingTracks(campaignSettings.vibeSettings, audioIdMap, ambient !== undefined, report);
    const keptVibe = preserveAtmosphereAudio(periodsRemapped);
    const vibeSettings =
      keptVibe && typeof keptVibe === 'object' && ambient ? { ...(keptVibe as Record<string, unknown>), atmosphereAudio: ambient } : keptVibe;
    const name = campaignName || campaignSettings.name;

    /** The map at `index` of the archive as it is to be written, with nothing kept of what it was read from; null where it is left out. */
    const readMap = async (index: number): Promise<PreparedMap | null> => {
      const mapEntry = directory.files.find((f) => f.path === `maps/map-${index}.json`);
      if (!mapEntry) {
        report.skip('map', `Map ${index + 1}`, 'Its file is missing from the archive.');
        return null;
      }
      let mapRaw: unknown;
      try {
        // Counted on the text first: 10 MB of tiny walls costs several
        // times what the largest real map does to parse.
        const mapText = await readEntryText(archivePath, mapEntry, total);
        if (jsonHoldsMoreValuesThan(mapText, IMPORT_LIMITS.MAX_MAP_VALUES)) {
          report.skip('map', `Map ${index + 1}`, TOO_MANY_VALUES_REASON);
          return null;
        }
        mapRaw = parseEntryText(mapText, mapEntry, report);
      } catch (error) {
        if (!(error instanceof LeftUnreadError)) throw error;
        report.skip('map', `Map ${index + 1}`, error.reason);
        return null;
      }
      return prepareMap(mapRaw, { index, importTokens, remapAsset, isMapPicture, isTokenPicture, report, carriedPackage, campaignSystem: gameSystem });
    };

    /** The map at `index` of the archive, and its drawings; null where it is left out. */
    const importMap = async (tx: Prisma.TransactionClient, index: number): Promise<{ id: string; tokenCount: number } | null> => {
      const prepared = await readMap(index);
      if (!prepared) return null;

      const mapId = randomUUID();
      await tx.map.create({
        data: { ...prepared.data, id: mapId, campaignId: newCampaignId, createdAt: new Date(importedAt + assets.length + index) },
        // Given back whole otherwise, as large as it was sent.
        select: { id: true },
      });
      // After their map, with no author and each a millisecond after the
      // last, so drawings with the same sortKey keep the archive's order.
      await inBatches(prepared.drawings, ({ share, ...drawing }, n) => ({
        // The GM's share goes back to the importing GM, the players' with no author.
        ...drawing, mapId, authorId: share === 'GM' ? importingUserId : null, createdAt: new Date(importedAt + n),
      }), (data: Prisma.MapDrawingCreateManyInput[]) => tx.mapDrawing.createMany({ data }));
      return { id: mapId, tokenCount: prepared.tokenCount };
    };

    /** The archive's creatures, and how many there were. */
    const importCreatures = async (tx: Prisma.TransactionClient): Promise<number> => {
      const creaturesEntry = directory.files.find((f) => f.path === 'creatures/creatures.json');
      if (!creaturesEntry) return 0;
      const creaturesRaw = await readListEntry(archivePath, creaturesEntry, total, 'creature', 'Creatures', report,
        { max: IMPORT_LIMITS.MAX_CREATURES, one: 'creature', many: 'creatures' });
      if (!Array.isArray(creaturesRaw)) return 0;
      return inBatches(creaturesRaw, (raw) => {
        const row = prepareCreature(raw, { campaignSystem: gameSystem, remapAsset, isTokenPicture, report, carriedPackage });
        return row ? { ...row, id: randomUUID(), createdById: importingUserId, campaignId: newCampaignId } : null;
      }, (data: Prisma.CreatureTemplateCreateManyInput[]) => tx.creatureTemplate.createMany({ data }));
    };

    /** The archive's token templates, and how many there were. */
    const importTokenTemplates = async (tx: Prisma.TransactionClient): Promise<number> => {
      const templatesEntry = directory.files.find((f) => f.path === 'token-templates/templates.json');
      if (!templatesEntry) return 0;
      const templatesRaw = await readListEntry(archivePath, templatesEntry, total, 'tokenTemplate', 'Token templates', report,
        { max: IMPORT_LIMITS.MAX_TOKEN_TEMPLATES, one: 'token template', many: 'token templates' });
      if (!Array.isArray(templatesRaw)) return 0;
      return inBatches(templatesRaw, (raw) => {
        const row = prepareTokenTemplate(raw, { campaignSystem: gameSystem, remapAsset, isTokenPicture, report, carriedPackage });
        return row ? { ...row, id: randomUUID(), createdById: importingUserId, campaignId: newCampaignId } : null;
      }, (data: Prisma.TokenTemplateCreateManyInput[]) => tx.tokenTemplate.createMany({ data }));
    };

    // 5. Every row in one transaction: a failure anywhere leaves none of them.
    // A row's creation time is the transaction's own start unless it is
    // given one, and the Map Library and the asset library list by it, so
    // each asset and map is given its own, a millisecond apart, in the
    // archive's order.
    const importedAt = Date.now();
    // What this keeps while the change waits is no part of its request's body.
    keepsToo([campaignSettings, vibeSettings, assets, directory.files, report.result()]);
    let counts: Pick<ImportResult, 'mapCount' | 'tokenCount' | 'creatureCount' | 'tokenTemplateCount'>;
    try {
      counts = await changeThatWaits(
        importingUserId,
        async (tx, waitForTheRest) => {
          await tx.campaign.create({
            data: {
              id: newCampaignId,
              name,
              description: campaignSettings.description || null,
              gameSystem,
              status: 'PREPARATION',
              ownerId: importingUserId,
              vibeSettings: (vibeSettings as Prisma.InputJsonValue) || defaultVibeSettings,
              currentVibe: campaignSettings.currentVibe || null,
              spiritLayerEnabled: campaignSettings.spiritLayerEnabled ?? false,
              spiritLayerStyle: campaignSettings.spiritLayerStyle ?? 'wispy',
              playersMayDraw: campaignSettings.playersMayDraw ?? true,
            },
          });
          // The package the creatures below are checked by is the one its row holds until this commits.
          if (system.package) await holdToLoadedPackage(tx, system.package.entry, { enabled: true });
          await tx.campaignMembership.create({
            data: { id: randomUUID(), userId: importingUserId, campaignId: newCampaignId, role: 'GM' },
          });
          // It has the rows others can keep for long, its account's and its
          // game system's, so what follows is not begun again: it reads the
          // archive, and says in the report what it leaves out.
          await waitForTheRest();
          await inBatches([...assets], (a, i) => ({
            id: a.newId,
            type: a.type,
            scope: 'CAMPAIGN' as const,
            uploadedById: importingUserId,
            campaignId: newCampaignId,
            filename: a.filename,
            originalName: a.originalName,
            mimeType: a.mimeType,
            fileSize: a.fileSize,
            filePath: a.finalPath.replace(/\\/g, '/'),
            // An archive made before names were carried has none: the
            // asset is named after its file.
            name: a.name ?? cutText(a.originalName.replace(/\.[^.]+$/, ''), ASSET_LIMITS.maxNameLength),
            description: a.description ?? null,
            tags: a.tags,
            createdAt: new Date(importedAt + i),
          }), (data: Prisma.AssetCreateManyInput[]) => tx.asset.createMany({ data }));

          // Maps are read from the archive one at a time as they are written,
          // so no more than one is in memory.
          let mapCount = 0;
          let tokenCount = 0;
          let firstMapId: string | null = null;
          for (let i = 0; i < manifestData.mapCount; i++) {
            const imported = await importMap(tx, i);
            if (!imported) continue;
            firstMapId ??= imported.id;
            mapCount++;
            tokenCount += imported.tokenCount;
          }
          // The first map imported is the one the campaign opens on.
          if (firstMapId) {
            await tx.campaign.update({ where: { id: newCampaignId }, data: { currentMapId: firstMapId } });
          }

          const creatureCount = await importCreatures(tx);
          const tokenTemplateCount = await importTokenTemplates(tx);

          await stillSentBy?.(tx);
          return { mapCount, tokenCount, creatureCount, tokenTemplateCount };
        },
        { maxWait: 10_000, workMs: IMPORT_TRANSACTION_TIMEOUT_MS }
      );
    } catch (error) {
      // Nothing was written. A problem with the archive is said in words;
      // anything else is the server's, and its detail is for the log.
      if (error instanceof ArchiveRefusedError || error instanceof SentByNobodyNow || notMade(error) !== null) throw error;
      if (error instanceof GameSystemChanged) throw new CampaignSystemChangedError();
      // A system of the archive's whose row went between the check and the write.
      if (namesUnknownGameSystem(error)) {
        throw new ArchiveRefusedError('The archive names a game system that is not installed on this server, so nothing was imported.');
      }
      logger.error('Campaign import could not be saved', { error: errorMessage(error), importingUserId });
      throw new CampaignImportFailedError();
    }

    // 6. The rows are saved: put the files where they say they are.
    try {
      await moveIntoPlace(assets);
    } catch (error) {
      logger.error('Campaign import could not move its files into place', { campaignId: newCampaignId, error: errorMessage(error) });
      if (await undoImport(newCampaignId, importingUserId)) throw new CampaignImportFailedError();
      await writeSystemLog({
        level: 'WARNING',
        message: `The import of "${name}" failed and could not be taken back, so the campaign is still there, with pictures or sounds missing`,
        userId: importingUserId,
        context: { campaignId: newCampaignId },
      });
      throw new CampaignImportFailedError(importLeftBehind(name));
    }

    const { warnings, skipped } = report.result();
    logger.info('Campaign imported', {
      campaignId: newCampaignId, campaignName: name, ...counts, importingUserId, warnings: warnings.length, skipped: skipped.length,
    });
    // What was changed or left out, for whoever runs the server as well.
    for (const warning of warnings) logger.warn('Campaign import changed', { campaignId: newCampaignId, warning });
    for (const item of skipped) logger.warn('Campaign import left out', { campaignId: newCampaignId, ...item });

    return { campaignId: newCampaignId, campaignName: name, ...counts, warnings, skipped };
  } finally {
    await fs.promises.rm(path.resolve(staging), { recursive: true, force: true }).catch(() => undefined);
  }
}
