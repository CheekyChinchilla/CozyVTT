/**
 * Campaign Export Service
 * Builds a .cozyvtt ZIP archive containing all campaign data:
 * maps, tokens, creatures (custom only), token templates, and asset files,
 * and for a campaign on a game system package, the package's definition as
 * the server stores it (system-package.json), so another server's
 * administrator can install it from the archive.
 *
 * The archive is written to the response as it is made, never held whole:
 * a campaign's maps and pictures can be hundreds of megabytes, in a backend
 * that has a few hundred for every table. Its data files are gone through
 * twice, one at a time (campaignArchiveData.ts). First, before anything is
 * sent, what the archive would hold is added up, and one over the import
 * limit is refused, since no server on the defaults could take it back. Then
 * each is read again when its turn to be written comes, once the one before
 * it has been taken. A map changed meanwhile goes as it is by then, and one
 * deleted meanwhile is left out, which an import says.
 */

import type { Writable } from 'stream';
import { prisma } from '../config/database';
import { orStop, type MayStill } from '../middleware/oneAfterAnother';
import logger from '../utils/logger';
import { writeZipTo, type ZipEntrySource } from '../utils/zipWriter';
import { countOnceRead } from '../utils/bytesOnceRead';
import { getCampaignArchiveSizeLimit, megabytes } from '../utils/campaignArchiveSize';
import { isForWantOfPlace, longWork } from '../utils/longWork';
import { readJsonObject } from '../utils/prisma-json';
import { vibePeriodAudioAssetId } from '../utils/vibeAudio';
import { IMPORT_LIMITS } from '../validators/campaignImport';
import { assetsForArchive, type ExportViewer } from './campaignArchiveAssets';
import {
  assetListFile, creaturesFile, mapFile, packageFile, settingsFile, tokenTemplatesFile, type DataFile,
} from './campaignArchiveData';
import { placeToExport } from './exportsAtOnce';
import { campaignGmId } from './mapDrawings';
import { Refused } from '../utils/refused';

// ── Exported types ──────────────────────────────────────────────────────────

export interface ExportOptions {
  includeAudio?: boolean;
  includeTokens?: boolean;
  /** Whether whoever asked is gone, so that no more of the campaign is read for them. */
  isGone?: () => boolean;
  /**
   * Whether whoever asked may have the campaign still, which this can take many
   * minutes to send: asked before each data file and each picture is read. What
   * is not theirs any more is not read, and fails with NotTheirsNow.
   */
  mayStill?: MayStill;
}

/** An export checked and ready to write. */
export interface PreparedExport {
  filename: string;
  /**
   * Write the archive to `out`, resolving once all of it has been written.
   * It fails with nothing written where the server is at as many exports as it
   * takes and stays so (isForWantOfPlace), or `mayStill` said no. `begins` is
   * called once neither can be, before anything is written.
   */
  writeTo(out: Writable, begins?: () => void): Promise<void>;
}

/** The export would make an archive larger than this server takes. */
export class ExportTooLargeError extends Refused {
  constructor(message: string) {
    super({ status: 422, error: 'Export Too Large', message });
    this.name = 'ExportTooLargeError';
  }
}

/**
 * Bytes a ZIP spends on each entry besides its content: two headers and a
 * data descriptor, with the name in both headers. Generous for any name this
 * exporter writes.
 */
const ZIP_BYTES_PER_ENTRY = 256;

const oneTooLarge = (file: DataFile, bytes: number): ExportTooLargeError => new ExportTooLargeError(
  `The ${file.holds} in this campaign's archive would be ${megabytes(bytes)}, more than the ${megabytes(IMPORT_LIMITS.MAX_JSON_SIZE_BYTES)} one part of a campaign archive can hold. Remove some, then export again.`
);

/** What a data file comes to, holding none of it. One an import would not read is refused. */
async function bytesOf(file: DataFile): Promise<number> {
  let bytes = 0;
  const onceRead = countOnceRead(IMPORT_LIMITS.MAX_JSON_BYTES_ONCE_READ);
  for await (const piece of file.pieces()) {
    bytes += Buffer.byteLength(piece);
    onceRead.take(piece);
  }
  if (bytes > IMPORT_LIMITS.MAX_JSON_SIZE_BYTES) throw oneTooLarge(file, bytes);
  if (onceRead.bytes() > IMPORT_LIMITS.MAX_JSON_BYTES_ONCE_READ) {
    throw new ExportTooLargeError(
      `The ${file.holds} in this campaign's archive would hold more entries than one part of a campaign archive can. Remove some, then export again.`
    );
  }
  return bytes;
}

