// ============================================
// The geometry of a map of hexes, in map pixels
//
// Where the hexes are, which of them a token covers and where one is free is
// in utils/rules/hexPlaces.ts, in cells, which the server holds too: its
// header says how the two layouts lie and which hex a point on an edge is in.
// This is the page's own face of it, from which the rest of the map's code
// takes hexes (coords.ts), and what only the page asks: outlines, neighbours,
// steps, counts and names.
//
// A hex with any of its area in the map's box covers the map; a token may
// stand where its own box is whole on it, or as near as the map leaves it.
//
// Points are in map pixels from the top left, as walls and fog are. A token's
// position, in cells from the bottom left, is taken only by `hexOfToken`,
// `hexesUnder`, `shareHex`, `isFreeStand` and `nearestFreeStand` and given
// only by `standPosition`. `hexSteps` takes either, in cells.
//
// A hex is named by its column and row, which is what a person reads, what an
// arrow key changes by one and what a map's box is filled by. Counting hexes
// needs three axes, which `hexesBetween` works out for itself.
//
// Pure: no React, no canvas.
// ============================================

import type { Position, Size } from '@/types';
import {
  CENTRE_TO_CORNER, centreOn, cornersOf, hasRoom, hexesCovered, hexIn, isFreePlace, keptCentre, LINE_APART, lineOf, middleUnder, nearestFreePlace, NEARLY, nearestSite,
  offsetOf, pointOf, positionAbout, shareHex, siteOf, siteUnder, siteWithRoom, tokenSite, tokensStanding, wholesFrom, type Hex, type HexCells, type Site,
} from '@/utils/rules/hexPlaces';
import { GRID_REPEAT, roundPosition, type HexLayout } from '@/utils/rules/mapGrid';
import type { CentredToken } from '@/utils/tokenCentre';
import { gridSquaresToPx, pxToGridSquares, type ArrowKey, type PxRect } from './gridUnits';
import type { Point } from './mapGeometry';

/** A pattern of hexes: its layout, and the distance between two neighbours' centres in map pixels, above 0. */
export interface HexGrid { type: HexLayout; cellPx: number }

/** The hexes of a map, and its width and height in cells. */
export interface HexMap extends HexGrid, HexCells {}

export type { Hex };

/** How far a point `along` and `across` from a hex's middle is towards its outline, in cells: less than half of one inside, and half of one on it. */
const towardsEdge = (along: number, across: number): number => Math.max(Math.abs(along), Math.abs(along) / 2 + Math.abs(across) * LINE_APART);

const inCells = (grid: HexGrid, at: Point): Point => ({ x: pxToGridSquares(at.x, grid.cellPx), y: pxToGridSquares(at.y, grid.cellPx) });
const inPx = (grid: HexGrid, at: Point): Point => ({ x: gridSquaresToPx(at.x, grid.cellPx), y: gridSquaresToPx(at.y, grid.cellPx) });

// ── Hexes and points ────────────────────────────────────────────────────────

/** A hex's centre. */
export function hexCentre(grid: HexGrid, hex: Hex): Point {
  return inPx(grid, siteOf(grid.type, hex, 'middle').at);
}

/** A hex's outline: its six corners, in order round it. */
export function hexCorners(grid: HexGrid, hex: Hex): Point[] {
  return cornersOf(grid.type, hex).map(({ at }) => inPx(grid, at));
}

/** The hex a point is in, off the map as well as on it. */
export function hexAt(grid: HexGrid, at: Point): Hex {
  return middleUnder(grid.type, inCells(grid, at)).hex;
}

/** The centre of the hex a point is in, which is the nearest one. */
export function nearestHexCentre(grid: HexGrid, at: Point): Point {
  return hexCentre(grid, hexAt(grid, at));
}

/** The nearest point where three hexes meet. Of several as near, the lowest, then the one further right. */
export function nearestHexCorner(grid: HexGrid, at: Point): Point {
  const to = inCells(grid, at);
  return inPx(grid, nearestSite(cornersOf(grid.type, middleUnder(grid.type, to).hex), to).at);
}

/** The length of a hex's side, which is how far its corners are from each other and from its middle. */
export function hexSidePx({ cellPx }: HexGrid): number {
  return gridSquaresToPx(CENTRE_TO_CORNER, cellPx);
}

/** How far the pattern goes before it repeats, across and down, in map pixels: one hex one way, two lines the other (GRID_REPEAT). */
export function hexRepeatPx(grid: HexGrid): { w: number; h: number } {
  const { x, y } = inPx(grid, GRID_REPEAT[grid.type]);
  return { w: x, h: y };
}

/**
 * Where an aim from a hex's centre leaves the hex, as `squareExitPoint`
 * (aoeGeometry.ts) says it of a square: the point goes round the outline with
 * the angle, and never jumps. An angle that is no number gives the centre.
 */
export function hexExitPoint(grid: HexGrid, centre: Point, angleRad: number): Point {
  if (!Number.isFinite(angleRad)) return centre;
  const aim = { x: Math.cos(angleRad), y: Math.sin(angleRad) };
  const { x: along, y: across } = pointOf(grid.type, aim.x, aim.y);
  const reach = gridSquaresToPx(0.5 / towardsEdge(along, across), grid.cellPx);
  return { x: centre.x + aim.x * reach, y: centre.y + aim.y * reach };
}

