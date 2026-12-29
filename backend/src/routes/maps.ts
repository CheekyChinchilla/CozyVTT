import { Router, Response, NextFunction } from 'express';
import type { Server } from 'socket.io';
import { randomUUID } from 'crypto';
import fs, { type FileHandle } from 'fs/promises';
import path from 'path';
import multer from 'multer';
import { AuthenticatedRequest, NOT_A_MEMBER_MESSAGE } from '../middleware/rbac';
import { campaignMember, campaignGM } from '../middleware/compose';
import { downloadOnly } from '../middleware/downloadOnly';
import { refuseNulCharacters } from '../middleware/nulCharacter';
import { answerNoTurn, holdToSignIn, mayStillOf, NO_TURN, NotTheirsNow, oneAfterAnother, orStop, sendRefusal, signInRefusalOf, waitLeft, type MayStill, type Refusal } from '../middleware/oneAfterAnother';
import { refuseWhereDatabaseWasReplaced } from '../middleware/restoreGate';
import { bodyKeptUntilAChange, keepsToo } from '../utils/keptMeanwhile';
import { oneCampaignArchiveAtATime, whileHoldingArchiveSlot } from '../middleware/campaignArchiveLimits';
import { prisma } from '../config/database';
import {
  asItStood, canActOnTokenPlane, filterMapData, getSpiritVisibility, lightsSentTo, mapSelectFor, planesOn, playersWallsMark, PLANES_SELECT, TOKEN_SIGHT_SELECT, tokenNamed,
  tokenOfTheirs, wallChangeReachesPlayers, wallChangeSentTo, wallSentTo, wallsSentTo, type TokenAsItStood, type TokenChanged,
} from '../utils/spirit-layer';
import { bestEffort, getSocketInstance, hasSocketInstance } from '../websocket/utils';
import { normalizeAssetUrl, extractAssetId, isSamePicture } from '../utils/asset-urls';
import { storedFilePath } from '../utils/storedPath';
import { inBackgroundAfter } from '../utils/backgroundWork';
import { LEFT_OFF, unlessGone } from '../utils/inSteps';
import { inEveryPlaceToRead, inPlaceToRead, inRoom, isForWantOfPlace } from '../utils/longWork';
import { writeChunk } from '../utils/answerInPieces';
import { canReadAssetById, canReferenceAsset, isMapPicture, isTokenPicture, canControlToken, canHoldTokens, canMoveTokensNow, canReadMap, PAUSED_MOVE_REFUSAL } from '../services/permissions';
import { WallSegmentSchema, WallSegmentsArraySchema, FogOperationSchema, SeenMapSchema, fogOperationFits, LightSourceSchema, LightSourcesArraySchema, LightSourceUpdateSchema, DUPLICATE_WALL_ID_MESSAGE, DUPLICATE_LIGHT_ID_MESSAGE, MAX_WALL_SEGMENTS, MAX_LIGHT_SOURCES, TOO_MANY_WALLS_MESSAGE, TOO_MANY_LIGHTS_MESSAGE, DIM_UNDER_BRIGHT_MESSAGE } from '../validators/walls';
import { CLIENT_ID_REFUSAL, ClientIdSchema } from '../validators/clientId';
import { validateTokenShapes, type TokenShapes, TokenMetadataSchema, MoveTokensSchema, POSITION_NOT_A_NUMBER, POSITION_NOT_WHOLE, TOKEN_TYPES, TOKEN_DISPOSITIONS, TOKEN_DISPLAY_MODES, TOKEN_IMAGE_NOT_A_TOKEN_PICTURE_MESSAGE, TOKEN_NO_TEMPORARY_HIT_POINTS, TOKEN_CONTROLLER_NOT_A_PLAYER } from '../validators/tokens';
import { creatureTemporaryHitPoints, hitPointsKept } from '../game-systems/registry';
import { MAP_TURN_LIMITS, tellInMapTurn, withMapsLocked, positionOnMap, tokenOnMap, tokensOnMap, type MapChange, type MapTelling, type PositionedMap, type PositionProblem } from '../utils/mapTokens';
import { tokenIdFor } from '../utils/addedOnce';
import { placeOf } from '../utils/tokenCentre';
import { cellsKept, lightMoved, movedASquare, moves, needsPictureSize, pictureMove, tokenWithPicture, wallMoved, type PicturedMap, type PictureMove, type PictureSize } from '../utils/picturePlacement';
import { feetBesideDistance, gridTypeOf, scaleInStep } from '../utils/rules/mapGrid';
import type { WallSegment, FogState, LightSource, SkippedWall, WallsAdded } from '../types/walls';
import { contentsOfUVTT, mapFromUVTT, type UVTTParseResult } from '../services/uvttParser';
import { MAX_UVTT_TEXT_BYTES, scanUvttFile, UVTTRefused } from '../services/uvttScan';
import { buildUVTT, openStoredPicture, pictureAsText, uvttBytes, type OpenPicture, type UVTTText } from '../services/uvttExporter';
import { fileTypeFromFile, type FileTypeResult } from 'file-type';
import {
  getFilePath,
  ensureDirectory,
  getFileSizeLimit,
  getTempDirectory,
  deleteFile,
  moveFile,
} from '../utils/fileUtils';
import { generateThumbnail } from '../utils/thumbnails';
import { MULTIPART_FIELD_LIMITS, MULTIPART_NAME_CHARSET } from '../utils/multipartLimits';
import { oneAtATime } from '../utils/oneAtATime';
import { QueueCallerLeft, QueueTimeLimitReached, QueueWaitExpired } from '../utils/serialQueue';
import { uvttImportQueue, UVTT_IMPORT_TIME_LIMIT_MS } from '../services/uvttImportQueue';
import { uploadLimiter } from './assets';
import { NotAPictureError } from '../utils/sharpInput';
import { measureNewPicture, pictureSize } from '../utils/pictureLimits';
import logger from '../utils/logger';
import { uploadFailure } from '../middleware/upload';
import { roleNow } from '../websocket/mapAccess';
import { changeThatWaits, DatabaseReplaced } from '../services/changeThatWaits';
import { writeSystemLog } from '../services/systemLog';
import { changeCampaignAsGm, refusalOf, gmRefusalFor, holdToGm, NOT_A_MEMBER, NotTheGmNow, senderOf, writeAsGm } from '../services/gmNow';
import { DRAWN_FROM_SELECT, MAP_FIELDS_THAT_RESEND_THE_MAP } from '../websocket/mapNews';
import { getState as getCombatState, setState as setCombatState, removeCombatants, type CombatantEntry } from '../websocket/initiativeState';
import { orderFollows, resendInitiativeSoon } from '../websocket/handlers/initiative';
import { currentMapChanged } from '../websocket/handlers/drawings';
import { deleteExplored, deleteExploredNow } from '../websocket/handlers/exploration';
import {
  isLight, isWall, readFog, readJsonArray, readLights, readTokens, readWalls, replaceStored, replaceToken, toJson, withoutStored, withoutTokens,
} from '../utils/prisma-json';
import { drawingsFor, moveDrawings } from '../services/mapDrawings';
import {
  campaignSystemOf, holdToPackage, labelledFor, lockPackageRows, packageHold, packagesNamed, untilPackageFree, refusePlacedEarlier, refuseLosing, statBlockConflict, statBlockWrite, GUARDED_TRANSACTION_MS,
  type CarriedBySave, type DrawnOn, type PackageHold,
} from '../services/statBlockInCampaign';
import { numberedName, placeKeptClear, placeWithNoDrop } from '../utils/tokenPlacement';
import { growsTokensPastLimit, TOKENS_TOO_LARGE_MESSAGE } from '../utils/tokensHeld';
import { Prisma, type CampaignStatus, type Map as MapRow } from '@prisma/client';
import { loadFogState, applyWsFogOperation, tellingChange, tellingNews, tellingWallsReplaced, tellMap, tellNews, keepNews, type MapNews, type TokenNews, type Token, broadcastMapData, fogFits, FogTooLargeError } from '../websocket/shared';
import { fogCrossings, orderCrosses, tellingFogChange, tokenNews, tokensToTell, type FogCrossings } from '../websocket/fogTokens';
import { noteSightChange, noteTokensGiven, sightChangesOf } from '../websocket/sightChanges';
import { answerAsRead } from '../websocket/answerAsRead';
import { resendSightAfterChange } from '../websocket/sightResend';
import { noteLightsAnswered, tellingLights } from '../websocket/lightNews';
import { MapSideSchema, GridSizeSchema, FeetPerSquareSchema, GridTypeSchema, DistanceUnitSchema, DistancePerCellSchema, PicturePlacementSentSchema, STRETCHED_PICTURE, picturePlacementAfter, picturePlacementProblem, DrawnBackgroundSchema, MAP_LIMITS, MAP_NAME_TOO_LONG_MESSAGE, MAP_IMAGE_NOT_A_MAP_PICTURE_MESSAGE, SPIRIT_LAYER_NOT_A_MAP_PICTURE_MESSAGE, dimensionProblem, wallOutsideMap, lightOutsideMap, aroundMap, drawingRegion, WALL_OUTSIDE_MAP_MESSAGE, LIGHT_OUTSIDE_MAP_MESSAGE, GEOMETRY_MARGIN_SQUARES, tooManyTokensMessage } from '../validators/maps';
import { firstIssueMessage } from '../validators/issueMessages';
import { fieldSentence } from '../utils/rules/fieldInWords';
import { failedTo, MAY_BE_MADE } from '../utils/failedTo';

/**
 * The largest UVTT file accepted. The picture travels as base64 text, about
 * four thirds of its size, so this follows the map size limit instead of
 * being a number of its own, with room for the walls and lights around it.
 */
const UVTT_MAX_FILE_BYTES = Math.ceil((getFileSizeLimit('MAP') * 4) / 3) + MAX_UVTT_TEXT_BYTES;

/** What the UVTT export answers for a map whose picture is not one the image library may read. */
const UVTT_EXPORT_NOT_A_PICTURE_MESSAGE =
  "This map's picture is not a PNG, JPEG, WebP or GIF image, so it cannot be exported as a Universal VTT file. " +
  'Choose a map picture for it in Edit Map, then export it again.';

/** What a map picture inside a UVTT may be. A PDF cannot be drawn as a map. */
const UVTT_IMAGE_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'image/webp'];
const UVTT_IMAGE_EXTENSIONS = '.png, .jpg, .jpeg, .webp';

/**
 * Where an uploaded UVTT file waits to be read: a folder of its own in the
 * uploads folder's temporary area, made the first time it is needed. The
 * file is removed when its request ends, whether the import worked or not.
 */
const UVTT_TEMP_DIR = path.join(getTempDirectory(), 'uvtt');
/** A waiting file older than this was left by a backend that stopped mid-import. */
const STALE_UVTT_MS = 24 * 60 * 60 * 1000;
let staleUvttSwept = false;

/** Remove waiting files a stopped backend left behind. Best effort, once per process. */
async function sweepStaleUvttUploads(): Promise<void> {
  try {
    const now = Date.now();
    for (const name of await fs.readdir(UVTT_TEMP_DIR)) {
      const file = path.join(UVTT_TEMP_DIR, name);
      const stats = await fs.stat(file).catch(() => null);
      if (stats && now - stats.mtimeMs > STALE_UVTT_MS) await fs.rm(file, { force: true });
    }
  } catch (err) {
    logger.warn('[uvtt-import] Could not tidy the temporary folder', { err });
  }
}

/**
 * Multer configured for UVTT file uploads, written to disk. A file can be
 * over 50 MB, almost all of it the picture, and held in memory it waited
 * there for its turn; on disk it costs nothing until it is read.
 */
const uvttUpload = multer({
  ...MULTIPART_NAME_CHARSET,
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      ensureDirectory(UVTT_TEMP_DIR)
        .then(() => {
          if (!staleUvttSwept) {
            staleUvttSwept = true;
            void sweepStaleUvttUploads();
          }
          cb(null, UVTT_TEMP_DIR);
        })
        .catch((err: Error) => cb(err, UVTT_TEMP_DIR));
    },
    filename: (_req, _file, cb) => cb(null, `${randomUUID()}.uvtt`),
  }),
  limits: { fileSize: UVTT_MAX_FILE_BYTES, files: 1, ...MULTIPART_FIELD_LIMITS },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (['.uvtt', '.dd2vtt', '.df2vtt'].includes(ext) || file.mimetype === 'application/json') {
      cb(null, true);
    } else {
      cb(new Error('Only .uvtt, .dd2vtt, and .df2vtt files are supported'));
    }
  },
});

/** Reads the upload, and answers a body it refuses with the reason instead of a 500. */
function receiveUvtt(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  uvttUpload.single('file')(req, res, (err: unknown) => {
    if (!err) {
      next();
      return;
    }
    if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
      const limitMB = Math.round(UVTT_MAX_FILE_BYTES / (1024 * 1024));
      res.status(413).json({
        error: 'File Too Large',
        message:
          `This file is larger than the ${limitMB}MB a Universal VTT import accepts. ` +
          `The picture inside it can be at most ${Math.round(getFileSizeLimit('MAP') / (1024 * 1024))}MB.`,
      });
      return;
    }
    if (err instanceof multer.MulterError && err.code === 'LIMIT_UNEXPECTED_FILE') {
      res.status(400).json({
        error: 'Validation Error',
        message: 'Send one file, in a form field called "file".',
      });
      return;
    }
    res.status(400).json({
      error: 'Upload Error',
      message: err instanceof multer.MulterError ? err.message : uploadFailure(err),
    });
  });
}

/** One import per user at a time, so one person cannot queue up many files. */
const oneUvttImportAtATime = oneAtATime(
  (req) => (req as AuthenticatedRequest).session?.userId,
  'Another import is still running. Wait for it to finish, then import this file.'
);

/** An import that could not start soon enough, because others were ahead of it. */
const UVTT_IMPORT_BUSY_MESSAGE =
  'Another map import is running on the server. Try again in a minute.';
/** An import stopped at its time limit, having saved nothing. */
const UVTT_IMPORT_TOO_SLOW_MESSAGE =
  `This map import took longer than ${UVTT_IMPORT_TIME_LIMIT_MS / 1000} seconds and was stopped, ` +
  'so nothing was saved. Try again in a minute.';

const router = Router({ mergeParams: true }); // Important: Merge params from parent router

