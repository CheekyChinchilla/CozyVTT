/**
 * Campaign Import Zod Validation Schemas
 * Strict schemas for every JSON file inside a .cozyvtt archive.
 * All unknown/extra fields are stripped (.strip() mode).
 */

import { z } from 'zod';
import { BuiltInGameSystemSchema } from './gameSystem';
import { normaliseGameSystem } from '../legacy/gameSystemAliases';
import { ImportVibeSettingsSchema } from './campaigns';
import { SPIRIT_STYLE_PATTERN } from '../utils/styleAllowlists';
import { NpcStatBlockSchema } from './statBlock';
import { TokenHpSchema, TokenSightRadiusSchema, TokenSizeSchema, TOKEN_TYPES, TOKEN_DISPOSITIONS, TOKEN_DISPLAY_MODES } from './tokens';
import { MapSideSchema, GridSizeSchema, FeetPerSquareSchema, GridTypeSchema, DistanceUnitSchema, DistancePerCellSchema, DrawnBackgroundSchema, MAP_LIMITS, MAX_FOG_CELLS } from './maps';
import { TOKEN_LIMITS } from './tokenLimits';
import { CAMPAIGN_LIMITS } from './campaignLimits';
import { ASSET_LIMITS } from './assetLimits';
import { tidyTags, isDrawnMapTag } from './assets';
import { JSON_DEPTH_MAX } from '../utils/jsonDepth';
import { sightRadiusInCells } from '../utils/storedGeometry';

// ── Limits ──────────────────────────────────────────────────────────────────

// Tokens on a map, walls, lights and drawings are held to the app's own
// limits (MAP_LIMITS, validators/walls.ts, validators/drawingLimits.ts), so
// anything the app stores imports.
// How many maps, pictures and sound files an archive holds is bounded by
// MAX_FILE_COUNT, since each is a file in it. Creatures and token templates
// have counts of their own: bounded only by their 10 MB list, a list of
// 65,000 minimal creatures stopped the server, and 2,000 import in about
// 20 MB. The export checks the same bounds, so a campaign that exports
// imports again. (Counts of 50 maps, 200 creatures, 500 templates and 500
// files used to refuse or cut archives a campaign could export.)
export const IMPORT_LIMITS = {
  MAX_JSON_SIZE_BYTES: 10 * 1024 * 1024, // 10 MB per JSON file
  // What one data file may come to in the server's memory once it is read,
  // counted on its text before it is (utils/bytesOnceRead.ts): 10 MB of
  // brackets comes to 270 MB. The largest file an export writes, of a map
  // with all the fog, walls, drawing and stat blocks 10 MB holds, counts for
  // about 25 MB.
  MAX_JSON_BYTES_ONCE_READ: 40 * 1000 * 1000,
  MAX_FILE_COUNT: 1000,
  MAX_CREATURES: 2000,
  MAX_TOKEN_TEMPLATES: 2000,
  // How deeply a data file may nest objects and lists (utils/jsonDepth.ts).
  MAX_JSON_DEPTH: JSON_DEPTH_MAX,
  // How many values and members one map file may hold, counted on its text
  // before it is parsed. A map with a 500 by 500 fog, 5,000 walls and 1,000
  // tokens carrying the longest SRD stat block holds about 350,000, in
  // 8.3 MB; one with the fog, the walls and all the drawing its markup
  // layer holds (two shares of 1,000 drawings and 100,000 points), about
  // 700,000, in 5.1 MB,
  // and with 800 such tokens beside them about 760,000, in 10.2 MB; more
  // tokens than that make a file the export refuses. 10 MB of tiny walls or
  // empty objects holds over a million and cost several times as much to
  // parse.
  MAX_MAP_VALUES: 1_000_000,
  // The longest list of tags an asset's entry may give. Tidying one tag costs
  // little, but a 10 MB entry holds millions; an export writes at most 50,
  // and 1.5.1 and earlier stored lists longer than that.
  MAX_ASSET_TAG_ENTRIES: 1000,
  FORMAT_VERSION: 1,
} as const;

