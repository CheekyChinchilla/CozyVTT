/**
 * uvttParser.ts
 * Parse Universal VTT (.uvtt / .dd2vtt) files into CozyVTT map + wall + light data.
 *
 * The UVTT format is JSON containing:
 *   - resolution  : grid dimensions and pixels-per-grid
 *   - image       : base64-encoded map image (PNG/WebP)
 *   - line_of_sight : array of polylines (wall segments) in grid-square units
 *   - portals     : array of door/window segments in grid-square units
 *   - lights      : array of light sources in grid-square units
 *
 * All coordinates in UVTT are in grid-square units. We convert to pixel coords
 * by multiplying by CozyVTT's gridSizePx (default 70).
 *
 * How the picture lies under the grid depends on the picture's real size, so
 * the picture is decoded and measured before the map is made (parseUVTT).
 *
 * Supported by: Dungeondraft (.dd2vtt), DunGen, Dungeon Alchemist, Arkenforge, etc.
 */

import { randomUUID } from 'crypto';
import logger from '../utils/logger';
import type { WallSegment, LightSource } from '../types/walls';
import { MAX_WALL_SEGMENTS, MAX_LIGHT_SOURCES } from '../validators/walls';
import { parseJsonExactly } from '../utils/jsonExact';
import { pictureSize } from '../utils/pictureLimits';
import { pictureStart, squaresToHold, type PictureSize } from '../utils/picturePlacement';
import {
  MAP_LIMITS, PicturePlacementSentSchema, STRETCHED_PICTURE, picturePlacementAfter, picturePlacementProblem, toHundredths, type PicturePlacement,
} from '../validators/maps';

// ── UVTT file types ────────────────────────────────────────────────────────────

interface UVTTPoint {
  x: number;
  y: number;
}

/** What a file may hold. Nothing in it is taken for a number, a point or a list until numberAt, pointOf or listOf says it is one. */
type UVTTFile = Partial<Record<
  | 'format'
  | 'resolution'
  | 'line_of_sight'
  /** Walls belonging to objects: furniture, pillars, crates. Dungeondraft 1.0+. */
  | 'objects_line_of_sight'
  | 'portals'
  | 'lights'
  | 'image', unknown>>;

const isObject = (raw: unknown): raw is Record<string, unknown> => typeof raw === 'object' && raw !== null;

/** The number under `key`, or null for anything else: text, true, a list and an object can all pass for one in arithmetic. */
function numberAt(raw: unknown, key: string): number | null {
  const value = isObject(raw) ? raw[key] : undefined;
  return typeof value === 'number' ? value : null;
}

/** The point an object states with a number for x and one for y, or null. */
function pointOf(raw: unknown): UVTTPoint | null {
  const x = numberAt(raw, 'x');
  const y = numberAt(raw, 'y');
  return x === null || y === null ? null : { x, y };
}

const listOf = (raw: unknown): unknown[] => (Array.isArray(raw) ? raw : []);

// ── Parse result ───────────────────────────────────────────────────────────────

export interface UVTTParseResult {
  /** Grid width in squares */
  mapWidth: number;
  /** Grid height in squares */
  mapHeight: number;
  /** How the picture lies under the grid. */
  placement: PicturePlacement;
  /** Why the picture is stretched across the map, for the GM; null where the grid is lined up with it. */
  stretchedBecause: string | null;
  /** Wall segments in pixel coordinates (using the provided gridSizePx) */
  wallSegments: WallSegment[];
  /** Light sources in pixel coordinates */
  lightSources: LightSource[];
  /** Number of wall segments from line_of_sight */
  wallCount: number;
  /** Number of door/portal segments */
  portalCount: number;
  /** Number of light sources */
  lightCount: number;
  /**
   * Wall segments the file keeps in `objects_line_of_sight`: furniture,
   * pillars, crates. Counted whether or not they were imported, so the import
   * can offer them. Included in `wallCount` only when they were asked for.
   */
  objectWallCount: number;
  /**
   * Geometry that lies outside the map image.
   *
   * A UVTT holds one image and the geometry that belongs with it. Some
   * exporters crop the image to part of the map and write out the geometry for
   * all of it, which imports as a map with bare areas and walls that cannot do
   * anything, since sight is clipped to the map's own edges. Counting it lets
   * the import say so before the GM is left wondering.
   *
   * A wall counts only when both of its ends are outside; one end over the line
   * is how a building meets the edge of its own picture.
   */
  outOfBounds: UVTTOutOfBounds;
}