/** What a person calls a hex: the row, or on `hex-columns` the column, it is in, and its number there, both counted from 1 at the top left. */
export interface HexName { of: 'row' | 'column'; line: number; hex: number }

/** A hex's name. One before the first of its row or column, or in a line before the first, where no token stands, has a 0 in it. */
export function hexName(type: HexLayout, hex: Hex): HexName {
  const { line, place } = lineOf(type, hex);
  return { of: type === 'hex-rows' ? 'row' : 'column', line: line + 1, hex: place + 1 };
}

// ── From hex to hex ─────────────────────────────────────────────────────────

/** The six hexes about one, in order round it. */
export function hexNeighbours(type: HexLayout, hex: Hex): Hex[] {
  const { line, place } = lineOf(type, hex);
  const after = place + offsetOf(line);
  return [
    hexIn(type, line, place + 1),
    hexIn(type, line + 1, after),
    hexIn(type, line + 1, after - 1),
    hexIn(type, line, place - 1),
    hexIn(type, line - 1, after - 1),
    hexIn(type, line - 1, after),
  ];
}

/** How many hexes one is from another: the fewest steps from neighbour to neighbour, 0 for itself. */
export function hexesBetween(type: HexLayout, from: Hex, to: Hex): number {
  // With `place` counted along a slanted axis, a step changes one of three numbers that sum to 0 up and another down.
  const slanted = (hex: Hex) => {
    const { line, place } = lineOf(type, hex);
    return { line, place: place - (line - offsetOf(line)) / 2 };
  };
  const a = slanted(from);
  const b = slanted(to);
  const lines = b.line - a.line;
  const places = b.place - a.place;
  return Math.max(Math.abs(lines), Math.abs(places), Math.abs(lines + places));
}

/**
 * How many hexes a move comes to, between any two points in cells, to the
 * nearest whole one. Between two hexes' centres it is `hexesBetween`. From one
 * corner to another it is never 0, and the same both ways. It is the same with y
 * counted from the top or from the bottom, so positions do as they are.
 */
export function hexSteps(type: HexLayout, from: Point, to: Point): number {
  const { x: along, y: across } = pointOf(type, to.x - from.x, to.y - from.y);
  const lines = across / LINE_APART;
  return Math.round(Math.max(Math.abs(lines), Math.abs(along - lines / 2), Math.abs(along + lines / 2)));
}

/**
 * The hex one press of an arrow goes to. Along a row or a column it is the
 * next one there. To another, it is the one with the same number in it, which
 * is on one side from an even line and on the other from an odd one, so a
 * held key runs straight.
 */
export function hexStep({ col, row }: Hex, key: ArrowKey): Hex {
  switch (key) {
    case 'ArrowLeft': return { col: col - 1, row };
    case 'ArrowRight': return { col: col + 1, row };
    case 'ArrowUp': return { col, row: row - 1 };
    case 'ArrowDown': return { col, row: row + 1 };
  }
}

// ── The hexes of a map ──────────────────────────────────────────────────────

/**
 * Whether a hex has any of its area in a box, both in cells. A hex is the
 * same on either side of its centre, across and down, so it has if and only
 * if the point of the box nearest its centre is inside it.
 */
function hasAreaIn(type: HexLayout, hex: Hex, { x, y, w, h }: PxRect): boolean {
  const { at } = siteOf(type, hex, 'middle');
  const { x: along, y: across } = pointOf(
    type,
    Math.min(Math.max(at.x, x), x + w) - at.x,
    Math.min(Math.max(at.y, y), y + h) - at.y,
  );
  return towardsEdge(along, across) < 0.5 - NEARLY;
}

const boxOf = (map: HexMap): PxRect => ({ x: 0, y: 0, w: map.cols, h: map.rows });

/** Whether any of a hex is on the map. */
export function isHexOnMap(map: HexMap, hex: Hex): boolean {
  return hasAreaIn(map.type, hex, boxOf(map));
}

/** The hexes with any of their area in a box given in cells, line by line; none for a box with no area, or one that is no number. */
function hexesInBox(type: HexLayout, box: PxRect): Hex[] {
  const { x, y, w, h } = box;
  if (![x, y, w, h].every(Number.isFinite) || !(w > 0 && h > 0)) return [];
  const from = pointOf(type, x, y);
  const to = pointOf(type, x + w, y + h);
  const found: Hex[] = [];
  for (const line of wholesFrom(Math.floor((from.y - 2 * CENTRE_TO_CORNER) / LINE_APART), Math.floor(to.y / LINE_APART))) {
    for (const place of wholesFrom(Math.floor(from.x) - 2, Math.floor(to.x))) {
      const hex = hexIn(type, line, place);
      if (hasAreaIn(type, hex, box)) found.push(hex);
    }
  }
  return found;
}

