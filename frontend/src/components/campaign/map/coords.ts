// ============================================
// Map coordinates and the grid
//
// The one place that turns a pointer into a position, a position into pixels,
// and a point into the nearest part of the grid. gridArithmetic.test.ts fails
// on grid arithmetic written anywhere else in the map's code. Where the hexes
// of a map are is hexGrid.ts's to say, and this asks it.
//
// The map deliberately uses TWO Y conventions. This is not a bug, and the
// difference is why this module exists:
//
//   • Token positions are BOTTOM-LEFT origin: y 0 is the bottom row. That is
//     the tabletop convention, and `token.position.y` is persisted that way
//     in every map's token JSON.
//
//   • Canvas pixels and fog rows are TOP-LEFT origin, because that is what a
//     2D context uses and because fog is a raster indexed row-major from the
//     top (`row * fogCols + col`). Walls, lights and drawings are stored so.
//
// Getting the off-by-one or the direction wrong puts a token or a fog cell in
// the mirror-image row, which is easy to write and hard to spot, so both
// directions go through the named, tested helpers below.
//
// Pure: no React, no canvas.
// ============================================

import type { CampaignMap, Position, Size } from '@/types';
import type { FogState } from '@/types/walls';
import { gridTypeOf, HEX_GRID_TYPES, roundPosition, type GridType, type HexLayout } from '@/utils/rules/mapGrid';
import { centreCell, clampTokenPosition, footprintOf, placeOf, sizeInCells, type CentredToken } from '@/utils/tokenCentre';
import type { ArrowKey, PxRect } from './gridUnits';
import { hexAt, hexCentre, hexesUnder, hexesWithRoom, hexOfToken, hexSidePx, isFreeStand, nearestFreeStand, nearestHexCentre, nearestHexCorner, standAfterSteps, standPosition, standWithin, type Hex, type HexMap } from './hexGrid';
import type { Point } from './mapGeometry';

export { gridSquaresToPx, pxToGridSquares, type ArrowKey, type PxRect } from './gridUnits';

/** A map's grid, which every conversion here is made by. */
export interface MapGrid {
  type: GridType;
  /** The side of a cell, in map pixels. */
  cellPx: number;
  /** The map's width and height, in cells. */
  cols: number;
  rows: number;
}

/** A grid's kind and cells, for what is worked out in positions alone. */
export type GridCells = Omit<MapGrid, 'cellPx'>;

const ONE_CELL: Size = { width: 1, height: 1 };

/** Whether this kind of map is one of hexes. */
export const isHex = (type: GridType): type is HexLayout => HEX_GRID_TYPES.some((hex) => hex === type);

/** Whether a position on this kind of map may hold a fraction of a cell, and is not a whole square's: with no grid, and on hexes. */
export const takesFractions = (type: GridType): boolean => type === 'none' || isHex(type);

/** Whether a token goes exactly where it is put on this kind of map, and not onto a square or a hex. */
export const standsAnywhere = (type: GridType): boolean => type === 'none';

/** Whether a map of this kind has lines to draw and to snap to, of squares or of hexes, and so the switches for them. */
export const hasGridLines = (type: GridType): boolean => type !== 'none';

/** The fields of a stored map its grid is made from. */
export type GridOfMap = Pick<CampaignMap, 'width' | 'height' | 'gridSize' | 'gridType'>;

/** The fields its cells are, for what needs no pixels. */
export type CellsOfMap = Omit<GridOfMap, 'gridSize'>;

/** The cells of a map, as it is stored: where its kind of grid is read. */
export function mapCells(map: CellsOfMap): GridCells {
  return { type: gridTypeOf(map.gridType), cols: map.width, rows: map.height };
}

/** The grid of a map, as it is stored. */
export function mapGrid(map: GridOfMap): MapGrid {
  return { ...mapCells(map), cellPx: map.gridSize };
}

/**
 * Convert a Y between bottom-left and top-left row indexing.
 *
 * The operation is its own inverse — applying it twice returns the input —
 * so one function serves both directions.
 */
export function flipGridY(gridY: number, mapHeight: number): number {
  return mapHeight - 1 - gridY;
}

