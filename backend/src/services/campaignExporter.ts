/**
 * Campaign Export Service
 * Builds a .cozyvtt ZIP archive containing all campaign data:
 * maps, tokens, creatures (custom only), token templates, and asset files,
 * and for a campaign on a game system package, the package's definition as
 * the server stores it (system-package.json), so another server's
 * administrator can install it from the archive.
 *
 * The archive is written to the response as it is made, never held whole:
 * a campaign's pictures can be hundreds of megabytes, in a backend that has
 * a few hundred for every table. Before anything is sent, the files it
 * would hold are added up and an archive over the import limit is refused,
 * since no server on the defaults could take it back.
 *
 * Security: strips all user IDs, server-specific paths, and internal references.
 */

import { readStoredPackage } from '../validators/systemPackage/read';
import { archivedPackageText } from '../validators/systemPackage/defaults';
import type { Writable } from 'stream';
import path from 'path';
import fs from 'fs';
import { prisma } from '../config/database';
import logger from '../utils/logger';
import { writeZipTo, type ZipEntrySource } from '../utils/zipWriter';
import { storedFilePath } from '../utils/storedPath';
import { getCampaignArchiveSizeLimit, megabytes } from '../utils/campaignArchiveSize';
import { lightEntriesAsRead, readFog, readJsonObject, readTokens, wallEntriesAsRead } from '../utils/prisma-json';
import { sightRadiusInCells } from '../utils/storedGeometry';
import { extractAssetId } from '../utils/asset-urls';
import { vibePeriodAudioAssetId } from '../utils/vibeAudio';
import { canReadAsset } from './permissions';
import { ARCHIVE_PACKAGE_FILE, IMPORT_LIMITS } from '../validators/campaignImport';
import { isBuiltInSystemId } from '../utils/rules/systemRules';
import { scaleInStep } from '../utils/rules/mapGrid';
import { MAX_EXTENSION_LENGTH, MAX_ORIGINAL_NAME_LENGTH, shortenFileName } from '../validators/assets';
import { DRAWING_ORDER, campaignGmId, drawingForArchive } from './mapDrawings';

// ── Exported types ──────────────────────────────────────────────────────────

export interface ExportOptions {
  includeAudio?: boolean;
  includeTokens?: boolean;
}

/** Who is exporting: only assets they may read go into the archive. */
export interface ExportViewer {
  userId: string;
  isAdmin: boolean;
}

/** An export checked and ready to write. */
export interface PreparedExport {
  filename: string;
  /** Write the archive to `out`, resolving once all of it has been written. */
  writeTo(out: Writable): Promise<void>;
}

/** The export would make an archive larger than this server takes. */
/** What a data file of the archive holds, in words. */
function dataFileLabel(name: string): string {
  if (name.startsWith('maps/')) return 'map data';
  if (name.startsWith('creatures/')) return 'creatures';
  if (name.startsWith('token-templates/')) return 'token templates';
  if (name.startsWith('assets/')) return 'picture and sound list';
  if (name === ARCHIVE_PACKAGE_FILE) return 'game system package';
  return 'settings';
}

export class ExportTooLargeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExportTooLargeError';
  }
}

/**
 * Bytes a ZIP spends on each entry besides its content: two headers and a
 * data descriptor, with the name in both headers. Generous for any name this
 * exporter writes.
 */
const ZIP_BYTES_PER_ENTRY = 256;

// ── Asset reference extractor ───────────────────────────────────────────────

/** What the Asset Library shows of an asset: its own name, description and tags. */
interface AssetDetails {
  name: string;
  description: string | null;
  tags: string[];
}

/**
 * An asset going into the archive: its file, and what the asset manifest says
 * of it. Only the campaign's own assets, and the exporter's own personal
 * ones, carry their details: a picture of another member's own library that
 * the campaign uses goes as its file alone, since an archive is shared off
 * the server, and what its uploader wrote about it is theirs.
 */
interface ArchivedAsset {
  filePath: string;
  mimeType: string;
  originalName: string;
  type: string;
  fileSize: number;
  details: AssetDetails | null;
}

/**
 * Resolve an asset ID to its file path on disk, if the exporting user may read
 * the asset. Returns null if not. An archive is a way of reading every file
 * in it, so what goes in follows the same read rule as the asset routes: a
 * campaign could otherwise name another user's private file and export it.
 */
