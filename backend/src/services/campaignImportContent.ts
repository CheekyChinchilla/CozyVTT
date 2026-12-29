/**
 * What a campaign archive's maps, tokens, walls and lights become on import.
 *
 * An archive is held to what the app itself stores, so everything imported
 * can be opened, edited and saved again. Text or a list over its limit is
 * cut down to it, and the import says so. Something the app cannot store at
 * all, a token with no position or a wall of a kind it does not know, is
 * left out on its own, and the import lists it. A whole map is left out only
 * when the map itself is not one the app could hold, such as one wider than
 * 500 squares.
 *
 * Everything said is collected in an ImportReport, which the import's answer
 * carries, so the person importing learns what changed on the way in.
 *
 * A stat block of a creature of a game system package keeps its label and
 * values when that package is installed here and the values fit it. One
 * whose package is not installed, or whose values it refuses, arrives
 * naming no game system, its values written into its notes and, past
 * them, into further traits (statBlockWithValuesAsText), and the import
 * says so: under the labels of the package the archive carries for its
 * campaign, where that is the one the stat block names, and by their
 * stored keys otherwise.
 */

import { randomUUID } from 'crypto';
import type { z } from 'zod';
import { Prisma } from '@prisma/client';
import {
  ImportMapSchema,
  ImportTokenSchema,
  ImportFogSchema,
  ImportGameSystemSchema,
  CreatureTemplateSchema,
  TokenTemplateImportSchema,
  type ImportToken,
} from '../validators/campaignImport';
import {
  MAP_LIMITS, GEOMETRY_MARGIN_SQUARES, PicturePlacementSentSchema, STRETCHED_PICTURE, picturePlacementAfter, picturePlacementProblem, wallWithinMap, lightWithinMap,
} from '../validators/maps';
import { WallSegmentSchema, LightSourceSchema, MAX_WALL_SEGMENTS, MAX_LIGHT_SOURCES } from '../validators/walls';
import { NewDrawingSchema, drawingOutsideMap, markupLimitReached, archiveShare, DRAWING_LIMITS, MARKUP_SHARES, type MarkupShare } from '../validators/drawings';
import { positionOnMap, type PositionedMap } from '../utils/mapTokens';
import { lightEntriesAsRead, readFog, wallEntriesAsRead } from '../utils/prisma-json';
import { roundPosition, scaleInStep } from '../utils/rules/mapGrid';
import { cutText, ownCopy } from '../utils/cutText';
import { tokensThatFit } from '../utils/tokensHeld';
import { RETIRED_GAME_SYSTEM } from '../legacy/retiredGameSystem';
import { normaliseGameSystem } from '../legacy/gameSystemAliases';
import { isSupportedGameSystem } from '../game-systems';
import { heldPackage, hitPointsKept, namesAnotherPackage } from '../game-systems/registry';
import type { SystemPackage } from '../validators/systemPackage/schema';
import { statBlockWithText } from '../game-systems/packageConversion';
import { creatureValuesText, splitCreatureValues, valuesMovedLine } from '../game-systems/creatureValues';
import { PACKAGE_ID_PATTERN } from '../validators/game-systems/sheetLimits';

// ── The report ──────────────────────────────────────────────────────────────

export type SkippedKind = 'map' | 'token' | 'creature' | 'tokenTemplate' | 'asset';

/** Something the archive held that the import left out, and why. */
export interface SkippedItem {
  kind: SkippedKind;
  name: string;
  reason: string;
}

/**
 * How many changes and how many left-out items an answer lists. An archive
 * from the app has none or a few; a crafted one could have thousands, and
 * the rest are counted.
 */
const MAX_LISTED = 200;

export class ImportReport {
  private readonly warnings: string[] = [];
  private readonly skipped: SkippedItem[] = [];
  private unlisted = 0;

  /** Something imported in a changed form. */
  warn(message: string): void {
    if (this.warnings.length < MAX_LISTED) this.warnings.push(ownCopy(message));
    else this.unlisted++;
  }

  /** Something left out of the import. */
  skip(kind: SkippedKind, name: string, reason: string): void {
    if (this.skipped.length < MAX_LISTED) this.skipped.push({ kind, name: ownCopy(name), reason: ownCopy(reason) });
    else this.unlisted++;
  }

  result(): { warnings: string[]; skipped: SkippedItem[] } {
    const warnings = [...this.warnings];
    if (this.unlisted > 0) warnings.push(`${this.unlisted.toLocaleString('en-US')} more changes and left-out items are not listed here.`);
    return { warnings, skipped: [...this.skipped] };
  }
}

// ── Cutting values down to their limits ─────────────────────────────────────

/** A name to show in the report: trimmed, and cut short when it is long. */
export function label(value: unknown, fallback: string): string {
  if (typeof value !== 'string' || value.trim() === '') return fallback;
  const name = value.trim();
  return name.length > 80 ? `${cutText(name, 80)}…` : name;
}

type Fitted<T> = { ok: true; value: T; cut: PropertyKey[][] } | { ok: false; issue: z.core.$ZodIssue };

/** The list or object `value`, copied unless it is one of `copied`, whose places it then joins; undefined for anything else. */
function ownHolder(value: unknown, copied: WeakSet<object>): Record<PropertyKey, unknown> | undefined {
  if (value === null || typeof value !== 'object') return undefined;
  if (copied.has(value)) return value as Record<PropertyKey, unknown>;
  const copy: object = Array.isArray(value) ? [...(value as unknown[])] : { ...value };
  copied.add(copy);
  return copy as Record<PropertyKey, unknown>;
}

/**
 * `root` with the value at `path` replaced by `change` of it. Only what holds
 * it is copied, once for all the changes made with the same `copied`: a whole
 * copy of a list a thousand times too long would be made to keep its first few.
 */
function changedAt(root: unknown, path: PropertyKey[], change: (value: unknown) => unknown, copied: WeakSet<object>): unknown {
  const top = path.length === 0 ? undefined : ownHolder(root, copied);
  if (top === undefined) return root;
  let holder = top;
  for (const key of path.slice(0, -1)) {
    const next = ownHolder(holder[key], copied);
    if (next === undefined) return top;
    holder[key] = next;
    holder = next;
  }
  const last = path[path.length - 1];
  holder[last] = change(holder[last]);
  return top;
}