/** A file read and counted, before anything is made of it. */
interface UVTTContents {
  format: number | null;
  /** The map in squares: NaN down where the file gives no number. */
  mapSize: UVTTPoint;
  /** Where the picture's corner stands in the file's grid. Absent on most files, and zero on a whole-map export. See toMapSpace. */
  origin: UVTTPoint;
  pixelsPerGrid: unknown;
  walls: unknown[];
  objectWalls: unknown[];
  portals: unknown[];
  lights: unknown[];
  includeObjectWalls: boolean;
  /** As in UVTTParseResult. */
  objectWallCount: number;
  /**
   * Map image as a Buffer, decoded from the file's base64.
   *
   * Deliberately unidentified here. This used to carry a guess from two magic
   * bytes, with PNG as the silent default, and the import stored that guess as
   * the asset's type. The import route asks `file-type` instead, so anything
   * that is not really an image is refused rather than filed as a PNG.
   */
  imageBuffer: Buffer;
}

export interface UVTTOutOfBounds {
  walls: number;
  doors: number;
  lights: number;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

const HEX_COLOR_RE = /^#?([0-9a-fA-F]{6})$/;

/**
 * Eight digits, which UVTT writes as AARRGGBB: alpha first, then the colour.
 *
 * Dropping the leading pair is what the reference importers do. Taking the
 * trailing pair instead would silently return a different colour, so the two
 * patterns are kept apart rather than folded into one loose match.
 */
const ARGB_COLOR_RE = /^#?[0-9a-fA-F]{2}([0-9a-fA-F]{6})$/;

/**
 * Normalize a color string to #rrggbb, or return the default.
 *
 * CozyVTT lights carry no alpha of their own, so an alpha channel is read and
 * discarded rather than folded into the colour.
 */
function normalizeColor(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  const m = HEX_COLOR_RE.exec(trimmed) ?? ARGB_COLOR_RE.exec(trimmed);
  return m ? `#${m[1].toLowerCase()}` : fallback;
}

/** How a caller wants the file read. */
export interface UVTTParseOptions {
  /**
   * Bring in the walls belonging to objects. Off by default: they block sight
   * like any other wall, but whether a table or a crate should is the GM's
   * call, so the import asks rather than deciding.
   */
  includeObjectWalls?: boolean;
  /**
   * Largest picture, in bytes once decoded. A longer one is refused from the
   * length of its base64 text, before it is decoded. Unset means no ceiling.
   */
  maxImageBytes?: number;
}

/**
 * Move a point out of the source map's grid space and into the new map's,
 * whose corner is at `corner` there.
 *
 * UVTT coordinates are absolute in the map the picture was taken from, and
 * `map_origin` says where the picture starts. An export of a whole map leaves
 * the origin at 0,0 and this changes nothing; an export of a region does not,
 * and without this every wall lands `map_origin` squares away from where it
 * belongs.
 */
function toMapSpace(p: UVTTPoint, corner: UVTTPoint): UVTTPoint {
  return { x: p.x - corner.x, y: p.y - corner.y };
}

/** The new map: its size in squares, its corner in the file's grid, and how the picture lies on it. */
interface MapLaidOut {
  width: number;
  height: number;
  corner: UVTTPoint;
  /** How far past the map's edge, in squares, a point still counts as on the picture. */
  margin: number;
  placement: PicturePlacement;
  stretchedBecause: string | null;
}

/**
 * How far a side of the picture may be, in its own pixels, from the size the
 * file's numbers come to. Files carry pictures a pixel or two over or under;
 * one at another resolution than the file says is much further out. That many
 * pixels are a large part of a small square, and the grid would be off by as
 * much at the picture's far edge, so it is never over a tenth of a square,
 * which cannot be seen at the table.
 */
const fitsWithin = (cell: number) => Math.min(2, cell / 10);

export const NO_SQUARE_SIZE_WARNING =
  'This file does not give a square size CozyVTT can use, so its picture is stretched across the map. You can line the grid up in Edit Map.';
export const SQUARE_SIZE_DOES_NOT_FIT_WARNING =
  'The square size this file gives does not fit its picture, so the picture is stretched across the map. You can line the grid up in Edit Map.';
export const LINED_UP_TOO_LARGE_WARNING =
  `With its grid lined up this map would be more than ${MAP_LIMITS.maxSide} squares on a side, so its picture is stretched across the map.`;

/**
 * The map with its grid lined up to its picture, or why it cannot be.
 *
 * The file's square size is believed only where that size, times the file's
 * own number of squares, is the size the picture really has. Some files carry
 * their picture at another resolution, and are right only when stretched.
 *
 * `origin` is the picture's corner in the file's grid. Where it stands part
 * of the way through a square, as in an export of a map lined up here, the
 * first whole square starts inside the picture.
 */
function linedUp({ mapSize: size, pixelsPerGrid, origin }: UVTTContents, picture: PictureSize): MapLaidOut | string {
  const cell = PicturePlacementSentSchema.safeParse({ imageCellSize: pixelsPerGrid }).data?.imageCellSize ?? null;
  if (cell === null) return NO_SQUARE_SIZE_WARNING;

  const pixels = { x: toHundredths(size.x * cell), y: toHundredths(size.y * cell) };
  const fits = (side: 'x' | 'y', real: number) =>
    Number.isFinite(size[side]) && size[side] > 0 && Math.abs(pixels[side] - real) <= fitsWithin(cell);
  if (!fits('x', picture.width) || !fits('y', picture.height)) return SQUARE_SIZE_DOES_NOT_FIT_WARNING;

  /** From the picture's edge to its first whole square; a square of it that is cut by less than a hundredth of a pixel is whole. */
  const offset = (at: number) => {
    const before = toHundredths(cell - (at - Math.floor(at)) * cell);
    return before === cell ? 0 : before;
  };
  const sent = PicturePlacementSentSchema.safeParse({ imageCellSize: cell, imageOffsetX: offset(origin.x), imageOffsetY: offset(origin.y) });
  if (!sent.success) return SQUARE_SIZE_DOES_NOT_FIT_WARNING;
  const placement = picturePlacementAfter(STRETCHED_PICTURE, sent.data);
  if (picturePlacementProblem(placement, 'square')) return SQUARE_SIZE_DOES_NOT_FIT_WARNING;

  const width = squaresToHold(pixels.x, cell, placement.imageOffsetX);
  const height = squaresToHold(pixels.y, cell, placement.imageOffsetY);
  if (Math.max(width, height) > MAP_LIMITS.maxSide) return LINED_UP_TOO_LARGE_WARNING;
  // With a grid size of 1, lengths are in squares.
  const inSquares = { ...placement, width, height, gridSize: 1 };
  // On a line of the file's grid, which the offset, kept to hundredths, misses by a hair.
  const corner = { x: Math.round(origin.x - pictureStart(inSquares, 'x')), y: Math.round(origin.y - pictureStart(inSquares, 'y')) };
  // Less than a pixel of the picture has no square of its own (squaresToHold).
  return { width, height, corner, margin: 1 / cell, placement, stretchedBecause: null };
}

/** The map a file makes: lined up with its picture where it can be, and otherwise the file's own whole number of squares with the picture stretched across them. */
function layOut(contents: UVTTContents, picture: PictureSize | null): MapLaidOut {
  const lined = picture ? linedUp(contents, picture) : SQUARE_SIZE_DOES_NOT_FIT_WARNING;
  if (typeof lined !== 'string') return lined;
  return {
    width: Math.round(contents.mapSize.x),
    height: Math.round(contents.mapSize.y),
    corner: contents.origin,
    margin: 0,
    placement: STRETCHED_PICTURE,
    stretchedBecause: lined,
  };
}

/** Whether a point in grid units falls outside the map and its margin. */
function isOutside(p: UVTTPoint, { width, height, margin }: MapLaidOut): boolean {
  return p.x < -margin || p.y < -margin || p.x > width + margin || p.y > height + margin;
}

/**
 * The most values a UVTT file may hold, where each point, door, light and
 * setting is a few. A map takes at most 5,000 walls and 200 lights, a few tens
 * of thousands of values; Dungeondraft's furniture walls stay in the file even
 * when they are left out, and can add a few hundred thousand more. Reading 2.7
 * million points as JSON took the backend past its memory limit.
 */
export const MAX_UVTT_JSON_VALUES = 1_000_000;

/** Where a top-level string value sits in the file: the bytes between its quotes. */
interface ByteRange {
  start: number;
  end: number;
}

interface ScanResult {
  /** More values than MAX_UVTT_JSON_VALUES; nothing else is meaningful then. */
  tooMany: boolean;
  /** Every string value of a top-level "image" key, in file order. */
  images: ByteRange[];
}

const QUOTE = 0x22;
const BACKSLASH = 0x5c;
const IMAGE_KEY = Buffer.from('image');

/**
 * One pass over the JSON in `bytes`, without parsing it: whether it holds
 * more than `max` values (one for each object or list opened and one for
 * each comma, outside strings), and where the picture is, the string value
 * of each `"image"` key of the top-level object. JSON's structural characters
 * are ASCII, and no byte of a multi-byte UTF-8 character is, so the bytes are
 * read as they are.
 */
function scanUvtt(bytes: Buffer, max: number): ScanResult {
  const images: ByteRange[] = [];
  let count = 0;
  let depth = 0;
  // Inside the top-level object: the next string is a key, the last key read
  // was "image", and the value after the colon is the one to record.
  let expectKey = false;
  let keyIsImage = false;
  let valueOfImage = false;

  for (let i = 0; i < bytes.length; i++) {
    const c = bytes[i];
    if (c === QUOTE) {
      const start = i + 1;
      let j = start;
      while (j < bytes.length && bytes[j] !== QUOTE) j += bytes[j] === BACKSLASH ? 2 : 1;
      if (depth === 1) {
        if (expectKey) {
          keyIsImage = j - start === IMAGE_KEY.length && bytes.subarray(start, j).equals(IMAGE_KEY);
          expectKey = false;
        } else if (valueOfImage) {
          images.push({ start, end: Math.min(j, bytes.length) });
        }
      }
      valueOfImage = false;
      i = j;
      continue;
    }
    if (c === 0x7b || c === 0x5b) {
      if (++count > max) return { tooMany: true, images };
      depth++;
      expectKey = depth === 1 && c === 0x7b;
      valueOfImage = false;
    } else if (c === 0x7d || c === 0x5d) {
      depth--;
      valueOfImage = false;
    } else if (c === 0x2c) {
      if (++count > max) return { tooMany: true, images };
      if (depth === 1) expectKey = true;
      valueOfImage = false;
    } else if (c === 0x3a) {
      valueOfImage = depth === 1 && keyIsImage;
      keyIsImage = false;
    }
  }
  return { tooMany: false, images };
}

/** Base64's characters, the URL-safe two included, as Node's decoder takes them. */
const BASE64_DIGIT = new Uint8Array(256);
for (const c of 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/-_') BASE64_DIGIT[c.charCodeAt(0)] = 1;
const PADDING = 0x3d;

/**
 * The most of the picture turned into a string at once: a multiple of four,
 * so pieces decode alone, and small enough that each short-lived string is
 * collected at once, so decoding needs little more memory than the picture.
 */
const DECODE_PIECE = 64 * 1024;

/**
 * The picture decoded from where it sits in the file, a piece at a time,
 * never held as one string. Answers null when the text is not plain base64
 * (an escaped slash, say), for the caller to read it the ordinary way.
 * Refuses a picture over `maxImageBytes` from its length, before decoding.
 */
function decodePicture(bytes: Buffer, range: ByteRange, maxImageBytes: number | undefined): Buffer | null {
  let { start } = range;
  const { end } = range;
  // An optional data: URI prefix, up to its comma.
  if (end - start > 5 && bytes.toString('latin1', start, start + 5) === 'data:') {
    const comma = bytes.indexOf(0x2c, start);
    if (comma === -1 || comma >= end) return null;
    start = comma + 1;
  }
  let digits = end;
  while (digits > start && bytes[digits - 1] === PADDING) digits--;
  if (end - digits > 2) return null;
  for (let i = start; i < digits; i++) {
    if (BASE64_DIGIT[bytes[i]] !== 1) return null;
  }
  const size = Math.floor(((digits - start) * 3) / 4);
  if (maxImageBytes !== undefined && size > maxImageBytes) {
    const limitMB = Math.round(maxImageBytes / (1024 * 1024));
    throw new Error(`The picture inside this file is too large. Maps must be smaller than ${limitMB}MB.`);
  }
  const picture = Buffer.allocUnsafe(size);
  let written = 0;
  for (let at = start; at < end; at += DECODE_PIECE) {
    written += picture.write(bytes.toString('latin1', at, Math.min(end, at + DECODE_PIECE)), written, 'base64');
  }
  return picture.subarray(0, written);
}

// ── Parser ─────────────────────────────────────────────────────────────────────

/**
 * Parse a UVTT/DD2VTT file into CozyVTT map data and its picture. Throws,
 * with a reason a GM can read, for a file no map can be made of. The picture
 * is not checked here: one whose size cannot be read is stretched, and the
 * import route refuses it.
 *
 * @param fileBuffer  The raw file contents (JSON text)
 * @param gridSizePx  CozyVTT grid size in pixels
 */
export async function parseUVTT(fileBuffer: Buffer, gridSizePx: number, options: UVTTParseOptions = {}): Promise<UVTTParseResult & Pick<UVTTContents, 'imageBuffer'>> {
  const contents = readUVTT(fileBuffer, options);
  const { imageBuffer } = contents;
  const picture = await pictureSize(imageBuffer).catch(() => null);
  return { ...mapFromUVTT(contents, gridSizePx, picture), imageBuffer };
}

/**
 * The first step of parseUVTT: the picture decoded, and the rest of the file
 * parsed and counted.
 */
export function readUVTT(fileBuffer: Buffer, options: UVTTParseOptions = {}): UVTTContents {
  // Counted from the bytes, because parsing a file with millions of points
  // is itself what runs out of memory. The same pass finds the picture.
  const scan = scanUvtt(fileBuffer, MAX_UVTT_JSON_VALUES);
  if (scan.tooMany) {
    throw new Error(
      `This file holds more than ${MAX_UVTT_JSON_VALUES.toLocaleString('en-US')} points, doors, lights and settings, ` +
        'far more than a map can hold. Split it into smaller maps in the tool that made it.'
    );
  }

  // The picture is most of the file. It is decoded from where it sits, and
  // only the rest is read as JSON, with the picture's text left out; a
  // picture that is not plain base64 is read the ordinary way instead.
  const pictureRange = scan.images[scan.images.length - 1];
  const picture = pictureRange ? decodePicture(fileBuffer, pictureRange, options.maxImageBytes) : null;
  let json = fileBuffer;
  if (picture) {
    const parts: Buffer[] = [];
    let at = 0;
    for (const range of scan.images) {
      parts.push(fileBuffer.subarray(at, range.start));
      at = range.end;
    }
    parts.push(fileBuffer.subarray(at));
    json = Buffer.concat(parts);
  }

  // Parse the JSON. What it holds is checked field by field below.
  let data: UVTTFile | null;
  try {
    const parsed: unknown = parseJsonExactly(json.toString('utf-8'));
    data = parsed as UVTTFile | null;
  } catch {
    throw new Error('Invalid UVTT file: not valid JSON');
  }

  // Validate required fields
  const resolution = data?.resolution;
  if (!data || !resolution) {
    throw new Error('Invalid UVTT file: missing "resolution" field');
  }
  const statedSize = isObject(resolution) ? resolution.map_size : undefined;
  const across = numberAt(statedSize, 'x');
  if (across === null) {
    throw new Error('Invalid UVTT file: missing or invalid "resolution.map_size"');
  }
  const { image } = data;
  if (!picture && (!image || typeof image !== 'string')) {
    throw new Error('Invalid UVTT file: missing "image" field');
  }
  if (!Array.isArray(data.line_of_sight)) {
    throw new Error('Invalid UVTT file: missing "line_of_sight" array');
  }

  // ── Refuse what cannot become a map, before building anything ──────────────
  // A file can hold many more points than a map takes and still pass the
  // count above. Counting from the parsed arrays costs nothing; making a
  // segment and an id for each one first would double what parsing built.
  const walls: unknown[] = data.line_of_sight;
  const objectWalls = listOf(data.objects_line_of_sight);
  const portals = listOf(data.portals);
  const lights = listOf(data.lights);
  const countSegments = (polylines: unknown[]): number =>
    polylines.reduce<number>(
      (total, polyline) => total + (Array.isArray(polyline) ? Math.max(0, polyline.length - 1) : 0),
      0
    );
  const lineWallTotal = countSegments(walls);
  const objectWallTotal = countSegments(objectWalls);
  const doorTotal = portals.length;
  const wallTotal = lineWallTotal + doorTotal + (options.includeObjectWalls ? objectWallTotal : 0);
  if (wallTotal > MAX_WALL_SEGMENTS) {
    throw new Error(
      `This file has ${wallTotal} wall segments, more than a map can hold (${MAX_WALL_SEGMENTS}). ` +
        (options.includeObjectWalls && objectWallTotal > 0 && lineWallTotal + doorTotal <= MAX_WALL_SEGMENTS
          ? 'Importing without its furniture walls may bring it under the limit.'
          : 'Split it into smaller maps in the tool that made it.')
    );
  }
  const lightTotal = lights.length;
  if (lightTotal > MAX_LIGHT_SOURCES) {
    throw new Error(
      `This file has ${lightTotal} lights, more than a map can hold (${MAX_LIGHT_SOURCES} lights). ` +
        'Split it into smaller maps in the tool that made it.'
    );
  }

  // ── Decode image ───────────────────────────────────────────────────────────
  // Decoded above from its place in the file, unless its text needed reading
  // as JSON. Then: the image field may or may not include a data URI prefix,
  // cut with indexOf and slice (split would copy the whole picture again as a
  // separate string), and the length is checked before decoding, so a picture
  // over the limit never becomes a second full-size buffer.
  let imageBuffer: Buffer;
  if (picture) {
    imageBuffer = picture;
  } else {
    let imageBase64 = String(image);
    if (imageBase64.startsWith('data:')) {
      const comma = imageBase64.indexOf(',');
      if (comma !== -1 && comma < imageBase64.length - 1) imageBase64 = imageBase64.slice(comma + 1);
    }
    if (options.maxImageBytes !== undefined) {
      // Three bytes per four characters, less the padding.
      let digits = imageBase64.length;
      while (digits > 0 && imageBase64.charCodeAt(digits - 1) === 61) digits--;
      if (Math.floor((digits * 3) / 4) > options.maxImageBytes) {
        const limitMB = Math.round(options.maxImageBytes / (1024 * 1024));
        throw new Error(`The picture inside this file is too large. Maps must be smaller than ${limitMB}MB.`);
      }
    }
    imageBuffer = Buffer.from(imageBase64, 'base64');
  }

  const statedOrigin = isObject(resolution) ? resolution.map_origin : undefined;
  return {
    format: numberAt(data, 'format'),
    mapSize: { x: across, y: numberAt(statedSize, 'y') ?? NaN },
    origin: { x: numberAt(statedOrigin, 'x') ?? 0, y: numberAt(statedOrigin, 'y') ?? 0 },
    pixelsPerGrid: isObject(resolution) ? resolution.pixels_per_grid : undefined,
    walls,
    objectWalls,
    portals,
    lights,
    imageBuffer,
    includeObjectWalls: options.includeObjectWalls === true,
    objectWallCount: objectWallTotal,
  };
}

/**
 * The second step of parseUVTT: map data from what was read. `picture` is the
 * size the picture really has, as it is shown, or null when it cannot be read.
 */
export function mapFromUVTT(contents: UVTTContents, gridSizePx: number, picture: PictureSize | null): UVTTParseResult {
  const { format, walls, objectWalls, portals, lights, includeObjectWalls, objectWallCount } = contents;
  const map = layOut(contents, picture);
  const { width: mapWidth, height: mapHeight, corner, placement, stretchedBecause } = map;

  // The format has been 0.2 or 0.3 in the wild and the fields we read have not
  // moved between them. A version we have never seen is worth a line in the log
  // rather than a refusal: the file may well be readable, and refusing outright
  // would strand a user on a tool that upgraded before we did.
  if (format !== null && format > 0.3) {
    logger.warn(
      `[uvtt-parser] Unfamiliar UVTT format ${format}; reading it as 0.3. ` +
      'Some of the file may be ignored.'
    );
  }

  logger.info(
    `[uvtt-parser] Parsing UVTT: ${mapWidth}×${mapHeight} grid, ` +
    `picture ${placement.imageCellSize === null ? 'stretched' : `at ${placement.imageCellSize} px/grid`}, ` +
    `${walls.length} polylines`
  );

  // ── Convert line_of_sight polylines → WallSegments ─────────────────────────
  const wallSegments: WallSegment[] = [];
  let wallCount = 0;
  const outOfBounds: UVTTOutOfBounds = { walls: 0, doors: 0, lights: 0 };

  const polylines = includeObjectWalls ? [...walls, ...objectWalls] : walls;

  for (const polyline of polylines) {
    if (!Array.isArray(polyline) || polyline.length < 2) continue;

    for (let i = 0; i < polyline.length - 1; i++) {
      const rawA = pointOf(polyline[i]);
      const rawB = pointOf(polyline[i + 1]);
      if (!rawA || !rawB) continue;
      const a = toMapSpace(rawA, corner);
      const b = toMapSpace(rawB, corner);

      wallSegments.push({
        id: randomUUID(),
        x1: Math.round(a.x * gridSizePx),
        y1: Math.round(a.y * gridSizePx),
        x2: Math.round(b.x * gridSizePx),
        y2: Math.round(b.y * gridSizePx),
        type: 'wall',
      });
      wallCount++;
      if (isOutside(a, map) && isOutside(b, map)) {
        outOfBounds.walls++;
      }
    }
  }

  // ── Convert portals → door WallSegments ────────────────────────────────────
  let portalCount = 0;

  for (const portal of portals) {
    if (!isObject(portal)) continue;
    const bounds = listOf(portal.bounds);
    const rawA = pointOf(bounds[0]);
    const rawB = pointOf(bounds[1]);
    if (!rawA || !rawB) continue;
    const a = toMapSpace(rawA, corner);
    const b = toMapSpace(rawB, corner);

    wallSegments.push({
      id: randomUUID(),
      x1: Math.round(a.x * gridSizePx),
      y1: Math.round(a.y * gridSizePx),
      x2: Math.round(b.x * gridSizePx),
      y2: Math.round(b.y * gridSizePx),
      type: portal.closed === false ? 'door-open' : 'door-closed',
    });
    portalCount++;
    if (isOutside(a, map) && isOutside(b, map)) {
      outOfBounds.doors++;
    }
  }

  // ── Convert lights → LightSource objects ───────────────────────────────────
  const lightSources: LightSource[] = [];
  let lightCount = 0;

  for (const light of lights) {
    if (!isObject(light)) continue;
    const rawPosition = pointOf(light.position);
    // UVTT files provide a single range — treat as dim (total) radius,
    // bright is half that (matching 5E torch pattern: 20ft bright / 40ft dim).
    const dimR = numberAt(light, 'range');
    if (!rawPosition || dimR === null || dimR <= 0) continue;

    // CozyVTT's own export carries the real bright radius and whether the
    // light was on. Files from other tools have neither.
    const brightRange = numberAt(light, 'bright_range');
    const brightR = brightRange !== null && brightRange >= 0 ? Math.min(brightRange, dimR) : dimR * 0.5;
    const position = toMapSpace(rawPosition, corner);
    lightSources.push({
      id: randomUUID(),
      x: Math.round(position.x * gridSizePx),
      y: Math.round(position.y * gridSizePx),
      brightRadius: brightR,
      dimRadius: dimR,
      color: normalizeColor(light.color, '#ffcc66'),
      enabled: light.enabled !== false,
    });
    lightCount++;
    if (isOutside(position, map)) {
      outOfBounds.lights++;
    }
  }

  logger.info(
    `[uvtt-parser] Parsed: ${wallCount} walls, ${portalCount} portals, ${lightCount} lights → ` +
    `${wallSegments.length} total wall segments, ${lightSources.length} light sources`
  );

  return {
    mapWidth,
    mapHeight,
    placement,
    stretchedBecause,
    wallSegments,
    lightSources,
    wallCount,
    portalCount,
    lightCount,
    objectWallCount,
    outOfBounds,
  };
}