/** A grid size, feet-per-square or drawn colour value usable as sent, or undefined for the default. */
function usable<T>(schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false } }, value: unknown): T | undefined {
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

/**
 * How the readers of a map are told of a change to it in its turn
 * (withMapsLocked's `telling`): with no socket server (some tests) there is
 * nobody to tell.
 */
function toPages(telling: (io: Server) => MapTelling): MapTelling | null {
  return hasSocketInstance() ? telling(getSocketInstance()) : null;
}

/** Have the pages of a member put right whose request was answered with `lights` of a map that are not theirs any more (noteLightsAnswered); null where it was not answered with any. */
function tellLightsAnswered(campaignId: string, mapId: string, userId: string, lights: readonly LightSource[] | null, readAt: number): void {
  if (lights && hasSocketInstance()) noteLightsAnswered(getSocketInstance(), campaignId, mapId, userId, { lights, readAt });
}

/** Tell the pages of a map that was just made of it: the GM's other pages list it from now on. */
async function tellOfNewMap(campaignId: string, mapId: string): Promise<void> {
  if (hasSocketInstance()) await tellNews(getSocketInstance(), campaignId, mapId, { settings: 'columns' });
}

/**
 * A stored map as the GM who changed it is answered: the row, with the
 * tokens, walls and lights of its lists alone, its fog as it is read and its
 * scale in step, as the map fetch gives them.
 */
function withReadLists(map: MapRow): Omit<MapRow, 'tokens' | 'wallSegments' | 'lights' | 'fogData'> & {
  tokens: Token[]; wallSegments: WallSegment[]; lights: LightSource[]; fogData: FogState | null;
} {
  return {
    ...scaleInStep(map), tokens: readTokens(map.tokens), wallSegments: readWalls(map.wallSegments), lights: readLights(map.lights), fogData: readFog(map.fogData),
  };
}

/**
 * What a change of a map that is made is answered with, or null where that
 * cannot be read: the change stands, and is answered as one that does.
 */
function readForAnswer<T>(mapId: string, read: () => Promise<T | null>): Promise<T | null> {
  return read().catch((err: unknown) => {
    logger.warn('A map was changed, and could not be read for the answer', { err, mapId });
    return null;
  });
}

/**
 * Where the file of a map's stored picture is, or null where its address
 * names no asset, or one the caller may not read. The address is read the
 * way the reference check reads it: a map from before addresses were checked
 * can name another user's private file, and what is made from it would say
 * something of it.
 */
async function mapPicturePath(req: AuthenticatedRequest, imageUrl: string): Promise<string | null> {
  const assetId = extractAssetId(imageUrl);
  const asset = assetId ? await prisma.asset.findUnique({ where: { id: assetId }, select: { filePath: true } }) : null;
  if (!asset || !assetId || !(await canReadAssetById(assetId, req.session.userId!, req.session.platformRole === 'ADMIN'))) return null;
  return storedFilePath(asset.filePath);
}

/**
 * The size of a map's stored picture as it is shown, read from its file's
 * header, or null where it cannot be: why is logged, and is not the caller's
 * to know.
 */
async function mapPictureSize(req: AuthenticatedRequest, imageUrl: string): Promise<PictureSize | null> {
  try {
    const file = await mapPicturePath(req, imageUrl);
    return file === null ? null : await pictureSize(file);
  } catch (err) {
    logger.warn("The size of a map's picture could not be read", { err, mapId: req.params.id });
    return null;
  }
}

/**
 * Whether a token's hit points `hp` give it more temporary hit points than
 * it holds now (`held`), where its stat block `statBlock` is read as a
 * system that keeps none (creatureTemporaryHitPoints): a creature holding
 * some may have them taken down, by damage or in Edit Token, never raised.
 */
function temporaryHitPointsRefused(hp: { temp: number } | null | undefined, statBlock: unknown, campaignSystem: string | null, held: unknown): boolean {
  if (!hp || hp.temp <= 0) return false;
  const heldTemp = typeof held === 'object' && held !== null && typeof (held as { temp?: unknown }).temp === 'number' ? (held as { temp: number }).temp : 0;
  return hp.temp > heldTemp && creatureTemporaryHitPoints(campaignSystem, statBlock) === false;
}

/**
 * Tell those who may read a map of a change `asker` made to its tokens
 * (`news`, from tokenNews): the table is sent the map again when it is the one
 * on screen, and the GM's connections those tokens when it is another
 * (tellMap).
 *
 * A player may call the token routes for a token they control as often as
 * the request limit allows. Each re-send builds the map for every member,
 * with sight on a lit map, so these routes ask for one and it goes at most
 * once per TOKEN_RESEND_MS for each map and asker, read as it stands when it
 * goes: a burst of changes reaches the table as one map carrying them all.
 * The window is fixed from the first request, so a steady stream cannot put
 * the re-send off, or multiply it. It is the asker's own: in one shared with
 * another's change, how soon a player's own came back to them told them that
 * someone had just changed a token they are not sent.
 */
const TOKEN_RESEND_MS = 100;

function tellOfTokensSoon(campaignId: string, mapId: string, asker: string, news: TokenNews): void {
  const due = tokensToTell.get(mapId) ?? [];
  tokensToTell.set(mapId, [...due, ...news.tokens.map((change) => ({ ...change, asker }))]);
  if (due.some((change) => change.asker === asker)) return;
  // Taken out in the map's turn, as the map goes: until then a change of the
  // fog told ahead of it leaves these tokens to it. A second try sends the same.
  const taken: TokenChanged[] = [];
  const take = (): MapNews => {
    const [theirs, others] = [true, false].map((mine) => (tokensToTell.get(mapId) ?? []).filter((change) => (change.asker === asker) === mine));
    if (others.length > 0) tokensToTell.set(mapId, others);
    else tokensToTell.delete(mapId);
    taken.push(...theirs.map(({ id, was }) => ({ id, was })));
    return { map: { gm: true, tokens: taken }, tokens: [...new Set(taken.map(({ id }) => id))] };
  };
  inBackgroundAfter('the map re-sent after a token change', TOKEN_RESEND_MS, async () => {
    if (!hasSocketInstance()) {
      take();
      return;
    }
    const io = getSocketInstance();
    await tellInMapTurn(mapId, {
      campaignId,
      tell: (turn) => tellMap(io, campaignId, mapId, turn, take()),
      missed: () => keepNews(io, campaignId, mapId, take()),
    });
  });
}

// The token shape lives in websocket/shared.ts — see the note there on why this
// file no longer keeps its own copy.

const VALID_TOKEN_TYPES: readonly string[] = TOKEN_TYPES;
const VALID_TOKEN_DISPOSITIONS: readonly string[] = TOKEN_DISPOSITIONS;
const VALID_DISPLAY_MODES: readonly string[] = TOKEN_DISPLAY_MODES;

/**
 * Map CRUD Routes
 * Map Endpoints
 *
 * All routes are prefixed with /api/campaigns/:campaignId/maps
 */

/** What an edit of a map can switch that decides what players see on it. */
const MAP_FLAGS_OF_SIGHT = ['fogEnabled', 'lightingEnabled', 'globalIllumination'] as const satisfies readonly (keyof MapRow)[];

/** A map's fog or light was switched, or its fog covered again: send the order again where a combatant stands on it. */
function resendInitiativeOf(campaignId: string, mapId: string): void {
  if (getCombatState(campaignId).combatants.some((c) => c.mapId === mapId)) resendInitiativeSoon(campaignId);
}

/**
 * POST /api/campaigns/:campaignId/maps
 * Create a new map for the campaign
 * Requires: GM role
 */
router.post('/', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { campaignId } = req.params;
    const { name, imageUrl, width, height } = req.body;

    // Validation
    if (!name || typeof name !== 'string' || name.trim().length === 0) {
      return res.status(400).json({
        error: 'Validation Error',
        message: 'Map name is required',
      });
    }
    // The limit every path that names a map applies (validators/mapLimits.ts).
    if (name.trim().length > MAP_LIMITS.maxNameLength) {
      return res.status(400).json({ error: 'Validation Error', message: MAP_NAME_TOO_LONG_MESSAGE });
    }

    if (!imageUrl || typeof imageUrl !== 'string') {
      return res.status(400).json({
        error: 'Validation Error',
        message: 'Choose a picture for the map',
      });
    }

    // Width and height within the map limits (validators/maps.ts)
    const sizeProblem = dimensionProblem(MapSideSchema('Map width'), width) ?? dimensionProblem(MapSideSchema('Map height'), height);
    if (sizeProblem) {
      return res.status(400).json({ error: 'Validation Error', message: sizeProblem });
    }

    // The grid type, the unit, the decimal scale and how the picture lies
    // under the grid are each optional, and a value outside its list or
    // limits is refused, as on an update.
    const mapGridType = GridTypeSchema.optional().safeParse(req.body.gridType);
    const mapDistanceUnit = DistanceUnitSchema.optional().safeParse(req.body.distanceUnit);
    const mapDistancePerCell = DistancePerCellSchema.nullish().safeParse(req.body.distancePerCell);
    const mapPlacement = PicturePlacementSentSchema(gridTypeOf(mapGridType.data)).safeParse(req.body);
    for (const sent of [mapGridType, mapDistanceUnit, mapDistancePerCell, mapPlacement]) {
      if (!sent.success) return res.status(400).json({ error: 'Validation Error', message: firstIssueMessage(sent.error) });
    }
    const placement = picturePlacementAfter(STRETCHED_PICTURE, mapPlacement.data ?? {});
    const placementProblem = picturePlacementProblem(placement, gridTypeOf(mapGridType.data));
    if (placementProblem) return res.status(400).json({ error: 'Validation Error', message: placementProblem });

    // gridSize is optional; anything unusable gets the default of 50
    const mapGridSize = usable(GridSizeSchema, req.body.gridSize) ?? 50;

    // feetPerSquare: whole number from 1 to 100, defaults to 5. A decimal
    // scale is the map's scale where it is sent, and this is written from it.
    const mapFeetPerSquare = mapDistancePerCell.data != null
      ? feetBesideDistance(mapDistancePerCell.data)
      : usable(FeetPerSquareSchema, req.body.feetPerSquare) ?? 5;

    // diagonalRule: must be "flat" or "alternating", defaults to "flat"
    const mapDiagonalRule = req.body.diagonalRule === 'alternating' ? 'alternating' : 'flat';

    // drawnBackground: the colour a drawn map was made in, as #rrggbb; anything else keeps none
    const mapDrawnBackground = usable(DrawnBackgroundSchema, req.body.drawnBackground) ?? null;

    // Normalize asset URLs to full paths
    const normalizedImageUrl = normalizeAssetUrl(imageUrl, 'maps');
    const normalizedSpiritLayerUrl = req.body.spiritLayerUrl ? normalizeAssetUrl(req.body.spiritLayerUrl, 'maps') : null;

    // imageUrl is required, should never be null at this point
    if (!normalizedImageUrl) {
      return res.status(400).json({
        error: 'Validation Error',
        message: 'The picture of a map must be one from the asset library',
      });
    }

    // SECURITY: you may only point a map at a picture you can already see.
    //
    // Normalising a URL formats it; it does not check anything. Storing an
    // unchecked reference is what let someone read a stranger's private asset —
    // they created a campaign of their own, made a map naming the asset id, and
    // the read rule then saw a legitimate-looking reference and allowed it.
    // Refusing the reference is the half of that fix that stops it being
    // created in the first place.
    for (const url of [normalizedImageUrl, normalizedSpiritLayerUrl]) {
      if (!(await canReferenceAsset(url, req.session.userId!, undefined, campaignId))) {
        return res.status(403).json({
          error: 'Forbidden',
          message: 'You do not have access to that image',
        });
      }
    }
    // And only a map picture: the asset's type is read, since an address
    // under the maps folder can name any asset (isMapPicture).
    if (!(await isMapPicture(normalizedImageUrl))) {
      return res.status(400).json({ error: 'Validation Error', message: MAP_IMAGE_NOT_A_MAP_PICTURE_MESSAGE });
    }
    if (!(await isMapPicture(normalizedSpiritLayerUrl))) {
      return res.status(400).json({ error: 'Validation Error', message: SPIRIT_LAYER_NOT_A_MAP_PICTURE_MESSAGE });
    }

    // Create the map
    const map = await writeAsGm(senderOf(req), (tx) => tx.map.create({
      data: {
        campaignId,
        name: name.trim(),
        imageUrl: normalizedImageUrl, // Full path: /api/assets/maps/{uuid}
        baseLayerUrl: normalizedImageUrl, // Store same value in baseLayerUrl for now
        width,
        height,
        gridSize: mapGridSize,
        ...placement,
        // Left out, the first two get their column's default: square, and ft
        gridType: mapGridType.data,
        distanceUnit: mapDistanceUnit.data,
        distancePerCell: mapDistancePerCell.data,
        feetPerSquare: mapFeetPerSquare,
        diagonalRule: mapDiagonalRule,
        drawnBackground: mapDrawnBackground,
        spiritLayerUrl: normalizedSpiritLayerUrl,
        tokens: [], // Initialize empty tokens array
        annotations: [], // Initialize empty annotations array
        // New maps start with manual fog off and lights that matter; the GM
        // turns either on when a map needs it. The columns default to on so
        // maps from before the flags existed keep the behaviour they had.
        fogEnabled: false,
        globalIllumination: false,
        explorationEnabled: false,
      },
    }));

    await tellOfNewMap(campaignId, map.id);

    return res.status(201).json({ map });
  } catch (error) {
    const refused = refusalOf(error);
    if (refused) return sendRefusal(res, refused);
    logger.error('Error creating map', { err: error });
    return res.status(500).json({
      error: 'Internal Server Error',
      message: failedTo('create map', MAY_BE_MADE),
    });
  }
});

/**
 * GET /api/campaigns/:campaignId/maps
 * List all maps for the campaign
 * Requires: Campaign membership
 */
router.get('/', campaignMember, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { campaignId } = req.params;

    // A player is sent the map the campaign is showing and nothing else; the
    // rest are the GM's until they switch to them (canReadMap).
    const role = req.campaignMembership!.role;
    const currentMapId = role === 'GM'
      ? null
      : (await prisma.campaign.findUnique({ where: { id: campaignId }, select: { currentMapId: true } }))?.currentMapId ?? '';

    const maps = await prisma.map.findMany({
      where: role === 'GM' ? { campaignId } : { campaignId, id: currentMapId ?? '' },
      select: {
        ...mapSelectFor(role),
        // The GM's alone, for Edit Map; a player is sent it with the map,
        // when the spirit layer is theirs to see (filterMapData).
        spiritLayerUrl: role === 'GM',
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });

    return res.status(200).json({ maps: maps.map(scaleInStep) });
  } catch (error) {
    logger.error('Error fetching maps', { err: error });
    return res.status(500).json({
      error: 'Internal Server Error',
      message: failedTo('fetch maps'),
    });
  }
});

/**
 * POST /api/campaigns/:campaignId/maps/import-uvtt
 * Import a Universal VTT (.uvtt / .dd2vtt) file.
 *
 * Creates a new map from the embedded image and wall data.
 * The UVTT format is exported by Dungeondraft, DunGen, Dungeon Alchemist, etc.
 * Requires: GM role
 */
router.post(
  '/import-uvtt',
  campaignGM,
  // Writes a file to disk exactly as an upload does, so it shares the ceiling.
  uploadLimiter,
  oneUvttImportAtATime,
  receiveUvtt,
  refuseWhereDatabaseWasReplaced,
  refuseNulCharacters,
  bodyKeptUntilAChange,
  async (req: AuthenticatedRequest, res: Response) => {
    const uploaded = req.file?.path;
    // A client that gave up while its import waited is dropped from the
    // queue, and its upload removed, without being read.
    const left = new AbortController();
    res.once('close', () => left.abort());
    try {
      await uvttImportQueue((signal) => importUvttFile(req, res, signal), { signal: left.signal });
    } catch (err) {
      if (err instanceof QueueWaitExpired && !res.headersSent) {
        res.setHeader('Retry-After', '60');
        res.status(503).json({ error: 'Service Unavailable', message: UVTT_IMPORT_BUSY_MESSAGE });
      } else if (err instanceof QueueTimeLimitReached && !res.headersSent) {
        logger.warn('[uvtt-import] Stopped an import that ran past its time limit', { campaignId: req.params.campaignId });
        res.setHeader('Retry-After', '60');
        res.status(503).json({ error: 'Service Unavailable', message: UVTT_IMPORT_TOO_SLOW_MESSAGE });
      } else if (!(err instanceof QueueCallerLeft)) {
        logger.error('Error importing UVTT file:', err);
        if (!res.headersSent) res.status(500).json({ error: 'Internal Server Error', message: failedTo('import UVTT file', MAY_BE_MADE) });
      }
    } finally {
      if (uploaded) {
        await fs.rm(uploaded, { force: true }).catch((err) =>
          logger.warn('[uvtt-import] Could not remove an uploaded file', { err })
        );
      }
    }
  }
);

/**
 * What a map picture taken out of a file is, or why no map can have it.
 *
 * This route stores the picture itself instead of going through the upload
 * middleware, so the checks every other upload gets have to be made here or
 * not at all. The bytes are read, and the file is not trusted: a UVTT is JSON,
 * and the base64 inside it can be anything. Its kind comes first, so that
 * nothing else is opened, then the limits on its pixels and frames that an
 * uploaded map has. Its size in bytes was held to the map limit as it was
 * taken out.
 */
async function pictureOfUvtt(picturePath: string): Promise<{ imageType: FileTypeResult; size: PictureSize } | { problem: string }> {
  const imageType = await fileTypeFromFile(picturePath);
  if (!imageType || !UVTT_IMAGE_TYPES.includes(imageType.mime)) {
    return { problem: `The picture inside this file is not an image CozyVTT can use. Maps must be one of: ${UVTT_IMAGE_EXTENSIONS}.` };
  }
  const measured = await measureNewPicture(picturePath, 'MAP');
  return 'problem' in measured ? { problem: `The picture inside this file cannot be used as a map. ${measured.problem}` } : { imageType, size: measured.size };
}

/** What a file comes to: the map it makes and the kind of its picture, or what is wrong with that. */
type UvttRead = { parsed: UVTTParseResult; imageType: FileTypeResult } | { problem: string };

/**
 * Read an uploaded file, which is removed, and put its picture at `picturePath`.
 * Neither is ever held whole: the file is gone through a piece at a time, and
 * what is not the picture is read as JSON in every place maps are read in.
 * Throws UVTTRefused for a file no map can be made of, whatever its picture is.
 */
async function readUvttFile(
  filePath: string, picturePath: string, { includeObjectWalls, gridSizePx, signal }: { includeObjectWalls: boolean; gridSizePx: number; signal: AbortSignal },
): Promise<UvttRead> {
  const scanned = await scanUvttFile(filePath, picturePath, getFileSizeLimit('MAP'));
  await fs.rm(filePath, { force: true });
  signal.throwIfAborted();
  const picture = await pictureOfUvtt(picturePath);
  return inEveryPlaceToRead(() => {
    const contents = contentsOfUVTT(scanned, { includeObjectWalls });
    // The grid is lined up with the picture by the size it really has.
    return 'problem' in picture ? picture : { parsed: mapFromUVTT(contents, gridSizePx, picture.size), imageType: picture.imageType };
  });
}

/**
 * The import itself, run in its turn: read, check, store, answer.
 *
 * `signal` aborts when the import runs past its time limit, by which time
 * the route has answered for it. It is checked before each step that saves
 * something, and a step that finds it aborted removes what the steps before
 * it saved, so a stopped import leaves nothing behind.
 */