/**
 * The archive's copy of the game system package its campaign is on, as the
 * server stored it; an archive of a campaign on no package has none. An
 * import only reads it, through the package reader and within the package
 * format's size (services/archiveSystemPackage.ts), and never installs it.
 */
export const ARCHIVE_PACKAGE_FILE = 'system-package.json';

// ── Helper sub-schemas ──────────────────────────────────────────────────────

const PositionSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
}).strip();

// Tokens and templates in an archive are stored as they arrive, so they are
// held to what the live routes accept: the same size and hit-point limits and
// the same allowlists. A value outside them falls back to the default instead
// of refusing the whole map, as the creature templates below already do; a
// stored value the routes refuse would otherwise vanish for players (the role
// filter matches layers exactly) or fail the next time the GM edited it.
const TokenLayerSchema = z.enum(['token', 'spirit']).default('token').catch('token');
const TokenTypeSchema = z.enum(TOKEN_TYPES);
const TokenDispositionSchema = z.enum(TOKEN_DISPOSITIONS).nullable().default(null).catch(null);
const TokenDisplayModeSchema = z.enum(TOKEN_DISPLAY_MODES);
const ImportHpSchema = TokenHpSchema.nullable().optional().catch(null);

// Conditions are kept one at a time, so an over-long entry costs itself and
// not the list.
const ImportConditionsSchema = z
  .array(z.string().trim().max(TOKEN_LIMITS.maxConditionLength).catch(''))
  .max(TOKEN_LIMITS.maxConditions)
  .catch([])
  .transform((conditions) => conditions.filter((c) => c.length > 0));

// Stat blocks arriving in an archive are held to what the creature editor
// and the token routes accept, so an imported creature can be placed and
// saved. The importer cuts text and lists over those limits down to them.
const StatBlockSchema = NpcStatBlockSchema;

/**
 * A game system CozyVTT ships. The importer checks it on its own and
 * imports the campaign or creature with none when it is not one, so an
 * unknown name costs nothing else. A package's id is not one: the
 * importer decides a campaign on a package before anything is written
 * (services/archiveSystemPackage.ts), and a creature row's package by the
 * campaign's (services/campaignImportContent.ts).
 */
export const ImportGameSystemSchema = BuiltInGameSystemSchema.nullable().optional();

// ── Manifest ────────────────────────────────────────────────────────────────

export const ManifestSchema = z.object({
  formatVersion: z.literal(IMPORT_LIMITS.FORMAT_VERSION),
  exportedAt: z.string().max(50),
  exportedFrom: z.string().max(100),
  campaignName: z.string().min(1).max(CAMPAIGN_LIMITS.maxNameLength),
  // Any text, as the preview shows it: a system's value from an older
  // version is given as its new one, and anything else as written.
  gameSystem: z
    .string()
    .max(50)
    .transform((named) => normaliseGameSystem(named) ?? named),
  mapCount: z.number().int().min(0).max(IMPORT_LIMITS.MAX_FILE_COUNT),
  tokenCount: z.number().int().min(0),
  creatureCount: z.number().int().min(0),
  tokenTemplateCount: z.number().int().min(0),
  assetCount: z.number().int().min(0).max(IMPORT_LIMITS.MAX_FILE_COUNT),
  includesAudio: z.boolean(),
  totalSizeBytes: z.number().int().min(0),
}).strip();

// ── Campaign settings ───────────────────────────────────────────────────────