/**
 * `value` with any text or list `schema` finds too long cut down to the
 * length it allows, the paths that were cut, and the last parse of it.
 * `value` itself is never changed; it is given back as it is when nothing
 * was cut.
 */
function cutToSchema<T>(schema: z.ZodType<T>, value: unknown): { value: unknown; cut: PropertyKey[][]; parsed: z.ZodSafeParseResult<T> } {
  let current = value;
  const cut: PropertyKey[][] = [];
  const copied = new WeakSet<object>();
  // Cutting one field can bring the next problem to light; two rounds of
  // cuts cover a list of entries whose text is also too long.
  for (let round = 0; ; round++) {
    const parsed = schema.safeParse(current);
    if (parsed.success) return { value: current, cut, parsed };
    const cuttable = parsed.error.issues.filter(
      (issue): issue is z.core.$ZodIssueTooBig =>
        issue.code === 'too_big' && (issue.origin === 'string' || issue.origin === 'array') && typeof issue.maximum === 'number'
    );
    if (cuttable.length === 0 || round === 2) return { value: current, cut, parsed };
    for (const issue of cuttable) {
      const max = Number(issue.maximum);
      current = changedAt(current, issue.path, (found) =>
        typeof found === 'string' ? cutText(found, max) : Array.isArray(found) ? found.slice(0, max) : found, copied);
      cut.push(issue.path);
    }
  }
}

/**
 * Parse `value` with `schema`, first cutting any text or list the schema
 * finds too long down to the length it allows. Gives the parsed value and
 * the paths that were cut, or the first problem that cutting cannot fix.
 * `value` itself is never changed.
 */
export function fitToSchema<T>(schema: z.ZodType<T>, value: unknown): Fitted<T> {
  const { cut, parsed } = cutToSchema(schema, value);
  return parsed.success ? { ok: true, value: parsed.data, cut } : { ok: false, issue: parsed.error.issues[0] };
}

/** A Zod problem in words, with where it was. */
export function describeIssue(issue: z.core.$ZodIssue): string {
  const where = issue.path.length ? ` (${issue.path.map(String).join('.')})` : '';
  return `${issue.message}${where}`;
}

const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

// ── Values of a package's creatures ─────────────────────────────────────────

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const own = (value: Record<string, unknown>, key: string): boolean => Object.prototype.hasOwnProperty.call(value, key);

/**
 * Why a stat block's values were written into its notes, for the report,
 * whether they went on into its traits, and whether the stat block could
 * not hold them all.
 */
type ValuesAsText = ({ kind: 'notInstalled' | 'doNotFit' | 'partlyKept' | 'noneKept' | 'otherPackage'; system: string } | { kind: 'noPlace' }) & { inTraits: boolean; cut: boolean };

/** `carried` where it is the package `label` names and describes creatures, whose labels then name the values; null otherwise. */
const carriedFor = (carried: SystemPackage | null, label: unknown): SystemPackage | null =>
  (carried !== null && carried.id === label && carried.creatures !== undefined ? carried : null);

/**
 * A stat block whose values the app cannot keep as they are, as one that
 * keeps them as text: `values` taken out and written into its notes after
 * what they held, and into further traits past them (statBlockWithText in
 * game-systems/packageConversion.ts), and a label naming a package taken
 * away, so the stat block names no game system. The values are written
 * under the labels of `carried`, the package the archive carries for its
 * campaign, where the stat block names that package and it describes
 * creatures; by their stored keys otherwise, since the version installed
 * here may have no place, and no label, for some of them.
 */
export function statBlockWithValuesAsText(
  statBlock: Record<string, unknown>,
  carried: SystemPackage | null = null,
  options: { labelLine?: boolean } = {},
): { statBlock: Record<string, unknown>; why: ValuesAsText } {
  const label = statBlock.gameSystem;
  const values = isRecord(statBlock.values) ? statBlock.values : {};
  const builtIn = label === undefined || isSupportedGameSystem(normaliseGameSystem(label) ?? label);
  const { values: _values, gameSystem: _label, ...rest } = statBlock;
  // With `labelLine`, a label taken away is written first, as "Game system: <label>".
  const lead = options.labelLine === true && !builtIn && typeof label === 'string' && label !== '' ? `Game system: ${label}` : '';
  const { written, where } = withValuesText({ ...rest, ...(builtIn && label !== undefined ? { gameSystem: label } : {}) }, label, values, carried, lead);
  const why: ValuesAsText = builtIn || typeof label !== 'string'
    ? { kind: 'noPlace', ...where }
    : { kind: heldPackage(label) === undefined ? 'notInstalled' : 'doNotFit', system: label, ...where };
  return { statBlock: written, why };
}

/**
 * `statBlock` with `values` written in as text (statBlockWithText): under
 * the labels of `carried` where the stat block's `label` names it and it
 * describes creatures, and by their stored keys otherwise
 * (creatureValuesText in game-systems/creatureValues.ts), after `lead`
 * where there is one; `original` is the values `values` were taken from,
 * which name a row by its text where the row's piece does not. `where`
 * says whether the text went on into traits, and whether any was cut.
 */
function withValuesText(
  statBlock: Record<string, unknown>,
  label: unknown,
  values: Record<string, unknown>,
  carried: SystemPackage | null,
  lead = '',
  original: Record<string, unknown> = values,
): { written: Record<string, unknown>; where: { inTraits: boolean; cut: boolean } } {
  const valuesText = creatureValuesText(values, carriedFor(carried, label), original);
  const text = [lead, valuesText].filter((part) => part !== '').join('\n');
  const before = Array.isArray(statBlock.traits) ? statBlock.traits.length : 0;
  const written = statBlockWithText(statBlock, text);
  const after = written.statBlock.traits;
  return { written: written.statBlock, where: { inTraits: Array.isArray(after) && after.length > before, cut: written.cut } };
}

