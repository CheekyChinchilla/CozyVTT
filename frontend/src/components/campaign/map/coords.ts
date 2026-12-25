// ============================================
// Map coordinates and the grid
//
// The one place that turns a pointer into a position, a position into pixels,
// and a point into the nearest part of the grid. gridArithmetic.test.ts fails
// on grid arithmetic written anywhere else in the map's code.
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
import { gridTypeOf, roundPosition, type GridType } from '@/utils/rules/mapGrid';
import { clampTokenPosition, placeOf, sizeInCells, type CentredToken } from '@/utils/tokenCentre';
import type { Point } from './mapGeometry';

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

/** A rectangle in map pixels, by its top left corner. */
export interface PxRect { x: number; y: number; w: number; h: number }

export type ArrowKey = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight';

const ONE_CELL: Size = { width: 1, height: 1 };

/** Whether a token may stand anywhere on this kind of map, and not on whole squares alone. */
export const standsAnywhere = (type: GridType): boolean => type === 'none';

/** Whether a map of this kind has lines to draw and to snap to, and so the switches for them. */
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

/**
 * The square the centre of a token's box is in, across or up: `from` is the
 * token's position there and `cells` its size. A centre on the line between
 * two squares, as a token of two whole squares has, is in the lower-numbered
 * one.
 */
function centreSquare(from: number, cells: number): number {
  return Math.ceil(from + cells / 2) - 1;
}

/** Fog row containing the centre of a token's box. */
export function gridYToFogRow(gridY: number, heightInCells: number, mapHeight: number): number {
  return flipGridY(centreSquare(gridY, heightInCells), mapHeight);
}