export const CampaignSettingsSchema = z.object({
  name: z.string().min(1).max(CAMPAIGN_LIMITS.maxNameLength),
  description: z.string().max(CAMPAIGN_LIMITS.maxDescriptionLength).nullable().optional(),
  gameSystem: z.unknown().optional(),
  // Both fall back to the default when an archive carries a value outside the
  // allowlist, so one bad field does not refuse the whole campaign.
  vibeSettings: ImportVibeSettingsSchema.optional().catch(undefined),
  currentVibe: z.string().max(100).nullable().optional(),
  spiritLayerEnabled: z.boolean().optional(),
  spiritLayerStyle: z.string().max(100, { abort: true }).regex(SPIRIT_STYLE_PATTERN).optional().catch(undefined),
  // Absent from archives made before the setting; such a campaign imports
  // with players allowed to draw, as every campaign had at the upgrade.
  playersMayDraw: z.boolean().optional().catch(undefined),
}).strip();

// ── Token (within a map) ────────────────────────────────────────────────────

// Each token is checked on its own (services/campaignImportContent.ts), so
// one the app cannot store costs only itself. Text over its limit is cut to
// it by the importer and the import says so; that is why name and notes
// have a limit here and no fallback. The importer gives every token a new
// id and the position its map takes (utils/mapTokens.ts positionOnMap).
export const ImportTokenSchema = z.object({
  // The token routes refuse a blank name; Duplicate and Edit Token send
  // an imported token through them.
  name: z.string().trim().max(200).transform((name) => name || 'Unnamed token'),
  imageUrl: z.string().max(500).optional().default('').catch(''),
  position: PositionSchema,
  size: TokenSizeSchema.catch({ width: 1, height: 1 }),
  layer: TokenLayerSchema,
  // A flag that is not one hides the token: the GM can show it again, and a
  // token they meant to keep hidden is not shown to the table.
  visible: z.boolean().optional().default(true).catch(false),
  rotation: z.number().min(0).max(360).optional().catch(undefined),
  conditions: ImportConditionsSchema.optional(),
  type: TokenTypeSchema.default('npc').catch('npc'),
  disposition: TokenDispositionSchema,
  hp: ImportHpSchema,
  showHpBar: z.boolean().optional().catch(undefined),
  notes: z.string().max(5000).nullable().optional(),
  initiative: z.number().nullable().optional().catch(null),
  // Read as a map's own token's is, so one held as text keeps its darkvision.
  sightRadius: z.unknown()
    .transform((held) => (held === undefined || held === null ? null : sightRadiusInCells(held)))
    .pipe(TokenSightRadiusSchema.nullable()).optional().catch(null),
  displayMode: TokenDisplayModeSchema.default('pog').catch('pog'),
  statBlock: StatBlockSchema.nullable().optional(),
  // A UUID, as the token routes require; anything else links to nothing.
  creatureTemplateId: z.uuid().nullable().optional().catch(null),
  obscured: z.boolean().optional().default(false).catch(false),
}).strip();

// ── Fog ─────────────────────────────────────────────────────────────────────

/**
 * A map's fog as the server keeps it (types/walls.ts FogState): one flag a
 * grid square. Fog whose grid is not the map's is rebuilt fully hidden the
 * first time it is used, so the importer keeps only fog that matches.
 */
export const ImportFogSchema = z
  .object({
    fogCols: z.number().int().min(1).max(MAP_LIMITS.maxSide),
    fogRows: z.number().int().min(1).max(MAP_LIMITS.maxSide),
    cellPx: z.number().int().min(MAP_LIMITS.minGridSize).max(MAP_LIMITS.maxGridSize),
    revealed: z.array(z.boolean()).max(MAX_FOG_CELLS),
  })
  .strip()
  .refine((fog) => fog.revealed.length === fog.fogCols * fog.fogRows, { message: 'Fog has a flag for each square' });

// ── Map data ────────────────────────────────────────────────────────────────

/**
 * A map's own fields. Only its size can refuse it: a map the app could not
 * hold, such as one wider than 500 squares, is left out with that reason.
 * Its name, tokens, walls, lights, fog and drawings are each checked on
 * their own by the importer, which cuts or leaves out what does not fit and says so.
 *
 * imageAssetRef is null when the export left the picture out (deleted, or one
 * the person exporting could not open): the map imports without a picture,
 * its walls, tokens and fog intact, and the GM gives it one in Edit Map.
 */
