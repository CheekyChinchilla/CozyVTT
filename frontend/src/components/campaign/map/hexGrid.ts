// ============================================
// The geometry of a map of hexes
//
// Two layouts. `hex-rows`: hexes with a point at the top, side by side in
// rows, each odd row half a hex further right. `hex-columns`: hexes with a
// flat top, one under another in columns, each odd column half a hex further
// down. The cell size is the distance between the centres of two neighbours,
// so a hex is one cell wide along its row or column, and from point to point
// 2/√3 of one.
//
// The first hex, column 0 and row 0, touches the map's top and left edges.
// The map is the same box as a map of squares, `cols` by `rows` cells of
// `cellPx`, so its fog, picture and token positions are counted alike. Hexes
// do not fill it evenly: rows of hexes are √3/2 of a cell apart, an odd row
// has half a hex at each end, and the edges cut others. A hex with any of its
// area in the box covers the map; a token may stand where its own box, as
// wide and high as its size, is whole on the map, which is what the server
// keeps it to (clampTokenPosition).
//
// Points are in map pixels from the top left, as walls and fog are. A token's
// position, in cells from the bottom left, is taken only by `hexOfToken` and
// given only by `standPosition`.
//
// A point equally near two or three hexes, on an edge or at a corner, is in
// the one whose centre is lowest, and of two as low the one further right, as
// a square's top and left edges belong to it.
//
// A hex is named by its column and row, which is what a person reads, what an
// arrow key changes by one and what a map's box is filled by. Counting hexes
// needs three axes, which `hexesBetween` works out for itself.
//
// Both layouts are one sum: `line` is the row or the column a hex is in and
// `place` its number there, `along` runs down the line and `across` from line
// to line. Only `lineOf`, `hexIn` and `pointOf` tell the layouts apart.
//
// Pure: no React, no canvas.
// ============================================

import type { Position, Size } from '@/types';
import { roundPosition } from '@/utils/rules/mapGrid';
import { clampTokenPosition, footprintOf, sizeInCells, tokenCentre, type CentredToken } from '@/utils/tokenCentre';
import { gridSquaresToPx, pxToGridSquares, type ArrowKey, type PxRect } from './coords';
import type { Point } from './mapGeometry';

export type HexLayout = 'hex-rows' | 'hex-columns';

/** A pattern of hexes: its layout, and the distance between two neighbours' centres in map pixels, above 0. */
export interface HexGrid { type: HexLayout; cellPx: number }

/** The hexes of a map, and its width and height in cells. */
export interface HexMap extends HexGrid { cols: number; rows: number }

/** A hex, by its column and row counted from 0 at the top left. One past the map's top or left edge is below 0. */
export interface Hex { col: number; row: number }

// Lengths in cells.
const CENTRE_TO_CORNER = 1 / Math.sqrt(3);
const LINE_APART = Math.sqrt(3) / 2;
/** A difference below this, in a length in cells or in its square, is what the arithmetic loses and no more. */
const NEARLY = 1e-9;

// ── The two layouts as one ──────────────────────────────────────────────────

const lineOf = (type: HexLayout, { col, row }: Hex) => (type === 'hex-rows' ? { line: row, place: col } : { line: col, place: row });
const hexIn = (type: HexLayout, line: number, place: number): Hex => (type === 'hex-rows' ? { col: place, row: line } : { col: line, row: place });
/** Its own inverse: of a point it gives `along` as x and `across` as y. */
const pointOf = (type: HexLayout, along: number, across: number): Point => (type === 'hex-rows' ? { x: along, y: across } : { x: across, y: along });

/** 1 for a line set half a hex further along, else 0. */
const offsetOf = (line: number): number => Math.abs(line % 2);

const inCells = (grid: HexGrid, at: Point): Point => ({ x: pxToGridSquares(at.x, grid.cellPx), y: pxToGridSquares(at.y, grid.cellPx) });
const inPx = (grid: HexGrid, at: Point): Point => ({ x: gridSquaresToPx(at.x, grid.cellPx), y: gridSquaresToPx(at.y, grid.cellPx) });