/** What the report says of an item whose stat block's values were written into its notes. */
function valuesAsTextSentence(why: ValuesAsText): string {
  const into = `${why.inTraits ? 'its notes and traits' : 'its notes'}${why.cut ? ', as far as the stat block holds them' : ''}`;
  switch (why.kind) {
    case 'otherPackage':
      return `"${label(why.system, '')}", the game system its stat block names, is not this campaign's, so its stat block names none and its values were written into ${into}.`;
    case 'notInstalled':
      return `"${label(why.system, '')}", the game system its stat block names, is not installed here, so its stat block names none and its values were written into ${into}.`;
    case 'doNotFit':
      return `its values do not fit "${label(why.system, '')}" as it is installed here, so its stat block names no game system and its values were written into ${into}.`;
    case 'noneKept':
      return `"${label(why.system, '')}" as it is installed here has no place for any of its values, so they were written into ${into}; its stat block still names it.`;
    case 'partlyKept':
      return `"${label(why.system, '')}" as it is installed here has no place for some of its values, so those were written into ${into}; the rest were kept.`;
    case 'noPlace':
      return `its stat block held values its game system has no place for, so they were written into ${into}.`;
  }
}

/**
 * `raw` held to `schema`, as fitToSchema holds it. A stat block naming a
 * package other than `campaignSystem`, the only one a stat block of the
 * campaign may name (namesAnotherPackage), names none: its values written
 * into the notes and traits, and said in the same words for a package
 * installed here as for one that is not. A stat block labelled with the
 * campaign's package installed here with creatures has its values held to
 * that version part by part first (fitKeepingValues), since the values
 * schema drops what it does not name: the values it keeps stay, and only
 * what it has no place for is written into the notes and traits, the label kept.
 * When it keeps none, or the stat block names a package not installed
 * here, or fails on its values otherwise, every value is written into the
 * notes (statBlockWithValuesAsText). Any other failure is answered as it
 * is. `why` says why values were written, when they were.
 */
function fitWithValues<T>(schema: z.ZodType<T>, raw: unknown, carried: SystemPackage | null, campaignSystem: string | null): { fitted: Fitted<T>; why: ValuesAsText | null } {
  const other = withoutOtherPackage(schema, raw, carried, campaignSystem);
  if (other !== null) return other;
  const partly = fitKeepingValues(schema, raw, carried);
  if (partly !== null) return partly;
  const fitted = fitToSchema(schema, raw);
  if (fitted.ok || fitted.issue.path[0] !== 'statBlock' || !isRecord(raw)) return { fitted, why: null };
  const statBlock = raw.statBlock;
  if (!isRecord(statBlock) || !own(statBlock, 'values')) return { fitted, why: null };
  const label = statBlock.gameSystem;
  const packageNotHere = typeof label === 'string' && PACKAGE_ID_PATTERN.test(label) && heldPackage(label) === undefined;
  if (fitted.issue.path[1] !== 'values' && !packageNotHere) return { fitted, why: null };
  const asText = statBlockWithValuesAsText(statBlock, carried);
  const again = fitToSchema(schema, { ...raw, statBlock: asText.statBlock });
  return again.ok ? { fitted: again, why: asText.why } : { fitted, why: null };
}

/**
 * `raw` with its stat block naming no package where it names one other
 * than `campaignSystem`, its values written into its notes and traits; null
 * where it names no other package. A stat block without values loses only
 * its label, and nothing is said of it.
 */
function withoutOtherPackage<T>(schema: z.ZodType<T>, raw: unknown, carried: SystemPackage | null, campaignSystem: string | null): { fitted: Fitted<T>; why: ValuesAsText | null } | null {
  if (!isRecord(raw) || !isRecord(raw.statBlock)) return null;
  const statBlock = raw.statBlock;
  const label = statBlock.gameSystem;
  if (!namesAnotherPackage(label, campaignSystem)) return null;
  if (!own(statBlock, 'values')) {
    const { gameSystem: _label, ...rest } = statBlock;
    return { fitted: fitToSchema(schema, { ...raw, statBlock: rest }), why: null };
  }
  const asText = statBlockWithValuesAsText(statBlock, carried);
  const fitted = fitToSchema(schema, { ...raw, statBlock: asText.statBlock });
  return { fitted, why: fitted.ok ? { kind: 'otherPackage', system: label, inTraits: asText.why.inTraits, cut: asText.why.cut } : null };
}

/**
 * `raw` with the values of its stat block that the package installed here
 * keeps kept, and the rest written into its notes and traits under the
 * labels of `carried`; null when its stat block names no package installed
 * here with creatures, or all its values fit. Each text and list is cut to
 * its limit first, as an import cuts any text, and the values are then
 * split as every change of version splits them (splitCreatureValues in
 * game-systems/creatureValues.ts), as stored under `carried` where it is
 * the package they name, and written under the line an update writes
 * (valuesMovedLine), so the creature arrives as an update of the package
 * would have left it. Where none fits, every value is written and the
 * stat block keeps its label with no `values`, as an update leaves such a
 * creature (creatureForVersion), so it is still the package's creature and
 * its editor's: the values schema drops a key it has no part for, so a
 * stat block whose every key is such a one would otherwise pass with none
 * of its values.
 */
function fitKeepingValues<T>(schema: z.ZodType<T>, raw: unknown, carried: SystemPackage | null): { fitted: Fitted<T>; why: ValuesAsText } | null {
  if (!isRecord(raw) || !isRecord(raw.statBlock) || !isRecord(raw.statBlock.values)) return null;
  const statBlock = raw.statBlock;
  const label = statBlock.gameSystem;
  const held = typeof label === 'string' ? heldPackage(label)?.entry : undefined;
  if (typeof label !== 'string' || held?.creatures == null) return null;
  const within = cutToSchema(held.creatures.valuesSchema, raw.statBlock.values);
  const cut = within.cut.length > 0;
  const { kept, left } = splitCreatureValues(isRecord(within.value) ? within.value : {}, held.definition, carriedFor(carried, label));
  if (Object.keys(left).length === 0) return null;
  const { values: _values, ...withoutValues } = statBlock;
  // Under the line an update writes (valuesMovedLine), from the version the archive carries where it is known.
  const lead = valuesMovedLine(carriedFor(carried, label)?.version ?? null, held.definition.version, new Date().toISOString());
  const stored = isRecord(within.value) ? within.value : {};
  const { written, where } = withValuesText(Object.keys(kept).length === 0 ? withoutValues : { ...withoutValues, values: kept }, label, left, carried, lead, stored);
  const again = fitToSchema(schema, { ...raw, statBlock: written });
  if (!again.ok) return null;
  const kind = Object.keys(kept).length === 0 ? 'noneKept' : 'partlyKept';
  return { fitted: cut ? { ...again, cut: [...again.cut, ['statBlock', 'values']] } : again, why: { kind, system: label, ...where } };
}

