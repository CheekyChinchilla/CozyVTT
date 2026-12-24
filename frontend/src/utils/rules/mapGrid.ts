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
 * projects hold too.
 */

/**
 * How a map may be laid out, as it is stored. `square`: a grid of squares,
 * and a token stands on a whole square. `none`: no grid; a token stands
 * anywhere, and its position may hold a fraction of a cell.
 */
export const GRID_TYPES = ['square', 'none'] as const;
export type GridType = (typeof GRID_TYPES)[number];

/** The units a map's distances may be shown in: feet, metres, miles and kilometres. */
export const DISTANCE_UNITS = ['ft', 'm', 'mi', 'km'] as const;
export type DistanceUnit = (typeof DISTANCE_UNITS)[number];

/**
 * One side of a token's position, in cells, as a map that is not square
 * keeps it: to a thousandth of a cell. The page rounds before it sends and
 * the server before it stores, so a token settles where it was put down.
 */
export function roundPosition(cells: number): number {
  return Math.round(cells * 1000) / 1000;
}

/** How far one cell of a map is, and the short name of the unit it is in. */
export interface MapScale {
  perCell: number;
  unit: DistanceUnit;
}

/**
 * A map's scale: the decimal one where it is set, the whole one otherwise.
 * This is the one place the two are read. `feetPerSquare` holds a whole
 * number beside a decimal scale, for programs that know only it, and is in
 * the map's unit whatever its name says.
 */
export function mapScale(map: {
  feetPerSquare: number;
  distancePerCell: number | null;
  distanceUnit: DistanceUnit;
}): MapScale {
  return { perCell: map.distancePerCell ?? map.feetPerSquare, unit: map.distanceUnit };
}