/**
 * Top pixel edge of a token's box.
 *
 * A token occupies `heightInCells` rows *upward* from its grid position, so
 * its top edge is that many rows above the position's own row.
 */
export function gridYToTopPx(
  gridY: number,
  heightInCells: number,
  mapHeight: number,
  gridSize: number
): number {
  return (mapHeight - gridY - heightInCells) * gridSize;
}

/** Centre pixel Y of a token's box — for glows, vision sources and labels. */
export function gridYToCentrePx(
  gridY: number,
  heightInCells: number,
  mapHeight: number,
  gridSize: number
): number {
  return (mapHeight - gridY - heightInCells / 2) * gridSize;
}

/** Row-major index of a fog cell. */
export function fogCellIndex(col: number, row: number, fog: Pick<FogState, 'fogCols'>): number {
  return row * fog.fogCols + col;
}

/**
 * Which fog cell a map-pixel point falls in. Map pixels are already top-left
 * origin, so this needs no flip — that is exactly why the fog selection tool
 * works in pixels rather than grid coords.
 *
 * Returns null when the point is outside the map, so callers clamp or bail
 * rather than computing an index that silently wraps to the wrong row.
 */
export function mapPxToFogCell(
  x: number,
  y: number,
  fog: FogState
): { col: number; row: number; index: number } | null {
  const col = Math.floor(x / fog.cellPx);
  const row = Math.floor(y / fog.cellPx);
  if (col < 0 || col >= fog.fogCols || row < 0 || row >= fog.fogRows) return null;
  return { col, row, index: fogCellIndex(col, row, fog) };
}

/** The fog cell a token is judged by, as a row-major index: the one the server judges it by (centreCell), or null for one with no place. */
export function tokenFogCell(cells: Pick<MapGrid, 'cols' | 'rows'>, position: Position, size: Size): number | null {
  return centreCell({ position, size }, { width: cells.cols, height: cells.rows });
}

/** A cell of the map: its fog index, and its position as a token's is counted. */
export interface MapCell { index: number; position: Position }

/** The cells a token at a position covers any of, and those up to `reach` cells about it; none off the map. */
export function cellsUnder(cells: Pick<MapGrid, 'cols' | 'rows'>, position: Position, size: Size, reach = 0): MapCell[] {
  const first = (from: number) => Math.max(0, Math.floor(roundPosition(from - reach)));
  const past = (from: number, length: number, limit: number) => Math.min(limit, Math.ceil(roundPosition(from + length + reach)));
  const found: MapCell[] = [];
  for (let y = first(position.y); y < past(position.y, size.height, cells.rows); y++) {
    for (let x = first(position.x); x < past(position.x, size.width, cells.cols); x++) {
      found.push({ index: fogCellIndex(x, flipGridY(y, cells.rows), { fogCols: cells.cols }), position: { x, y } });
    }
  }
  return found;
}

// ── Positions and pixels ────────────────────────────────────────────────────

/** The size of the whole map, in map pixels. */
export function gridExtentPx(grid: MapGrid): { w: number; h: number } {
  return { w: grid.cols * grid.cellPx, h: grid.rows * grid.cellPx };
}

/**
 * The position under a point of the map. On a map of squares, the whole
 * square it is in, whose left and top edges belong to it; with no grid, or on
 * hexes, the exact point. A point off the map gives a position off it.
 */
export function positionAt(grid: MapGrid, at: Point): Position {
  if (takesFractions(grid.type)) return { x: at.x / grid.cellPx, y: grid.rows - at.y / grid.cellPx };
  return {
    x: Math.floor(at.x / grid.cellPx),
    y: flipGridY(Math.floor(at.y / grid.cellPx), grid.rows),
  };
}

/**
 * The whole square of the map's scale a position is in, for what is counted
 * in squares on every map. A position on a map of squares is one already.
 */
export function squareOf(position: Position): Position {
  return { x: Math.floor(position.x), y: Math.floor(position.y) };
}

/** The rectangle a token covers. */
export function tokenRectPx(grid: MapGrid, position: Position, size: Size): PxRect {
  return {
    x: position.x * grid.cellPx,
    y: gridYToTopPx(position.y, size.height, grid.rows, grid.cellPx),
    w: size.width * grid.cellPx,
    h: size.height * grid.cellPx,
  };
}