// ── Maps ────────────────────────────────────────────────────────────────────

export interface MapContext {
  /** The map's place in the archive, from 0. */
  index: number;
  importTokens: boolean;
  /** The new address of an asset the archive names, or null. */
  remapAsset: (ref: string | null | undefined) => string | null;
  /** Whether the asset the archive names `ref` was imported as a map picture. */
  isMapPicture: (ref: string) => boolean;
  /** Whether the asset the archive names `ref` was imported as a token picture. */
  isTokenPicture: (ref: string) => boolean;
  report: ImportReport;
  /** The package the archive carries for its campaign (services/archiveSystemPackage.ts), whose labels name values written into notes. */
  carriedPackage?: SystemPackage | null;
  /** The game system the campaign is imported with, the only package a stat block may name. */
  campaignSystem: string | null;
}

/** A map ready to be written, without its id and campaign. */
export interface PreparedMap {
  data: Omit<Prisma.MapUncheckedCreateInput, 'id' | 'campaignId'>;
  tokenCount: number;
  /** Its drawings, in the archive's order, written once the map is. */
  drawings: PreparedDrawing[];
}

interface PlacedToken extends Omit<ImportToken, 'position'> {
  id: string;
  imageUrl: string;
  position: { x: number; y: number };
  characterId: null;
  controlledBy: null;
}

/**
 * What the map in `raw` imports as, or null when the app could not hold it,
 * which is then listed with the reason. Everything said about it goes to
 * the context's report.
 */
export function prepareMap(raw: unknown, ctx: MapContext): PreparedMap | null {
  const { report } = ctx;
  const fallbackName = `Map ${ctx.index + 1}`;
  const rawName = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>).name : undefined;

  const parsed = ImportMapSchema.safeParse(raw);
  if (!parsed.success) {
    report.skip('map', label(rawName, fallbackName), parsed.error.issues[0]?.message ?? 'It is not a map CozyVTT can read.');
    return null;
  }
  const map = parsed.data;

  // The name, as the map routes take it: trimmed, not blank, 200 at most.
  let name = typeof map.name === 'string' ? map.name.trim() : '';
  if (name === '') {
    name = fallbackName;
    report.warn(`${fallbackName} had no name, so it was named "${fallbackName}".`);
  } else if (name.length > MAP_LIMITS.maxNameLength) {
    report.warn(`Map "${label(name, fallbackName)}": shortened its name to ${MAP_LIMITS.maxNameLength} characters.`);
    name = cutText(name, MAP_LIMITS.maxNameLength);
  }
  const say = (what: string) => report.warn(`Map "${label(name, fallbackName)}": ${what}`);

  // A grid type, unit or decimal scale the map routes would refuse was left
  // out by the schema; the map keeps what one without the field has.
  const unread = (field: 'gridType' | 'distanceUnit' | 'distancePerCell') =>
    map[field] === undefined && (raw as Record<string, unknown>)[field] !== undefined;
  const gridUnknown = unread('gridType');
  if (gridUnknown) say('came in with a square grid, as its grid type is not one CozyVTT has here.');
  if (unread('distanceUnit')) say('came in measured in feet, as its unit of distance is not one CozyVTT has here.');
  if (unread('distancePerCell')) {
    say(`came in at the whole number of its scale, as its decimal scale is not from ${MAP_LIMITS.minDistancePerCell} to ${MAP_LIMITS.maxDistancePerCell}.`);
  }
  const gridType = map.gridType ?? 'square';
  // Read as a stored map's is: the whole number is the scale where the decimal
  // one is not what stands beside it.
  const decimal = map.distancePerCell ?? null;
  const { distancePerCell } = scaleInStep({ feetPerSquare: map.feetPerSquare, distancePerCell: decimal });
  if (distancePerCell !== decimal) say(`came in at the whole number of its scale, ${map.feetPerSquare}, as its decimal scale, ${decimal}, does not match it.`);

  // How its picture lies under the grid, as the map routes take it. A cell
  // size without its offset would put the grid up to a cell off the picture,
  // so one value they would refuse leaves out all three.
  const { imageCellSize, imageOffsetX, imageOffsetY } = map;
  const placementSent = PicturePlacementSentSchema(gridType).safeParse({ imageCellSize, imageOffsetX, imageOffsetY });
  let placement = STRETCHED_PICTURE;
  let placementDropped = false;
  if (placementSent.success) placement = picturePlacementAfter(STRETCHED_PICTURE, placementSent.data);
  if (!placementSent.success || picturePlacementProblem(placement, gridType)) {
    placement = STRETCHED_PICTURE;
    placementDropped = true;
    say('came in with its picture stretched across it, as the way its picture was lined up is not one CozyVTT can store.');
  }

  const tokens = ctx.importTokens ? prepareTokens(map.tokens, { gridType, width: map.width, height: map.height }, name, ctx) : [];
  const wallSegments = prepareWalls(map.wallSegments, map, say);
  const lights = prepareLights(map.lights, map, say);

  // Fog whose columns or rows are not the map's would be rebuilt fully hidden
  // the first time it is used, so it is left behind without a word; fog that
  // cannot be read at all is worth mentioning. Its cells are the map's
  // squares whatever cell size is stored, as loadFogState has them: a change
  // of Grid Size leaves the stored one as it was. Squares revealed on another
  // kind of grid, or over a picture that now lies another way, would show
  // players what the GM hid.
  let fogData: Prisma.InputJsonValue | typeof Prisma.JsonNull = Prisma.JsonNull;
  if (map.fogData !== undefined && map.fogData !== null) {
    const held = readFog(map.fogData);
    const fog = ImportFogSchema.safeParse(held && { ...held, cellPx: map.gridSize });
    if (!fog.success) say('reset its fog, which could not be read; every square starts hidden.');
    else if (fog.data.fogCols === map.width && fog.data.fogRows === map.height) {
      if (gridUnknown) say('reset its fog, as it was on another kind of grid; every square starts hidden.');
      else if (placementDropped) say('reset its fog, as its picture lies another way under it; every square starts hidden.');
      else fogData = fog.data;
    }
  }

  const drawings = prepareDrawings([[map.drawings, 'drawings'], [map.annotations, 'annotations']], map, say);

  // A map's picture and spirit layer can only be map pictures, as on Create
  // Map. One the archive names that came in as a token picture or a sound
  // stays in the campaign's library as that, and the map arrives without it.
  const picture = (ref: string | null | undefined, what: string): string | null => {
    const address = ctx.remapAsset(ref);
    if (address && ref && !ctx.isMapPicture(ref)) {
      say(`left out its ${what}, which was not uploaded as a map picture.`);
      return null;
    }
    return address;
  };
  const imageUrl = picture(map.imageAssetRef, 'picture') || '';
  const spiritLayerUrl = picture(map.spiritLayerAssetRef, 'spirit layer picture');
  return {
    tokenCount: tokens.length,
    drawings,
    data: {
      name,
      imageUrl,
      baseLayerUrl: imageUrl,
      spiritLayerUrl,
      width: map.width,
      height: map.height,
      gridSize: map.gridSize,
      ...placement,
      gridType,
      distanceUnit: map.distanceUnit ?? 'ft',
      distancePerCell,
      feetPerSquare: map.feetPerSquare,
      diagonalRule: map.diagonalRule ?? 'flat',
      drawnBackground: map.drawnBackground ?? null,
      tokens: tokens as unknown as Prisma.InputJsonValue,
      // Unused: a map's drawings are rows of MapDrawing.
      annotations: [],
      wallSegments: wallSegments as unknown as Prisma.InputJsonValue,
      fogData,
      lightingEnabled: map.lightingEnabled ?? false,
      // Absent in archives from before 1.5.0: leave the column default, which
      // keeps fog on, as those maps always had it.
      ...(map.fogEnabled !== undefined ? { fogEnabled: map.fogEnabled } : {}),
      ...(map.globalIllumination !== undefined ? { globalIllumination: map.globalIllumination } : {}),
      ...(map.explorationEnabled !== undefined ? { explorationEnabled: map.explorationEnabled } : {}),
      lights: lights as unknown as Prisma.InputJsonValue,
    },
  };
}