async function importUvttFile(req: AuthenticatedRequest, res: Response, signal: AbortSignal): Promise<unknown> {
    /** The file's picture, from when it is taken out of the file until it is the map's. */
    const picturePath = `${req.file?.path}.picture`;
    const removePicture = () => fs.rm(picturePath, { force: true })
      .catch((err) => logger.warn("[uvtt-import] Could not remove an import's picture", { err }));
    /** Answer, unless the route already has, with nothing left of a file that was refused. */
    const answer = async (status: number, body: unknown) => {
      await removePicture();
      return signal.aborted || res.headersSent ? undefined : res.status(status).json(body);
    };
    /** Said with the answer where a failed import could not be taken back. */
    let leftBehind = '';
    try {
      const { campaignId } = req.params;
      const userId = req.session?.userId;
      if (!userId) return answer(401, { error: 'Unauthorized' });

      if (!req.file?.path) {
        return answer(400, { error: 'Validation Error', message: 'No UVTT file uploaded' });
      }
      // A field sent twice arrives as a list, which is not a name.
      const rawName: unknown = req.body.name;
      if (rawName !== undefined && typeof rawName !== 'string') {
        return answer(400, { error: 'Validation Error', message: 'Send the map name once, as text.' });
      }
      // A name of spaces is none: Create Map and Edit Map refuse one.
      const fileName = path.basename(req.file.originalname, path.extname(req.file.originalname));
      const mapName = rawName?.trim() || fileName.trim().slice(0, MAP_LIMITS.maxNameLength).trimEnd() || 'Imported map';
      if (mapName.length > MAP_LIMITS.maxNameLength) {
        return answer(400, { error: 'Validation Error', message: MAP_NAME_TOO_LONG_MESSAGE });
      }
      // Optional; anything that is not a usable grid size gets the default
      const gridSizePx = usable(GridSizeSchema, Number(req.body.gridSize)) ?? 70;

      // ── Parse the UVTT file ──────────────────────────────────────────────
      const confirmed = req.body.confirm === 'true' || req.body.confirm === true;
      const includeObjectWalls =
        req.body.includeObjectWalls === 'true' || req.body.includeObjectWalls === true;

      let read: UvttRead;
      try {
        read = await readUvttFile(req.file.path, picturePath, { includeObjectWalls, gridSizePx, signal });
      } catch (parseErr) {
        if (!(parseErr instanceof UVTTRefused)) throw parseErr;
        return answer(400, { error: 'Parse Error', message: parseErr.message });
      }
      if ('problem' in read) return answer(400, { error: 'Validation Error', message: read.problem });
      const { parsed, imageType } = read;

      // ── A map the app can hold ───────────────────────────────────────────
      // The same limits as Create Map, checked before anything is asked or
      // saved, so a file that cannot become a map leaves nothing behind.
      if (dimensionProblem(MapSideSchema('Map width'), parsed.mapWidth) || dimensionProblem(MapSideSchema('Map height'), parsed.mapHeight)) {
        const limit = `A map can be from ${MAP_LIMITS.minSide} to ${MAP_LIMITS.maxSide} squares on each side.`;
        return answer(400, {
          error: 'Validation Error',
          message: Number.isFinite(parsed.mapWidth) && Number.isFinite(parsed.mapHeight)
            ? `This file's map is ${parsed.mapWidth} by ${parsed.mapHeight} squares. ${limit}`
            : `This file does not say how many squares its map is (resolution.map_size). ${limit}`,
        });
      }
      // Geometry outside the picture is kept, once the GM agrees below, but
      // not so far out that the map editor would refuse it. Refused before
      // asking, since no answer would make it importable.
      const extent = { width: parsed.mapWidth, height: parsed.mapHeight, gridSize: gridSizePx };
      if (wallOutsideMap(parsed.wallSegments, extent) || lightOutsideMap(parsed.lightSources, extent)) {
        return answer(400, {
          error: 'Validation Error',
          message:
            `This file has walls or lights more than ${GEOMETRY_MARGIN_SQUARES} squares outside its map, ` +
            'which a map cannot hold. Export it again from the tool that made it, covering the whole map.',
        });
      }

      // ── Anything for the GM to decide before this becomes a map ──────────
      // Two things can need an answer. Some exporters crop the picture to part
      // of the map and write out the geometry for all of it, which imports as
      // bare areas with walls that cannot even block sight, since sight stops
      // at the map's edges. And a file may carry walls for its furniture, which
      // block sight like any other but are the GM's call.
      //
      // Asked before anything is written, so declining leaves nothing behind.
      const { walls, doors, lights } = parsed.outOfBounds;
      const hasOutOfBounds = walls > 0 || doors > 0 || lights > 0;
      const offersObjectWalls = !includeObjectWalls && parsed.objectWallCount > 0;
      if (!confirmed && (hasOutOfBounds || offersObjectWalls)) {
        return answer(409, {
          error: 'Confirmation Required',
          // Clients branch on the code, never the wording.
          code: 'UVTT_IMPORT_NEEDS_CONFIRMATION',
          message: 'This file needs a decision before it can be imported.',
          outOfBounds: { walls, doors, lights },
          objectWalls: parsed.objectWallCount,
        });
      }

      // ── Refuse what the map editor could never save ──────────────────────
      // Import wrote these straight to the row while every later edit checks
      // them, so an oversized file used to import and then refuse the first
      // wall edit. Say it here, where it can still be acted on.
      if (!WallSegmentsArraySchema.safeParse(parsed.wallSegments).success) {
        return answer(400, {
          error: 'Validation Error',
          message:
            `This file has ${parsed.wallSegments.length} wall segments, more than a map can hold. ` +
            (includeObjectWalls && parsed.objectWallCount > 0
              ? 'Importing without its furniture walls may bring it under the limit.'
              : 'Split it into smaller maps in the tool that made it.'),
        });
      }
      const importedLights = LightSourcesArraySchema.safeParse(parsed.lightSources);
      if (!importedLights.success) {
        return answer(400, {
          error: 'Validation Error',
          message: `This file's lights cannot be imported: ${firstIssueMessage(importedLights.error, 'Invalid lights', 'lights')}.`,
        });
      }

      // ── Save the embedded image as an asset ──────────────────────────────
      signal.throwIfAborted();
      const ext = `.${imageType.ext}`;
      const filename = `${randomUUID()}${ext}`;
      const uploadPath = getFilePath('MAP', 'CAMPAIGN', campaignId);
      await ensureDirectory(uploadPath);
      const filePath = path.join(uploadPath, filename).replace(/\\/g, '/');
      // Files first, then the asset row, then the map. When a step fails, what
      // the steps before it made is removed: the files when the asset row
      // cannot be written, the row and the files when the map cannot be.
      let thumbnailPath: string | null = null;
      const removeFiles = async () => {
        for (const file of [filePath, thumbnailPath]) {
          if (!file) continue;
          await deleteFile(file).catch((err) => logger.error('[uvtt-import] Could not remove a file after a failed import', { err }));
        }
      };

      let asset;
      try {
        await moveFile(picturePath, filePath);
        const { size: fileSize } = await fs.stat(filePath);
        keepsToo([parsed.wallSegments, parsed.lightSources]);
        thumbnailPath = await generateThumbnail(filePath, userId);
        signal.throwIfAborted();

        // Create asset record
        const data = {
          type: 'MAP' as const,
          scope: 'CAMPAIGN' as const,
          uploadedById: userId,
          campaignId,
          filename,
          originalName: `${mapName}${ext}`,
          mimeType: imageType.mime,
          fileSize,
          filePath,
          thumbnailPath,
          name: mapName,
          tags: ['uvtt-import'],
        };
        // An import that was stopped meanwhile waits for the campaign no longer.
        asset = await changeThatWaits(userId, (tx) => {
          signal.throwIfAborted();
          return tx.asset.create({ data });
        });
      } catch (error) {
        await removeFiles();
        throw error;
      }

      const imageUrl = normalizeAssetUrl(asset.id, 'maps');

      // ── Create the map with walls and lights ─────────────────────────────
      let map;
      try {
        signal.throwIfAborted();
        // The import waited for the ones ahead of it, and here for the campaign.
        map = await writeAsGm(senderOf(req), (tx) => tx.map.create({
          data: {
            campaignId,
            name: mapName,
            imageUrl: imageUrl!,
            baseLayerUrl: imageUrl!,
            width: parsed.mapWidth,
            height: parsed.mapHeight,
            gridSize: gridSizePx,
            ...parsed.placement,
            tokens: [],
            annotations: [],
            wallSegments: toJson(parsed.wallSegments),
            lights: toJson(parsed.lightSources),
            // Only when the file brings lights of its own. Walls alone used to
            // turn this on, which handed the GM a map that was black for every
            // player until they found the setting: walls block sight, and with
            // nothing lighting the room there is nothing to see.
            lightingEnabled: parsed.lightSources.length > 0,
            fogEnabled: false,
            globalIllumination: false,
            explorationEnabled: false,
          },
        }));
        signal.throwIfAborted();
      } catch (error) {
        // The rows first: a row that cannot be removed keeps its files, which
        // it still names.
        try {
          const made = { map: map?.id, asset: asset.id };
          await changeThatWaits(userId, async (tx) => {
            if (made.map) await tx.map.delete({ where: { id: made.map } });
            await tx.asset.delete({ where: { id: made.asset } });
          }, { neverRefused: true });
          await removeFiles();
        } catch (err) {
          logger.error('[uvtt-import] Could not remove the asset of a failed import', { err, assetId: asset.id });
          // The database that has the asset is not the one anyone reads now, so nobody would find it.
          if (err instanceof DatabaseReplaced) throw err;
          leftBehind = ` Its picture could not be removed again: it is still among the campaign's assets, as "${mapName}", and you can delete it in the Asset Library.`;
          await writeSystemLog({
            level: 'WARNING',
            // A map that was made is one the time limit stopped, which is answered already.
            message: `The import of the map "${mapName}" failed, and ${map ? 'the map and its picture' : 'its picture'} could not be removed again`,
            userId,
            context: { campaignId, assetId: asset.id },
          });
        }
        throw error;
      }

      logger.info(
        `[uvtt-import] Created map "${mapName}" (${parsed.mapWidth}×${parsed.mapHeight}) ` +
        `with ${parsed.wallCount} walls + ${parsed.portalCount} doors + ${parsed.lightCount} lights`
      );
      const answered = await answer(201, {
        map,
        wallCount: parsed.wallCount,
        portalCount: parsed.portalCount,
        lightCount: parsed.lightCount,
        totalSegments: parsed.wallSegments.length,
        warnings: parsed.stretchedBecause === null ? [] : [parsed.stretchedBecause],
      });
      // Told after the answer: the map is stored, so the time limit must not
      // answer that nothing was.
      await tellOfNewMap(campaignId, map.id);
      return answered;
    } catch (error) {
      if (signal.aborted) {
        logger.warn('[uvtt-import] An import that ran past its time limit has stopped');
        return undefined;
      }
      if (isForWantOfPlace(error)) {
        if (!res.headersSent) res.setHeader('Retry-After', '60');
        return answer(NO_TURN.status, { error: NO_TURN.error, message: NO_TURN.message });
      }
      const refused = refusalOf(error);
      if (refused) {
        const { status, message, ...why } = refused;
        return answer(status, { ...why, message: `${message}${leftBehind}` });
      }
      logger.error('Error importing UVTT file:', error);
      return answer(500, { error: 'Internal Server Error', message: failedTo('import UVTT file', leftBehind.trim() || MAY_BE_MADE) });
    } finally {
      await removePicture();
    }
}

/** What an export of a map sends, its picture open and for the route to close, or why it has nothing to send. */
type UvttExport = { name: string; text: UVTTText; picture: OpenPicture } | { refused: { status: 404 | 422; error: string; message: string } };

async function uvttExportOf(req: AuthenticatedRequest, mayStill: MayStill): Promise<UvttExport> {
  const { campaignId, id } = req.params;
  await orStop(mayStill);
  const cannot = (message: string): UvttExport => ({ refused: { status: 422, error: 'Unprocessable Entity', message } });
  const map = await prisma.map.findFirst({
    where: { id, campaignId },
    select: {
      name: true,
      imageUrl: true,
      width: true,
      height: true,
      gridSize: true,
      gridType: true,
      imageCellSize: true,
      imageOffsetX: true,
      imageOffsetY: true,
      wallSegments: true,
      lights: true,
    },
  });
  if (!map) return { refused: { status: 404, error: 'Not Found', message: 'Map not found' } };
  if (!map.imageUrl) return cannot('Map has no image');

  // The file goes into the download, so the caller must be able to read it.
  const imagePath = await mapPicturePath(req, map.imageUrl);
  if (!imagePath) return cannot('Map image asset not found');

  // The picture's size as it is shown, for the file's resolution. A map
  // stored before its picture had to be a map picture can name any file,
  // so the bytes are identified first, and only a picture is read.
  let picture: OpenPicture | null;
  try {
    picture = await openStoredPicture(imagePath);
  } catch (error) {
    if (!(error instanceof NotAPictureError)) throw error;
    return cannot(UVTT_EXPORT_NOT_A_PICTURE_MESSAGE);
  }
  if (!picture) return cannot('Map image file not found on disk');

  try {
    const text = buildUVTT({
      mapWidth: map.width,
      mapHeight: map.height,
      gridSizePx: map.gridSize,
      wallSegments: readWalls(map.wallSegments),
      lights: readLights(map.lights),
      picture: picture.size,
      placement: map,
    });
    return { name: map.name, text, picture };
  } catch (error) {
    await picture.file.close();
    throw error;
  }
}

/**
 * GET /api/campaigns/:campaignId/maps/:id/export-uvtt
 * Export a map as a Universal VTT (.uvtt) file download.
 * Includes the map image, wall segments, portals, and light sources.
 * Requires: GM role
 */
router.get(
  '/:id/export-uvtt',
  campaignGM,
  downloadOnly,
  // One at a time for each user, as campaign archives are.
  oneCampaignArchiveAtATime,
  async (req: AuthenticatedRequest, res: Response) => {
    // Under the slot until the work is done, even if the caller hangs up,
    // as the campaign export is: the slot is let go on close otherwise.
    await whileHoldingArchiveSlot(res, async () => {
      let file: FileHandle | null = null;
      const mayStill = mayStillOf(req, res, 'gm');
      try {
        // The map is in hand only until its text is made. The picture never
        // is: it goes from its file into the answer a piece at a time.
        const made = await inPlaceToRead(req.session.userId!, () => uvttExportOf(req, mayStill), waitLeft(req));
        if ('refused' in made) {
          const { status, ...refusal } = made.refused;
          return res.status(status).json(refusal);
        }
        const { text, picture } = made;
        ({ file } = picture);

        // Sanitize filename for Content-Disposition
        const safeName = made.name.replace(/[^a-zA-Z0-9 _-]/g, '').trim() || 'map';
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Content-Disposition', `attachment; filename="${safeName}.uvtt"`);
        res.setHeader('Content-Length', uvttBytes(text, picture.bytes));
        await writeChunk(res, text.before);
        // However slowly the walls and lights were taken.
        await orStop(mayStill);
        for await (const piece of pictureAsText(file, picture.bytes)) await writeChunk(res, piece);
        return res.end(text.after);
      } catch (error) {
        if (error instanceof NotTheirsNow) return undefined;
        if (isForWantOfPlace(error)) return answerNoTurn(res);
        if (res.headersSent && res.destroyed) logger.info('A map export ended part-way: the client went away', { mapId: req.params.id });
        else logger.error('Error exporting UVTT file:', error);
        // Part of the file is out already: all that is left is to cut it off.
        if (res.headersSent) return res.destroy();
        return res.status(500).json({ error: 'Internal Server Error', message: failedTo('export UVTT file') });
      } finally {
        await file?.close().catch((err: unknown) => logger.warn('A picture could not be closed after an export', { err }));
      }
    });
  }
);

/**
 * GET /api/campaigns/:campaignId/maps/:id
 * Get a specific map with full data including tokens
 * Requires: Campaign membership
 *
 * Spirit Layer tokens filtered server-side
 * - GM always sees all tokens on both layers
 * - Players see spirit tokens only when spiritLayerEnabled is true
 * - Hidden tokens (visible: false) only visible to GM
 * - Spirit layer URL hidden from non-privileged users
 */
router.get('/:id', campaignMember, oneAfterAnother('member', async (req, res, mayStill) => {
  try {
    const { campaignId, id } = req.params;
    const userId = req.session.userId!;
    let readAt = 0;
    let lights: readonly LightSource[] | null = null;
    const isAnswered = await answerAsRead({ userId, campaignId, mapId: id, isGone: () => res.destroyed, mayStill, waitLeft: () => waitLeft(req) }, async () => {
      // Before the read: what a drag took from their page may be in the answer.
      noteTokensGiven(userId);
      readAt = sightChangesOf(id);

      // Fetch the map
      const map = await prisma.map.findUnique({
        where: { id, campaignId },
      });

      if (!map) {
        res.status(404).json({
          error: 'Not Found',
          message: 'Map not found',
        });
        return null;
      }

      // Check user's role in campaign
      const membership = await prisma.campaignMembership.findUnique({
        where: {
          userId_campaignId: {
            userId,
            campaignId,
          },
        },
        select: { role: true },
      });

      if (!membership) {
        res.status(403).json({
          error: 'Forbidden',
          message: NOT_A_MEMBER_MESSAGE,
        });
        return null;
      }

      // A player may fetch only the map the campaign is showing; a prepared map
      // is the GM's until they switch to it, and answers as if it were not here.
      if (membership.role !== 'GM') {
        const campaign = await prisma.campaign.findUnique({ where: { id: campaignId }, select: { currentMapId: true } });
        if (!canReadMap(membership.role, map.id, campaign?.currentMapId)) {
          res.status(404).json({ error: 'Not Found', message: 'Map not found' });
          return null;
        }
      }

      // Get spirit layer visibility for this user
      return { map, role: membership.role, spiritVisible: await getSpiritVisibility(campaignId, userId) };
    }, function* ({ map, role, spiritVisible }) {
      // Filter map data based on role, spirit visibility and dynamic lighting.
      //
      // `userId` is what enables the lighting filter, and this call used to omit
      // it — so on a lit map the two WebSocket paths filtered tokens by what the
      // player could see while this one, the fetch the client makes on opening a
      // map, handed over every token on it.
      return { map: yield* filterMapData(map, role, spiritVisible, userId), spiritVisible };
    }, (answer) => {
      // Again, for what a drag took from their page while this was worked out.
      noteTokensGiven(userId);
      res.status(200).json(answer);
      lights = answer.map.lights;
    });
    if (!isAnswered) sendRefusal(res, MAP_NOT_READ);
    tellLightsAnswered(campaignId, id, userId, lights, readAt);
    return;
  } catch (error) {
    logger.error('Error fetching map', { err: error });
    return res.status(500).json({
      error: 'Internal Server Error',
      message: failedTo('fetch map'),
    });
  }
}));

/** What PUT /maps/:id answers for a map to line up whose picture's size cannot be read (mapPictureSize). */
export const PICTURE_UNREADABLE_MESSAGE = "The map's picture could not be read, so its grid cannot be lined up with it.";

/**
 * What PUT /maps/:id reads of the map under its lock: the size and placement
 * walls and lights move from, those two lists, whether fog was on, and each column
 * whose change sends the map again. Only these, so a rename does not hold
 * the lock while it reads the fog grid and every token.
 */
const MAP_EDIT_LOCKED_READ = {
  ...DRAWN_FROM_SELECT,
  width: true, height: true, gridSize: true, wallSegments: true, lights: true, fogEnabled: true,
} as const satisfies Prisma.MapSelect;

/** What an edit of a map is checked by before the lock is asked for: nothing of it that is large. */
const MAP_EDIT_CHECKED_READ = { ...DRAWN_FROM_SELECT, explorationEnabled: true } as const satisfies Prisma.MapSelect;

/** What the pages are told of an edit of a map, and what else it calls for. It waits for them to be told, so it holds nothing of the map. */
interface MapEdited { news: MapNews; startsAgain: boolean; changesSight: boolean; changesOrder: boolean }

/**
 * How the pages are told of an edit that has explored areas start again. They
 * are forgotten with the save, and again once every page has the map: until
 * then a page went on seeing it as it was, and reported that as explored. Only
 * in this turn: once it is over, players may have explored the map as it is
 * now, so what is kept of this news never deletes. And once: a second try only
 * sends, since players explore the map they were sent by then.
 */
function tellingFromTheStart(io: Server, campaignId: string, id: string, news: MapNews, sender: string | undefined): MapTelling {
  let told = false;
  let forgotten = false;
  return {
    campaignId,
    tell: async (turn) => {
      if (!told) await tellMap(io, campaignId, id, turn, news);
      told = true;
      if (!forgotten) {
        await bestEffort('explored areas forgotten again', async () => {
          await deleteExploredNow(sender, id, () => !turn.over);
          forgotten = true;
        });
      }
      // Whether or not that went through: they are sent what is stored.
      await tellMap(io, campaignId, id, turn, { explored: true });
    },
    missed: () => keepNews(io, campaignId, id, { ...(told ? {} : news), explored: true }),
  };
}

/**
 * PUT /api/campaigns/:campaignId/maps/:id
 * Update a map
 * Requires: GM role
 */