/**
 * The middle of the cell at a position. A token's own centre is
 * `tokenCentre` (utils/tokenCentre.ts), which the server shares.
 */
export function cellCentrePx(grid: MapGrid, position: Position): Point {
  return {
    x: (position.x + 0.5) * grid.cellPx,
    y: gridYToCentrePx(position.y, 1, grid.rows, grid.cellPx),
  };
}

/**
 * The point of the map a position stands for, the way back from
 * `positionAt`: on a map of squares the middle of the square, and on any
 * other the point itself.
 */
export function positionPx(grid: MapGrid, position: Position): Point {
  if (!takesFractions(grid.type)) return cellCentrePx(grid, position);
  return { x: position.x * grid.cellPx, y: (grid.rows - position.y) * grid.cellPx };
}

/** The position of a token's middle, in cells as positions are counted; null for one with no place (placeOf). */
export function middleOf(token: CentredToken): Position | null {
  const place = placeOf(token.position);
  if (!place) return null;
  const { width, height } = sizeInCells(token.size);
  return { x: place.x + width / 2, y: place.y + height / 2 };
}

/** The middle of a hex, as a position. */
function hexMiddle(map: HexMap, hex: Hex): Position {
  const { x, y } = hexCentre(map, hex);
  return { x, y: map.rows - y };
}

/**
 * Where an end of a ruler goes from the position under the pointer
 * (positionAt): on hexes to the middle of the hex it is in. On any other map
 * it is there already, on a square or at the exact point.
 */
export function measuredAt(cells: GridCells, at: Position): Position {
  const hexes = hexesOf(cells);
  return hexes ? hexMiddle(hexes, hexAt(hexes, { x: at.x, y: cells.rows - at.y })) : at;
}

/**
 * Where a player's ruler starts: on the square their token stands on, with no
 * grid in the token's middle, and on hexes in the middle of the one it is
 * counted from (hexOfToken); null for one with no place.
 */
export function measuredFrom(cells: GridCells, token: CentredToken): Position | null {
  const hexes = hexesOf(cells);
  if (hexes) {
    const own = hexOfToken(hexes, token);
    return own && hexMiddle(hexes, own);
  }
  return standsAnywhere(cells.type) ? middleOf(token) : placeOf(token.position);
}

/** How far a position is from the map's left and top edges, in cells. */
export function fromEdges(cells: GridCells, at: Position): { across: number; down: number } {
  return { across: at.x, down: cells.rows - at.y };
}

// ── Snapping to the grid ────────────────────────────────────────────────────

/** The nearest grid line to `value`, across or down. */
export function snapToGridLine(value: number, cellPx: number): number {
  return Math.round(value / cellPx) * cellPx;
}

/** The middle of the square `value` is in, across or down. */
export function snapToSquareCentre(value: number, cellPx: number): number {
  return (Math.floor(value / cellPx) + 0.5) * cellPx;
}

/** `snapToGridLine`, kept from 0 to `limit`, the map's far edge in map pixels. */
export function gridLineWithin(value: number, cellPx: number, limit: number): number {
  return Math.min(Math.max(snapToGridLine(value, cellPx), 0), limit);
}

/** `snapToSquareCentre`, kept to the map's squares: the last is the one its far edge, `limit`, ends or cuts. */
export function squareCentreWithin(value: number, cellPx: number, limit: number): number {
  const last = Math.max(Math.ceil(limit / cellPx) - 1, 0);
  return (Math.min(Math.max(Math.floor(value / cellPx), 0), last) + 0.5) * cellPx;
}

/** What a point is snapped to: a corner of the grid, the middle of its square or hex, or the nearer of the two. */
export type SnapTo = 'line' | 'centre' | 'nearer';

/** What a point is snapped by: the grid's kind, and the size of its cells. */
export type SnapGrid = Pick<MapGrid, 'type' | 'cellPx'>;