async function resolveAssetFile(assetId: string, viewer: ExportViewer, campaignId: string): Promise<ArchivedAsset | null> {
  const asset = await prisma.asset.findUnique({ where: { id: assetId } });
  if (!asset) return null;
  if (!(await canReadAsset(asset, viewer.userId, viewer.isAdmin))) return null;

  // asset.filePath is stored as a relative path from the project root (e.g. "uploads/maps/...")
  const fullPath = storedFilePath(asset.filePath);
  if (!fs.existsSync(fullPath)) {
    logger.warn('Asset file not found on disk', { assetId, filePath: asset.filePath, resolvedPath: fullPath });
    return null;
  }

  return {
    filePath: fullPath,
    mimeType: asset.mimeType,
    originalName: asset.originalName,
    type: asset.type,
    fileSize: asset.fileSize,
    details: (asset.scope === 'CAMPAIGN' && asset.campaignId === campaignId) || (asset.scope === 'USER' && asset.uploadedById === viewer.userId)
      ? { name: asset.name, description: asset.description, tags: asset.tags }
      : null,
  };
}

// ── Export service ───────────────────────────────────────────────────────────

export async function prepareCampaignExport(
  campaignId: string,
  viewer: ExportViewer,
  options: ExportOptions = {}
): Promise<PreparedExport> {
  const { includeAudio = false, includeTokens = true } = options;

  // 1. Fetch campaign with all related data
  const campaign = await prisma.campaign.findUnique({
    where: { id: campaignId },
    include: {
      // Oldest first, so an import makes them in the order they were made
      // and its Map Library lists them as this one does.
      maps: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
      creatureTemplates: { where: { source: 'custom' }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
      tokenTemplates: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
    },
  });

  if (!campaign) throw new Error('Campaign not found');
  // The campaign's GM, by whom each drawing's share of its map's markup
  // layer is written (drawingShare).
  const gmId = await campaignGmId(prisma, campaignId);

  // 2. Collect all asset IDs we need to include
  const assetIds = new Set<string>();
  const assetMap: Map<string, ArchivedAsset> = new Map();

  /**
   * Register an asset for inclusion. Returns the UUID reference key. With
   * `onlyType`, an asset of any other type is left out.
   */
  async function registerAsset(url: unknown, onlyType?: 'AUDIO'): Promise<string | null> {
    const id = extractAssetId(url);
    if (!id) return null;
    if (!assetMap.has(id)) {
      const resolved = await resolveAssetFile(id, viewer, campaignId);
      if (resolved && (!onlyType || resolved.type === onlyType)) {
        // Skip audio files unless explicitly included
        if (resolved.type === 'AUDIO' && !includeAudio) return null;
        assetIds.add(id);
        assetMap.set(id, resolved);
      }
    }
    return assetIds.has(id) ? id : null;
  }

  // 2b. Sound is used only by the atmosphere: each period's track and the
  // ambient one. Their ids stay in the campaign settings as they are, and
  // the importer points them at its copies of the files.
  if (includeAudio) {
    for (const id of atmosphereTrackIds(campaign.vibeSettings)) await registerAsset(id, 'AUDIO');
  }

  // 3. Build map data and register map assets
  const mapDataArray: Array<Record<string, unknown>> = [];
  let totalTokenCount = 0;

  for (const map of campaign.maps) {
    const imageRef = await registerAsset(map.imageUrl);
    const baseLayerRef = await registerAsset(map.baseLayerUrl);
    const spiritLayerRef = map.spiritLayerUrl ? await registerAsset(map.spiritLayerUrl) : null;

    // Register token image assets
    const tokens = includeTokens ? readTokens(map.tokens) : [];
    for (const token of tokens) {
      const tokenAssetRef = await registerAsset(token.imageUrl);
      if (tokenAssetRef) token.imageUrl = tokenAssetRef;
      // A stored picture that is not text is no picture: an archive has none.
      else if (typeof token.imageUrl !== 'string') token.imageUrl = '';
      if (token.sightRadius !== undefined && token.sightRadius !== null) token.sightRadius = sightRadiusInCells(token.sightRadius);
      // Strip server-specific fields
      delete token.characterId;
      delete token.controlledBy;
    }
    totalTokenCount += tokens.length;

    mapDataArray.push({
      name: map.name,
      imageAssetRef: imageRef || baseLayerRef,
      spiritLayerAssetRef: spiritLayerRef,
      width: map.width,
      height: map.height,
      gridSize: map.gridSize,
      imageCellSize: map.imageCellSize,
      imageOffsetX: map.imageOffsetX,
      imageOffsetY: map.imageOffsetY,
      gridType: map.gridType,
      distanceUnit: map.distanceUnit,
      distancePerCell: scaleInStep(map).distancePerCell,
      feetPerSquare: map.feetPerSquare,
      diagonalRule: map.diagonalRule,
      drawnBackground: map.drawnBackground,
      tokens,
      // Empty: releases up to 1.5.4 store an archive's annotations and send
      // them to every member of the campaign, so a drawing for the GM alone
      // must not be here. They drop a key they do not know, such as
      // `drawings`. Map.annotations, which nothing reads, is not written.
      annotations: [],
      // The map's drawings, in drawing order and without their authors, each
      // with the share of the markup layer it counts to.
      drawings: (await prisma.mapDrawing.findMany({ where: { mapId: map.id }, orderBy: [...DRAWING_ORDER] })).map((row) => drawingForArchive(row, gmId)),
      wallSegments: wallEntriesAsRead(map.wallSegments),
      fogData: readFog(map.fogData),
      lightingEnabled: map.lightingEnabled,
      fogEnabled: map.fogEnabled,
      globalIllumination: map.globalIllumination,
      explorationEnabled: map.explorationEnabled,
      lights: lightEntriesAsRead(map.lights),
    });
  }

  // 4. Build creatures data (custom only, SRD excluded)
  const creaturesData: Array<Record<string, unknown>> = [];
  for (const creature of campaign.creatureTemplates) {
    const imageRef = creature.imageUrl ? await registerAsset(creature.imageUrl) : null;
    creaturesData.push({
      name: creature.name,
      gameSystem: creature.gameSystem,
      challengeRating: creature.challengeRating,
      creatureType: creature.creatureType,
      alignment: creature.alignment,
      imageAssetRef: imageRef,
      statBlock: creature.statBlock,
      size: creature.size,
      disposition: creature.disposition,
      displayMode: creature.displayMode,
    });
  }

  // 5. Build token templates data
  const tokenTemplatesData: Array<Record<string, unknown>> = [];
  for (const template of campaign.tokenTemplates) {
    const imageRef = template.imageUrl ? await registerAsset(template.imageUrl) : null;
    tokenTemplatesData.push({
      name: template.name,
      imageAssetRef: imageRef,
      type: template.type,
      disposition: template.disposition,
      displayMode: template.displayMode,
      size: template.size,
      notes: template.notes,
      hp: template.hp,
      showHpBar: template.showHpBar,
      statBlock: template.statBlock,
      sightRadius: template.sightRadius,
    });
  }

  // 6. Build asset manifest
  const assetManifest: Record<string, Omit<ArchivedAsset, 'filePath' | 'details'> & Partial<AssetDetails>> = {};
  for (const [id, info] of assetMap.entries()) {
    assetManifest[id] = {
      // Cut to what an upload keeps: versions before 1.5.2 stored an upload's
      // name at any length, and an import cannot read an entry whose name is
      // over 500 characters.
      originalName: shortenFileName(info.originalName, MAX_ORIGINAL_NAME_LENGTH),
      mimeType: info.mimeType,
      type: info.type,
      fileSize: info.fileSize,
      ...info.details,
    };
  }

  // 7. Calculate total size
  let totalSizeBytes = 0;
  for (const info of assetMap.values()) {
    totalSizeBytes += info.fileSize;
  }

  // 8. Build manifest
  const manifest = {
    formatVersion: 1,
    exportedAt: new Date().toISOString(),
    exportedFrom: `CozyVTT v${process.env.npm_package_version || '1.9.0'}`,
    campaignName: campaign.name,
    gameSystem: campaign.gameSystem || 'NONE',
    mapCount: mapDataArray.length,
    tokenCount: totalTokenCount,
    creatureCount: creaturesData.length,
    tokenTemplateCount: tokenTemplatesData.length,
    assetCount: assetMap.size,
    // Whether the archive holds any sound, which an import window shows.
    includesAudio: [...assetMap.values()].some((a) => a.type === 'AUDIO'),
    totalSizeBytes,
  };

  // 9. Build campaign settings (strip IDs and user references)
  const campaignSettings = {
    name: campaign.name,
    description: campaign.description,
    gameSystem: campaign.gameSystem,
    vibeSettings: campaign.vibeSettings,
    currentVibe: campaign.currentVibe,
    spiritLayerEnabled: campaign.spiritLayerEnabled,
    spiritLayerStyle: campaign.spiritLayerStyle,
    playersMayDraw: campaign.playersMayDraw,
  };

  // 10. The archive's data files, written before the pictures.
  const dataFiles: Array<{ name: string; content: string }> = [
    { name: 'manifest.json', content: JSON.stringify(manifest, null, 2) },
    { name: 'campaign.json', content: JSON.stringify(campaignSettings, null, 2) },
    // Without indentation, which made a map file several times its size: a
    // map holding all the drawing, fog and walls it may fits in the 10 MB
    // a data file may hold, and an import reads it whole.
    ...mapDataArray.map((map, i) => ({ name: `maps/map-${i}.json`, content: JSON.stringify(map) })),
  ];
  if (creaturesData.length > 0) {
    dataFiles.push({ name: 'creatures/creatures.json', content: JSON.stringify(creaturesData, null, 2) });
  }
  if (tokenTemplatesData.length > 0) {
    dataFiles.push({ name: 'token-templates/templates.json', content: JSON.stringify(tokenTemplatesData, null, 2) });
  }
  const systemPackage = await storedPackageText(campaign.gameSystem);
  if (systemPackage !== null) dataFiles.push({ name: ARCHIVE_PACKAGE_FILE, content: systemPackage });
  const assetManifestFile = { name: 'assets/asset-manifest.json', content: JSON.stringify(assetManifest, null, 2) };

  // 11. Refuse an archive an import would refuse or cut, before sending any
  // of it: more creatures or token templates than an import takes, more
  // files than it reads, a data file larger than it reads, or more bytes
  // than it takes.
  for (const [count, max, many] of [
    [creaturesData.length, IMPORT_LIMITS.MAX_CREATURES, 'custom creatures'],
    [tokenTemplatesData.length, IMPORT_LIMITS.MAX_TOKEN_TEMPLATES, 'token templates'],
  ] as const) {
    if (count > max) {
      throw new ExportTooLargeError(
        `This campaign has ${count.toLocaleString('en-US')} ${many}, more than the ${max.toLocaleString('en-US')} a campaign archive can carry. Delete some it no longer uses, then export again.`
      );
    }
  }
  const entryCount = dataFiles.length + 1 + assetMap.size;
  if (entryCount > IMPORT_LIMITS.MAX_FILE_COUNT) {
    throw new ExportTooLargeError(
      `This campaign would make an archive of ${entryCount.toLocaleString('en-US')} files (one for each map and each picture or sound file), more than the ${IMPORT_LIMITS.MAX_FILE_COUNT.toLocaleString('en-US')} a campaign archive can hold. Remove maps or pictures the campaign no longer uses, then export again.`
    );
  }
  const oversized = [...dataFiles, assetManifestFile].find((f) => Buffer.byteLength(f.content) > IMPORT_LIMITS.MAX_JSON_SIZE_BYTES);
  if (oversized) {
    throw new ExportTooLargeError(
      `The ${dataFileLabel(oversized.name)} in this campaign's archive would be ${megabytes(Buffer.byteLength(oversized.content))}, more than the ${megabytes(IMPORT_LIMITS.MAX_JSON_SIZE_BYTES)} one part of a campaign archive can hold. Remove some, then export again.`
    );
  }
  const dataBytes = [...dataFiles, assetManifestFile].reduce((sum, f) => sum + Buffer.byteLength(f.content), 0);
  const archiveBytes = totalSizeBytes + dataBytes + entryCount * ZIP_BYTES_PER_ENTRY;
  const limit = await getCampaignArchiveSizeLimit();
  if (archiveBytes > limit) {
    const audioBytes = [...assetMap.values()].filter((a) => a.type === 'AUDIO').reduce((sum, a) => sum + a.fileSize, 0);
    const withoutAudio = archiveBytes - audioBytes;
    const advice =
      audioBytes > 0 && withoutAudio <= limit
        ? `Without audio it is ${megabytes(withoutAudio)}: turn off Include audio assets and export again.`
        : 'Remove maps or pictures the campaign no longer uses, then export again.';
    throw new ExportTooLargeError(
      `This campaign's files add up to ${megabytes(archiveBytes)}, more than the ${megabytes(limit)} a campaign archive can hold on this server. ${advice}`
    );
  }

  const safeName = campaign.name.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 50);
  const filename = `${safeName}-export.cozyvtt`;

  return {
    filename,
    async writeTo(out: Writable): Promise<void> {
      const entries: ZipEntrySource[] = [
        ...dataFiles,
        // Pictures and sound are compressed already; packing them again costs
        // the server time and saves nothing, and stored they take exactly the
        // space the size check above counted. One deleted since it was
        // listed is left out, and an import says its file is missing.
        ...[...assetMap.entries()].map(([id, info]) => ({
          name: assetEntryName(id, info.originalName, info.mimeType),
          file: info.filePath,
          store: true,
          skipIfGone: true,
        })),
        assetManifestFile,
      ];
      // The caller hanging up, or a file that cannot be read, stops it.
      const archiveSize = await writeZipTo(out, entries);

      logger.info('Campaign exported', {
        campaignId,
        mapCount: mapDataArray.length,
        creatureCount: creaturesData.length,
        tokenTemplateCount: tokenTemplatesData.length,
        assetCount: assetMap.size,
        archiveSize,
      });
    },
  };
}