/** How many tokens had values written as text for one reason, and whether any went on into traits or was cut. */
interface WrittenTokens {
  tokens: number;
  inTraits: boolean;
  cut: boolean;
}

const wroteNone = (): WrittenTokens => ({ tokens: 0, inTraits: false, cut: false });

/** Where tokens' values were written, in the words of a map's line: "its stat block's notes and traits, as far as the stat block holds them". */
function tokenNotes({ tokens, inTraits, cut }: WrittenTokens): string {
  const one = tokens === 1;
  const whose = one ? 'its stat block\'s' : 'their stat blocks\'';
  return `${whose} notes${inTraits ? ' and traits' : ''}${cut ? `, as far as ${one ? 'the stat block holds' : 'the stat blocks hold'} them` : ''}`;
}

/**
 * The entries of a list of an archive's, each taken out of it as it comes, so
 * that what is made of them takes the place of what they were made from. Held
 * whole beside it, the largest map would take twice its room.
 */
export function* takenFrom<Entry>(list: Entry[]): Generator<Entry> {
  const entries: Array<Entry | undefined> = list.splice(0);
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i] as Entry;
    entries[i] = undefined;
    yield entry;
  }
}

/** A map's tokens, each held to what the token routes store. */
function prepareTokens(
  raw: unknown,
  map: PositionedMap,
  mapName: string,
  ctx: MapContext
): PlacedToken[] {
  const { report } = ctx;
  const say = (what: string) => report.warn(`Map "${label(mapName, `Map ${ctx.index + 1}`)}": ${what}`);
  const where = `"${label(mapName, `Map ${ctx.index + 1}`)}"`;
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    say('left out its tokens, which could not be read.');
    return [];
  }

  // A map holds as many tokens as the app lets one hold, the first in its list.
  const past = raw.length - MAP_LIMITS.maxTokens;
  if (past > 0) {
    raw.length = MAP_LIMITS.maxTokens;
    report.skip(
      'token',
      `${count(past, 'token')} on ${where}`,
      `A map can hold ${MAP_LIMITS.maxTokens.toLocaleString('en-US')} tokens. These were the last in its list.`
    );
  }

  const tally = { names: 0, notes: 0, statBlocks: 0, statBlocksDropped: 0, moved: 0, pictures: 0 };
  // Tokens whose values were written as text, by why, and whether any went on into traits or was cut.
  const written = { asText: wroteNone(), noPlace: wroteNone(), partly: wroteNone() };
  const tokens: PlacedToken[] = [];
  for (const entry of takenFrom(raw)) {
    const fit = fitWithValues(ImportTokenSchema, entry, ctx.carriedPackage ?? null, ctx.campaignSystem);
    let fitted = fit.fitted;
    if (fit.why !== null) {
      const into = written[fit.why.kind === 'noPlace' ? 'noPlace' : fit.why.kind === 'partlyKept' || fit.why.kind === 'noneKept' ? 'partly' : 'asText'];
      into.tokens++;
      into.inTraits ||= fit.why.inTraits;
      into.cut ||= fit.why.cut;
    }
    // A stat block that cannot be made to fit costs the token only it.
    if (!fitted.ok && fitted.issue.path[0] === 'statBlock' && entry !== null && typeof entry === 'object') {
      fitted = fitToSchema(ImportTokenSchema, { ...entry, statBlock: null });
      if (fitted.ok) tally.statBlocksDropped++;
    }
    if (!fitted.ok) {
      const name = entry !== null && typeof entry === 'object' ? (entry as Record<string, unknown>).name : undefined;
      report.skip('token', `"${label(name, 'Unnamed token')}" on ${where}`, describeIssue(fitted.issue));
      continue;
    }
    const cutFields = new Set(fitted.cut.map((path) => path[0]));
    if (cutFields.has('name')) tally.names++;
    if (cutFields.has('notes')) tally.notes++;
    if (cutFields.has('statBlock')) tally.statBlocks++;

    const token = fitted.value;
    // The position the map takes, as the token routes ask it. One kept to a
    // thousandth of a cell and no more has not moved.
    const { position } = positionOnMap(map, token.position, token.size);
    if (position.x !== roundPosition(token.position.x) || position.y !== roundPosition(token.position.y)) tally.moved++;

    // A token's picture can only be a token picture, as on the token routes.
    // One the archive names that came in as a map picture or a sound stays
    // in the campaign's library as that, and the token arrives without it.
    let imageUrl = ctx.remapAsset(token.imageUrl) || '';
    if (imageUrl && token.imageUrl && !ctx.isTokenPicture(token.imageUrl)) {
      imageUrl = '';
      tally.pictures++;
    }

    tokens.push({
      ...token,
      // No temporary hit points where its stat block keeps none, as the token routes keep them.
      hp: hitPointsKept(token.hp, ctx.campaignSystem, token.statBlock),
      id: randomUUID(),
      imageUrl,
      position,
      characterId: null,
      controlledBy: null,
    });
  }

  // And as much as its tokens may hold together.
  const fit = tokensThatFit(tokens);
  if (fit < tokens.length) {
    report.skip(
      'token',
      `${count(tokens.length - fit, 'token')} on ${where}`,
      'With their notes and stat blocks, these are more than the tokens of one map can hold together. They were the last in its list.'
    );
    tokens.length = fit;
  }

  if (tally.names) say(`shortened the names of ${count(tally.names, 'token')} to 200 characters.`);
  if (tally.notes) say(`shortened the notes of ${count(tally.notes, 'token')} to 5,000 characters.`);
  if (tally.statBlocks) say(`shortened text or lists in the stat blocks of ${count(tally.statBlocks, 'token')} to what the app keeps.`);
  if (tally.statBlocksDropped) {
    say(`left the stat block off ${count(tally.statBlocksDropped, 'token')}, which the app cannot store; ${tally.statBlocksDropped === 1 ? 'the token was' : 'the tokens were'} kept.`);
  }
  if (written.asText.tokens) {
    const one = written.asText.tokens === 1;
    say(`wrote the values of ${count(written.asText.tokens, 'token')} into ${tokenNotes(written.asText)}, as ${one ? 'its' : 'their'} game system is not this campaign's, is not installed here, or the values do not fit it; ${one ? 'that stat block names' : 'those stat blocks name'} no game system.`);
  }
  if (written.noPlace.tokens) {
    const one = written.noPlace.tokens === 1;
    say(`wrote the values of ${count(written.noPlace.tokens, 'token')} into ${tokenNotes(written.noPlace)}, as ${one ? 'its' : 'their'} game system has no place for them.`);
  }
  if (written.partly.tokens) {
    const one = written.partly.tokens === 1;
    say(`kept the values of ${count(written.partly.tokens, 'token')} that ${one ? 'its' : 'their'} game system as installed here takes, and wrote the rest into ${tokenNotes(written.partly)}.`);
  }
  if (tally.moved) say(`moved ${count(tally.moved, 'token')} ${map.gridType === 'square' ? 'onto whole squares inside the map' : 'inside the map'}.`);
  if (tally.pictures) {
    const one = tally.pictures === 1;
    say(`left out the ${one ? 'picture' : 'pictures'} of ${count(tally.pictures, 'token')}, which ${one ? 'was' : 'were'} not uploaded as ${one ? 'a token picture' : 'token pictures'}.`);
  }
  return tokens;
}