/** The one of a corner and a middle asked for, for a point near both. */
function snappedTo(to: SnapTo, at: Point, corner: Point, centre: Point): Point {
  if (to === 'line') return corner;
  if (to === 'centre') return centre;
  return Math.hypot(at.x - corner.x, at.y - corner.y) <= Math.hypot(at.x - centre.x, at.y - centre.y) ? corner : centre;
}

/** The part of a grid of squares a point is snapped to, off the map as well as on it, for a tool that keeps to squares on every kind of map. */
export function snapToSquaresPx(cellPx: number, at: Point, to: SnapTo): Point {
  return snappedTo(
    to,
    at,
    { x: snapToGridLine(at.x, cellPx), y: snapToGridLine(at.y, cellPx) },
    { x: snapToSquareCentre(at.x, cellPx), y: snapToSquareCentre(at.y, cellPx) },
  );
}

/**
 * The part of the map's grid a point is snapped to, off the map as well as on
 * it: of a hex on a map of hexes, and of a square on every other. Whether it
 * snaps is the tool's to say.
 */
export function snapPx({ type, cellPx }: SnapGrid, at: Point, to: SnapTo): Point {
  if (!isHex(type)) return snapToSquaresPx(cellPx, at, to);
  const hexes = { type, cellPx };
  return snappedTo(to, at, nearestHexCorner(hexes, at), nearestHexCentre(hexes, at));
}

/** How far apart the two nearest corners of the grid are: the side of a square, or of a hex. */
export function cornersApartPx({ type, cellPx }: SnapGrid): number {
  return isHex(type) ? hexSidePx({ type, cellPx }) : cellPx;
}

/** A point in whole map pixels, as drawings and the ends of walls are kept. */
export function wholePx({ x, y }: Point): Point {
  // Just left of 0, or above it, is 0 and not -0.
  return { x: Math.round(x) || 0, y: Math.round(y) || 0 };
}

// ── Where a token may stand ─────────────────────────────────────────────────

/** The hexes of a map that has them, in cells; null for one of another kind. */
export const hexesOf = (cells: GridCells): HexMap | null => (isHex(cells.type) ? { type: cells.type, cols: cells.cols, rows: cells.rows, cellPx: 1 } : null);

/** The rows, or columns, of whole hexes a map has room for, and the hexes of the first and the second (hexesWithRoom); null for a map of another kind. */
export function hexLinesOf(cells: GridCells): ReturnType<typeof hexesWithRoom> | null {
  const hexes = hexesOf(cells);
  return hexes && hexesWithRoom(hexes);
}

/** The middle of a token of `size` at a position, in cells from the top left, as the hexes are counted. */
const middleIn = (map: HexMap, position: Position, size: Size): Point => ({ x: position.x + size.width / 2, y: map.rows - position.y - size.height / 2 });

/** The place on the hexes nearest to a position, for a token of `size`. */
const ontoHex = (map: HexMap, position: Position, size: Size): Position => standPosition(map, standWithin(map, middleIn(map, position, size), size), size);

/**
 * A position moved so that a token of `size` there is whole on the map; one
 * larger than the map goes to the bottom left. On a map of squares it goes to
 * the nearest whole square first, and on any other it is kept to a thousandth
 * of one. The server does the same in the same order (positionOnMap in its
 * utils/mapTokens.ts), so what is sent is what is stored. It puts nothing on
 * a hex, and leaves a token that stands on one where it is.
 */
export function keptOnMap(cells: GridCells, position: Position, size: Size = ONE_CELL): Position {
  const nearest = takesFractions(cells.type) ? roundPosition : Math.round;
  const kept = { x: nearest(position.x), y: nearest(position.y) };
  return clampTokenPosition(kept, size, { width: cells.cols, height: cells.rows });
}

/**
 * Where a token is carried from: its own position, or on hexes the place on
 * them it is taken to stand, which is its own to the digit for one that
 * stands there. One left between hexes, as when the map was changed to them,
 * is counted from the hex it is said to be on.
 */
export function carriedFrom(cells: GridCells, position: Position, size: Size): Position {
  const hexes = hexesOf(cells);
  return hexes ? ontoHex(hexes, position, size) : position;
}