/**
 * A place a token may be centred on, in cells: a hex's middle, or one of the
 * two corners on the line through it from line to line. Every corner of the
 * pattern is one of those two of exactly one hex.
 */
interface Site { hex: Hex; part: 'middle' | 'first' | 'last'; at: Point }

const PART_ACROSS = { middle: CENTRE_TO_CORNER, first: 0, last: 2 * CENTRE_TO_CORNER } as const;

function siteOf(type: HexLayout, hex: Hex, part: Site['part']): Site {
  const { line, place } = lineOf(type, hex);
  return { hex, part, at: pointOf(type, place + (1 + offsetOf(line)) / 2, line * LINE_APART + PART_ACROSS[part]) };
}

/** The nearest of some sites, by the rule above where two or three are equally near. */
function nearestSite(sites: readonly Site[], to: Point): Site {
  const far = sites.map(({ at }) => (at.x - to.x) ** 2 + (at.y - to.y) ** 2);
  const least = Math.min(...far) + NEARLY;
  // Asked this way round, a point that is no number leaves them all, and never none.
  const tied = sites.filter((_, i) => !(far[i] > least));
  return tied.reduce((best, { at }, i) => (at.y > best.at.y || (at.y === best.at.y && at.x > best.at.x) ? tied[i] : best));
}

/** The site of the hex a point in cells is in: one of the two nearest in each of the two lines about it. */
function middleUnder(type: HexLayout, to: Point): Site {
  const { x: along, y: across } = pointOf(type, to.x, to.y);
  const above = Math.floor((across - CENTRE_TO_CORNER) / LINE_APART);
  const middle = (line: number, further: 0 | 1): Site =>
    siteOf(type, hexIn(type, line, Math.floor(along - (1 + offsetOf(line)) / 2) + further), 'middle');
  return nearestSite([middle(above, 0), middle(above, 1), middle(above + 1, 0), middle(above + 1, 1)], to);
}

/** The six corners of a hex as sites, in order round it from its first. */
function cornersOf(type: HexLayout, hex: Hex): Site[] {
  const { line, place } = lineOf(type, hex);
  const after = place + offsetOf(line);
  return [
    siteOf(type, hex, 'first'),
    siteOf(type, hexIn(type, line - 1, after), 'last'),
    siteOf(type, hexIn(type, line + 1, after), 'first'),
    siteOf(type, hex, 'last'),
    siteOf(type, hexIn(type, line + 1, after - 1), 'first'),
    siteOf(type, hexIn(type, line - 1, after - 1), 'last'),
  ];
}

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