/** The hexes any of which is in a part of the pattern, given in map pixels: those a screen shows, for one. */
export function hexesWithin(grid: HexGrid, area: PxRect): Hex[] {
  const start = inCells(grid, area);
  const size = inCells(grid, { x: area.w, y: area.h });
  return hexesInBox(grid.type, { ...start, w: size.x, h: size.y });
}

/** The hexes that cover a map: every one with any of its area on it. */
export function hexesOfMap(map: HexMap): Hex[] {
  return hexesInBox(map.type, boxOf(map));
}

/**
 * How many rows of hexes a map has room for, or on `hex-columns` columns of
 * them, and how many hexes of the first and of the second. There is room for
 * one where a token one hex wide on it is whole on the map: the half hexes at
 * the ends of every second line are not counted.
 */
export function hexesWithRoom({ type, cols, rows }: HexMap): { lines: number; first: number; second: number } {
  const { x: along, y: across } = pointOf(type, cols, rows);
  // Rounded as the position of a token there is (roundPosition).
  const hasRoom = (line: number) => roundPosition(across - line * LINE_APART - CENTRE_TO_CORNER - 0.5) >= 0;
  let lines = Math.floor(across / LINE_APART) + 1;
  while (lines > 0 && !hasRoom(lines - 1)) lines -= 1;
  return { lines, first: along, second: along - 1 };
}

// ── Where a token stands ────────────────────────────────────────────────────

/** The centre a token of `size` has when it is put down at a point: the nearest hex's, or the nearest corner. The map's edges are not asked. */
export function nearestStand(grid: HexGrid, at: Point, size: Size): Point {
  return inPx(grid, siteUnder(grid.type, inCells(grid, at), size).at);
}

/**
 * The centre of a token of `size` put down at a point, whole on the map: the
 * nearest hex's centre, or corner, that leaves it so. A point too near an
 * edge, or past it, is first moved in by as much as it must be. The way no
 * hex leaves it whole, as on a map one cell high, it is kept to the map and
 * stands a little off the hex (centreOn). Of several as near, one that has it
 * counted from the hex `own` (hexOfToken) is taken where there is one: of a
 * hex's six corners, its top one.
 */
export function standWithin(map: HexMap, at: Point, size: Size, own: Hex | null = null): Point {
  const kept = keptCentre(map, inCells(map, at), size);
  const site = siteWithRoom(map, kept, size, own);
  return inPx(map, site ? centreOn(map, site, size) : kept);
}

/**
 * The centre of a token of `size` centred at a point after `steps` presses of
 * an arrow (hexStep), kept on the map as standWithin keeps it. Where the hex
 * the key goes to has no room for it, as the half hex at the end of an odd row
 * has none, it goes to the one on the other side in the same direction, and
 * with no room there either it stops.
 */
export function standAfterSteps(map: HexMap, at: Point, key: ArrowKey, steps: number, size: Size): Point {
  const { type } = map;
  const start = siteWithRoom(map, keptCentre(map, inCells(map, at), size), size);
  if (!start) return standWithin(map, at, size);
  let site: Site = start;
  for (let i = 0; i < steps; i++) {
    const { hex, part }: Site = site;
    const from = lineOf(type, hex);
    const to = hexStep(hex, key);
    const { line, place } = lineOf(type, to);
    const ways = line === from.line ? [to] : [to, hexIn(type, line, place + (offsetOf(from.line) === 1 ? 1 : -1))];
    const next = ways.map((way) => siteOf(type, way, part)).find((way) => hasRoom(map, way, size));
    if (!next) break;
    site = next;
  }
  return inPx(map, centreOn(map, site, size));
}

/** The position a token of `size` centred on a point is sent and stored with, to a thousandth of a cell. */
export function standPosition(map: HexMap, centre: Point, size: Size): Position {
  return positionAbout(map, inCells(map, centre), size);
}

/**
 * The hex a token is counted from and said to be on: the one it stands on.
 * One centred where three meet is on the lowest of them, and of two as low
 * the one further right, so it is counted from the same one of its three
 * wherever it stands. One off the hexes stands where it would go to if it were
 * put down there. Null for a token with no place (placeOf).
 */
export function hexOfToken(map: HexMap, token: CentredToken): Hex | null {
  const site = tokenSite(map, token);
  return site && middleUnder(map.type, site.at).hex;
}

/** Two tokens are in each other's way when a hex is under both. */
export { shareHex };

/** The hexes a token covers (hexesCovered). */
export function hexesUnder(map: HexMap, token: CentredToken): Hex[] {
  return hexesCovered(map, token);
}

/** Whether a token is in nobody's way (isFreePlace), as the server asks it of a new one. */
export function isFreeStand(map: HexMap, token: CentredToken, others: readonly CentredToken[]): boolean {
  return isFreePlace(map, token, tokensStanding(map, others));
}

/** The centre nearest to a point that a token of `size` can have where it is in nobody's way (nearestFreePlace), as the server finds it; null where the map has none. */
export function nearestFreeStand(map: HexMap, at: Point, size: Size, others: readonly CentredToken[]): Point | null {
  const free = nearestFreePlace(map, inCells(map, at), size, tokensStanding(map, others));
  return free && inPx(map, free);
}