/**
 * Where a carried token is put down: the pointer's position less `takenBy`,
 * the part of the token it was taken by counted from the token's own
 * position, whole on the map, and on a whole square or a hex where the map
 * has them.
 */
export function carriedPosition(cells: GridCells, at: Position, takenBy: Position, size: Size): Position {
  const put = { x: at.x - takenBy.x, y: at.y - takenBy.y };
  const hexes = hexesOf(cells);
  if (hexes) return ontoHex(hexes, put, size);
  return keptOnMap(cells, standsAnywhere(cells.type) ? put : squareOf(put), size);
}

/** Where a new token of `size` goes when it is dropped at a point: centred on it, or on the square or hex it is in where the map has them. */
export function droppedPosition(cells: GridCells, at: Position, size: Size): Position {
  if (!takesFractions(cells.type)) return keptOnMap(cells, squareOf(at), size);
  const about = { x: at.x - size.width / 2, y: at.y - size.height / 2 };
  const hexes = hexesOf(cells);
  return hexes ? ontoHex(hexes, about, size) : keptOnMap(cells, about, size);
}

/**
 * The position sent with a new token of `size` that nobody dropped, near a
 * point. On hexes it is the nearest place where it is clear of `others`, or
 * with none left the hex the point is in; the server keeps it, unless another
 * token has come to be in its way. On any other map it is the square the point
 * is in, and the server looks for a free one from there.
 */
export function freePosition(cells: GridCells, at: Position, size: Size, others: readonly CentredToken[]): Position {
  const hexes = hexesOf(cells);
  if (!hexes) return clampTokenPosition(squareOf(at), ONE_CELL, { width: cells.cols, height: cells.rows });
  const free = nearestFreeStand(hexes, { x: at.x, y: cells.rows - at.y }, size, others);
  return free ? standPosition(hexes, free, size) : droppedPosition(cells, at, size);
}

/**
 * Where a token goes when it is given another size, for the page to send with
 * it: on hexes, the place nearest to where it stands that the new size can
 * stand; of several as near, as six corners are to a hex's middle, one that
 * leaves it on the hex it is said to be on (hexOfToken), where there is one.
 * The old size does not always lead back from there, so Edit Token remembers
 * the places it had (sizePlaces.ts). Null on any other map, where its bottom
 * left corner stays and the server needs no telling, and for a token with no
 * place (placeOf).
 */
export function resizedPosition(cells: GridCells, token: CentredToken, size: Size): Position | null {
  const hexes = hexesOf(cells);
  const place = placeOf(token.position);
  if (!hexes || !place) return null;
  const old = sizeInCells(token.size);
  // From the hex itself: its place as stored is rounded, which would pick between places as near.
  const stands = standWithin(hexes, middleIn(hexes, place, old), old);
  return standPosition(hexes, standWithin(hexes, stands, size, hexOfToken(hexes, token)), size);
}

/**
 * Where a copy of a token goes: beside it (nextTo) while that is clear of the
 * token itself and of `others`, and else the nearest place to it that is, by
 * whole squares, or on hexes as the server finds one (nearestFreeStand). With
 * none left on the map, beside it all the same.
 */
export function besidePosition(cells: GridCells, from: Position, size: Size, others: readonly CentredToken[] = []): Position {
  const all: readonly CentredToken[] = [{ position: from, size }, ...others];
  const next = nextTo(cells, from, size);
  if (isClearOf(cells, next, size, all)) return next;
  const hexes = hexesOf(cells);
  if (!hexes) return nearestClearStep(cells, from, size, all) ?? next;
  // From the hex itself: its place as stored is rounded, which would pick between places as near.
  const free = nearestFreeStand(hexes, standWithin(hexes, middleIn(hexes, from, size), size), size, all);
  return free ? standPosition(hexes, free, size) : next;
}

/** Whether a token of `size` at a position is in nobody's way: it shares no place with another (footprintsOverlap), or on hexes as the server asks it (isFreeStand). */
function isClearOf(cells: GridCells, position: Position, size: Size, others: readonly CentredToken[]): boolean {
  const hexes = hexesOf(cells);
  if (hexes) return isFreeStand(hexes, { position, size }, others);
  return !others.some((other) => {
    const place = placeOf(other.position);
    if (!place) return false;
    return footprintsOverlap(cells, { position, size }, { position: place, size: sizeInCells(other.size) });
  });
}