type MapGeometry = { width: number; height: number; gridSize: number };

/**
 * A map's walls and doors, each as the wall routes store one, with a new
 * id: ids from an archive were never checked, and two walls sharing one
 * were each edited and deleted as the other. An end held as text or null is
 * first read as the number it gives (wallAsRead), as a map's own walls are.
 */
function prepareWalls(raw: unknown, map: MapGeometry, say: (what: string) => void): unknown[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    say('left out its walls, which could not be read.');
    return [];
  }
  const walls: z.infer<typeof WallSegmentSchema>[] = [];
  const left = { invalid: 0, outside: 0, over: 0 };
  for (const stored of takenFrom(raw)) {
    const [entry] = wallEntriesAsRead([stored]);
    const parsed = WallSegmentSchema.safeParse({ ...(entry !== null && typeof entry === 'object' ? entry : {}), id: randomUUID() });
    if (!parsed.success) left.invalid++;
    else if (!wallWithinMap(parsed.data, map)) left.outside++;
    else if (walls.length === MAX_WALL_SEGMENTS) left.over++;
    else walls.push(parsed.data);
  }
  if (left.invalid) say(`left out ${count(left.invalid, 'wall or door', 'walls or doors')} the app cannot store.`);
  if (left.outside) say(`left out ${count(left.outside, 'wall or door', 'walls or doors')} more than ${GEOMETRY_MARGIN_SQUARES} squares outside the map.`);
  if (left.over) {
    say(`left out the last ${count(left.over, 'wall or door', 'walls or doors')}: a map can hold ${MAX_WALL_SEGMENTS.toLocaleString('en-US')}.`);
  }
  return walls;
}

/**
 * A drawing ready to be written, without its map, id, author and time, and
 * the share of the markup layer it goes back to: the GM's is written as the
 * importing GM's, the players' with no author.
 */
export type PreparedDrawing = Omit<Prisma.MapDrawingCreateManyInput, 'id' | 'mapId' | 'authorId' | 'createdAt' | 'pattern' | 'stamp'> & {
  share: MarkupShare;
};

/** A share by the name an import's warnings give it. */
const SHARE_NAMES: Record<MarkupShare, string> = { GM: "the GM's share", PLAYERS: "the players' share" };

