/**
 * The data files of a campaign archive: the campaign's settings, its maps, its
 * custom creatures, its token templates, the list of its pictures and sounds,
 * and the definition of the game system package it is on.
 *
 * Each is read from the database when its text is asked for, and given in
 * pieces, so that whoever asks holds one map, or a few creatures, at a time
 * and never the campaign. An export asks for each twice: to add up what the
 * archive would come to before anything is sent, and to write it.
 *
 * Security: strips all user IDs, server-specific paths, and internal references.
 */

import { prisma } from '../config/database';
import { archivedPackageText } from '../validators/systemPackage/defaults';
import { readStoredPackage } from '../validators/systemPackage/read';
import { ARCHIVE_PACKAGE_FILE } from '../validators/campaignImport';
import { isBuiltInSystemId } from '../utils/rules/systemRules';
import { scaleInStep } from '../utils/rules/mapGrid';
import { lightEntriesAsRead, readFog, readTokens, wallEntriesAsRead } from '../utils/prisma-json';
import { sightRadiusInCells } from '../utils/storedGeometry';
import { DRAWING_ORDER, drawingForArchive } from './mapDrawings';
import type { ArchivedAsset, ArchivedAssets } from './campaignArchiveAssets';

/** One data file: its name in the archive, what it holds in words, and its text in pieces, none where what it is of has been deleted. */
export interface DataFile {
  name: string;
  holds: string;
  pieces(): AsyncGenerator<string>;
}

/** How many creatures, templates or pictures are read at once. A creature's stat block is up to 64 KB. */
const ROWS_AT_ONCE = 20;
function* inBatches<T>(all: readonly T[]): Generator<T[]> {
  for (let i = 0; i < all.length; i += ROWS_AT_ONCE) yield all.slice(i, i + ROWS_AT_ONCE);
}

/** `value` as JSON.stringify(…, null, 2) writes it inside a list or an object: a line break in JSON is never part of a text. */
const indented = (value: unknown): string => JSON.stringify(value, null, 2).replaceAll('\n', '\n  ');

/** What JSON.stringify(rows, null, 2) gives, a row at a time. */
async function* listInPieces(rows: AsyncIterable<unknown>): AsyncGenerator<string> {
  let isFirst = true;
  for await (const row of rows) {
    yield `${isFirst ? '[' : ','}\n  ${indented(row)}`;
    isFirst = false;
  }
  yield isFirst ? '[]' : '\n]';
}

/** What JSON.stringify(record) gives, a field at a time. */
function* recordInPieces(record: Record<string, unknown>): Generator<string> {
  let isFirst = true;
  for (const [key, value] of Object.entries(record)) {
    if (value === undefined) continue;
    yield `${isFirst ? '{' : ','}${JSON.stringify(key)}:${JSON.stringify(value)}`;
    isFirst = false;
  }
  yield isFirst ? '{}' : '}';
}

/** The campaign's settings, without its id or anybody's. */
export const settingsFile = (campaignId: string): DataFile => ({
  name: 'campaign.json',
  holds: 'settings',
  async *pieces() {
    const settings = await prisma.campaign.findUnique({
      where: { id: campaignId },
      select: {
        name: true, description: true, gameSystem: true, vibeSettings: true, currentVibe: true,
        spiritLayerEnabled: true, spiritLayerStyle: true, playersMayDraw: true,
      },
    });
    if (!settings) throw new Error('Campaign not found');
    const { name, description, gameSystem, vibeSettings, currentVibe, spiritLayerEnabled, spiritLayerStyle, playersMayDraw } = settings;
    yield JSON.stringify({ name, description, gameSystem, vibeSettings, currentVibe, spiritLayerEnabled, spiritLayerStyle, playersMayDraw }, null, 2);
  },
});

/** What the archive's maps are written with. */
export interface MapsInArchive {
  /** The campaign's GM, by whom each drawing's share of its map's markup layer is written (drawingShare). */
  gmId: string | null;
  includeTokens: boolean;
  assets: ArchivedAssets;
  /** Told how many tokens the map holds, each time it is read. */
  holdsTokens: (count: number) => void;
}

/**
 * A map, without indentation, which made its file several times its size: a
 * map holding all the drawing, fog and walls it may fits in the 10 MB a data
 * file may hold, and an import reads it whole.
 */