// A field checked by the importer on its own is z.unknown().optional() here:
// zod treats a missing z.unknown() key as an error since 4.4, and an archive
// may leave any of these out.
export const ImportMapSchema = z.object({
  name: z.unknown().optional(),
  imageAssetRef: z.string().max(200).nullable().optional().catch(null),
  spiritLayerAssetRef: z.string().max(200).nullable().optional().catch(null),
  // The limits every other path that stores a map applies (validators/maps.ts)
  width: MapSideSchema('Map width'),
  height: MapSideSchema('Map height'),
  gridSize: GridSizeSchema,
  feetPerSquare: FeetPerSquareSchema,
  // Absent in archives from before 1.10.0, whose maps are square and in feet.
  // One the map routes would refuse falls back to that too, and the import
  // says so (services/campaignImportContent.ts).
  gridType: GridTypeSchema.optional().catch(undefined),
  distanceUnit: DistanceUnitSchema.optional().catch(undefined),
  distancePerCell: DistancePerCellSchema.nullable().optional().catch(undefined),
  // How the picture lies under the grid, absent in those archives too. The
  // three are one fact, checked together against the kind of grid (prepareMap).
  imageCellSize: z.unknown().optional(),
  imageOffsetX: z.unknown().optional(),
  imageOffsetY: z.unknown().optional(),
  diagonalRule: z.enum(['flat', 'alternating']).optional().catch(undefined),
  // Absent in archives from before 1.6.0, and from a map made from a picture.
  drawnBackground: DrawnBackgroundSchema.nullable().optional().catch(null),
  tokens: z.unknown().optional(),
  // The map's drawings, each checked as drawing:add checks one. An export
  // writes them under `drawings` and `annotations` empty (campaignExporter.ts).
  drawings: z.unknown().optional(),
  annotations: z.unknown().optional(),
  wallSegments: z.unknown().optional(),
  fogData: z.unknown().optional(),
  lightingEnabled: z.boolean().optional().catch(undefined),
  fogEnabled: z.boolean().optional().catch(undefined),
  globalIllumination: z.boolean().optional().catch(undefined),
  explorationEnabled: z.boolean().optional().catch(undefined),
  lights: z.unknown().optional(),
}).strip();

// ── Creature template ───────────────────────────────────────────────────────

export const CreatureTemplateSchema = z.object({
  name: z.string().trim().min(1).max(200),
  gameSystem: z.unknown().optional(),
  challengeRating: z.string().max(10).nullable().optional(),
  creatureType: z.string().max(200).nullable().optional(),
  alignment: z.string().max(100).nullable().optional(),
  imageAssetRef: z.string().max(200).nullable().optional(),
  statBlock: StatBlockSchema,
  size: TokenSizeSchema.optional().catch(undefined),
  // Allowlisted like the live create and update paths; a value outside it
  // falls back to the importer's default instead of being stored as a fourth
  // disposition the app cannot draw
  disposition: z.enum(TOKEN_DISPOSITIONS).optional().catch(undefined),
  displayMode: TokenDisplayModeSchema.optional().catch(undefined),
}).strip();

// ── Token template ──────────────────────────────────────────────────────────

export const TokenTemplateImportSchema = z.object({
  name: z.string().trim().min(1).max(200),
  imageAssetRef: z.string().max(200).nullable().optional(),
  // The importer applies the template defaults (object, pog, one square) to
  // whatever is dropped here.
  type: TokenTypeSchema.catch('object'),
  disposition: TokenDispositionSchema,
  displayMode: TokenDisplayModeSchema.optional().catch(undefined),
  size: TokenSizeSchema.optional().catch(undefined),
  notes: z.string().max(5000).nullable().optional(),
  hp: ImportHpSchema,
  showHpBar: z.boolean().optional(),
  statBlock: StatBlockSchema.nullable().optional(),
  sightRadius: TokenSightRadiusSchema.nullable().optional(),
}).strip();