/** How far the pattern goes before it repeats, across and down, in map pixels: one hex one way, two lines the other. */
export function hexRepeatPx(grid: HexGrid): { w: number; h: number } {
  const { x, y } = inPx(grid, pointOf(grid.type, 1, 2 * LINE_APART));
  return { w: x, h: y };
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
    Math.abs(Math.min(Math.max(at.x, x), x + w) - at.x),
    Math.abs(Math.min(Math.max(at.y, y), y + h) - at.y),
  );
  return Math.max(along, along / 2 + across * LINE_APART) < 0.5 - NEARLY;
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
  for (let line = Math.floor((from.y - 2 * CENTRE_TO_CORNER) / LINE_APART); line <= to.y / LINE_APART; line++) {
    for (let place = Math.floor(from.x) - 2; place <= to.x; place++) {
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

// ── Where a token stands ────────────────────────────────────────────────────

/**
 * Whether a token of this size is centred where three hexes meet, and not on
 * a hex: one an even number of cells wide, by its longer side.
 */
export function standsOnCorner(size: Size): boolean {
  const { width, height } = footprintOf(size);
  return Math.max(width, height) % 2 === 0;
}

/** The centre a token of `size` has when it is put down at a point: the nearest hex's, or the nearest corner. The map's edges are not asked. */
export function nearestStand(grid: HexGrid, at: Point, size: Size): Point {
  return standsOnCorner(size) ? nearestHexCorner(grid, at) : nearestHexCentre(grid, at);
}

/** The position of a token of `size` centred on a point in cells, before it is rounded. */
const positionAbout = (map: HexMap, at: Point, { width, height }: Size): Position => ({ x: at.x - width / 2, y: map.rows - at.y - height / 2 });

/** Whether a token of `size` centred on a site is whole on the map, by the position it is stored at. */
function hasRoom(map: HexMap, { at }: Site, size: Size): boolean {
  const position = positionAbout(map, at, size);
  const x = roundPosition(position.x);
  const y = roundPosition(position.y);
  const kept = clampTokenPosition({ x, y }, size, { width: map.cols, height: map.rows });
  return kept.x === x && kept.y === y;
}

/** How many lines, and places in a line, from the hex under a point on the map the nearest one with room can be. */
const ROOM_REACH = 2;

/** The nearest site with room for a token of `size` to a point in cells already kept on the map; null where the map has none. */
function siteWithRoom(map: HexMap, to: Point, size: Size): Site | null {
  const { line, place } = lineOf(map.type, middleUnder(map.type, to).hex);
  const parts: Site['part'][] = standsOnCorner(size) ? ['first', 'last'] : ['middle'];
  const sites: Site[] = [];
  for (let l = line - ROOM_REACH; l <= line + ROOM_REACH; l++) {
    for (let p = place - ROOM_REACH; p <= place + ROOM_REACH; p++) {
      for (const part of parts) {
        const site = siteOf(map.type, hexIn(map.type, l, p), part);
        if (hasRoom(map, site, size)) sites.push(site);
      }
    }
  }
  return sites.length > 0 ? nearestSite(sites, to) : null;
}

/** A point moved, by no more than it must be, so that a token of `size` centred there is whole on the map. In cells. */
function keptCentre(map: HexMap, at: Point, size: Size): Point {
  const position = clampTokenPosition(positionAbout(map, at, size), size, { width: map.cols, height: map.rows });
  return { x: position.x + size.width / 2, y: map.rows - position.y - size.height / 2 };
}

/**
 * The centre of a token of `size` put down at a point, whole on the map: the
 * nearest hex's centre, or corner, that leaves it so. A point too near an
 * edge, or past it, is first moved in by as much as it must be. Where no
 * hex leaves room, as on a map one cell high, it stands at that point.
 */
export function standWithin(map: HexMap, at: Point, size: Size): Point {
  const kept = keptCentre(map, inCells(map, at), size);
  return inPx(map, siteWithRoom(map, kept, size)?.at ?? kept);
}

/**
 * The centre of a token of `size` centred at a point after `steps` presses of
 * an arrow (hexStep), whole on the map. Where the hex the key goes to has no
 * room for it, as the half hex at the end of an odd row has none, it goes to
 * the one on the other side in the same direction, and with no room there
 * either it stops.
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
  return inPx(map, site.at);
}

/** The position a token of `size` centred on a point is sent and stored with, to a thousandth of a cell. */
export function standPosition(map: HexMap, centre: Point, size: Size): Position {
  const position = positionAbout(map, inCells(map, centre), size);
  return { x: roundPosition(position.x), y: roundPosition(position.y) };
}

/**
 * The hex a token is counted from and said to be on: the one its centre is
 * in. One centred where three meet is on the lowest of them, and of two as
 * low the one further right, so it is counted from the same one of its three
 * wherever it stands. Null for a token with no place (placeOf).
 */
export function hexOfToken(map: HexMap, token: CentredToken): Hex | null {
  const centre = tokenCentre(token, map.cellPx, map.rows);
  return centre && hexAt(map, nearestStand(map, centre, sizeInCells(token.size)));
}