/**
 * A map's drawings, from its file's `drawings`, where an export writes
 * them, and its `annotations`, which an export writes empty: releases up
 * to 1.5.4 store an archive's annotations and send them to every member,
 * so a drawing for the GM alone must never be there. Each entry of either
 * is held to what `drawing:add` stores and to the region the map's walls
 * may reach, and goes back to the share of the markup layer it names
 * (archiveShare), each share held to its room (markupLimitReached).
 * Archives from before drawings existed carry `[]` in `annotations`, and
 * some carried records of another shape, which nothing drew; what is not a
 * drawing is left out and counted.
 */
function prepareDrawings(sources: Array<[unknown, string]>, map: MapGeometry, say: (what: string) => void): PreparedDrawing[] {
  const lists: unknown[][] = [];
  for (const [raw, what] of sources) {
    if (raw === undefined || raw === null) continue;
    if (Array.isArray(raw)) lists.push(raw);
    else say(`left out its ${what}, which could not be read.`);
  }
  const entries = (function* () { for (const list of lists) yield* takenFrom(list); })();
  const drawings: PreparedDrawing[] = [];
  const left = { invalid: 0, outside: 0 };
  const shares = {
    GM: { drawings: 0, points: 0, overCount: 0, overPoints: 0 },
    PLAYERS: { drawings: 0, points: 0, overCount: 0, overPoints: 0 },
  };
  for (const entry of entries) {
    const parsed = NewDrawingSchema.safeParse(entry);
    if (!parsed.success) {
      left.invalid++;
      continue;
    }
    if (drawingOutsideMap(parsed.data.points, map)) {
      left.outside++;
      continue;
    }
    const share = archiveShare(entry, parsed.data.audience);
    const held = shares[share];
    const limit = markupLimitReached({ share, drawings: held.drawings, points: held.points }, parsed.data.points.length);
    if (limit === 'drawings') held.overCount++;
    else if (limit === 'points') held.overPoints++;
    else {
      held.drawings++;
      held.points += parsed.data.points.length;
      // Each point as long as it is: the check leaves room for 17 numbers in it.
      drawings.push({ ...parsed.data, points: parsed.data.points.map(([x, y]) => [x, y]), share });
    }
  }
  if (left.invalid) say(`left out ${count(left.invalid, 'drawing')} the app cannot store.`);
  if (left.outside) say(`left out ${count(left.outside, 'drawing')} more than ${GEOMETRY_MARGIN_SQUARES} squares outside the map.`);
  for (const share of [...MARKUP_SHARES].reverse()) {
    const { overCount, overPoints } = shares[share];
    const room = DRAWING_LIMITS.markupShares[share];
    if (overCount) {
      say(`left out the last ${count(overCount, 'drawing')} of ${SHARE_NAMES[share]}: each share of a map's markup layer holds ${room.drawings.toLocaleString('en-US')}.`);
    }
    if (overPoints) {
      say(`left out ${count(overPoints, 'drawing')} of ${SHARE_NAMES[share]} past the ${room.points.toLocaleString('en-US')} points each share of a map's markup layer holds.`);
    }
  }
  return drawings;
}

/** A map's lights, each as the light routes store one, with a new id, and read first as a map's own are (lightAsRead). */
function prepareLights(raw: unknown, map: MapGeometry, say: (what: string) => void): unknown[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    say('left out its lights, which could not be read.');
    return [];
  }
  const lights: z.infer<typeof LightSourceSchema>[] = [];
  const left = { invalid: 0, outside: 0, over: 0 };
  for (const stored of takenFrom(raw)) {
    const [entry] = lightEntriesAsRead([stored]);
    const parsed = LightSourceSchema.safeParse({ ...(entry !== null && typeof entry === 'object' ? entry : {}), id: randomUUID() });
    if (!parsed.success) left.invalid++;
    else if (!lightWithinMap(parsed.data, map)) left.outside++;
    else if (lights.length === MAX_LIGHT_SOURCES) left.over++;
    else lights.push(parsed.data);
  }
  if (left.invalid) say(`left out ${count(left.invalid, 'light')} the app cannot store.`);
  if (left.outside) say(`left out ${count(left.outside, 'light')} more than ${GEOMETRY_MARGIN_SQUARES} squares outside the map.`);
  if (left.over) say(`left out the last ${count(left.over, 'light')}: a map can hold ${MAX_LIGHT_SOURCES}.`);
  return lights;
}

// ── Game systems ────────────────────────────────────────────────────────────

/**
 * The game system an archive names, or null with a word in the report when
 * it is not one this server supports. `whose` begins the report's sentence:
 * "The campaign's", or `Creature "Wolf": its`. A system's value from an
 * older version is read as its new one. The value of the unreleased system
 * the database enum held until 1.7.0, which an archive made from a row
 * stored with it names, is reported with `noLongerSupported` instead, which
 * does not repeat it.
 */
export function importedGameSystem(
  value: unknown,
  whose: string,
  noLongerSupported: string,
  report: ImportReport,
): z.infer<typeof ImportGameSystemSchema> | null {
  const parsed = ImportGameSystemSchema.safeParse(value);
  if (parsed.success) return parsed.data ?? null;
  if (value === RETIRED_GAME_SYSTEM) {
    report.warn(noLongerSupported);
    return null;
  }
  const named = typeof value === 'string' ? ` "${label(value, '')}"` : '';
  report.warn(`${whose} game system${named} is not one this server knows, so it was imported with none.`);
  return null;
}

// ── Creatures and token templates ───────────────────────────────────────────

export interface LibraryContext {
  /** The game system the campaign is imported with, the only package a creature row or a stat block may name. */
  campaignSystem: string | null;
  remapAsset: (ref: string | null | undefined) => string | null;
  /** Whether the asset the archive names `ref` was imported as a token picture. */
  isTokenPicture: (ref: string) => boolean;
  report: ImportReport;
  /** The package the archive carries for its campaign, whose labels name values written into notes. */
  carriedPackage?: SystemPackage | null;
}

/**
 * A creature's or template's picture, as the routes take one: only a token
 * picture. Any other the archive names stays in the campaign's library as
 * what it was uploaded as, and the item arrives without it.
 */
