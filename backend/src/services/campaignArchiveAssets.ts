/**
 * The pictures and sounds that go into a campaign archive: those the campaign
 * uses and the exporting user may read.
 */

import fs from 'fs';
import path from 'path';
import type { AssetType } from '@prisma/client';
import { prisma } from '../config/database';
import logger from '../utils/logger';
import { extractAssetId } from '../utils/asset-urls';
import { storedFilePath } from '../utils/storedPath';
import { MAX_EXTENSION_LENGTH, MAX_ORIGINAL_NAME_LENGTH, shortenFileName } from '../validators/assets';
import { canReadAsset } from './permissions';

/** Who is exporting: only assets they may read go into the archive. */
export interface ExportViewer {
  userId: string;
  isAdmin: boolean;
}

/** What the Asset Library shows of an asset: its own name, description and tags. */
interface AssetDetails {
  name: string;
  description: string | null;
  tags: string[];
}

/** An asset going into the archive. An export has all of them in hand until it is over, so no more than it needs. */
export interface ArchivedAsset {
  /** Its entry in the archive (assetEntryName). */
  entryName: string;
  filePath: string;
  mimeType: string;
  /**
   * Cut to what an upload keeps: versions before 1.5.2 stored an upload's name
   * at any length, and an import cannot read an entry whose name is over 500
   * characters.
   */
  originalName: string;
  type: AssetType;
  fileSize: number;
}

export interface ArchivedAssets {
  /**
   * Has the archive carry each asset these addresses name, if the exporting
   * user may read it, unless what it carries is settled: what gives the id an
   * archive names each by, null for one it does not carry. With `onlyType`,
   * assets of any other type are left out.
   */
  registered(urls: readonly unknown[], onlyType?: 'AUDIO'): Promise<(url: unknown) => string | null>;
  /** From now on nothing is added: the archive holds the files that were added up. */
  settle(): void;
  all(): ReadonlyMap<string, ArchivedAsset>;
  /**
   * What the Asset Library shows of these, for the campaign's own assets and
   * the exporter's own personal ones alone: a picture of another member's own
   * library that the campaign uses goes as its file alone, since an archive is
   * shared off the server, and what its uploader wrote about it is theirs.
   */
  detailsOf(ids: readonly string[]): Promise<ReadonlyMap<string, AssetDetails>>;
}

export function assetsForArchive(campaignId: string, viewer: ExportViewer, includeAudio: boolean): ArchivedAssets {
  const assets = new Map<string, ArchivedAsset>();
  let isSettled = false;

  /**
   * Add the asset if the exporting user may read it. An archive is a way of
   * reading every file in it, so what goes in follows the same read rule as
   * the asset routes: a campaign could otherwise name another user's private
   * file and export it.
   */
  const addThose = async (ids: string[], onlyType?: 'AUDIO') => {
    const found = await prisma.asset.findMany({
      where: { id: { in: ids } },
      select: { id: true, type: true, scope: true, uploadedById: true, campaignId: true, filePath: true, mimeType: true, originalName: true, fileSize: true },
    });
    const byId = new Map(found.map((asset) => [asset.id, asset]));
    for (const id of ids) {
      const asset = byId.get(id);
      if (!asset || (onlyType && asset.type !== onlyType)) continue;
      // Skip audio files unless explicitly included
      if (asset.type === 'AUDIO' && !includeAudio) continue;
      if (!(await canReadAsset(asset, viewer.userId, viewer.isAdmin))) continue;
      // asset.filePath is stored as a relative path from the project root (e.g. "uploads/maps/...")
      const filePath = storedFilePath(asset.filePath);
      if (!fs.existsSync(filePath)) {
        logger.warn('Asset file not found on disk', { assetId: id, filePath: asset.filePath, resolvedPath: filePath });
        continue;
      }
      assets.set(id, {
        entryName: assetEntryName(id, asset.originalName, asset.mimeType),
        filePath,
        mimeType: asset.mimeType,
        originalName: shortenFileName(asset.originalName, MAX_ORIGINAL_NAME_LENGTH),
        type: asset.type,
        fileSize: asset.fileSize,
      });
    }
  };

  return {
    async registered(urls, onlyType) {
      if (!isSettled) {
        const named = new Set(urls.map(extractAssetId).filter((id) => id !== null && !assets.has(id)));
        const ids = [...named].filter((id) => id !== null);
        if (ids.length > 0) await addThose(ids, onlyType);
      }
      return (url) => {
        const id = extractAssetId(url);
        return id !== null && assets.has(id) ? id : null;
      };
    },
    settle() { isSettled = true; },
    all: () => assets,
    async detailsOf(ids) {
      const rows = await prisma.asset.findMany({
        where: {
          id: { in: [...ids] },
          OR: [{ scope: 'CAMPAIGN', campaignId }, { scope: 'USER', uploadedById: viewer.userId }],
        },
        select: { id: true, name: true, description: true, tags: true },
      });
      return new Map(rows.map(({ id, ...details }) => [id, details]));
    },
  };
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