export const mapFile = (mapId: string, index: number, { gmId, includeTokens, assets, holdsTokens }: MapsInArchive): DataFile => ({
  name: `maps/map-${index}.json`,
  holds: 'map data',
  async *pieces() {
    const map = await prisma.map.findUnique({ where: { id: mapId }, omit: { annotations: true } });
    if (!map) return;
    const tokens = includeTokens ? readTokens(map.tokens) : [];
    const refs = await assets.registered([map.imageUrl, map.baseLayerUrl, map.spiritLayerUrl, ...tokens.map((token) => token.imageUrl)]);
    for (const token of tokens) {
      const tokenAssetRef = refs(token.imageUrl);
      if (tokenAssetRef) token.imageUrl = tokenAssetRef;
      // A stored picture that is not text is no picture: an archive has none.
      else if (typeof token.imageUrl !== 'string') token.imageUrl = '';
      if (token.sightRadius !== undefined && token.sightRadius !== null) token.sightRadius = sightRadiusInCells(token.sightRadius);
      // Strip server-specific fields
      delete token.characterId;
      delete token.controlledBy;
    }
    holdsTokens(tokens.length);
    yield* recordInPieces({
      name: map.name,
      imageAssetRef: refs(map.imageUrl) || refs(map.baseLayerUrl),
      spiritLayerAssetRef: refs(map.spiritLayerUrl),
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
      drawings: (await prisma.mapDrawing.findMany({ where: { mapId }, orderBy: [...DRAWING_ORDER] })).map((row) => drawingForArchive(row, gmId)),
      wallSegments: wallEntriesAsRead(map.wallSegments),
      fogData: readFog(map.fogData),
      lightingEnabled: map.lightingEnabled,
      fogEnabled: map.fogEnabled,
      globalIllumination: map.globalIllumination,
      explorationEnabled: map.explorationEnabled,
      lights: lightEntriesAsRead(map.lights),
    });
  },
});

/** The rows of a table by their ids, a few read at a time, in the order of the ids, one deleted since left out. */
async function* rowsOf<Row extends { id: string }>(ids: readonly string[], read: (batch: string[]) => Promise<Row[]>): AsyncGenerator<Row> {
  for (const batch of inBatches(ids)) {
    const rows = new Map((await read(batch)).map((row) => [row.id, row]));
    for (const id of batch) {
      const row = rows.get(id);
      if (row) yield row;
    }
  }
}

/** The campaign's own creatures. The SRD's are on every server. */
export const creaturesFile = (ids: readonly string[], assets: ArchivedAssets): DataFile => ({
  name: 'creatures/creatures.json',
  holds: 'creatures',
  pieces: () => listInPieces((async function* () {
    for await (const creature of rowsOf(ids, (batch) => prisma.creatureTemplate.findMany({ where: { id: { in: batch } } }))) {
      yield {
        name: creature.name,
        gameSystem: creature.gameSystem,
        challengeRating: creature.challengeRating,
        creatureType: creature.creatureType,
        alignment: creature.alignment,
        imageAssetRef: (await assets.registered([creature.imageUrl]))(creature.imageUrl),
        statBlock: creature.statBlock,
        size: creature.size,
        disposition: creature.disposition,
        displayMode: creature.displayMode,
      };
    }
  })()),
});

export const tokenTemplatesFile = (ids: readonly string[], assets: ArchivedAssets): DataFile => ({
  name: 'token-templates/templates.json',
  holds: 'token templates',
  pieces: () => listInPieces((async function* () {
    for await (const template of rowsOf(ids, (batch) => prisma.tokenTemplate.findMany({ where: { id: { in: batch } } }))) {
      yield {
        name: template.name,
        imageAssetRef: (await assets.registered([template.imageUrl]))(template.imageUrl),
        type: template.type,
        disposition: template.disposition,
        displayMode: template.displayMode,
        size: template.size,
        notes: template.notes,
        hp: template.hp,
        showHpBar: template.showHpBar,
        statBlock: template.statBlock,
        sightRadius: template.sightRadius,
      };
    }
  })()),
});

/**
 * The definition of the game system package a campaign is on, as its row
 * stores it, written as an archive carries a package (archivedPackageText):
 * read back by an import to the same package, and no larger than the file
 * the package reader took. A row the reader cannot read is written as it is
 * stored. Null for a system CozyVTT ships, for none, and for a row that
 * keeps no definition.
 */
export async function packageFile(gameSystem: string | null): Promise<DataFile | null> {
  if (gameSystem === null || isBuiltInSystemId(gameSystem)) return null;
  const row = await prisma.installedGameSystem.findUnique({ where: { id: gameSystem }, select: { builtIn: true } });
  if (row === null || row.builtIn) return null;
  return {
    name: ARCHIVE_PACKAGE_FILE,
    holds: 'game system package',
    async *pieces() {
      const stored = await prisma.installedGameSystem.findUnique({ where: { id: gameSystem }, select: { definition: true } });
      if (stored === null || stored.definition === null) return;
      const read = readStoredPackage(stored.definition);
      yield read.ok ? archivedPackageText(read.definition) : JSON.stringify(stored.definition);
    },
  };
}

/** What the archive says of each picture and sound in it, by the id the other files name it by. */
export const assetListFile = (assets: ArchivedAssets): DataFile => ({
  name: 'assets/asset-manifest.json',
  holds: 'picture and sound list',
  async *pieces() {
    let isFirst = true;
    for (const batch of inBatches<[string, ArchivedAsset]>([...assets.all()])) {
      const details = await assets.detailsOf(batch.map(([id]) => id));
      for (const [id, { originalName, mimeType, type, fileSize }] of batch) {
        yield `${isFirst ? '{' : ','}\n  ${JSON.stringify(id)}: ${indented({ originalName, mimeType, type, fileSize, ...details.get(id) })}`;
        isFirst = false;
      }
    }
    yield isFirst ? '{}' : '\n}';
  },
});