router.put('/:id', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { campaignId, id } = req.params;
    const { name, imageUrl, spiritLayerUrl, diagonalRule, lightingEnabled, fogEnabled, globalIllumination, explorationEnabled } = req.body;

    // The map, to verify it exists and belongs to the campaign, and as much of
    // it as what was sent is checked by: this waits for the map's turn.
    const existingMap = await prisma.map.findUnique({ where: { id, campaignId }, select: MAP_EDIT_CHECKED_READ });

    if (!existingMap) {
      return res.status(404).json({
        error: 'Not Found',
        message: 'Map not found',
      });
    }

    // Build update data object.
    //
    // Typed rather than `any` because it is assembled field by field from
    // request body values: with `any`, a typo in one of these names compiled
    // and silently dropped that field from the update instead of saving it.
    const updateData: Prisma.MapUpdateInput = {};

    if (name !== undefined) {
      if (typeof name !== 'string' || name.trim().length === 0) {
        return res.status(400).json({
          error: 'Validation Error',
          message: 'Map name must be a non-empty string',
        });
      }
      // A name stored longer before the limit existed is taken back as it
      // is, as the size fields below are: Edit Map sends every field.
      if (name.trim().length > MAP_LIMITS.maxNameLength && name.trim() !== existingMap.name) {
        return res.status(400).json({ error: 'Validation Error', message: MAP_NAME_TOO_LONG_MESSAGE });
      }
      updateData.name = name.trim();
    }

    if (req.body.gridType !== undefined) {
      const sent = GridTypeSchema.safeParse(req.body.gridType);
      if (!sent.success) return res.status(400).json({ error: 'Validation Error', message: firstIssueMessage(sent.error) });
      updateData.gridType = sent.data;
    }

    if (req.body.distanceUnit !== undefined) {
      const sent = DistanceUnitSchema.safeParse(req.body.distanceUnit);
      if (!sent.success) return res.status(400).json({ error: 'Validation Error', message: firstIssueMessage(sent.error) });
      updateData.distanceUnit = sent.data;
    }

    // The scale is one fact in two fields. A decimal scale writes the whole
    // number beside it, and a whole number sent with it is not read. A whole
    // number on its own is the scale, and clears the decimal one: the program
    // that sent it may know no other. null clears the decimal one alone.
    const scaleSent = DistancePerCellSchema.nullish().safeParse(req.body.distancePerCell);
    if (!scaleSent.success) return res.status(400).json({ error: 'Validation Error', message: firstIssueMessage(scaleSent.error) });
    if (scaleSent.data != null) {
      updateData.distancePerCell = scaleSent.data;
      updateData.feetPerSquare = feetBesideDistance(scaleSent.data);
    } else if (scaleSent.data === null || req.body.feetPerSquare !== undefined) {
      updateData.distancePerCell = null;
    }

    // How the picture lies under the grid: each field's own limits here, and
    // whether an offset fits the cell size and the kind of grid under the
    // lock, where both are the ones this write leaves.
    const askedType = gridTypeOf(typeof updateData.gridType === 'string' ? updateData.gridType : existingMap.gridType);
    const placementSent = PicturePlacementSentSchema(askedType).safeParse(req.body);
    if (!placementSent.success) return res.status(400).json({ error: 'Validation Error', message: firstIssueMessage(placementSent.error) });
    const sendsPlacement = Object.values(placementSent.data).some((value) => value !== undefined);

    // Width, height, grid size and feet per square within the map limits
    // (validators/maps.ts). A value equal to the stored one is taken as it
    // is: Edit Map sends every field, and a map stored larger than the
    // limits, before they existed, must still save an edit that leaves its
    // size alone.
    const sizeFields = [
      ['width', req.body.width, MapSideSchema('Map width'), existingMap.width],
      ['height', req.body.height, MapSideSchema('Map height'), existingMap.height],
      ['gridSize', req.body.gridSize, GridSizeSchema, existingMap.gridSize],
      ['feetPerSquare', scaleSent.data == null ? req.body.feetPerSquare : undefined, FeetPerSquareSchema, existingMap.feetPerSquare],
    ] as const;
    for (const [field, value, schema, stored] of sizeFields) {
      if (value === undefined) continue;
      const problem = value === stored ? null : dimensionProblem(schema, value);
      if (problem) {
        return res.status(400).json({ error: 'Validation Error', message: problem });
      }
      updateData[field] = value as number;
    }

    if (diagonalRule !== undefined) {
      if (diagonalRule !== 'flat' && diagonalRule !== 'alternating') {
        return res.status(400).json({
          error: 'Validation Error',
          message: 'diagonalRule must be "flat" or "alternating"',
        });
      }
      updateData.diagonalRule = diagonalRule;
    }

    if (imageUrl !== undefined) {
      if (typeof imageUrl !== 'string') {
        return res.status(400).json({
          error: 'Validation Error',
          message: 'Image URL must be a string',
        });
      }
      // Normalize to full path
      const normalizedImageUrl = normalizeAssetUrl(imageUrl, 'maps');
      if (!normalizedImageUrl) {
        return res.status(400).json({
          error: 'Validation Error',
          message: 'The picture of a map must be one from the asset library',
        });
      }
      // A picture the GM may read, as on create (canReferenceAsset)
      if (!(await canReferenceAsset(normalizedImageUrl, req.session.userId!, existingMap.imageUrl, campaignId))) {
        return res.status(403).json({ error: 'Forbidden', message: 'You do not have access to that image' });
      }
      if (!(await isMapPicture(normalizedImageUrl, existingMap.imageUrl))) {
        return res.status(400).json({ error: 'Validation Error', message: MAP_IMAGE_NOT_A_MAP_PICTURE_MESSAGE });
      }
      updateData.imageUrl = normalizedImageUrl;
      updateData.baseLayerUrl = normalizedImageUrl; // Keep both in sync
    }

    if (spiritLayerUrl !== undefined) {
      // Allow null to clear spirit layer
      if (spiritLayerUrl !== null && typeof spiritLayerUrl !== 'string') {
        return res.status(400).json({
          error: 'Validation Error',
          message: 'Spirit layer URL must be a string or null',
        });
      }
      // Normalize to full path (or null)
      const normalizedSpiritLayerUrl = spiritLayerUrl ? normalizeAssetUrl(spiritLayerUrl, 'maps') : null;
      if (!(await canReferenceAsset(normalizedSpiritLayerUrl, req.session.userId!, existingMap.spiritLayerUrl, campaignId))) {
        return res.status(403).json({ error: 'Forbidden', message: 'You do not have access to that image' });
      }
      if (!(await isMapPicture(normalizedSpiritLayerUrl, existingMap.spiritLayerUrl))) {
        return res.status(400).json({ error: 'Validation Error', message: SPIRIT_LAYER_NOT_A_MAP_PICTURE_MESSAGE });
      }
      updateData.spiritLayerUrl = normalizedSpiritLayerUrl;
    }

    if (lightingEnabled !== undefined) {
      if (typeof lightingEnabled !== 'boolean') {
        return res.status(400).json({ error: 'Validation Error', message: 'lightingEnabled must be a boolean' });
      }
      updateData.lightingEnabled = lightingEnabled;
    }

    if (fogEnabled !== undefined) {
      if (typeof fogEnabled !== 'boolean') {
        return res.status(400).json({ error: 'Validation Error', message: 'fogEnabled must be a boolean' });
      }
      updateData.fogEnabled = fogEnabled;
    }

    if (globalIllumination !== undefined) {
      if (typeof globalIllumination !== 'boolean') {
        return res.status(400).json({ error: 'Validation Error', message: 'globalIllumination must be a boolean' });
      }
      updateData.globalIllumination = globalIllumination;
    }

    if (explorationEnabled !== undefined) {
      if (typeof explorationEnabled !== 'boolean') {
        return res.status(400).json({ error: 'Validation Error', message: 'explorationEnabled must be a boolean' });
      }
      updateData.explorationEnabled = explorationEnabled;
    }

    // Fog and explored areas are one stored cell per grid square, so a map
    // too large for them (only one stored before the size limits can be)
    // may not turn either on. One already on stays on, and its fog requests
    // answer with the same reason.
    const turningOn = (updateData.fogEnabled === true && !existingMap.fogEnabled)
      || (updateData.explorationEnabled === true && !existingMap.explorationEnabled);
    const resulting = {
      width: typeof updateData.width === 'number' ? updateData.width : existingMap.width,
      height: typeof updateData.height === 'number' ? updateData.height : existingMap.height,
    };
    if (turningOn && !fogFits(resulting)) {
      return res.status(400).json({
        error: 'Validation Error',
        message: new FogTooLargeError(resulting.width, resulting.height).message,
      });
    }

    // Walls, doors, lights and drawings are stored in map pixels, and stay on
    // the picture when an edit draws it elsewhere: at another size, or lined
    // up with the grid in another way (pictureMove). What moves them is taken
    // from the map as it is under the lock, the walls and lights with it. Two
    // edits at once used to scale from the size each read before the lock, so
    // both doubled the walls, and a form sending back the old grid size left
    // them doubled. `before` is that row, for what this edit changed;
    // existingMap stays the check of what was sent.
    //
    // Another size of cell in the picture takes the picture's own size: to
    // move what stands on it, between stretched and lined up, and to say how
    // far it moved. That is read from its file while no lock is held, and
    // before the edit takes its turn for the map: one that gave its turn back
    // to read it was overtaken by the edits waiting behind it. `measured` is
    // what was read, of the picture at that address; where the map under the
    // lock has another by then, this answers which to measure and writes
    // nothing.
    type EditedFrom = PicturedMap & Pick<MapRow, 'imageUrl'>;
    const edited = (from: EditedFrom) => {
      const size = (field: 'width' | 'height' | 'gridSize') =>
        typeof updateData[field] === 'number' ? (updateData[field] as number) : from[field];
      return {
        ...picturePlacementAfter(from, placementSent.data),
        gridType: typeof updateData.gridType === 'string' ? updateData.gridType : from.gridType,
        width: size('width'),
        height: size('height'),
        gridSize: size('gridSize'),
      };
    };
    // What stands on a picture that is itself changed was put there over
    // another one, so no point of it is the same and all of it keeps its
    // cells. A stretched map is as it was: its size alone moves things.
    const isNewPicture = (from: EditedFrom, to: PicturedMap) => (from.imageCellSize !== null || to.imageCellSize !== null)
      && typeof updateData.imageUrl === 'string' && !isSamePicture(updateData.imageUrl, from.imageUrl);
    const hasSameSquares = (from: PicturedMap, to: PicturedMap) => from.width === to.width && from.height === to.height;
    const takesPictureSize = (from: EditedFrom, to: PicturedMap) => !isNewPicture(from, to)
      && (needsPictureSize(from, to) || (hasSameSquares(from, to) && from.imageCellSize !== to.imageCellSize));
    const measure = async (imageUrl: string) => ({ imageUrl, size: await mapPictureSize(req, imageUrl) });

    // What was reported and not yet written, dropped with the explored areas, comes back where the edit is not saved.
    let putBackReported: (() => void) | undefined;
    // One limit for every turn the edit has at the map, from the first it asks for.
    let until: number | undefined;
    const save = (measured: Awaited<ReturnType<typeof measure>> | null) => withMapsLockedForGm(req, [id], async (tx): Promise<{ refused: string } | { measure: string } | { edited: MapEdited }> => {
      const current = scaleInStep(await tx.map.findUniqueOrThrow({ where: { id }, select: MAP_EDIT_LOCKED_READ }));
      const next = edited(current);
      // Another kind of grid may take a shorter offset than the one stored.
      const problem = sendsPlacement || next.gridType !== current.gridType ? picturePlacementProblem(next, gridTypeOf(next.gridType)) : null;
      if (problem) return { refused: problem };

      const linedUp = current.imageCellSize !== null || next.imageCellSize !== null;
      const newPicture = isNewPicture(current, next);
      let picture: PictureSize | null = null;
      if (takesPictureSize(current, next)) {
        if (measured?.imageUrl !== current.imageUrl) return { measure: current.imageUrl };
        picture = measured.size;
        if (!picture && needsPictureSize(current, next) && next.imageCellSize !== null) return { refused: PICTURE_UNREADABLE_MESSAGE };
      }
      // Fog and explored areas are squares of the grid, and stay on them. For
      // another number of squares, or once the picture under them has moved
      // by one, they start again.
      const startsAgain = !hasSameSquares(current, next) || (!newPicture && movedASquare(current, next, picture));
      const moveIn = (gridSizes: { before: number; after: number }): PictureMove => {
        const [from, to] = [{ ...current, gridSize: gridSizes.before }, { ...next, gridSize: gridSizes.after }];
        return newPicture ? cellsKept(from, to) : pictureMove(from, to, picture);
      };

      // A map with no grid, or of hexes, that becomes one of squares takes
      // whole squares from here on, and a map made smaller takes nothing past
      // its new edge, so in either case the tokens go where the map now takes
      // them, in this write, and the re-send below tells the table once. The
      // type and the size are those under the lock, so two edits at once agree
      // on what changed. A token on a stretched picture keeps its square
      // otherwise. One on a picture drawn at its own shape goes with it, a new
      // height included: the picture hangs from the top and a token counts
      // from the bottom. Only an edit that may move one reads the tokens.
      const becomesSquare = next.gridType === 'square' && current.gridType !== 'square';
      const smaller = next.width < current.width || next.height < current.height;
      const inCells = moveIn({ before: 1, after: 1 });
      const withPicture = linedUp && (moves(inCells) || next.height !== current.height);
      // An edit that sends no scale writes the decimal one as it is read, which
      // puts back in step a pair an older version left apart.
      const { imageCellSize, imageOffsetX, imageOffsetY } = next;
      const data: Prisma.MapUpdateInput = {
        distancePerCell: current.distancePerCell, ...updateData, ...(sendsPlacement ? { imageCellSize, imageOffsetX, imageOffsetY } : {}),
        ...(startsAgain ? { fogData: Prisma.DbNull } : {}),
      };
      if (startsAgain) putBackReported = await deleteExplored(tx, id);
      let tokensMoved: Token[] = [];
      if (becomesSquare || smaller || withPicture) {
        const stored = await tx.map.findUniqueOrThrow({ where: { id }, select: { tokens: true } });
        const placed = tokensOnMap(stored.tokens, next, withPicture ? (token) => tokenWithPicture(token, inCells, current, next) : undefined);
        data.tokens = toJson(placed.tokens);
        tokensMoved = placed.moved;
      }
      const inPixels = moveIn({ before: current.gridSize, after: next.gridSize });
      const flagsSent = updateData.lightingEnabled !== undefined || updateData.fogEnabled !== undefined || updateData.globalIllumination !== undefined || updateData.explorationEnabled !== undefined;
      /** What the edit comes to, `updated` being the map it leaves and `moved` the news of what went with its picture. */
      const done = (updated: Prisma.MapGetPayload<{ select: typeof DRAWN_FROM_SELECT }>, moved: MapNews = {}): { edited: MapEdited } => {
        const drawnFromChanged = MAP_FIELDS_THAT_RESEND_THE_MAP.some((key) => updated[key] !== current[key]);
        const changesSight = startsAgain || MAP_FLAGS_OF_SIGHT.some((flag) => updated[flag] !== current[flag]);
        return {
          edited: {
            startsAgain,
            changesSight,
            // The fog and the light decide what players are sent of the order, and an edit can cover the fog again or move a token.
            changesOrder: changesSight || tokensMoved.length > 0,
            news: {
              ...moved,
              // Fog switched on is pushed at once: a client asks for it when its
              // flag flips, but the flip it sees first is its own optimistic one,
              // sent before this row was written, and the server had nothing to
              // answer.
              fog: startsAgain ? 'covered' : updated.fogEnabled && !current.fogEnabled ? 'shown' : undefined,
              settings: flagsSent ? 'flags' : drawnFromChanged ? 'columns' : undefined,
              // Everyone at the table gets the map again as they can now see it
              // when the edit changes what it draws or which tokens a player is
              // sent. The GM may have any other map open in another tab, whose
              // tokens would stand where they were: their pages are told where
              // each one moved to.
              map: drawnFromChanged ? 'everyone' : undefined,
              tokensMoved: tokensMoved.map((token) => token.id),
            },
          },
        };
      };
      if (!moves(inPixels)) return done(await tx.map.update({ where: { id }, data, select: DRAWN_FROM_SELECT }));
      // To be written back, so an entry that is no wall or light stays as it
      // is stored.
      const around = aroundMap(next);
      const walls = readJsonArray(current.wallSegments).map((w) => (isWall(w) ? wallMoved(w, inPixels, around) : w));
      const lights = readJsonArray(current.lights).map((l) => (isLight(l) ? lightMoved(l, inPixels, around) : l));
      const updated = await tx.map.update({ where: { id }, data: { ...data, wallSegments: toJson(walls), lights: toJson(lights) }, select: DRAWN_FROM_SELECT });
      // The drawings in one statement.
      const drawingsMoved = await moveDrawings(tx, id, inPixels, drawingRegion(next));
      return done(updated, {
        walls: { before: playersWallsMark(current.wallSegments) },
        lights: { before: current.lights },
        drawings: drawingsMoved > 0 ? true : undefined,
      });
    }, {
      until: (until ??= Date.now() + MAP_TURN_LIMITS.waitMs),
      // Everything the edit changed on the pages, together and in the map's
      // turn: they are told of nothing else of it in between.
      telling: (edit) => {
        if (!('edited' in edit)) return null;
        const { news, startsAgain, changesSight } = edit.edited;
        return toPages((io) => {
          if (changesSight) noteSightChange(id);
          return startsAgain ? tellingFromTheStart(io, campaignId, id, news, req.session.userId) : tellingNews(io, campaignId, id, news);
        });
      },
    }).catch((error: unknown) => {
      putBackReported?.();
      throw error;
    });
    let edit = await save(takesPictureSize(existingMap, edited(existingMap)) ? await measure(existingMap.imageUrl) : null);
    while ('measure' in edit) edit = await save(await measure(edit.measure));
    if ('status' in edit) return sendRefusal(res, edit);
    if ('refused' in edit) return res.status(400).json({ error: 'Validation Error', message: edit.refused });
    if (edit.edited.changesOrder) resendInitiativeOf(campaignId, id);
    const updatedMap = await readForAnswer(id, () => prisma.map.findUnique({ where: asItsGmNow(req, id) }));
    return res.status(200).json({ map: updatedMap && withReadLists(updatedMap) });
  } catch (error) {
    const refused = refusalOf(error);
    if (refused) return sendRefusal(res, refused);
    logger.error('Error updating map', { err: error });
    return res.status(500).json({
      error: 'Internal Server Error',
      message: failedTo('update map'),
    });
  }
});

/**
 * DELETE /api/campaigns/:campaignId/maps/:id
 * Delete a map
 * Requires: GM role
 * Cannot delete if it's the current map
 */
router.delete('/:id', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { campaignId, id } = req.params;

    // Whether it exists and belongs to the campaign.
    const map = await prisma.map.findUnique({ where: { id, campaignId }, select: { id: true } });

    if (!map) {
      return res.status(404).json({
        error: 'Not Found',
        message: 'Map not found',
      });
    }

    // The current map is never deleted. Checked and deleted under the
    // campaign's row lock, which making a map current also takes: a switch to
    // this map landing between the check and the delete was undone by it,
    // leaving the campaign with no current map.
    const deleted = await changeCampaignAsGm(senderOf(req), async (tx) => {
      // The delete waits for a change of the map under way, so the role is asked after that too.
      await tx.$queryRaw`SELECT id FROM "Map" WHERE id = ${id} FOR UPDATE`;
      await holdToGm(tx, senderOf(req));
      const campaign = await tx.campaign.findUnique({ where: { id: campaignId }, select: { currentMapId: true } });
      if (campaign?.currentMapId === id) return false;
      await tx.map.delete({ where: { id } });
      return true;
    });
    if (!deleted) {
      return res.status(400).json({
        error: 'Validation Error',
        message: 'Cannot delete the current map. Set a different map as current first.',
      });
    }

    // Combatants that stood on it leave the order with it.
    if (removeCombatants(campaignId, (c) => c.mapId === id)) resendInitiativeSoon(campaignId, { evenWhenEmpty: true });

    // A page of the GM's may be preparing it. It was never the table's map,
    // so this reaches the GM's sockets alone, and in the map's turn: after
    // whatever was being told of it.
    if (hasSocketInstance()) await tellNews(getSocketInstance(), campaignId, id, { deleted: true });

    return res.status(200).json({
      message: 'Map deleted successfully',
    });
  } catch (error) {
    const refused = refusalOf(error);
    if (refused) return sendRefusal(res, refused);
    logger.error('Error deleting map', { err: error });
    return res.status(500).json({
      error: 'Internal Server Error',
      message: failedTo('delete map'),
    });
  }
});

/**
 * PUT /api/campaigns/:campaignId/maps/:id/set-current
 * Set a map as the current map for the campaign
 * Requires: GM role
 */
router.put('/:id/set-current', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { campaignId, id } = req.params;

    // Verify the map exists and belongs to this campaign
    const map = await prisma.map.findUnique({ where: { id, campaignId }, select: { id: true } });

    if (!map) {
      return res.status(404).json({
        error: 'Not Found',
        message: 'Map not found',
      });
    }

    // Under the campaign's row lock, which a delete also takes, and only
    // while the map is still there: one deleted meanwhile answers 404, as an
    // unknown map does, where the foreign key's refusal was a 500.
    const updatedCampaign = await changeCampaignAsGm(senderOf(req), async (tx) => {
      if (!(await tx.map.findUnique({ where: { id }, select: { id: true } }))) return null;
      return tx.campaign.update({
        where: { id: campaignId },
        data: { currentMapId: id },
        include: {
          currentMap: {
            select: {
              id: true,
              name: true,
              imageUrl: true,
            },
          },
        },
      });
    });
    if (!updatedCampaign) {
      return res.status(404).json({ error: 'Not Found', message: 'Map not found' });
    }
    // Strokes under way on the map the table has left are decided again.
    currentMapChanged(campaignId);

    // Every page goes onto the new map, each member's as they may see it,
    // whoever asked: the GM's page, another tab or a script.
    try {
      await broadcastMapData(getSocketInstance(), campaignId, id);
    } catch (err) {
      logger.warn('Map not sent to the table; it is current all the same', { err, mapId: id });
    }
    // Which plane each player is on is decided by the current map, and with
    // it which combatants they are sent.
    resendInitiativeSoon(campaignId);

    return res.status(200).json({
      message: 'Current map updated successfully',
      campaign: updatedCampaign,
    });
  } catch (error) {
    const refused = refusalOf(error);
    if (refused) return sendRefusal(res, refused);
    logger.error('Error setting current map', { err: error });
    return res.status(500).json({
      error: 'Internal Server Error',
      message: failedTo('set current map'),
    });
  }
});

