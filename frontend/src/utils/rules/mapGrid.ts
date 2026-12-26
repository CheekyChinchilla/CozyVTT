/**
 * rules/mapGrid.ts
 * How a map is laid out, and how far one of its cells is.
 *
 * ---------------------------------------------------------------------------
 * DUPLICATED FILE: these two copies must stay byte-for-byte identical:
 *   frontend/src/utils/rules/mapGrid.ts
 *   backend/src/utils/rules/mapGrid.ts
 * ---------------------------------------------------------------------------
 * A parity test in the backend suite (__tests__/mapGrid.test.ts) compares the
 * two files and fails on any difference. Edit one, copy it to the other.
 *
 * The server checks what a map stores against the lists here, and the page
 * offers them. The limits of a map's scale are in mapLimits.ts, which both
 * projects hold too, and which takes those of the whole number from here.
 */

/** The kinds of grid made of hexes: in rows with their points up, and in columns with a flat side up. */
export const HEX_GRID_TYPES = ['hex-rows', 'hex-columns'] as const;
export type HexLayout = (typeof HEX_GRID_TYPES)[number];

/**
 * How a map may be laid out, as it is stored. `square`: a grid of squares,
 * and a token stands on a whole square. `none`: no grid; a token stands
 * anywhere, and its position may hold a fraction of a cell. On hexes it may
 * hold one too: the page puts a token on a hex, and the server stores where.
 */
export const GRID_TYPES = ['square', 'none', ...HEX_GRID_TYPES] as const;
export type GridType = (typeof GRID_TYPES)[number];

/**
 * How far a grid goes, across and down, before it repeats, in cells: on
 * hexes one of them along a line, and two lines from line to line. An offset
 * of the map's picture stays under it.
 */
export const GRID_REPEAT: Record<GridType, { x: number; y: number }> = {
  square: { x: 1, y: 1 },
  none: { x: 1, y: 1 },
  'hex-rows': { x: 1, y: Math.sqrt(3) },
  'hex-columns': { x: Math.sqrt(3), y: 1 },
};

/**
 * The middle of a map's first hex, in cells from the map's top left corner:
 * the hex touches its top and its left edge. The pattern turned half way
 * round about any hex's middle is itself.
 */
export const FIRST_HEX_MIDDLE: Record<HexLayout, { x: number; y: number }> = {
  'hex-rows': { x: 0.5, y: 1 / Math.sqrt(3) },
  'hex-columns': { x: 1 / Math.sqrt(3), y: 0.5 },
};

/** The units a map's distances may be shown in: feet, metres, miles and kilometres. */
export const DISTANCE_UNITS = ['ft', 'm', 'mi', 'km'] as const;
export type DistanceUnit = (typeof DISTANCE_UNITS)[number];

/**
 * The kind of grid and the unit a stored map is read as. One this version
 * does not know, left by a later one, is read as squares and as feet, which
 * is what a map starts with, so the map and its forms still open.
 */
export function gridTypeOf(stored: string | null | undefined): GridType {
  return GRID_TYPES.find((known) => known === stored) ?? 'square';
}
export function distanceUnitOf(stored: string | null | undefined): DistanceUnit {
  return DISTANCE_UNITS.find((known) => known === stored) ?? 'ft';
}

/**
 * One side of a token's position, in cells, as a map that is not square
 * keeps it: to a thousandth of a cell. The page rounds before it sends and
 * the server before it stores, so a token settles where it was put down.
 */
export function roundPosition(cells: number): number {
  return Math.round(cells * 1000) / 1000;
}

/** The smallest and largest whole number a map's scale may be in `feetPerSquare`. */
export const WHOLE_SCALE_LIMITS = { min: 1, max: 100 } as const;

/**
 * The whole number stored beside a decimal scale, for programs that know only
 * `feetPerSquare`: the nearest one to it that field may hold.
 */
export function feetBesideDistance(distancePerCell: number): number {
  return Math.min(WHOLE_SCALE_LIMITS.max, Math.max(WHOLE_SCALE_LIMITS.min, Math.round(distancePerCell)));
}

/** The two fields a map's scale is stored in. */
export interface ScaleFields {
  feetPerSquare: number;
  distancePerCell: number | null;
}

/**
 * A map with its two scale fields in step, as every save writes them:
 * `feetPerSquare` is what feetBesideDistance gives for a decimal scale. Where
 * it is another number it was saved later, by a version that knows no decimal
 * scale and left that one behind, so it is the scale and the decimal one is
 * dropped, as a save of a whole number alone drops it. The server sends and
 * exports a map through this, and an edit stores what it gives.
 */
export function scaleInStep<T extends ScaleFields>(map: T): T {
  const { feetPerSquare, distancePerCell } = map;
  if (distancePerCell === null || feetBesideDistance(distancePerCell) === feetPerSquare) return map;
  return { ...map, distancePerCell: null };
}

/** How far one cell of a map is, and the short name of the unit it is in. */
export interface MapScale {
  perCell: number;
  unit: DistanceUnit;
}

/**
 * A map's scale: the decimal one where it is set, the whole one otherwise,
 * and where the two are not in step (scaleInStep). This is the one place they
 * are read. `feetPerSquare` is in the map's unit whatever its name says.
 */
export function mapScale(map: ScaleFields & { distanceUnit: string }): MapScale {
  const { feetPerSquare, distancePerCell } = scaleInStep(map);
  return { perCell: distancePerCell ?? feetPerSquare, unit: distanceUnitOf(map.distanceUnit) };
}