/** A side of a map as a copy may be put along it: `count` places a whole square apart, the first of them at `first`. */
interface Steps { first: number; count: number }

/**
 * The places along a side where a token `length` long shares more with
 * another than it may (sharesRoom): from the first one given up to the last,
 * which is not one of them. They are always in a row.
 */
function stepsSharing(cells: GridCells, { first, count }: Steps, length: number, otherFrom: number, otherLength: number): [number, number] {
  const shares = (step: number): boolean => sharesRoom(cells, first + step, length, otherFrom, otherLength);
  let from = Math.min(count, Math.max(0, Math.floor(otherFrom - length - first)));
  let to = Math.max(from, Math.min(count, Math.ceil(otherFrom + otherLength - first) + 1));
  while (from < to && !shares(from)) from++;
  while (to > from && !shares(to - 1)) to--;
  return [from, to];
}

/**
 * The clear place fewest squares from a position, by whole ones from it, the
 * token whole on the map; of several as near, the one furthest right, then
 * the highest. Null where there is none.
 *
 * Each other token takes a rectangle of places, whose corners are marked, and
 * one walk over the places adds the marks up: comparing every place with
 * every token held the page for seconds on a large crowded map.
 */
function nearestClearStep(cells: GridCells, from: Position, size: Size, others: readonly CentredToken[]): Position | null {
  const start = keptOnMap(cells, from, size);
  const covers = footprintOf(size);
  const stepsAlong = (at: number, room: number): Steps => ({ first: at - Math.floor(at), count: Math.floor(at) + Math.floor(room - at) + 1 });
  const across = stepsAlong(start.x, cells.cols - covers.width);
  const up = stepsAlong(start.y, cells.rows - covers.height);
  if (across.count <= 0 || up.count <= 0) return null;

  const stride = across.count + 1;
  const marks = new Int32Array(stride * (up.count + 1));
  for (const other of others) {
    const place = placeOf(other.position);
    if (!place) continue;
    const { width, height } = sizeInCells(other.size);
    const [left, right] = stepsSharing(cells, across, size.width, place.x, width);
    const [bottom, top] = stepsSharing(cells, up, size.height, place.y, height);
    marks[bottom * stride + left] += 1;
    marks[bottom * stride + right] -= 1;
    marks[top * stride + left] -= 1;
    marks[top * stride + right] += 1;
  }

  let best: Position | null = null;
  let bestFar = Infinity;
  for (let y = 0; y < up.count; y++) {
    for (let x = 0; x < across.count; x++) {
      const at = y * stride + x;
      // How many tokens are over this place: what the marks up to it come to.
      marks[at] += (x > 0 ? marks[at - 1] : 0) + (y > 0 ? marks[at - stride] : 0) - (x > 0 && y > 0 ? marks[at - stride - 1] : 0);
      if (marks[at] > 0) continue;
      const position = { x: across.first + x, y: up.first + y };
      const far = Math.round(position.x - start.x) ** 2 + Math.round(position.y - start.y) ** 2;
      if (far > bestFar || (far === bestFar && best && (position.x < best.x || (position.x === best.x && position.y < best.y)))) continue;
      best = position;
      bestFar = far;
    }
  }
  return best && keptOnMap(cells, best, size);
}

/**
 * The place beside a token: on a map of squares, one along and one up from
 * it. With no grid, directly to its right, edge to edge, or to its left where
 * the map has no room on the right. On hexes, the nearest place to its right,
 * and then to its left, where the two share no hex.
 */
function nextTo(cells: GridCells, from: Position, size: Size): Position {
  if (isHex(cells.type)) return besideOnHexes(cells, from, size);
  if (!standsAnywhere(cells.type)) return keptOnMap(cells, { x: from.x + 1, y: from.y + 1 }, size);
  const right = from.x + size.width;
  const left = from.x - size.width;
  return keptOnMap(cells, { x: right + size.width <= cells.cols || left < 0 ? right : left, y: from.y }, size);
}