/** A data file's content, null where what it is of has been deleted. It may have grown since it was added up. */
async function contentOf(file: DataFile): Promise<Buffer[] | null> {
  const content: Buffer[] = [];
  let bytes = 0;
  for await (const piece of file.pieces()) {
    const part = Buffer.from(piece);
    bytes += part.length;
    if (bytes > IMPORT_LIMITS.MAX_JSON_SIZE_BYTES) throw oneTooLarge(file, bytes);
    content.push(part);
  }
  return content.length > 0 ? content : null;
}

// ── Export service ───────────────────────────────────────────────────────────

/** Oldest first, so an import makes them in the order they were made and its Map Library lists them as this one does. */
const oldestFirst = { select: { id: true }, orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }] };

export async function prepareCampaignExport(
  campaignId: string,
  viewer: ExportViewer,
  options: ExportOptions = {}
): Promise<PreparedExport> {
  const { includeAudio = false, includeTokens = true, isGone = () => false, mayStill } = options;

  // 1. What the campaign has, by id
  const campaign = await prisma.campaign.findUnique({
    where: { id: campaignId },
    select: { name: true, gameSystem: true, vibeSettings: true },
  });
  if (!campaign) throw new Refused({ status: 404, error: 'Not Found', message: 'Campaign not found' });
  const idsOf = (rows: Array<{ id: string }>): string[] => rows.map((row) => row.id);

  // 2. Refuse an archive an import would refuse or cut, before sending any
  // of it: more creatures or token templates than an import takes, more
  // files than it reads, a data file larger than it reads, or more bytes
  // than it takes. The counts first, then the data files one by one.
  for (const [count, max, many] of [
    [await prisma.creatureTemplate.count({ where: { campaignId, source: 'custom' } }), IMPORT_LIMITS.MAX_CREATURES, 'custom creatures'],
    [await prisma.tokenTemplate.count({ where: { campaignId } }), IMPORT_LIMITS.MAX_TOKEN_TEMPLATES, 'token templates'],
  ] as const) {
    if (count > max) {
      throw new ExportTooLargeError(
        `This campaign has ${count.toLocaleString('en-US')} ${many}, more than the ${max.toLocaleString('en-US')} a campaign archive can carry. Delete some it no longer uses, then export again.`
      );
    }
  }
  const refuseTooMany = (files: number) => {
    if (files <= IMPORT_LIMITS.MAX_FILE_COUNT) return;
    throw new ExportTooLargeError(
      `This campaign would make an archive of more than ${IMPORT_LIMITS.MAX_FILE_COUNT.toLocaleString('en-US')} files (one for each map and each picture or sound file), the most a campaign archive can hold. Remove maps or pictures the campaign no longer uses, then export again.`
    );
  };
  refuseTooMany(await prisma.map.count({ where: { campaignId } }));

  const mapIds = idsOf(await prisma.map.findMany({ where: { campaignId }, ...oldestFirst }));
  const creatureIds = idsOf(await prisma.creatureTemplate.findMany({ where: { campaignId, source: 'custom' }, ...oldestFirst }));
  const templateIds = idsOf(await prisma.tokenTemplate.findMany({ where: { campaignId }, ...oldestFirst }));

  // 3. The archive's data files, written before the pictures.
  const assets = assetsForArchive(campaignId, viewer, includeAudio);
  // Sound is used only by the atmosphere: each period's track and the
  // ambient one. Their ids stay in the campaign settings as they are, and
  // the importer points them at its copies of the files.
  if (includeAudio) await assets.registered(atmosphereTrackIds(campaign.vibeSettings), 'AUDIO');
  const gmId = await campaignGmId(prisma, campaignId);
  const tokensOn: number[] = mapIds.map(() => 0);
  const dataFiles: DataFile[] = [
    settingsFile(campaignId),
    ...mapIds.map((id, i) => mapFile(id, i, { gmId, includeTokens, assets, holdsTokens: (count) => { tokensOn[i] = count; } })),
    ...(creatureIds.length > 0 ? [creaturesFile(creatureIds, assets)] : []),
    ...(templateIds.length > 0 ? [tokenTemplatesFile(templateIds, assets)] : []),
  ];
  const systemPackage = await packageFile(campaign.gameSystem);
  if (systemPackage !== null) dataFiles.push(systemPackage);

  // 4. Add up what the archive would come to. With manifest.json and the
  // list of pictures, which are made of what this finds.
  const limit = await getCampaignArchiveSizeLimit();
  const adding = longWork({ isOver: isGone });
  let dataBytes = 0;
  const addUp = async (file: DataFile) => {
    dataBytes += await adding.inRoom(campaignId, async () => {
      if (mayStill) await orStop(mayStill);
      return bytesOf(file);
    });
    refuseTooMany(dataFiles.length + 2 + assets.all().size);
    if (dataBytes > limit) {
      throw new ExportTooLargeError(
        `This campaign's maps, creatures and templates alone add up to more than the ${megabytes(limit)} a campaign archive can hold on this server. Remove maps the campaign no longer uses, then export again.`
      );
    }
  };
  for (const file of dataFiles) await addUp(file);
  assets.settle();
  dataFiles.push(assetListFile(assets));
  await addUp(assetListFile(assets));

  const pictures = [...assets.all().values()];
  const audioBytes = pictures.filter((asset) => asset.type === 'AUDIO').reduce((sum, asset) => sum + asset.fileSize, 0);
  const totalSizeBytes = pictures.reduce((sum, asset) => sum + asset.fileSize, 0);
  const counts = {
    mapCount: mapIds.length,
    tokenCount: tokensOn.reduce((sum, count) => sum + count, 0),
    creatureCount: creatureIds.length,
    tokenTemplateCount: templateIds.length,
    assetCount: pictures.length,
  };
  const manifest = JSON.stringify({
    formatVersion: 1,
    exportedAt: new Date().toISOString(),
    exportedFrom: `CozyVTT v${process.env.npm_package_version || '1.9.0'}`,
    campaignName: campaign.name,
    gameSystem: campaign.gameSystem || 'NONE',
    ...counts,
    // Whether the archive holds any sound, which an import window shows.
    includesAudio: pictures.some((asset) => asset.type === 'AUDIO'),
    totalSizeBytes,
  }, null, 2);

  const entryCount = 1 + dataFiles.length + pictures.length;
  const archiveBytes = totalSizeBytes + Buffer.byteLength(manifest) + dataBytes + entryCount * ZIP_BYTES_PER_ENTRY;
  if (archiveBytes > limit) {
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
    async writeTo(out: Writable, begins?: () => void): Promise<void> {
      /** Once the archive is on its way there is no answer left to give: what this throws cuts it off. */
      const mayRead = async () => { if (mayStill) await orStop(mayStill.unanswered); };
      const place = await placeToExport(viewer.userId, out);
      // Asked for one after another, as the one before has been taken.
      const entries = function* (): Generator<ZipEntrySource> {
        yield { name: 'manifest.json', content: manifest };
        for (const file of dataFiles) yield { name: file.name, make: () => whenThereIsRoom(async () => { await mayRead(); return contentOf(file); }) };
        place.isAtPictures();
        // Pictures and sound are compressed already; packing them again costs
        // the server time and saves nothing, and stored they take exactly the
        // space the size check above counted. One deleted since it was
        // listed is left out, and an import says its file is missing.
        for (const { entryName, filePath } of pictures) yield { name: entryName, file: filePath, store: true, skipIfGone: true, mayRead };
      };
      /** A map is read in a place among everybody's (longWork): waited for as long as the export goes on, as part of it is on its way. */
      const whenThereIsRoom = async <T>(read: () => Promise<T>): Promise<T> => {
        for (;;) {
          try {
            return await longWork({ isOver: () => out.destroyed }).inRoom(campaignId, read);
          } catch (error) {
            if (out.destroyed || !isForWantOfPlace(error)) throw error;
          }
        }
      };
      try {
        if (mayStill) await orStop(mayStill);
        begins?.();
        // The caller hanging up, or a file that cannot be read, stops it.
        const archiveSize = await writeZipTo(out, entries());
        const { mapCount, creatureCount, tokenTemplateCount, assetCount } = counts;
        logger.info('Campaign exported', { campaignId, mapCount, creatureCount, tokenTemplateCount, assetCount, archiveSize });
      } finally {
        place.isOver();
      }
    },
  };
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