// ============================================
// TOKEN MANIPULATION ENDPOINTS
// ============================================

// Every route here that changes a map's tokens sends the map again, when it
// is the map the campaign is showing, to the GM and to each member who was
// sent one of them before or is after, as they may see it (tokenNews and
// tellOfTokensSoon, a moment later), and the initiative order as before: the
// same `map.changed` the GM's `map.change` sends. A change on any other map
// goes to the GM's connections alone, token by token. The web app used to
// follow each call with that emit itself, so a change from a script, a second
// tab or a player's edit to their own token reached nobody.

/**
 * POST /api/campaigns/:campaignId/maps/:id/tokens
 * Add a new token to the map
 * Requires: GM role
 *
 * Token Schema:
 * {
 *   id: string (UUID),
 *   characterId?: string,
 *   name: string,
 *   imageUrl: string,
 *   position: { x: number, y: number },
 *   size: { width: number, height: number },
 *   layer: "token" | "spirit",
 *   visible: boolean,
 *   controlledBy?: string,
 *   rotation: number,
 *   conditions: string[],
 *   metadata: object
 * }
 */
router.post('/:id/tokens', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { campaignId, id: mapId } = req.params;
    const { userId = '' } = req.session;
    const tokenData = req.body;

    if (!(await isTheirMap(campaignId, mapId, res, 'GM'))) return;

    // Validate required token fields
    const { name } = tokenData;
    if (!name || typeof name !== 'string') {
      return res.status(400).json({
        error: 'Validation Error',
        message: 'Token name is required',
      });
    }

    // Every other field is checked against the token schemas, shared with the
    // update route and the token templates, and stored as parsed, never as it
    // arrived. imageUrl is optional: a token without one gets a placeholder.
    // A stat block names the campaign's own package or none (statBlockInCampaign).
    const campaignSystem = await campaignSystemOf(campaignId);
    const hold = packageHold(campaignSystem);
    const asked = statBlockWrite(tokenData, { campaignSystem, hold }, validateTokenShapes, refusePlacedEarlier);
    if ('refused' in asked) return res.status(400).json(asked.refused);
    const { data: shapes, stored, carried } = asked.write;

    const requested = shapes.position;
    if (!requested) {
      return res.status(400).json({
        error: 'Validation Error',
        message: 'Token position {x, y} is required',
      });
    }

    // Whether it is on the map, and where its footprint ends up, are judged
    // under the map's lock, below.
    const size = shapes.size ?? { width: 1, height: 1 };

    // Validate layer
    const layer = tokenData.layer || 'token';
    if (layer !== 'token' && layer !== 'spirit') {
      return res.status(400).json({
        error: 'Validation Error',
        message: 'Token layer must be "token" or "spirit"',
      });
    }

    // Added with no drop position: the position is where to start looking.
    // The place and the name are settled below, under the map's lock.
    if (tokenData.autoPlace !== undefined && typeof tokenData.autoPlace !== 'boolean') {
      return res.status(400).json({ error: 'Validation Error', message: 'Token autoPlace must be true or false' });
    }
    const autoPlace = tokenData.autoPlace === true;
    // Put beside another token, as a copy is: the position is kept unless
    // something has come to stand there, which is asked under the lock too.
    if (tokenData.keepClear !== undefined && typeof tokenData.keepClear !== 'boolean') {
      return res.status(400).json({ error: 'Validation Error', message: 'Token keepClear must be true or false' });
    }
    const keepClear = tokenData.keepClear === true;
    // Sent again by a page that had no answer to it, it is added once.
    const clientId = ClientIdSchema.optional().safeParse(tokenData.clientId);
    if (!clientId.success) {
      return res.status(400).json({ error: 'Validation Error', message: CLIENT_ID_REFUSAL });
    }

    // Validate type and disposition
    const tokenType = tokenData.type || 'npc';
    if (!VALID_TOKEN_TYPES.includes(tokenType)) {
      return res.status(400).json({ error: 'Validation Error', message: 'Invalid token type' });
    }
    const disposition = tokenData.disposition !== undefined ? tokenData.disposition : null;
    if (disposition !== null && !VALID_TOKEN_DISPOSITIONS.includes(disposition)) {
      return res.status(400).json({ error: 'Validation Error', message: 'Invalid token disposition' });
    }

    // Validate display mode
    const displayMode = tokenData.displayMode || 'pog';
    if (!VALID_DISPLAY_MODES.includes(displayMode)) {
      return res.status(400).json({ error: 'Validation Error', message: 'Invalid display mode' });
    }

    // Normalize token imageUrl to full path (optional for placeholder tokens)
    const normalizedTokenImageUrl = shapes.imageUrl
      ? normalizeAssetUrl(shapes.imageUrl, 'tokens')
      : null;
    // Art the GM may read: a token's art counts as the campaign using it.
    if (!(await canReferenceAsset(normalizedTokenImageUrl, req.session.userId!, undefined, campaignId))) {
      return res.status(403).json({ error: 'Forbidden', message: 'You do not have access to that image' });
    }
    // And only a token picture, whatever folder the address gives (isTokenPicture).
    if (!(await isTokenPicture(normalizedTokenImageUrl))) {
      return res.status(400).json({ error: 'Validation Error', message: TOKEN_IMAGE_NOT_A_TOKEN_PICTURE_MESSAGE });
    }

    // Control can only be given to a player of this campaign: the GM needs no
    // naming, and a spectator controls nothing. A token bound to a character
    // is controlled by that character's owner, while they are a player,
    // unless the request names someone else. The controller is who the map is
    // drawn for and who may move the token, on the server and in the client
    // alike, so a client that omits it no longer creates a token its own
    // player cannot use. The character has to be this campaign's: the
    // initiative roll reads the bound sheet, and character ids are visible to
    // every member of any shared campaign.
    const characterId = shapes.characterId ?? null;
    // Absent means "the character's owner, while a player"; an explicit null
    // means nobody. The two used to read the same, so a character's token the
    // GM had taken control of came back to its owner whenever it was copied.
    const controllerGiven = shapes.controlledBy !== undefined;
    let controlledBy: string | null = shapes.controlledBy ?? null;
    if (controlledBy && !(await canHoldTokens(campaignId, controlledBy))) {
      return res.status(400).json({
        error: 'Validation Error',
        message: TOKEN_CONTROLLER_NOT_A_PLAYER,
      });
    }
    if (characterId) {
      const character = await prisma.character.findUnique({
        where: { id: characterId },
        select: { userId: true, campaignId: true },
      });
      if (!character || character.campaignId !== campaignId) {
        return res.status(400).json({
          error: 'Validation Error',
          message: 'The character this token stands for is not in this campaign',
        });
      }
      if (!controllerGiven && (await canHoldTokens(campaignId, character.userId))) {
        controlledBy = character.userId;
      }
    }

    // Build the new token with defaults
    const newToken = {
      id: clientId.data === undefined ? randomUUID() : tokenIdFor(userId, mapId, clientId.data),
      characterId,
      name,
      imageUrl: normalizedTokenImageUrl || '',
      position: requested,
      size,
      layer,
      visible: shapes.visible ?? true,
      controlledBy,
      rotation: shapes.rotation ?? 0,
      conditions: shapes.conditions ?? [],
      metadata: shapes.metadata ?? {},
      type: tokenType,
      disposition: disposition,
      // No temporary hit points where its stat block keeps none, as a token template keeps them.
      hp: hitPointsKept(shapes.hp ?? null, campaignSystem, stored(shapes.statBlock ?? null)),
      showHpBar: shapes.showHpBar ?? false,
      notes: shapes.notes ?? '',
      initiative: shapes.initiative ?? null,
      // Darkvision in squares; 0 = none. Decides what the server sends this
      // token's owner, so it is set here and by the GM, never by a player.
      sightRadius: shapes.sightRadius ?? 0,
      displayMode: displayMode,
      statBlock: stored(shapes.statBlock ?? null),
      creatureTemplateId: shapes.creatureTemplateId ?? null,
      obscured: shapes.obscured ?? false,
    };

    // Appended under the map's lock, to the list as it is then: another
    // write landing between this route's read and its write used to be lost.
    // The token limit is counted there too, so two adds at once cannot both
    // take the last place, and the position is asked of the map as it is
    // then (positionOnMap), as a resize or a change of its type landing
    // meanwhile changes what it takes. The whole
    // footprint is kept on the map, as the client keeps it on a move:
    // placing from a library puts a token at the map's centre, so a large
    // creature on a small map would otherwise hang off the far edge.
    const until = Date.now() + MAP_TURN_LIMITS.waitMs;
    const appended = await untilPackageFree(req.session.userId, () => withMapsLockedForGm(req, [mapId], async (tx): Promise<LockedEdit<{ map: MapRow; token: typeof newToken | Token; isThere?: true }>> => {
      const fresh = await tx.map.findUniqueOrThrow({ where: { id: mapId }, select: { tokens: true, gridType: true, width: true, height: true } });
      const added = clientId.data !== undefined && readTokens(fresh.tokens).find(({ id }) => id === newToken.id);
      if (added) return { done: { map: await tx.map.findUniqueOrThrow({ where: { id: mapId } }), token: added, isThere: true } };
      const { position, problem } = positionOnMap(fresh, requested, size);
      if (problem) return positionRefusal('Token position', problem, fresh);
      const tokens = readTokens(fresh.tokens);
      if (tokens.length >= MAP_LIMITS.maxTokens) {
        return { status: 400, error: 'Limit Exceeded', message: tooManyTokensMessage(tokens.length + 1) };
      }
      // The token the first of them made keeps its id where it has gone.
      const id = clientId.data !== undefined && (await hasGoneToAnotherMap(tx, campaignId, mapId, newToken.id)) ? randomUUID() : newToken.id;
      const token = autoPlace
        ? {
            ...newToken,
            id,
            position: placeWithNoDrop(position, size, layer, fresh, tokens),
            name: numberedName(newToken.name, tokens.map((t) => t.name)),
          }
        : { ...newToken, id, position: keepClear ? placeKeptClear(position, size, layer, fresh, tokens) : position };
      const next = [...readJsonArray(fresh.tokens), token];
      if (growsTokensPastLimit(fresh.tokens, next)) return TOKENS_TOO_LARGE;
      return { done: { map: await tx.map.update({ where: { id: mapId }, data: { tokens: toJson(next) } }), token } };
    }, { first: carried !== null ? (tx) => holdToPackage(tx, hold) : undefined, timeout: GUARDED_TRANSACTION_MS, until }));
    if (!('done' in appended)) return sendRefusal(res, appended);
    const { map: updatedMap, token: addedToken, isThere } = appended.done;
    // The table is told of it by the request that added it.
    if (!isThere) tellOfTokensSoon(campaignId, mapId, req.session.userId!, tokenNews(updatedMap, [], [addedToken.id]));

    // A player's spirit-layer token placed on the map the table is on moves
    // them to the spirit plane, which changes what they are sent of the
    // order. Skipped while nothing is in it.
    if (!isThere && orderFollows(campaignId, updatedMap, [addedToken])) resendInitiativeSoon(campaignId);

    return res.status(201).json({
      message: 'Token added successfully',
      token: addedToken,
      map: withReadLists(updatedMap),
    });
  } catch (error) {
    const conflict = statBlockConflict(error);
    if (conflict !== null) return res.status(409).json(conflict);
    const refused = refusalOf(error);
    if (refused) return sendRefusal(res, refused);
    logger.error('Error adding token', { err: error });
    return res.status(500).json({
      error: 'Internal Server Error',
      message: failedTo('add token', MAY_BE_MADE),
    });
  }
});

/** Why someone may not change this token as they ask, or null where they may: the rules the socket's move events apply. */
function tokenEditRefusal(role: string, userId: string, held: Pick<Token, 'controlledBy'>, changes: ReadonlySet<string>, status: CampaignStatus, onTheirPlane: boolean): Refusal | null {
  const forbidden = (message: string): Refusal => ({ status: 403, error: 'Forbidden', message });
  // The GM, or a player (never a spectator) whom the token names as its controller.
  if (!canControlToken(role, held.controlledBy, userId)) return forbidden('You can only update tokens you control');
  // A player touches a spirit-plane token only while they can see that plane.
  if (!onTheirPlane) return forbidden('You cannot interact with spirit layer tokens');
  // A player's move, or turn, waits while the session is paused or ended. The
  // GM sets the scene whenever they like. Conditions stay open to a player.
  if ((changes.has('position') || changes.has('rotation')) && !canMoveTokensNow(role, status)) return forbidden(PAUSED_MOVE_REFUSAL);
  return null;
}

const LAYER_IS_THE_GMS: Refusal = { status: 403, error: 'Forbidden', message: 'Only the GM can change token layer' };
/**
 * What only the GM may change of a token. Players may update position,
 * rotation and conditions of the tokens they control, and nothing else.
 *
 * `metadata` is here because nothing reads it structurally and nothing
 * player-facing writes it: leaving it open gave every campaign member a
 * write-only channel into the map's JSON that served no purpose. The
 * create route, which is the only place the app sends metadata at all, is
 * GM-only already.
 * `size` and `sightRadius` are here because both decide what the server
 * sends this player: a token always sees half its own footprint, so a
 * player who could enlarge their token would enlarge their sight.
 */
const GM_TOKEN_FIELDS = ['hp', 'notes', 'showHpBar', 'type', 'disposition', 'initiative', 'visible', 'name', 'imageUrl', 'layer', 'controlledBy', 'displayMode', 'statBlock', 'creatureTemplateId', 'metadata', 'sightRadius', 'size', 'obscured'];
/** Which of a token's fields a request changes. */
const tokenFieldsIn = (updates: Record<string, unknown>): ReadonlySet<string> => new Set(['position', 'rotation', 'conditions', ...GM_TOKEN_FIELDS].filter((name) => updates[name] !== undefined));
/** The refusal of the first of the GM's a request changes, or null. */
function gmTokenFieldIn(changes: ReadonlySet<string>): Refusal | null {
  if (changes.has('layer')) return LAYER_IS_THE_GMS;
  const field = GM_TOKEN_FIELDS.find((name) => changes.has(name));
  return field === undefined ? null : { status: 403, error: 'Forbidden', message: `Only the GM can update token field: ${field}` };
}

/**
 * The token an edit names, its sender's place in the campaign and what the
 * edit asks of the campaign; or its refusal. The map is read for them here and
 * not kept: its lists can be large, and an edit waits for the map.
 */
function tokenToEdit(
  req: AuthenticatedRequest,
): Promise<Refusal | { token: Token; sender: { role: string }; campaign: { status: CampaignStatus; gameSystem: string | null } }> {
  const { campaignId, id: mapId, tokenId } = req.params;
  const userId = req.session.userId!;
  return inRoom(campaignId, async (workOut) => {
    // With the campaign's status for the pause rule, its current map for the
    // read rule and its game system for the stat block's.
    const map = await prisma.map.findUnique({
      where: { id: mapId, campaignId },
      include: { campaign: { select: { status: true, currentMapId: true, gameSystem: true } } },
    });
    if (!map) return MAP_GONE;
    const sender = await prisma.campaignMembership.findUnique({ where: { userId_campaignId: { userId, campaignId } }, select: { role: true } });
    if (!sender) return NOT_A_MEMBER;
    // A player may change tokens only on the map the campaign is showing, as
    // they may only fetch that one: a prepared map answers as if it were not
    // here, even where it holds a token they control.
    if (!canReadMap(sender.role, mapId, map.campaign.currentMapId)) return MAP_GONE;
    // One a player is not sent and does not control is no token to them, and is
    // answered as an id that names none.
    const token = await tokenNamed(map, sender.role, userId, tokenId, workOut);
    if (!token) return NO_SUCH_TOKEN;
    const { status, gameSystem } = map.campaign;
    return { token, sender, campaign: { status, gameSystem } };
  }, waitLeft(req));
}

/** What an edit of a token writes over the token as it is then, and what is asked again of it once the map is its own. */
interface TokenEdit {
  sentAs: string;
  /** The fields it sends (tokenFieldsIn). */
  sends: ReadonlySet<string>;
  shapes: TokenShapes;
  changes: Partial<Token>;
  hold: PackageHold | null;
  holdsToPackage: boolean;
  drawn: DrawnOn;
  carried: CarriedBySave | null;
}

/**
 * An edit of a token, judged against the token as it is, or its refusal. It
 * waits for the map, and the token's stat block may be large, so the route has
 * only what this answers.
 */