/**
 * The definition of the game system package `gameSystem` names, as its row
 * stores it, written as an archive carries a package (archivedPackageText):
 * read back by an import to the same package, and no larger than the file
 * the package reader took. A row the reader cannot read is written as it is
 * stored. Null for a system CozyVTT ships, for none, and for a row that
 * keeps no definition.
 */
async function storedPackageText(gameSystem: string | null): Promise<string | null> {
  if (gameSystem === null || isBuiltInSystemId(gameSystem)) return null;
  const row = await prisma.installedGameSystem.findUnique({ where: { id: gameSystem }, select: { builtIn: true, definition: true } });
  if (row === null || row.builtIn || row.definition === null) return null;
  const read = readStoredPackage(row.definition);
  return read.ok ? archivedPackageText(read.definition) : JSON.stringify(row.definition);
}

/** The audio assets a campaign's atmosphere names: its periods' tracks, then its ambient track. */
function atmosphereTrackIds(vibeSettings: Parameters<typeof readJsonObject>[0]): string[] {
  const settings = readJsonObject(vibeSettings);
  if (!settings) return [];
  const ids: string[] = [];
  if (Array.isArray(settings.periods)) {
    for (const period of settings.periods) {
      const id = period && typeof period === 'object' ? vibePeriodAudioAssetId((period as Record<string, unknown>).audio) : null;
      if (id) ids.push(id);
    }
  }
  const ambient = settings.atmosphereAudio;
  const ambientId = ambient && typeof ambient === 'object' ? vibePeriodAudioAssetId((ambient as Record<string, unknown>).assetId) : null;
  if (ambientId) ids.push(ambientId);
  return ids;
}

/**
 * The name an asset's file has in the archive: its id, by which an import
 * finds it, and the extension of its original name, or of its format when
 * that name has none or one too long to be one. Older versions stored an
 * upload's own name at any length, so its last dot could start an entry name
 * longer than an import takes (MAX_ARCHIVE_NAME_BYTES).
 */
export function assetEntryName(id: string, originalName: string, mimeType: string): string {
  const ext = path.extname(originalName);
  return `assets/${id}${ext.length > 0 && ext.length <= MAX_EXTENSION_LENGTH ? ext : mimeToExt(mimeType)}`;
}

/** Map MIME type to file extension. */
function mimeToExt(mime: string): string {
  const map: Record<string, string> = {
    'image/png': '.png',
    'image/jpeg': '.jpg',
    'image/webp': '.webp',
    'image/gif': '.gif',
    'audio/mpeg': '.mp3',
    'audio/ogg': '.ogg',
    'audio/wav': '.wav',
    'application/pdf': '.pdf',
  };
  return map[mime] || '';
}