// ── Asset manifest ──────────────────────────────────────────────────────────

/**
 * The asset types an export writes, and so the only ones an import takes. A
 * campaign's documents, and anyone's avatar, are not part of a campaign
 * archive.
 */
export const IMPORTABLE_ASSET_TYPES = ['MAP', 'TOKEN', 'AUDIO'] as const;

// An asset's own name or description, as an upload sets one
// (validators/assets.ts): trimmed, and none when empty. One that is not text
// is taken as none, so an asset whose entry has neither, as in archives made
// before they were carried, is named after its file and has no description.
// The importer cuts one over the upload's limit to it and says so.
const ImportAssetTextSchema = z
  .string()
  .trim()
  .optional()
  .catch(undefined)
  .transform((text) => text || undefined);

// An asset's tags, held to what an upload may set (validators/assets.ts) and
// tidied as an upload's are. A tag that is not text or is too long is left
// out on its own, as a token's condition is; one that held U+0000 arrives
// without it, as all of an archive's text does (services/campaignImporter.ts).
// A picture tagged on 1.5.1 or earlier may have more tags than an upload now
// may, and keeps the first ones, in order. A list too long to be one an
// export wrote, or one that is not a list, imports as none, and its entries
// are not checked. Archives made before tags were carried have no list, and
// their assets none. The tag kept for the pictures Paint makes is left out,
// in any case: a save in Paint writes over a picture on its word, and an
// archive may come from anyone.
const ImportAssetTagsSchema = z
  .unknown()
  .transform((tags) => (Array.isArray(tags) && tags.length <= IMPORT_LIMITS.MAX_ASSET_TAG_ENTRIES ? tags : []))
  .pipe(z.array(z.string().catch('')))
  .transform((tags) => tidyTags(tags)
    .filter((tag) => tag.length <= ASSET_LIMITS.maxTagLength && !isDrawnMapTag(tag))
    .slice(0, ASSET_LIMITS.maxTags));

// The declared MIME type is kept for the log only: the stored type and file
// extension come from the file's own bytes, as on upload.
export const AssetEntrySchema = z.object({
  originalName: z.string().max(500),
  mimeType: z.string().max(100),
  type: z.enum(IMPORTABLE_ASSET_TYPES),
  fileSize: z.number().int().min(0),
  name: ImportAssetTextSchema,
  description: ImportAssetTextSchema,
  tags: ImportAssetTagsSchema.optional(),
}).strip();

// Each entry is checked on its own by the importer: one that is not an
// asset an archive carries (another asset type, say) is left out of the
// import and listed, as an asset whose content does not match is.
export const AssetManifestSchema = z.record(z.string().max(200), z.unknown())
  .refine(
    (obj) => Object.keys(obj).length <= IMPORT_LIMITS.MAX_FILE_COUNT,
    { message: `Asset manifest exceeds maximum of ${IMPORT_LIMITS.MAX_FILE_COUNT} assets` }
  );

// ── Types ───────────────────────────────────────────────────────────────────

export type ManifestData = z.infer<typeof ManifestSchema>;
export type CampaignSettingsData = z.infer<typeof CampaignSettingsSchema>;
export type ImportMapData = z.infer<typeof ImportMapSchema>;
export type ImportToken = z.infer<typeof ImportTokenSchema>;
export type AssetEntryData = z.infer<typeof AssetEntrySchema>;
export type CreatureTemplateData = z.infer<typeof CreatureTemplateSchema>;
export type TokenTemplateImportData = z.infer<typeof TokenTemplateImportSchema>;
export type AssetManifestData = z.infer<typeof AssetManifestSchema>;