async function tokenEdit(req: AuthenticatedRequest, mayStill: MayStill): Promise<Refusal | TokenEdit | null> {
  const { campaignId } = req.params;
  const userId = req.session.userId!;
  const updates = req.body;
  const sends = tokenFieldsIn(updates);

  const asked = await tokenToEdit(req);
  if (!(await mayStill())) return null;
  if (!('token' in asked)) return asked;
  const { token: existingToken, sender: { role: sentAs }, campaign } = asked;
  const isGM = sentAs === 'GM';
  const refused = tokenEditRefusal(sentAs, userId, existingToken, sends, campaign.status, await canActOnTokenPlane(sentAs, existingToken, campaignId, userId));
  if (refused) return refused;

  // Validate layer if being updated (GM only)
  if (updates.layer !== undefined) {
    if (!isGM) return LAYER_IS_THE_GMS;

    if (updates.layer !== 'token' && updates.layer !== 'spirit') {
      return { status: 400, error: 'Validation Error', message: 'Layer must be "token" or "spirit"' };
    }
  }

  // Validate type/disposition/displayMode updates
  if (updates.type !== undefined && !VALID_TOKEN_TYPES.includes(updates.type)) {
    return { status: 400, error: 'Validation Error', message: 'Invalid token type' };
  }
  if (updates.disposition !== undefined && updates.disposition !== null && !VALID_TOKEN_DISPOSITIONS.includes(updates.disposition)) {
    return { status: 400, error: 'Validation Error', message: 'Invalid token disposition' };
  }
  if (updates.displayMode !== undefined && !VALID_DISPLAY_MODES.includes(updates.displayMode)) {
    return { status: 400, error: 'Validation Error', message: 'Invalid display mode' };
  }

  if (!isGM) {
    const field = gmTokenFieldIn(sends);
    if (field) return field;
  }

  // Every field the request carries, checked against the same schemas the
  // create route and the token templates use, and stored as parsed: a
  // position keeps only its square, a rotation is a number of degrees.
  // Read against the stat block stored, which may name another package from before the rule (statBlockInCampaign).
  const hold = packageHold(campaign.gameSystem);
  const wanted = statBlockWrite(updates, { campaignSystem: campaign.gameSystem, hold, stored: existingToken.statBlock }, validateTokenShapes);
  if ('refused' in wanted) return { status: 400, ...wanted.refused };
  const { data: shapes, stored, drawn, carried } = wanted.write;
  const holdsToPackage = sends.has('statBlock') && (carried !== null || labelledFor(hold, existingToken.statBlock));
  // Temporary hit points by the stat block the token will have.
  const nextStatBlock = sends.has('statBlock') ? stored(shapes.statBlock ?? null) : existingToken.statBlock;
  if (temporaryHitPointsRefused(shapes.hp, nextStatBlock, campaign.gameSystem, existingToken.hp)) {
    return { status: 400, error: 'Validation Error', message: TOKEN_NO_TEMPORARY_HIT_POINTS };
  }

  // Control can only be handed to a player of this campaign: the GM needs
  // no naming, and a spectator controls nothing.
  if (shapes.controlledBy && !(await canHoldTokens(campaignId, shapes.controlledBy))) {
    return { status: 400, error: 'Validation Error', message: TOKEN_CONTROLLER_NOT_A_PLAYER };
  }

  // New art the GM may read; the art already on the token may stay.
  const nextImageUrl = updates.imageUrl === undefined
    ? undefined
    : shapes.imageUrl ? (normalizeAssetUrl(shapes.imageUrl, 'tokens') || existingToken.imageUrl) : '';
  if (nextImageUrl !== undefined && !(await canReferenceAsset(nextImageUrl, userId, existingToken.imageUrl, campaignId))) {
    return { status: 403, error: 'Forbidden', message: 'You do not have access to that image' };
  }
  if (nextImageUrl !== undefined && !(await isTokenPicture(nextImageUrl, existingToken.imageUrl))) {
    return { status: 400, error: 'Validation Error', message: TOKEN_IMAGE_NOT_A_TOKEN_PICTURE_MESSAGE };
  }

  // Build updated token (merge updates with existing). The position and the
  // metadata are worked out under the lock, below.
  const changes: Partial<Token> = {
    ...(shapes.name && { name: shapes.name }),
    ...(nextImageUrl !== undefined && { imageUrl: nextImageUrl }),
    ...(shapes.size && { size: shapes.size }),
    ...(updates.layer && { layer: updates.layer }),
    ...(shapes.visible !== undefined && { visible: shapes.visible }),
    ...(updates.controlledBy !== undefined && { controlledBy: shapes.controlledBy ?? null }),
    ...(shapes.rotation !== undefined && { rotation: shapes.rotation }),
    ...(shapes.conditions && { conditions: shapes.conditions }),
    ...(updates.type !== undefined && { type: updates.type }),
    ...(updates.disposition !== undefined && { disposition: updates.disposition }),
    ...(updates.hp !== undefined && { hp: shapes.hp ?? null }),
    ...(shapes.showHpBar !== undefined && { showHpBar: shapes.showHpBar }),
    ...(updates.notes !== undefined && { notes: shapes.notes ?? '' }),
    ...(updates.initiative !== undefined && { initiative: shapes.initiative ?? null }),
    ...(updates.sightRadius !== undefined && { sightRadius: shapes.sightRadius ?? 0 }),
    ...(updates.displayMode !== undefined && { displayMode: updates.displayMode }),
    // The parsed value, not the raw one: Zod drops keys the schema does not
    // declare, and storing what arrived instead of what was checked is how
    // undeclared fields survived into sheets and then drifted. The create
    // route above has always stored the parsed value.
    ...(updates.statBlock !== undefined && { statBlock: stored(shapes.statBlock ?? null) }),
    ...(updates.creatureTemplateId !== undefined && { creatureTemplateId: shapes.creatureTemplateId ?? null }),
    ...(shapes.obscured !== undefined && { obscured: shapes.obscured }),
  };
  return { sentAs, sends, shapes, changes, hold, holdsToPackage, drawn, carried };
}

/**
 * PUT /api/campaigns/:campaignId/maps/:id/tokens/:tokenId
 * Update an existing token on the map
 * Requires: GM role OR player controlling the token
 *
 * GM can update any token
 * Players can only update tokens where controlledBy matches their userId
 */
router.put('/:id/tokens/:tokenId', campaignMember, oneAfterAnother('member', async (req, res, mayStill) => {
  try {
    const { campaignId, id: mapId, tokenId } = req.params;
    const userId = req.session.userId!;
    const asked = await tokenEdit(req, mayStill);
    if (asked === null) return;
    if (!('changes' in asked)) return sendRefusal(res, asked);
    const { sentAs, sends, shapes, changes, hold, holdsToPackage, drawn, carried } = asked;

    // Merged into the token as it is under the map's lock, so a move that
    // landed since this route read it is kept, and written back to the list
    // as it is then. The move is asked of the map there too (positionOnMap),
    // by its type and size and the token's size as they are then, and the metadata merged
    // into what the token holds then: a resize or a metadata change landing
    // between this route's read and the lock used to be judged by the old
    // token, leaving it off the map's edge or its metadata written over.
    const requested = shapes.position;
    const until = Date.now() + MAP_TURN_LIMITS.waitMs;
    const written = await untilPackageFree(req.session.userId, () => withMapsLockedForRequest(req, [mapId], async (tx): Promise<LockedEdit<EditedToken> | NotTheirToken> => {
      const fresh = await tx.map.findUniqueOrThrow({
        where: { id: mapId }, select: { ...TOKEN_SIGHT_SELECT, gridType: true, campaign: { select: { status: true, ...PLANES_SELECT } } },
      });
      const current = readTokens(fresh.tokens).find((t) => t.id === tokenId);
      // The rules above, asked again of the sender, the token and the session
      // as they are now: the token may have been given to someone else.
      const role = await roleNow(tx, { campaignId, userId, role: sentAs, isSignedIn: null });
      if (role === undefined) return NOT_A_MEMBER;
      if (!canReadMap(role, mapId, fresh.campaign.currentMapId)) return MAP_GONE;
      if (!current) return NO_SUCH_TOKEN;
      if (role !== 'GM') {
        const seesSpirits = planesOn(fresh.tokens, fresh.campaign)(userId);
        const onTheirPlane = current.layer !== 'spirit' || seesSpirits;
        const refusal = tokenEditRefusal(role, userId, current, sends, fresh.campaign.status, onTheirPlane) ?? gmTokenFieldIn(sends);
        if (!tokenOfTheirs(fresh, role, userId, tokenId)) return { notTheirs: refusal ?? NO_SUCH_TOKEN, role };
        if (refusal) return refusal;
      }
      // What a stat block it carries would lose, of the token's as it is now that nothing can change it but this save.
      refuseLosing(hold, carried, drawn, current.statBlock);

      // What the map takes, the whole footprint on it at the size the token
      // will have. A position sent is refused where the map does not take it;
      // a size sent alone moves the token only to the nearest place the map
      // takes it at that size, and leaves one with no place (placeOf) as it is.
      const size = shapes.size ?? current.size;
      const placed = requested ? positionOnMap(fresh, requested, size) : undefined;
      if (placed?.problem) return positionRefusal('Position', placed.problem, fresh);
      const position = placed?.position ?? (shapes.size && placeOf(current.position) ? positionOnMap(fresh, current.position, size).position : undefined);

      // Metadata is merged into what the token already holds, so the size
      // limit has to be checked against the result. Checking only the
      // incoming patch bounded each request and not the column: a sequence
      // of small updates carrying different keys grew the stored object
      // without limit.
      const metadata = shapes.metadata ? { ...current.metadata, ...shapes.metadata } : undefined;
      if (metadata) {
        const merged = TokenMetadataSchema.safeParse(metadata);
        if (!merged.success) {
          return { status: 400, error: 'Validation Error', message: firstIssueMessage(merged.error, 'Invalid token metadata', 'token.metadata') };
        }
      }

      const token: Token = { ...current, ...changes, ...(position && { position }), ...(metadata && { metadata }) };
      const next = replaceToken(fresh.tokens, token);
      if (growsTokensPastLimit(fresh.tokens, next)) return TOKENS_TOO_LARGE;
      await tx.map.update({ where: { id: mapId }, data: { tokens: toJson(next) }, select: { id: true } });
      return { done: { was: asItStood(current), token, role, news: tokenNews(fresh, [current]), lightingEnabled: fresh.lightingEnabled } };
    }, {
      first: holdsToPackage ? (tx) => holdToPackage(tx, hold) : undefined,
      timeout: GUARDED_TRANSACTION_MS,
      sender: req.session.userId,
      isGm: sentAs === 'GM',
      until,
    }));
    if ('notTheirs' in written) {
      // One they are not sent is no token to them, before anything is said of it.
      const known = await inRoom(campaignId, async (workOut) => {
        const map = await prisma.map.findUnique({ where: { id: mapId, campaignId }, select: { ...TOKEN_SIGHT_SELECT, campaignId: true } });
        return map ? tokenNamed(map, written.role, userId, tokenId, workOut) : undefined;
      }, waitLeft(req));
      if (await mayStill()) sendRefusal(res, known ? written.notTheirs : NO_SUCH_TOKEN);
      return;
    }
    if (!('done' in written)) return sendRefusal(res, written);
    const { was, token: updatedToken, role, news, lightingEnabled } = written.done;
    if (gmTokenFieldIn(sends) || (lightingEnabled && updatedToken.controlledBy)) noteSightChange(mapId);
    tellOfTokensSoon(campaignId, mapId, userId, news);

    // A combatant's own change follows the token. A layer, visibility or
    // controller change on a player's token may move them between planes, and
    // on a lit map its place, its size and how far it sees decide what is in
    // their sight, which changes what they are sent of the whole order. It is
    // sent on its own, whatever becomes of the answer.
    const changesPlane = sends.has('layer') || shapes.visible !== undefined || sends.has('controlledBy');
    const changesSight = lightingEnabled && (requested !== undefined || shapes.size !== undefined || sends.has('sightRadius'));
    const changesOrder = changesPlane || changesSight
      ? orderFollows(campaignId, { lightingEnabled }, [was, updatedToken])
      : getCombatState(campaignId).combatants.some((c) => c.tokenId === tokenId);
    if (changesOrder) resendInitiativeSoon(campaignId);

    // Answered as the map fetch answers, never with the stored row: that row
    // carries every token, hidden ones included, with notes, stat blocks and
    // hit points, plus the fog grid and the spirit layer, and a player moving
    // their own token could read all of it here.
    // The token too: a player's is taken from the map they are answered with,
    // null where that leaves it out, so the reply never holds what the map
    // beside it does not.
    // The change is made, so it is answered as one that is, whatever has
    // become of its sender or of the map since: where they may not be sent the
    // map any more, or it could not be read in time, both are null. What a
    // player sees may wait its turn, so it is read for that, as it is by then.
    const map = await inRoom(campaignId, async (workOut) => {
      const now = await roleNow(prisma, { campaignId, userId, role, isSignedIn: null });
      const row = now === undefined ? null : await prisma.map.findUnique({ where: { id: mapId }, include: { campaign: { select: PLANES_SELECT } } });
      if (now === undefined || !row || !canReadMap(now, mapId, row.campaign.currentMapId)) return null;
      const { campaign: table, ...stored } = row;
      const sent = await workOut(unlessGone(filterMapData(stored, now, planesOn(stored.tokens, table)(userId), userId), () => res.destroyed));
      return sent !== LEFT_OFF && (await mayStill.unanswered()) ? { sent, role: now } : null;
    }, waitLeft(req)).catch((err: unknown) => {
      logger.warn('A token was changed, and the map it is on could not be answered with it', { err, mapId });
      return null;
    });
    const sentToken = map && (map.role === 'GM' ? updatedToken : readTokens(map.sent.tokens).find((t) => t.id === tokenId) ?? null);
    res.status(200).json({ message: 'Token updated successfully', token: sentToken, map: map && map.sent });
    return;
  } catch (error) {
    const conflict = statBlockConflict(error);
    if (conflict !== null) return res.status(409).json(conflict);
    // The map is read before the change and never after it here, so nothing was changed.
    if (isForWantOfPlace(error)) return sendRefusal(res, NO_TURN);
    const refused = refusalOf(error);
    if (refused) return sendRefusal(res, refused);
    logger.error('Error updating token', { err: error });
    return res.status(500).json({
      error: 'Internal Server Error',
      message: failedTo('update token'),
    });
  }
}));

/**
 * How long ago another map can have been changed to be looked at for a token
 * that has gone there: longer than a page sends an add again for (SAME_WISH_MS
 * in its services/tokenAdds.ts), so that no add reads every map of its campaign.
 */
const GONE_AT_MOST_MS = 10 * 60_000;

/** Whether this token has gone to another of the campaign's maps lately. */
async function hasGoneToAnotherMap(tx: Prisma.TransactionClient, campaignId: string, mapId: string, tokenId: string): Promise<boolean> {
  const lately = { gte: new Date(Date.now() - GONE_AT_MOST_MS) };
  const there = await tx.map.findFirst({
    where: { campaignId, id: { not: mapId }, updatedAt: lately, tokens: { array_contains: [{ id: tokenId }] } }, select: { id: true },
  });
  return there !== null;
}

/** Those of a map's tokens, by their ids. */
async function tokensOf(where: Prisma.MapWhereUniqueInput, ids: ReadonlySet<string>): Promise<Token[]> {
  const map = await prisma.map.findUnique({ where, select: { tokens: true } });
  return readTokens(map?.tokens).filter((token) => ids.has(token.id));
}

const MOVE_SOURCE_NOT_FOUND = 'Map not found in this campaign';
const MOVE_TARGET_NOT_FOUND = 'Target map not found in this campaign';

/**
 * POST /api/campaigns/:campaignId/maps/:id/tokens/move
 * Move tokens to another map of the campaign, in one step
 * Requires: GM role
 *
 * Each token travels as it is stored, under its own id, to the position the
 * target map takes (tokenOnMap): inside its edges, and on the nearest whole
 * square where it is a map of squares. One with no place keeps its position
 * as it is stored. One whose id a token there has, as an add sent again long
 * after its token went there can make, gets another, and both are kept. A
 * copy and a delete per token used to race (tokens lost or doubled), gave the
 * token a new id (a combatant dropped out of the order) and rebuilt it through
 * the create route's defaults.
 */
router.post('/:id/tokens/move', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { campaignId, id: sourceId } = req.params;
    const parsed = MoveTokensSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Validation Error', message: firstIssueMessage(parsed.error, 'Invalid request') });
    }
    const { tokenIds, targetMapId } = parsed.data;
    if (targetMapId === sourceId) {
      return res.status(400).json({ error: 'Validation Error', message: 'The target must be another map' });
    }
    const wanted = new Set(tokenIds);
    // Whose maps they are, before either is waited for: a map of another
    // campaign's is not this one's to hold up. Asked again under the lock.
    const theirs = await prisma.map.findMany({ where: { id: { in: [sourceId, targetMapId] }, campaignId }, select: { id: true } });
    const foreign = [{ id: sourceId, message: MOVE_SOURCE_NOT_FOUND }, { id: targetMapId, message: MOVE_TARGET_NOT_FOUND }]
      .find(({ id }) => !theirs.some((map) => map.id === id));
    if (foreign) return res.status(404).json({ error: 'Not Found', message: foreign.message });
    // The rows of the packages the moved tokens' stat blocks name, taken before the maps, so a token is moved as the last change of its package left it.
    const named = packagesNamed((await tokensOf({ id: sourceId, campaignId }, wanted)).map((token) => token.statBlock));

    const until = Date.now() + MAP_TURN_LIMITS.waitMs;
    const outcome = await untilPackageFree(req.session.userId, () => withMapsLockedForGm(req, [sourceId, targetMapId], async (tx) => {
      const source = await tx.map.findUnique({ where: { id: sourceId } });
      if (!source || source.campaignId !== campaignId) {
        return { refused: MOVE_SOURCE_NOT_FOUND };
      }
      const target = await tx.map.findUnique({ where: { id: targetMapId } });
      if (!target || target.campaignId !== campaignId) {
        return { refused: MOVE_TARGET_NOT_FOUND };
      }
      const sourceTokens = readTokens(source.tokens);
      const missing = tokenIds.filter((id) => !sourceTokens.some((t) => t.id === id));
      if (missing.length > 0) {
        return { refused: `Token not found on this map: ${missing.join(', ')}` };
      }
      const left = sourceTokens.filter((t) => wanted.has(t.id));
      const taken = new Set(readTokens(target.tokens).map(({ id }) => id));
      const moved = left.map((t) => ({ ...tokenOnMap(t, target), id: taken.has(t.id) ? randomUUID() : t.id }));
      const targetTokens = [...readJsonArray(target.tokens), ...moved];
      const standing = readTokens(targetTokens).length;
      if (standing > MAP_LIMITS.maxTokens) {
        return { full: standing };
      }
      if (growsTokensPastLimit(target.tokens, targetTokens)) return TOKENS_TOO_LARGE;
      await tx.map.update({
        where: { id: sourceId },
        data: { tokens: toJson(withoutTokens(source.tokens, wanted)) },
      });
      await tx.map.update({
        where: { id: targetMapId },
        data: { tokens: toJson(targetTokens) },
      });
      return {
        // By the ids they had, which are those in the order still.
        changesOrder: orderFollows(campaignId, { lightingEnabled: source.lightingEnabled || target.lightingEnabled }, left),
        idThere: new Map(left.map((t, i) => [t.id, moved[i].id])),
        news: [
          { mapId: sourceId, map: tokenNews(source, left), tokens: tokenIds },
          { mapId: targetMapId, map: tokenNews(target, [], moved.map(({ id }) => id)), tokens: moved.map(({ id }) => id) },
        ],
      };
    }, { first: named.length > 0 ? (tx) => lockPackageRows(tx, named) : undefined, timeout: GUARDED_TRANSACTION_MS, until }));
    if ('status' in outcome) return sendRefusal(res, outcome);
    if ('refused' in outcome) {
      return res.status(404).json({ error: 'Not Found', message: outcome.refused });
    }
    if (outcome.full !== undefined) {
      return res.status(400).json({ error: 'Limit Exceeded', message: tooManyTokensMessage(outcome.full) });
    }
    const { news, changesOrder, idThere } = outcome;
    for (const { mapId } of news) noteSightChange(mapId);

    // A combatant follows its token: the order names the map each entry's
    // token is on, and the tracker looks for it there.
    const state = getCombatState(campaignId);
    const hasMoved = (c: CombatantEntry) => c.mapId !== targetMapId && wanted.has(c.tokenId);
    if (state.combatants.some(hasMoved)) {
      const { currentTokenId } = state;
      setCombatState(campaignId, {
        ...state,
        currentTokenId: state.combatants.some((c) => c.tokenId === currentTokenId && hasMoved(c)) ? idThere.get(currentTokenId ?? '') ?? currentTokenId : currentTokenId,
        combatants: state.combatants.map((c) => (hasMoved(c) ? { ...c, tokenId: idThere.get(c.tokenId) ?? c.tokenId, mapId: targetMapId } : c)),
      });
    }

    // Whichever of the two maps the table is on is sent again, as each
    // member may see it; the other is the GM's alone until they switch, and
    // their pages are told which tokens left it or came to it.
    try {
      const io = getSocketInstance();
      for (const { mapId, map, tokens } of news) {
        await tellNews(io, campaignId, mapId, { map, tokens });
      }
      // A player's token too, not only a combatant's: moving their
      // spirit-layer token onto or off the map the table is on moves them
      // between planes, which changes what they are sent of the whole order.
      // On a lit map it takes their sight with it, from one or to the other.
      if (getCombatState(campaignId).combatants.length > 0 && changesOrder) resendInitiativeSoon(campaignId);
    } catch (error) {
      logger.warn('Table not told of a token move', { err: error });
    }

    const moved = await readForAnswer(targetMapId, () => tokensOf(asItsGmNow(req, targetMapId), new Set(idThere.values())));
    return res.status(200).json({ message: `${wanted.size} token(s) moved`, moved: moved ?? [] });
  } catch (error) {
    const conflict = statBlockConflict(error);
    if (conflict !== null) return res.status(409).json(conflict);
    const refused = refusalOf(error);
    if (refused) return sendRefusal(res, refused);
    logger.error('Error moving tokens', { err: error });
    return res.status(500).json({ error: 'Internal Server Error', message: failedTo('move tokens') });
  }
});