/**
 * The first place a token as wide as this one can be, by steps to one side,
 * where it shares no hex with it; with none on either side, where the last
 * step ended.
 */
function besideOnHexes(cells: GridCells, from: Position, size: Size): Position {
  let at = from;
  for (const key of ['ArrowRight', 'ArrowLeft'] as const) {
    let before: Position | null = null;
    for (let steps = Math.ceil(Math.max(size.width, size.height)); ; steps++) {
      at = stepFrom(cells, from, key, steps, size);
      if (!footprintsOverlap(cells, { position: from, size }, { position: at, size })) return at;
      // It went no further than the step before: the map ends here.
      if (before && before.x === at.x && before.y === at.y) break;
      before = at;
    }
  }
  return at;
}

/** The position `steps` arrow presses away, each a square's worth or a hex, the token kept whole on the map. Up is a larger y. */
export function stepFrom(cells: GridCells, from: Position, key: ArrowKey, steps: number, size: Size): Position {
  const hexes = hexesOf(cells);
  if (hexes) return standPosition(hexes, standAfterSteps(hexes, middleIn(hexes, from, size), key, steps, size), size);
  const dx = key === 'ArrowLeft' ? -steps : key === 'ArrowRight' ? steps : 0;
  const dy = key === 'ArrowDown' ? -steps : key === 'ArrowUp' ? steps : 0;
  return keptOnMap(cells, { x: from.x + dx, y: from.y + dy }, size);
}

/** How far a token's middle may be from the place it stands on, in cells: a position is kept to a thousandth of one. */
const AS_STORED = 0.002;

/**
 * Whether a point is on one of the hexes a token covers (hexesUnder). Null for
 * a token that stands on none, as one left where it was when the map was
 * changed to hexes, and on any other map: it is drawn away from the hexes it
 * would go to, so where it is is its box's to say.
 */
export function onItsHexes(cells: GridCells, token: CentredToken, at: Position): boolean | null {
  const hexes = hexesOf(cells);
  const place = placeOf(token.position);
  if (!hexes || !place) return null;
  const size = sizeInCells(token.size);
  const middle = middleIn(hexes, place, size);
  const point = { x: at.x, y: cells.rows - at.y };
  // Too far for its hexes and its box alike, which spares the rest for most tokens of a map.
  if (Math.hypot(point.x - middle.x, point.y - middle.y) > Math.max(size.width, size.height) + 1) return false;
  const stand = standWithin(hexes, middle, size);
  if (Math.hypot(stand.x - middle.x, stand.y - middle.y) > AS_STORED) return null;
  const { col, row } = hexAt(hexes, point);
  return hexesUnder(hexes, token).some((hex) => hex.col === col && hex.row === row);
}

/** How much of a square two tokens may share, across or up, and still stand side by side where there is no grid. */
const SHOULDER_ROOM = 0.1;

/** Whether two tokens share more of one side of the map, across or up, than they may (footprintsOverlap); not for a map of hexes. */
const sharesRoom = (cells: GridCells, from: number, length: number, otherFrom: number, otherLength: number): boolean =>
  roundPosition(Math.min(from + length, otherFrom + otherLength) - Math.max(from, otherFrom)) > (standsAnywhere(cells.type) ? SHOULDER_ROOM : 0);

/**
 * Whether two tokens stand in each other's space: on a map of squares, when
 * they cover a square between them, and on one of hexes, a hex (hexesUnder);
 * with no grid, when they share more than a tenth of a square both across and
 * up. What they share is counted to a thousandth, as positions are kept, so a
 * tenth is a tenth wherever they stand.
 */
export function footprintsOverlap(
  cells: GridCells,
  a: { position: Position; size: Size },
  b: { position: Position; size: Size }
): boolean {
  const hexes = hexesOf(cells);
  if (hexes) {
    const under = hexesUnder(hexes, b);
    return hexesUnder(hexes, a).some((hex) => under.some(({ col, row }) => col === hex.col && row === hex.row));
  }
  return sharesRoom(cells, a.position.x, a.size.width, b.position.x, b.size.width)
    && sharesRoom(cells, a.position.y, a.size.height, b.position.y, b.size.height);
}