function libraryPicture(ref: string | null | undefined, ctx: LibraryContext, whose: string): string | null {
  const address = ctx.remapAsset(ref);
  if (address && ref && !ctx.isTokenPicture(ref)) {
    ctx.report.warn(`${whose}: left out its picture, which was not uploaded as a token picture.`);
    return null;
  }
  return address;
}

/** The fields of a creature or template, in words, for the report. */
const FIELD_WORDS: Record<string, string> = {
  name: 'name',
  challengeRating: 'challenge rating',
  creatureType: 'creature type',
  alignment: 'alignment',
  notes: 'notes',
};

/** Say which of an item's fields were cut, apart from its stat block. */
function sayCut(cut: PropertyKey[][], say: (what: string) => void): void {
  const fields = [...new Set(cut.map((path) => String(path[0])))].filter((field) => field !== 'statBlock');
  if (fields.length > 0) say(`shortened its ${fields.map((f) => FIELD_WORDS[f] ?? f).join(', ')} to the length the app keeps.`);
  if (cut.some((path) => path[0] === 'statBlock')) say('shortened text or lists in its stat block to what the creature editor keeps.');
}

type CreatureRow = Omit<Prisma.CreatureTemplateCreateManyInput, 'id' | 'createdById' | 'campaignId'>;

/**
 * The game system a creature from the archive is stored under: a system
 * CozyVTT ships as importedGameSystem reads it, or a package installed
 * here only when the campaign is imported on it, its stat block's values
 * kept or written into its notes. A creature names no other package (a
 * creature row holds its package against removal): one named is imported
 * with none, said in the same words for a package installed here, disabled
 * or not, as for one that is not.
 */
function creatureRowSystem(value: unknown, whose: string, ctx: LibraryContext): string | null {
  if (typeof value === 'string' && value === ctx.campaignSystem && heldPackage(value) !== undefined) return value;
  if (namesAnotherPackage(value, ctx.campaignSystem)) {
    ctx.report.warn(`${whose}: its game system "${label(value, '')}" is not this campaign's, so it was imported with none.`);
    return null;
  }
  return importedGameSystem(value, `${whose}: its`, `${whose}: its game system is no longer supported, so it was imported with none.`, ctx.report) ?? null;
}

/**
 * A custom creature from the archive, held to what the creature editor
 * saves, or null when it has no stat block the app can store; it is then
 * listed with the reason.
 */
export function prepareCreature(raw: unknown, ctx: LibraryContext): CreatureRow | null {
  const fallback = 'Unnamed creature';
  const rawName = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>).name : undefined;
  const { fitted, why } = fitWithValues(CreatureTemplateSchema, raw, ctx.carriedPackage ?? null, ctx.campaignSystem);
  if (!fitted.ok) {
    ctx.report.skip('creature', label(rawName, fallback), describeIssue(fitted.issue));
    return null;
  }
  const c = fitted.value;
  const whose = `Creature "${label(c.name, fallback)}"`;
  sayCut(fitted.cut, (what) => ctx.report.warn(`${whose}: ${what}`));
  if (why !== null) ctx.report.warn(`${whose}: ${valuesAsTextSentence(why)}`);
  return {
    name: c.name,
    gameSystem: creatureRowSystem(c.gameSystem, whose, ctx),
    source: 'custom',
    challengeRating: c.challengeRating || null,
    creatureType: c.creatureType || null,
    alignment: c.alignment || null,
    imageUrl: libraryPicture(c.imageAssetRef, ctx, whose),
    statBlock: c.statBlock as Prisma.InputJsonValue,
    size: (c.size || { width: 1, height: 1 }) as Prisma.InputJsonValue,
    disposition: c.disposition || 'hostile',
    displayMode: c.displayMode || 'pog',
  };
}

type TokenTemplateRow = Omit<Prisma.TokenTemplateCreateManyInput, 'id' | 'createdById' | 'campaignId'>;

/**
 * A token template from the archive, held to what the template routes
 * save, or null when it cannot be stored; it is then listed with the
 * reason. A stat block that cannot be made to fit is left off on its own.
 */
export function prepareTokenTemplate(raw: unknown, ctx: LibraryContext): TokenTemplateRow | null {
  const fallback = 'Unnamed template';
  const rawName = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>).name : undefined;
  const fit = fitWithValues(TokenTemplateImportSchema, raw, ctx.carriedPackage ?? null, ctx.campaignSystem);
  let fitted = fit.fitted;
  let droppedStatBlock = false;
  if (!fitted.ok && fitted.issue.path[0] === 'statBlock' && raw !== null && typeof raw === 'object') {
    fitted = fitToSchema(TokenTemplateImportSchema, { ...raw, statBlock: null });
    droppedStatBlock = fitted.ok;
  }
  if (!fitted.ok) {
    ctx.report.skip('tokenTemplate', label(rawName, fallback), describeIssue(fitted.issue));
    return null;
  }
  const t = fitted.value;
  const whose = `Token template "${label(t.name, fallback)}"`;
  sayCut(fitted.cut, (what) => ctx.report.warn(`${whose}: ${what}`));
  if (fit.why !== null) ctx.report.warn(`${whose}: ${valuesAsTextSentence(fit.why)}`);
  if (droppedStatBlock) ctx.report.warn(`${whose}: left off its stat block, which the app cannot store; the template was kept.`);
  return {
    name: t.name,
    imageUrl: libraryPicture(t.imageAssetRef, ctx, whose),
    type: t.type || 'object',
    disposition: t.disposition || null,
    displayMode: t.displayMode || 'pog',
    size: (t.size || { width: 1, height: 1 }) as Prisma.InputJsonValue,
    notes: t.notes || null,
    hp: t.hp ? (hitPointsKept(t.hp, ctx.campaignSystem, t.statBlock) as Prisma.InputJsonValue) : Prisma.JsonNull,
    showHpBar: t.showHpBar ?? false,
    statBlock: t.statBlock ? (t.statBlock as Prisma.InputJsonValue) : Prisma.JsonNull,
    sightRadius: t.sightRadius ?? null,
  };
}