/**
 * DELETE /api/campaigns/:campaignId/maps/:id/tokens/:tokenId
 * Remove a token from the map
 * Requires: GM role
 */
router.delete('/:id/tokens/:tokenId', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { campaignId, id: mapId, tokenId } = req.params;

    if (!(await isTheirMap(campaignId, mapId, res, 'GM'))) return;
    if ((await tokensOf({ id: mapId, campaignId }, new Set([tokenId]))).length === 0) return sendRefusal(res, NO_SUCH_TOKEN);

    // Removed from the list as it is under the map's lock; several deletes
    // at once used to leave only whichever wrote last.
    const outcome = await withMapsLockedForGm(req, [mapId], async (tx): Promise<LockedEdit<{ news: TokenNews; changesOrder: boolean }>> => {
      const fresh = await tx.map.findUniqueOrThrow({ where: { id: mapId }, select: { tokens: true, fogEnabled: true, fogData: true, width: true, height: true, lightingEnabled: true } });
      const removed = readTokens(fresh.tokens).filter((t) => t.id === tokenId);
      await tx.map.update({ where: { id: mapId }, data: { tokens: toJson(withoutTokens(fresh.tokens, new Set([tokenId]))) }, select: { id: true } });
      return { done: { news: tokenNews(fresh, removed), changesOrder: orderFollows(campaignId, fresh, removed) } };
    });
    if (!('done' in outcome)) return sendRefusal(res, outcome);
    noteSightChange(mapId);
    tellOfTokensSoon(campaignId, mapId, req.session.userId!, outcome.done.news);

    // The entry goes with the token, and the order is sent again without it.
    // The deletion of any other token of a player's can move them between
    // planes (one on the spirit layer), so the order is sent again then too.
    if (removeCombatants(campaignId, (c) => c.tokenId === tokenId)) resendInitiativeSoon(campaignId, { evenWhenEmpty: true });
    else if (outcome.done.changesOrder) resendInitiativeSoon(campaignId);

    return res.status(200).json({
      message: 'Token removed successfully',
    });
  } catch (error) {
    const refused = refusalOf(error);
    if (refused) return sendRefusal(res, refused);
    logger.error('Error removing token', { err: error });
    return res.status(500).json({
      error: 'Internal Server Error',
      message: failedTo('remove token'),
    });
  }
});

// ============================================================
// WALL SEGMENT ENDPOINTS// All write endpoints require GM role.
// ============================================================

/**
 * Helper: verify map belongs to campaign and return it, or send error response.
 * Returns null if a response was already sent. Another campaign's map, and a
 * prepared map to anyone but the GM, are answered exactly as an id that names
 * nothing, so the answer cannot confirm that a map exists.
 */
async function findMapInCampaign(campaignId: string, mapId: string, res: Response, role: string) {
  // In one read, so that none of it waits for another.
  const found = await prisma.map.findUnique({ where: { id: mapId, campaignId }, include: { campaign: { select: { currentMapId: true } } } });
  // A prepared map is the GM's alone; to anyone else it is not here.
  if (!found || !canReadMap(role, mapId, found.campaign.currentMapId)) {
    sendRefusal(res, MAP_GONE);
    return null;
  }
  const { campaign: _campaign, ...map } = found;
  return map;
}

/**
 * What names a map to the GM who changed it, for the answer to that change.
 * The map is read for it as it is once there is nothing left to wait for, and
 * nothing is read by this where they are not the GM any more, or the map has
 * gone. The change is made all the same, so it is answered as one that is.
 */
const asItsGmNow = (req: AuthenticatedRequest, id: string): Prisma.MapWhereUniqueInput => ({
  id, campaignId: req.params.campaignId, campaign: { memberships: { some: { userId: req.session.userId ?? '', role: 'GM' } } },
});

/** The same question for a route that reads the map again under its lock: it waits for that, and has nothing of the map meanwhile. */
async function isTheirMap(campaignId: string, mapId: string, res: Response, role: string): Promise<boolean> {
  const map = await prisma.map.findUnique({ where: { id: mapId, campaignId }, select: { campaign: { select: { currentMapId: true } } } });
  if (map && canReadMap(role, mapId, map.campaign.currentMapId)) return true;
  sendRefusal(res, MAP_GONE);
  return false;
}

/**
 * The wall, light and fog routes below each read the map's whole list (or fog
 * grid), change it and write it back. They do so under the map's lock, the one
 * the socket edits and the token writes take, and read the list again after
 * taking it, so requests that overlap apply one after another instead of the
 * later one writing the earlier one's change away. A refusal found under the
 * lock comes back as its answer.
 */
type LockedEdit<T> = Refusal | { done: T };
/** A token somebody may not change, found under the lock: why, where they are sent it at all, which is worked out once the lock is given back, for the role they have. */
interface NotTheirToken { notTheirs: Refusal; role: string }
/** A token changed: as it stood and as it is, by whom, and what is told of it. Of the map no more than is needed: the answer waits. */
interface EditedToken { was: TokenAsItStood; token: Token; role: string; news: TokenNews; lightingEnabled: boolean }

/**
 * withMapsLocked, for a request, as one of its sender's changes. They are
 * asked again whether they are signed in once the change has the map and once
 * it is made, where that took a while, and are refused as its guards refuse
 * them otherwise, with nothing changed. It waits as long as a change of a map
 * does, and never longer than the request may wait in all (waitLeft).
 */
async function withMapsLockedForRequest<T>(
  req: AuthenticatedRequest,
  mapIds: string[],
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
  { until = Date.now() + MAP_TURN_LIMITS.waitMs, ...change }: Omit<MapChange<T>, 'saved'> = {},
): Promise<T | Refusal> {
  try {
    return await withMapsLocked<T>(mapIds, fn, { sender: req.session.userId, mayStill: (tx) => holdToSignIn(req, tx), ...change, until: Math.min(until, Date.now() + waitLeft(req)) });
  } catch (error) {
    const refusal = error instanceof NotTheGmNow ? gmRefusalFor(error.role) : signInRefusalOf(error);
    if (refusal) return refusal;
    throw error;
  }
}

/**
 * The same, for a change only the GM may make. The role is asked again
 * with the sign-in, as withMapLockedFor asks it of the socket's events: one who
 * handed it over while the request waited is answered as campaignGM answers
 * them, and changes nothing.
 */
const withMapsLockedForGm = <T>(
  req: AuthenticatedRequest,
  mapIds: string[],
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
  change: Omit<MapChange<T>, 'saved' | 'mayStill'> = {},
): Promise<T | Refusal> => withMapsLockedForRequest(req, mapIds, fn, { isGm: true, ...change, mayStill: (tx) => holdToGm(tx, senderOf(req)) });

/** Said of a token that is not on the map, and of one the sender may not know is there. */
const NO_SUCH_TOKEN = { status: 404, error: 'Not Found', message: 'Token not found on this map' } as const;
const MAP_GONE = { status: 404, error: 'Not Found', message: 'Map not found' } as const;
/** Said where the tokens of a map would hold more than they may together (utils/tokensHeld.ts). */
const TOKENS_TOO_LARGE = { status: 400, error: 'Limit Exceeded', message: TOKENS_TOO_LARGE_MESSAGE } as const;
/** What a read of a map answers where it could not be made (answerAsRead). */
const MAP_NOT_READ = {
  status: 503,
  error: 'Service Unavailable',
  message: 'The map could not be read just then. Try again in a moment.',
} as const;
/** What a change to a map's numbered squares answers when the caller read them on the map as it was. */
const MAP_CHANGED = {
  status: 409,
  error: 'Conflict',
  code: 'MAP_CHANGED',
  message: 'This map was changed after you read it, so its squares may be other places now. Read the map and its fog again, then send the change for the map as it is.',
} as const;
const GEOMETRY = { width: true, height: true, gridSize: true } as const;

/** What a position the map does not take answers (positionOnMap); `what` is how the route names it off the map. */
function positionRefusal(what: string, { reason, side }: PositionProblem, map: PositionedMap) {
  const message = reason === 'outside'
    ? `${what} must be within map bounds (0-${map.width - 1}, 0-${map.height - 1})`
    : fieldSentence(`token.position.${side}`, reason === 'whole' ? POSITION_NOT_WHOLE : POSITION_NOT_A_NUMBER);
  return { status: 400, error: 'Validation Error', message };
}

/**
 * GET /api/campaigns/:campaignId/maps/:id/walls
 * Return the map's wall segments array (all roles).
 */
router.get('/:id/walls', campaignMember, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { campaignId, id } = req.params;
    const map = await findMapInCampaign(campaignId, id, res, req.campaignMembership!.role);
    if (!map) return;
    // A locked door goes to anyone but the GM as a closed one.
    return res.status(200).json({ segments: wallsSentTo(req.campaignMembership!.role, map.wallSegments) });
  } catch (error) {
    logger.error('Error fetching wall segments', { err: error });
    return res.status(500).json({ error: 'Internal Server Error', message: failedTo('fetch wall segments') });
  }
});

/**
 * GET /api/campaigns/:campaignId/maps/:id/drawings
 * The map's drawings as the caller may be sent them, in drawing order: the
 * GM every one, anyone else those for everyone (all roles). A map the caller
 * may not read is answered as one that is not there.
 */
router.get('/:id/drawings', campaignMember, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { campaignId, id } = req.params;
    const role = req.campaignMembership!.role;
    if (!(await isTheirMap(campaignId, id, res, role))) return;
    return res.status(200).json({ drawings: await drawingsFor(id, role) });
  } catch (error) {
    logger.error('Error fetching drawings', { err: error });
    return res.status(500).json({ error: 'Internal Server Error', message: failedTo('fetch drawings') });
  }
});

/**
 * PUT /api/campaigns/:campaignId/maps/:id/walls
 * Replace the entire wall segments array (GM only).
 * Body: { segments: WallSegment[] }
 */
router.put('/:id/walls', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { campaignId, id } = req.params;
    if (!(await isTheirMap(campaignId, id, res, req.campaignMembership!.role))) return;

    const parsed = WallSegmentsArraySchema.safeParse(req.body.segments);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Validation Error', message: firstIssueMessage(parsed.error, 'Invalid segments', 'segments') });
    }
    const next = parsed.data;
    const outcome = await withMapsLockedForGm(req, [id], async (tx): Promise<LockedEdit<{ before: string; reachesPlayers: boolean }>> => {
      const fresh = await tx.map.findUnique({ where: { id }, select: { ...GEOMETRY, wallSegments: true } });
      if (!fresh) return MAP_GONE;
      if (wallOutsideMap(next, fresh, fresh.wallSegments)) {
        return { status: 400, error: 'Validation Error', message: WALL_OUTSIDE_MAP_MESSAGE };
      }
      await tx.map.update({ where: { id }, data: { wallSegments: toJson(next) }, select: { id: true } });
      const before = playersWallsMark(fresh.wallSegments);
      return { done: { before, reachesPlayers: before !== playersWallsMark(next) } };
    }, {
      // The same events the socket wall edits send, to those who may read the
      // map; a player whose walls are as they were is told nothing.
      telling: (edit) => 'done' in edit ? toPages((io) => tellingWallsReplaced(io, campaignId, id, { before: edit.done.before })) : null,
    });
    if (!('done' in outcome)) return sendRefusal(res, outcome);

    if (outcome.done.reachesPlayers) resendSightAfterChange(getSocketInstance(), campaignId, id);
    return res.status(200).json({ segments: next });
  } catch (error) {
    const refused = refusalOf(error);
    if (refused) return sendRefusal(res, refused);
    logger.error('Error replacing wall segments', { err: error });
    return res.status(500).json({ error: 'Internal Server Error', message: failedTo('update wall segments') });
  }
});

/**
 * POST /api/campaigns/:campaignId/maps/:id/walls
 * Add a single wall segment (GM only).
 * Body: WallSegment (id generated server-side if missing)
 */
router.post('/:id/walls', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { campaignId, id } = req.params;
    if (!(await isTheirMap(campaignId, id, res, req.campaignMembership!.role))) return;

    const parsed = WallSegmentSchema.safeParse({ ...req.body, id: req.body.id || randomUUID() });
    if (!parsed.success) {
      return res.status(400).json({ error: 'Validation Error', message: firstIssueMessage(parsed.error, 'Invalid segment') });
    }

    const segment = parsed.data;
    const outcome = await withMapsLockedForGm(req, [id], async (tx): Promise<LockedEdit<{ before: string; total: number }>> => {
      const fresh = await tx.map.findUnique({ where: { id }, select: { ...GEOMETRY, wallSegments: true } });
      if (!fresh) return MAP_GONE;
      // Against the map's size as it is now, as the socket add judges it: a
      // grid change landing since this route read the map moves the bound.
      if (wallOutsideMap([segment], fresh)) {
        return { status: 400, error: 'Validation Error', message: WALL_OUTSIDE_MAP_MESSAGE };
      }
      const existing = readWalls(fresh.wallSegments);
      if (existing.length >= MAX_WALL_SEGMENTS) {
        return { status: 400, error: 'Limit Exceeded', message: TOO_MANY_WALLS_MESSAGE };
      }
      if (existing.some((w) => w.id === segment.id)) {
        return { status: 400, error: 'Validation Error', message: DUPLICATE_WALL_ID_MESSAGE };
      }
      await tx.map.update({ where: { id }, data: { wallSegments: toJson([...readJsonArray(fresh.wallSegments), segment]) }, select: { id: true } });
      return { done: { before: playersWallsMark(fresh.wallSegments), total: existing.length + 1 } };
    }, {
      telling: (edit) => 'done' in edit ? toPages((io) => tellingChange(io, campaignId, id, 'wall:added', (role) => ({
        event: 'wall:added', data: { mapId: id, segment: wallSentTo(role, segment) },
      }), { walls: { before: edit.done.before } })) : null,
    });
    if (!('done' in outcome)) return sendRefusal(res, outcome);

    resendSightAfterChange(getSocketInstance(), campaignId, id);
    return res.status(201).json({ segment, total: outcome.done.total });
  } catch (error) {
    const refused = refusalOf(error);
    if (refused) return sendRefusal(res, refused);
    logger.error('Error adding wall segment', { err: error });
    return res.status(500).json({ error: 'Internal Server Error', message: failedTo('add wall segment', MAY_BE_MADE) });
  }
});

/** The walls of a batch, each with an id of its own, or why they are refused. */
function wallsSent(sent: unknown): { ok: true; segments: WallSegment[] } | { ok: false; message: string } {
  if (!Array.isArray(sent)) return { ok: false, message: 'segments must be a list of wall segments' };
  const list: unknown[] = sent;
  if (list.length > MAX_WALL_SEGMENTS) return { ok: false, message: TOO_MANY_WALLS_MESSAGE };
  const segments: WallSegment[] = [];
  for (const [index, item] of list.entries()) {
    const withId: unknown = item !== null && typeof item === 'object' && !Array.isArray(item)
      ? { ...item, id: ('id' in item && item.id) || randomUUID() }
      : item;
    const parsed = WallSegmentSchema.safeParse(withId);
    if (!parsed.success) return { ok: false, message: `Wall ${index}: ${firstIssueMessage(parsed.error, 'Invalid segment')}` };
    segments.push(parsed.data);
  }
  return { ok: true, segments };
}

/**
 * POST /api/campaigns/:campaignId/maps/:id/walls/batch
 * Add many wall segments at once (GM only), as Mapmaker's Save adds the walls
 * of the rooms painted. Body: { segments: WallSegment[] }, each id generated
 * server-side if missing, at most MAX_WALL_SEGMENTS of them.
 *
 * Under one lock, each wall is judged in order as POST judges one, against
 * the map as it is then with the walls added before it: one too far outside
 * the map, past the map's cap, or with an id the map holds is skipped, and
 * the rest are added. The answer is 200 with both lists even when nothing
 * was added, since each refusal is about the map as it stands (which another
 * device may have changed), not about the request. A body that is not a list
 * of walls, or holds more than a map can, is refused whole.
 */
router.post('/:id/walls/batch', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { campaignId, id } = req.params;
    if (!(await isTheirMap(campaignId, id, res, req.campaignMembership!.role))) return;

    const sent = wallsSent(req.body.segments);
    if (!sent.ok) return res.status(400).json({ error: 'Validation Error', message: sent.message });
    const { segments } = sent;

    const outcome = await withMapsLockedForGm(req, [id], async (tx): Promise<LockedEdit<WallsAdded & { before: string }>> => {
      const fresh = await tx.map.findUnique({ where: { id }, select: { ...GEOMETRY, wallSegments: true } });
      if (!fresh) return MAP_GONE;
      const before = readWalls(fresh.wallSegments);
      const after = [...before];
      const ids = new Set(before.map((w) => w.id));
      const added: WallSegment[] = [];
      const skipped: SkippedWall[] = [];
      segments.forEach((segment, index) => {
        // The order POST checks in, so a wall gets the answer it would alone.
        if (wallOutsideMap([segment], fresh)) skipped.push({ index, reason: WALL_OUTSIDE_MAP_MESSAGE });
        else if (after.length >= MAX_WALL_SEGMENTS) skipped.push({ index, reason: TOO_MANY_WALLS_MESSAGE });
        else if (ids.has(segment.id)) skipped.push({ index, reason: DUPLICATE_WALL_ID_MESSAGE });
        else {
          after.push(segment);
          ids.add(segment.id);
          added.push(segment);
        }
      });
      if (added.length > 0) await tx.map.update({ where: { id }, data: { wallSegments: toJson([...readJsonArray(fresh.wallSegments), ...added]) }, select: { id: true } });
      return { done: { before: playersWallsMark(before), added, skipped, total: after.length } };
    }, {
      // One event for the whole batch, the one a replaced list sends.
      telling: (edit) => 'done' in edit && edit.done.added.length > 0
        ? toPages((io) => tellingWallsReplaced(io, campaignId, id, { before: edit.done.before })) : null,
    });
    if (!('done' in outcome)) return sendRefusal(res, outcome);

    const { added, skipped, total } = outcome.done;
    if (added.length > 0) resendSightAfterChange(getSocketInstance(), campaignId, id);
    const answer: WallsAdded = { added, skipped, total };
    return res.status(200).json(answer);
  } catch (error) {
    const refused = refusalOf(error);
    if (refused) return sendRefusal(res, refused);
    logger.error('Error adding wall segments', { err: error });
    return res.status(500).json({ error: 'Internal Server Error', message: failedTo('add wall segments', MAY_BE_MADE) });
  }
});

/**
 * DELETE /api/campaigns/:campaignId/maps/:id/walls/:sid
 * Remove a wall segment by id (GM only).
 */