/** Fog column containing the centre of a token's box. X needs no flip. */
export function gridXToFogCol(gridX: number, widthInCells: number): number {
  return centreSquare(gridX, widthInCells);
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

/** The fog cell a token is judged by: the one its centre is in, as a row-major index. */
export function tokenFogCell(cells: Pick<MapGrid, 'cols' | 'rows'>, position: Position, size: Size): number {
  const row = gridYToFogRow(position.y, size.height, cells.rows);
  return fogCellIndex(gridXToFogCol(position.x, size.width), row, { fogCols: cells.cols });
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

/** A length in cells, in map pixels: a radius, a width, a tolerance. */
export function gridSquaresToPx(squares: number, cellPx: number): number {
  return squares * cellPx;
}

/** A length in map pixels, in cells. */
export function pxToGridSquares(px: number, cellPx: number): number {
  return px / cellPx;
}

/** The size of the whole map, in map pixels. */
export function gridExtentPx(grid: MapGrid): { w: number; h: number } {
  return { w: grid.cols * grid.cellPx, h: grid.rows * grid.cellPx };
}

/**
 * The position under a point of the map. On a map of squares, the whole
 * square it is in, whose left and top edges belong to it; with no grid, the
 * exact point. A point off the map gives a position off it.
 */
export function positionAt(grid: MapGrid, at: Point): Position {
  if (standsAnywhere(grid.type)) return { x: at.x / grid.cellPx, y: grid.rows - at.y / grid.cellPx };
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
 * `positionAt`: on a map of squares the middle of the square, and with no
 * grid the point itself.
 */
export function positionPx(grid: MapGrid, position: Position): Point {
  if (!standsAnywhere(grid.type)) return cellCentrePx(grid, position);
  return { x: position.x * grid.cellPx, y: (grid.rows - position.y) * grid.cellPx };
}

/** The position of a token's middle, in cells as positions are counted; null for one with no place (placeOf). */
export function middleOf(token: CentredToken): Position | null {
  const place = placeOf(token.position);
  if (!place) return null;
  const { width, height } = sizeInCells(token.size);
  return { x: place.x + width / 2, y: place.y + height / 2 };
}

/**
 * Where a player's ruler starts: on the square their token stands on, or in
 * the token's middle where there is no grid; null for one with no place.
 */
export function measuredFrom(type: GridType, token: CentredToken): Position | null {
  return standsAnywhere(type) ? middleOf(token) : placeOf(token.position);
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

/** What a point is snapped to: a corner of the grid, the middle of its square, or the nearer of the two. */
export type SnapTo = 'line' | 'centre' | 'nearer';

/**
 * The part of the grid a point is snapped to, off the map as well as on it.
 * A tool that snaps does so to squares of the map's scale on every kind of
 * map; whether it snaps is the tool's to say.
 */
export function snapPx(grid: Pick<MapGrid, 'cellPx'>, at: Point, to: SnapTo): Point {
  const corner = { x: snapToGridLine(at.x, grid.cellPx), y: snapToGridLine(at.y, grid.cellPx) };
  if (to === 'line') return corner;
  const centre = { x: snapToSquareCentre(at.x, grid.cellPx), y: snapToSquareCentre(at.y, grid.cellPx) };
  if (to === 'centre') return centre;
  return Math.hypot(at.x - corner.x, at.y - corner.y) <= Math.hypot(at.x - centre.x, at.y - centre.y) ? corner : centre;
}

// ── Where a token may stand ─────────────────────────────────────────────────

/**
 * A position moved so that a token of `size` there is whole on the map; one
 * larger than the map goes to the bottom left. On a map of squares it goes to
 * the nearest whole square first, and with no grid it is kept to a thousandth
 * of one. The server does the same in the same order (positionOnMap in its
 * utils/mapTokens.ts), so what is sent is what is stored.
 */
export function keptOnMap(cells: GridCells, position: Position, size: Size = ONE_CELL): Position {
  const nearest = standsAnywhere(cells.type) ? roundPosition : Math.round;
  const kept = { x: nearest(position.x), y: nearest(position.y) };
  return clampTokenPosition(kept, size, { width: cells.cols, height: cells.rows });
}

/**
 * Where a carried token is put down: the pointer's position less `takenBy`,
 * the part of the token it was taken by counted from the token's own
 * position, whole on the map, and on a whole square where the map has them.
 */
export function carriedPosition(cells: GridCells, at: Position, takenBy: Position, size: Size): Position {
  const put = { x: at.x - takenBy.x, y: at.y - takenBy.y };
  return keptOnMap(cells, standsAnywhere(cells.type) ? put : squareOf(put), size);
}

/** Where a new token of `size` goes when it is dropped at a point: centred on it, or on the square it is in where the map has them. */
export function droppedPosition(cells: GridCells, at: Position, size: Size): Position {
  if (!standsAnywhere(cells.type)) return keptOnMap(cells, squareOf(at), size);
  return keptOnMap(cells, { x: at.x - size.width / 2, y: at.y - size.height / 2 }, size);
}

/**
 * Where a copy of a token goes: on a map of squares, one along and one up
 * from it. With no grid, directly to its right, edge to edge, or to its left
 * where the map has no room on the right.
 */
export function besidePosition(cells: GridCells, from: Position, size: Size): Position {
  if (!standsAnywhere(cells.type)) return keptOnMap(cells, { x: from.x + 1, y: from.y + 1 }, size);
  const right = from.x + size.width;
  const left = from.x - size.width;
  return keptOnMap(cells, { x: right + size.width <= cells.cols || left < 0 ? right : left, y: from.y }, size);
}

/** The position `steps` arrow presses away, each a square's worth, the token kept whole on the map. Up is a larger y. */
export function stepFrom(cells: GridCells, from: Position, key: ArrowKey, steps: number, size: Size): Position {
  const dx = key === 'ArrowLeft' ? -steps : key === 'ArrowRight' ? steps : 0;
  const dy = key === 'ArrowDown' ? -steps : key === 'ArrowUp' ? steps : 0;
  return keptOnMap(cells, { x: from.x + dx, y: from.y + dy }, size);
}

/** How much of a square two tokens may share, across or up, and still stand side by side where there is no grid. */
const SHOULDER_ROOM = 0.1;

/**
 * Whether two tokens stand in each other's space: on a map of squares, when
 * they cover a square between them; with no grid, when they share more than
 * a tenth of a square both across and up. What they share is counted to a
 * thousandth, as positions are kept, so a tenth is a tenth wherever they stand.
 */
export function footprintsOverlap(
  type: GridType,
  a: { position: Position; size: Size },
  b: { position: Position; size: Size }
): boolean {
  const allowed = standsAnywhere(type) ? SHOULDER_ROOM : 0;
  const shares = (from: number, length: number, otherFrom: number, otherLength: number): boolean =>
    roundPosition(Math.min(from + length, otherFrom + otherLength) - Math.max(from, otherFrom)) > allowed;
  return shares(a.position.x, a.size.width, b.position.x, b.size.width)
    && shares(a.position.y, a.size.height, b.position.y, b.size.height);
}