router.delete('/:id/walls/:sid', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { campaignId, id, sid } = req.params;
    if (!(await isTheirMap(campaignId, id, res, req.campaignMembership!.role))) return;

    const outcome = await withMapsLockedForGm(req, [id], async (tx): Promise<LockedEdit<string>> => {
      const fresh = await tx.map.findUnique({ where: { id }, select: { wallSegments: true } });
      if (!fresh) return MAP_GONE;
      const existing = readWalls(fresh.wallSegments);
      if (!existing.some((s) => s.id === sid)) {
        return { status: 404, error: 'Not Found', message: 'Wall segment not found' };
      }
      await tx.map.update({ where: { id }, data: { wallSegments: toJson(withoutStored(fresh.wallSegments, sid)) }, select: { id: true } });
      return { done: playersWallsMark(fresh.wallSegments) };
    }, {
      telling: (edit) => 'done' in edit ? toPages((io) => tellingChange(io, campaignId, id, 'wall:removed', () => ({
        event: 'wall:removed', data: { mapId: id, segmentId: sid },
      }), { walls: { before: edit.done } })) : null,
    });
    if (!('done' in outcome)) return sendRefusal(res, outcome);

    resendSightAfterChange(getSocketInstance(), campaignId, id);
    return res.status(200).json({ message: 'Wall segment deleted' });
  } catch (error) {
    const refused = refusalOf(error);
    if (refused) return sendRefusal(res, refused);
    logger.error('Error deleting wall segment', { err: error });
    return res.status(500).json({ error: 'Internal Server Error', message: failedTo('delete wall segment') });
  }
});

/**
 * PATCH /api/campaigns/:campaignId/maps/:id/walls/:sid
 * Update a single wall segment's type (GM only) — e.g., toggle door open/closed.
 * Body: { type: WallType }
 */
router.patch('/:id/walls/:sid', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { campaignId, id, sid } = req.params;
    if (!(await isTheirMap(campaignId, id, res, req.campaignMembership!.role))) return;

    // The types every other wall path accepts, locked doors included.
    const validTypes = WallSegmentSchema.shape.type.options;
    const type = WallSegmentSchema.shape.type.safeParse(req.body.type);
    if (!type.success) {
      return res.status(400).json({ error: 'Validation Error', message: `type must be one of: ${validTypes.join(', ')}` });
    }

    const outcome = await withMapsLockedForGm(req, [id], async (tx): Promise<LockedEdit<{ list: string; before: WallSegment; after: WallSegment }>> => {
      const fresh = await tx.map.findUnique({ where: { id }, select: { wallSegments: true } });
      if (!fresh) return MAP_GONE;
      const existing = readWalls(fresh.wallSegments);
      const before = existing.find((s) => s.id === sid);
      if (!before) {
        return { status: 404, error: 'Not Found', message: 'Wall segment not found' };
      }
      const after = { ...before, type: type.data };
      await tx.map.update({ where: { id }, data: { wallSegments: toJson(replaceStored(fresh.wallSegments, after)) }, select: { id: true } });
      return { done: { list: playersWallsMark(fresh.wallSegments), before, after } };
    }, {
      // A player whose copy is unchanged, as a closed door locked or unlocked
      // is, is told nothing, and is not sent the map again.
      telling: (edit) => {
        if (!('done' in edit)) return null;
        const { list, before, after } = edit.done;
        return toPages((io) => tellingChange(io, campaignId, id, 'wall:updated', (role) => wallChangeSentTo(role, id, before, after), { walls: { before: list } }));
      },
    });
    if (!('done' in outcome)) return sendRefusal(res, outcome);

    const { before, after } = outcome.done;
    if (wallChangeReachesPlayers(before, after)) resendSightAfterChange(getSocketInstance(), campaignId, id);
    return res.status(200).json({ segment: after });
  } catch (error) {
    const refused = refusalOf(error);
    if (refused) return sendRefusal(res, refused);
    logger.error('Error updating wall segment', { err: error });
    return res.status(500).json({ error: 'Internal Server Error', message: failedTo('update wall segment') });
  }
});

// ============================================================
// LIGHT SOURCE ENDPOINTS
// ============================================================

/**
 * GET /api/campaigns/:campaignId/maps/:id/lights
 * Return the map's light sources array (all campaign members).
 */
router.get('/:id/lights', campaignMember, oneAfterAnother('member', async (req, res, mayStill) => {
  try {
    const { campaignId, id } = req.params;
    const userId = req.session.userId!;
    let readAt = 0;
    let answered: readonly LightSource[] | null = null;
    const isAnswered = await answerAsRead({ userId, campaignId, mapId: id, isGone: () => res.destroyed, mayStill, waitLeft: () => waitLeft(req) }, async () => {
      readAt = sightChangesOf(id);
      const role = await roleNow(prisma, { ...senderOf(req), isSignedIn: null });
      if (role === undefined) {
        res.status(NOT_A_MEMBER.status).json({ error: NOT_A_MEMBER.error, message: NOT_A_MEMBER.message });
        return null;
      }
      const map = await findMapInCampaign(campaignId, id, res, role);
      if (!map) return null;
      // The spirit plane decides which tokens anyone but the GM looks through.
      return { map, role, spiritVisible: role === 'GM' || await getSpiritVisibility(campaignId, userId) };
    }, ({ map, role, spiritVisible }) => lightsSentTo(map, role, spiritVisible, userId), (lights) => {
      res.status(200).json({ lights });
      answered = lights;
    });
    if (!isAnswered) sendRefusal(res, MAP_NOT_READ);
    tellLightsAnswered(campaignId, id, userId, answered, readAt);
    return;
  } catch (error) {
    logger.error('Error fetching light sources:', error);
    return res.status(500).json({ error: 'Internal Server Error', message: failedTo('fetch light sources') });
  }
}));

/**
 * PUT /api/campaigns/:campaignId/maps/:id/lights
 * Replace the entire light sources array (GM only).
 * Body: { lights: LightSource[] }
 */
router.put('/:id/lights', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { campaignId, id } = req.params;
    if (!(await isTheirMap(campaignId, id, res, req.campaignMembership!.role))) return;

    const parsed = LightSourcesArraySchema.safeParse(req.body.lights);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Validation Error', message: firstIssueMessage(parsed.error, 'Invalid lights array', 'lights') });
    }
    const next = parsed.data;
    const outcome = await withMapsLockedForGm(req, [id], async (tx): Promise<LockedEdit<unknown>> => {
      const fresh = await tx.map.findUnique({ where: { id }, select: { ...GEOMETRY, lights: true } });
      if (!fresh) return MAP_GONE;
      if (lightOutsideMap(next, fresh, fresh.lights)) {
        return { status: 400, error: 'Validation Error', message: LIGHT_OUTSIDE_MAP_MESSAGE };
      }
      await tx.map.update({ where: { id }, data: { lights: toJson(next) }, select: { id: true } });
      return { done: fresh.lights };
    }, {
      telling: (edit) => 'done' in edit ? toPages((io) => tellingLights(io, campaignId, id, edit.done, { event: 'lights:replaced', data: { mapId: id, lights: next } })) : null,
    });
    if (!('done' in outcome)) return sendRefusal(res, outcome);

    return res.status(200).json({ lights: next });
  } catch (error) {
    const refused = refusalOf(error);
    if (refused) return sendRefusal(res, refused);
    logger.error('Error replacing light sources:', error);
    return res.status(500).json({ error: 'Internal Server Error', message: failedTo('update light sources') });
  }
});

/**
 * POST /api/campaigns/:campaignId/maps/:id/lights
 * Add a single light source (GM only).
 * Body: LightSource (id generated server-side if missing)
 */
router.post('/:id/lights', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { campaignId, id } = req.params;
    if (!(await isTheirMap(campaignId, id, res, req.campaignMembership!.role))) return;

    const parsed = LightSourceSchema.safeParse({ ...req.body, id: req.body.id || randomUUID() });
    if (!parsed.success) {
      return res.status(400).json({ error: 'Validation Error', message: firstIssueMessage(parsed.error, 'Invalid light source') });
    }

    const added = parsed.data;
    const outcome = await withMapsLockedForGm(req, [id], async (tx): Promise<LockedEdit<{ before: unknown; total: number }>> => {
      const fresh = await tx.map.findUnique({ where: { id }, select: { ...GEOMETRY, lights: true } });
      if (!fresh) return MAP_GONE;
      // Against the map's size as it is now, as the socket add judges it.
      if (lightOutsideMap([added], fresh)) {
        return { status: 400, error: 'Validation Error', message: LIGHT_OUTSIDE_MAP_MESSAGE };
      }
      const existing = readLights(fresh.lights);
      if (existing.length >= MAX_LIGHT_SOURCES) {
        return { status: 400, error: 'Limit Exceeded', message: TOO_MANY_LIGHTS_MESSAGE };
      }
      if (existing.some((l) => l.id === added.id)) {
        return { status: 400, error: 'Validation Error', message: DUPLICATE_LIGHT_ID_MESSAGE };
      }
      await tx.map.update({ where: { id }, data: { lights: toJson([...readJsonArray(fresh.lights), added]) }, select: { id: true } });
      return { done: { before: fresh.lights, total: existing.length + 1 } };
    }, {
      telling: (edit) => 'done' in edit ? toPages((io) => tellingLights(io, campaignId, id, edit.done.before, { event: 'light:added', data: { mapId: id, light: added } })) : null,
    });
    if (!('done' in outcome)) return sendRefusal(res, outcome);

    return res.status(201).json({ light: added, total: outcome.done.total });
  } catch (error) {
    const refused = refusalOf(error);
    if (refused) return sendRefusal(res, refused);
    logger.error('Error adding light source:', error);
    return res.status(500).json({ error: 'Internal Server Error', message: failedTo('add light source', MAY_BE_MADE) });
  }
});

/**
 * PATCH /api/campaigns/:campaignId/maps/:id/lights/:lightId
 * Update a single light source (GM only).
 * Body: Partial<LightSource> (at least one field required)
 */
router.patch('/:id/lights/:lightId', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { campaignId, id, lightId } = req.params;
    if (!(await isTheirMap(campaignId, id, res, req.campaignMembership!.role))) return;

    const parsed = LightSourceUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Validation Error', message: firstIssueMessage(parsed.error, 'Invalid update data') });
    }

    const patch = parsed.data;
    const outcome = await withMapsLockedForGm(req, [id], async (tx): Promise<LockedEdit<{ list: unknown; after: LightSource }>> => {
      const fresh = await tx.map.findUnique({ where: { id }, select: { ...GEOMETRY, lights: true } });
      if (!fresh) return MAP_GONE;
      const existing = readLights(fresh.lights);
      const idx = existing.findIndex((l) => l.id === lightId);
      if (idx === -1) {
        return { status: 404, error: 'Not Found', message: 'Light source not found' };
      }

      const merged = { ...existing[idx], ...patch };
      // The radii are checked against each other as they will be stored, not
      // as the patch sends them: a dim radius alone, under the stored bright
      // one, used to be saved and then made every save of the whole list fail.
      // Only when the patch changes a radius, so a light stored before this
      // check can still be switched on and off.
      const radiusChanged = patch.brightRadius !== undefined || patch.dimRadius !== undefined;
      if (radiusChanged && !(merged.dimRadius >= merged.brightRadius)) {
        return { status: 400, error: 'Validation Error', message: DIM_UNDER_BRIGHT_MESSAGE };
      }
      if (lightOutsideMap([merged], fresh, [existing[idx]])) {
        return { status: 400, error: 'Validation Error', message: LIGHT_OUTSIDE_MAP_MESSAGE };
      }
      await tx.map.update({ where: { id }, data: { lights: toJson(replaceStored(fresh.lights, merged)) }, select: { id: true } });
      return { done: { list: fresh.lights, after: merged } };
    }, {
      telling: (edit) => {
        if (!('done' in edit)) return null;
        const { list, after } = edit.done;
        return toPages((io) => tellingLights(io, campaignId, id, list, { event: 'light:updated', data: { mapId: id, light: after } }));
      },
    });
    if (!('done' in outcome)) return sendRefusal(res, outcome);

    return res.status(200).json({ light: outcome.done.after });
  } catch (error) {
    const refused = refusalOf(error);
    if (refused) return sendRefusal(res, refused);
    logger.error('Error updating light source:', error);
    return res.status(500).json({ error: 'Internal Server Error', message: failedTo('update light source') });
  }
});

/**
 * DELETE /api/campaigns/:campaignId/maps/:id/lights/:lightId
 * Remove a light source by id (GM only).
 */
router.delete('/:id/lights/:lightId', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { campaignId, id, lightId } = req.params;
    if (!(await isTheirMap(campaignId, id, res, req.campaignMembership!.role))) return;

    const outcome = await withMapsLockedForGm(req, [id], async (tx): Promise<LockedEdit<unknown>> => {
      const fresh = await tx.map.findUnique({ where: { id }, select: { lights: true } });
      if (!fresh) return MAP_GONE;
      if (!readLights(fresh.lights).some((l) => l.id === lightId)) {
        return { status: 404, error: 'Not Found', message: 'Light source not found' };
      }
      await tx.map.update({ where: { id }, data: { lights: toJson(withoutStored(fresh.lights, lightId)) }, select: { id: true } });
      return { done: fresh.lights };
    }, {
      telling: (edit) => 'done' in edit ? toPages((io) => tellingLights(io, campaignId, id, edit.done, { event: 'light:removed', data: { mapId: id, lightId } })) : null,
    });
    if (!('done' in outcome)) return sendRefusal(res, outcome);

    return res.status(200).json({ message: 'Light source deleted' });
  } catch (error) {
    const refused = refusalOf(error);
    if (refused) return sendRefusal(res, refused);
    logger.error('Error deleting light source:', error);
    return res.status(500).json({ error: 'Internal Server Error', message: failedTo('delete light source') });
  }
});

// ============================================================
// FOG OF WAR ENDPOINTS// ============================================================

/**
 * GET /api/campaigns/:campaignId/maps/:id/fog
 * Return full FogState for this map (GM only).
 */
router.get('/:id/fog', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { campaignId, id } = req.params;
    const map = await findMapInCampaign(campaignId, id, res, req.campaignMembership!.role);
    if (!map) return;

    const fog = loadFogState(map, map.fogData);
    return res.status(200).json({ fogState: fog });
  } catch (error) {
    if (error instanceof FogTooLargeError) {
      return res.status(409).json({ error: 'Conflict', message: error.message });
    }
    logger.error('Error fetching fog state', { err: error });
    return res.status(500).json({ error: 'Internal Server Error', message: failedTo('fetch fog state') });
  }
});

/**
 * POST /api/campaigns/:campaignId/maps/:id/fog/operation
 * Apply a FogOperation to the fog state (GM only).
 * Body: FogOperation, and optionally which map its cells are numbered on
 * (SeenMapSchema), as the socket's fog:operation takes it.
 * Returns the updated FogState.
 */
router.post('/:id/fog/operation', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { campaignId, id } = req.params;
    if (!(await isTheirMap(campaignId, id, res, req.campaignMembership!.role))) return;

    const parsed = FogOperationSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Validation Error', message: firstIssueMessage(parsed.error, 'Invalid fog operation') });
    }
    const seen = SeenMapSchema.safeParse(req.body);
    if (!seen.success) {
      return res.status(400).json({ error: 'Validation Error', message: firstIssueMessage(seen.error, 'Invalid fog operation') });
    }

    const op = parsed.data;
    const outcome = await withMapsLockedForGm(req, [id], async (tx): Promise<LockedEdit<FogCrossings>> => {
      const fresh = await tx.map.findUnique({
        where: { id },
        select: { ...GEOMETRY, imageCellSize: true, imageOffsetX: true, imageOffsetY: true, fogEnabled: true, fogData: true, tokens: true, lightingEnabled: true, lights: true },
      });
      if (!fresh) return MAP_GONE;
      // The map's flag is the single source of truth, here as on the socket.
      if (!fresh.fogEnabled) {
        return { status: 409, error: 'Conflict', message: 'Fog of war is off for this map' };
      }
      // One of a map that has changed since is not applied, as on the socket; here it is said.
      if (!fogOperationFits(op, seen.data, fresh)) return MAP_CHANGED;
      const fog: FogState = loadFogState(fresh, fresh.fogData);
      applyWsFogOperation(fog, op);
      await tx.map.update({ where: { id }, data: { fogData: toJson(fog) }, select: { id: true } });
      return { done: fogCrossings(fresh, fog) };
    }, {
      // Same broadcast as the socket path, so a reveal made here reaches the
      // table at once.
      telling: (edit) => 'done' in edit ? toPages((io) => tellingFogChange(io, campaignId, id, edit.done)) : null,
    });
    if (!('done' in outcome)) return sendRefusal(res, outcome);
    if (orderCrosses(campaignId, outcome.done)) resendInitiativeSoon(campaignId);

    const map = await readForAnswer(id, () => prisma.map.findUnique({ where: asItsGmNow(req, id), select: { ...GEOMETRY, fogData: true } }));
    return res.status(200).json({ fogState: map && loadFogState(map, map.fogData) });
  } catch (error) {
    const refused = refusalOf(error);
    if (refused) return sendRefusal(res, refused);
    if (error instanceof FogTooLargeError) {
      return res.status(409).json({ error: 'Conflict', message: error.message });
    }
    logger.error('Error applying fog operation', { err: error });
    return res.status(500).json({ error: 'Internal Server Error', message: failedTo('apply fog operation') });
  }
});

/**
 * PUT /api/campaigns/:campaignId/maps/:id/lighting
 * Toggle dynamic lighting enabled/disabled (GM only).
 * Body: { enabled: boolean }
 */
router.put('/:id/lighting', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { campaignId, id } = req.params;
    if (!(await isTheirMap(campaignId, id, res, req.campaignMembership!.role))) return;

    const enabled: unknown = req.body.enabled;
    if (typeof enabled !== 'boolean') {
      return res.status(400).json({ error: 'Validation Error', message: 'enabled must be a boolean' });
    }

    const outcome = await withMapsLockedForGm(req, [id], async (tx): Promise<LockedEdit<{ changed: boolean }>> => {
      const fresh = await tx.map.findUnique({ where: { id }, select: { lightingEnabled: true } });
      if (!fresh) return MAP_GONE;
      await tx.map.update({ where: { id }, data: { lightingEnabled: enabled }, select: { id: true } });
      return { done: { changed: fresh.lightingEnabled !== enabled } };
    }, {
      // Told to all who may read the map, so they don't need to reload. As
      // after PUT /:id, a lighting change alters which tokens players are
      // sent, so the table is sent the map again too.
      telling: (edit) => 'done' in edit ? toPages((io) => {
        if (edit.done.changed) noteSightChange(id);
        return tellingNews(io, campaignId, id, { settings: 'flags', map: edit.done.changed ? 'everyone' : undefined });
      }) : null,
    });
    if (!('done' in outcome)) return sendRefusal(res, outcome);
    if (outcome.done.changed) resendInitiativeOf(campaignId, id);

    return res.status(200).json({ lightingEnabled: enabled });
  } catch (error) {
    const refused = refusalOf(error);
    if (refused) return sendRefusal(res, refused);
    logger.error('Error updating lighting setting', { err: error });
    return res.status(500).json({ error: 'Internal Server Error', message: failedTo('update lighting setting') });
  }
});

export default router;

