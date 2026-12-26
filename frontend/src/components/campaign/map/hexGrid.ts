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
// `hexesUnder` and given only by `standPosition`. `hexSteps` takes either, in
// cells.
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
import { GRID_REPEAT, roundPosition, type HexLayout } from '@/utils/rules/mapGrid';
import { clampTokenPosition, sizeInCells, standsOnCorner, standsOnOther, tokenCentre, WIDEST_SIDE, type CentredToken } from '@/utils/tokenCentre';
import { gridSquaresToPx, pxToGridSquares, type ArrowKey, type PxRect } from './gridUnits';
import type { Point } from './mapGeometry';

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

/** How far a point `along` and `across` from a hex's middle is towards its outline, in cells: less than half of one inside, and half of one on it. */
const towardsEdge = (along: number, across: number): number => Math.max(Math.abs(along), Math.abs(along) / 2 + Math.abs(across) * LINE_APART);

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

/** The nearest of some sites, and any as near as it. */
function nearestSites(sites: readonly Site[], to: Point): Site[] {
  const far = sites.map(({ at }) => (at.x - to.x) ** 2 + (at.y - to.y) ** 2);
  const least = Math.min(...far) + NEARLY;
  // Asked this way round, a point that is no number leaves them all, and never none.
  return sites.filter((_, i) => !(far[i] > least));
}

/** The nearest of some sites, by the rule above where two or three are equally near. */
const nearestSite = (sites: readonly Site[], to: Point): Site =>
  nearestSites(sites, to).reduce((best, site) => (site.at.y > best.at.y || (site.at.y === best.at.y && site.at.x > best.at.x) ? site : best));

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

/** The whole numbers from one up to another. As many as lie between, so it ends where they are too large to tell from the next. */
const wholesFrom = (first: number, last: number): number[] => Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => first + i);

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
  const hasRoom = (line: number) => roundPosition(across - line * LINE_APART - PART_ACROSS.middle - 0.5) >= 0;
  let lines = Math.floor(across / LINE_APART) + 1;
  while (lines > 0 && !hasRoom(lines - 1)) lines -= 1;
  return { lines, first: along, second: along - 1 };
}

// ── Where a token stands ────────────────────────────────────────────────────

/** The centre a token of `size` has when it is put down at a point: the nearest hex's, or the nearest corner. The map's edges are not asked. */
export function nearestStand(grid: HexGrid, at: Point, size: Size): Point {
  return standsOnCorner(size) ? nearestHexCorner(grid, at) : nearestHexCentre(grid, at);
}

/** The position of a token of `size` centred on a point in cells, before it is rounded. */
const positionAbout = (map: HexMap, at: Point, { width, height }: Size): Position => ({ x: at.x - width / 2, y: map.rows - at.y - height / 2 });

/** The same as it is stored, to a thousandth of a cell. */
function storedAbout(map: HexMap, at: Point, size: Size): Position {
  const { x, y } = positionAbout(map, at, size);
  return { x: roundPosition(x), y: roundPosition(y) };
}

/** The parts of a hex a token of `size` may be centred on: those two of its corners, or its middle (standsOnCorner). */
const partsFor = (size: Size): readonly Site['part'][] => (standsOnCorner(size) ? ['first', 'last'] : ['middle']);

/** Whether a token of `size` centred on a site is whole on the map, by the position it is stored at. */
function hasRoom(map: HexMap, { at }: Site, size: Size): boolean {
  const { x, y } = storedAbout(map, at, size);
  const kept = clampTokenPosition({ x, y }, size, { width: map.cols, height: map.rows });
  return kept.x === x && kept.y === y;
}

/** How many lines, and places in a line, from the hex under a point on the map the nearest one with room can be. */
const ROOM_REACH = 2;

/**
 * The nearest site with room for a token of `size` to a point in cells already
 * kept on the map; null where the map has none. Of several as near it is the
 * highest of those that leave the token on the hex `own` (hexOfToken), where
 * that is given and one does.
 */
function siteWithRoom(map: HexMap, to: Point, size: Size, own: Hex | null = null): Site | null {
  const { line, place } = lineOf(map.type, middleUnder(map.type, to).hex);
  const parts = partsFor(size);
  const sites: Site[] = [];
  for (const l of wholesFrom(line - ROOM_REACH, line + ROOM_REACH)) {
    for (const p of wholesFrom(place - ROOM_REACH, place + ROOM_REACH)) {
      for (const part of parts) {
        const site = siteOf(map.type, hexIn(map.type, l, p), part);
        if (hasRoom(map, site, size)) sites.push(site);
      }
    }
  }
  const isOnOwn = ({ at }: Site): boolean => {
    const { col, row } = middleUnder(map.type, at).hex;
    return own !== null && col === own.col && row === own.row;
  };
  if (sites.length === 0) return null;
  const onOwn = nearestSites(sites, to).filter(isOnOwn);
  if (onOwn.length === 0) return nearestSite(sites, to);
  return onOwn.reduce((best, site) => (site.at.y < best.at.y || (site.at.y === best.at.y && site.at.x > best.at.x) ? site : best));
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
 * hex leaves room, as on a map one cell high, it stands at that point. Of
 * several as near, one that has it counted from the hex `own` (hexOfToken) is
 * taken where there is one: of a hex's six corners, its top one.
 */
export function standWithin(map: HexMap, at: Point, size: Size, own: Hex | null = null): Point {
  const kept = keptCentre(map, inCells(map, at), size);
  return inPx(map, siteWithRoom(map, kept, size, own)?.at ?? kept);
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
  return storedAbout(map, inCells(map, centre), size);
}

/** The point a token stands on, in map pixels: its centre, or for one off the hexes the place it would go to if it were put down there. Null for one with no place (placeOf). */
function standOf(map: HexMap, token: CentredToken): Point | null {
  const centre = tokenCentre(token, map.cellPx, map.rows);
  const size = sizeInCells(token.size);
  // Asked again of the grid alone, for a map with no room for it on any hex.
  return centre && nearestStand(map, standWithin(map, centre, size), size);
}

/**
 * The hex a token is counted from and said to be on: the one it stands on.
 * One centred where three meet is on the lowest of them, and of two as low
 * the one further right, so it is counted from the same one of its three
 * wherever it stands. Null for a token with no place (placeOf).
 */
export function hexOfToken(map: HexMap, token: CentredToken): Hex | null {
  const stand = standOf(map, token);
  return stand && hexAt(map, stand);
}

/**
 * The hexes a token covers: those whose centres are inside a circle as wide as
 * it is, about the point it stands on, and always the hex it is counted from
 * (hexOfToken). One that is not square is as wide as its longer side, as for
 * where it stands (standsOnCorner), so it covers as many whichever way it is
 * turned and at every corner; at the map's edge some may be past it. Two
 * tokens are in each other's way when a hex is under both. None for one with
 * no place.
 */
export function hexesUnder(map: HexMap, token: CentredToken): Hex[] {
  const stand = standOf(map, token);
  return stand ? hexesAbout(map.type, inCells(map, stand), sizeInCells(token.size)) : [];
}

/** The hexes a token of `size` covers from where it stands, in cells. A side past the widest a token may have (WIDEST_SIDE) counts as that wide, so there are never more than its hexes. */
function hexesAbout(type: HexLayout, { x, y }: Point, { width, height }: Size): Hex[] {
  const own = middleUnder(type, { x, y }).hex;
  const across = Math.min(Math.max(width, height), WIDEST_SIDE);
  return hexesInBox(type, { x: x - across / 2, y: y - across / 2, w: across, h: across }).filter((hex) => {
    const { at } = siteOf(type, hex, 'middle');
    const isInside = Math.hypot(at.x - x, at.y - y) < across / 2 - NEARLY;
    return isInside || (hex.col === own.col && hex.row === own.row);
  });
}

// ── A place that is free ────────────────────────────────────────────────────

/** A hex by its line and by how far along that it is in halves of a hex, in which every line is alike. */
interface HexByHalves { line: number; halves: number }

function byHalves(type: HexLayout, hex: Hex): HexByHalves {
  const { line, place } = lineOf(type, hex);
  return { line, halves: 2 * place + offsetOf(line) };
}

/** One number for each hex, past any map's edges too. */
const numberOf = ({ line, halves }: HexByHalves): number => line * 2 ** 20 + halves;

/**
 * The centre nearest to a point that a token of `size` can have, whole on the
 * map, where it shares no hex with any of `others` (hexesUnder) and neither
 * stands on the other (standsOnOther), which one that was put on no hex may.
 * Null where the map has none.
 *
 * It goes out from the point line by line, and both ways along each, and
 * stops where nothing nearer is left, so a place is tried once at most.
 */
export function nearestFreeStand(map: HexMap, at: Point, size: Size, others: readonly CentredToken[]): Point | null {
  const { type } = map;
  const to = keptCentre(map, inCells(map, at), size);
  const taken = new Set(others.flatMap((other) => hexesUnder(map, other)).map((hex) => numberOf(byHalves(type, hex))));
  // What the token covers from each part of the first hex, its own hex first: on a crowded map that settles most places.
  const first = { col: 0, row: 0 };
  const parts = partsFor(size).map((part) => {
    const from = siteOf(type, first, part).at;
    const own = middleUnder(type, from).hex;
    const covers = [own, ...hexesAbout(type, from, size)].map((hex) => byHalves(type, hex));
    return { part, covers };
  });
  const isFree = (site: Site, covers: readonly HexByHalves[]): boolean => {
    const hex = byHalves(type, site.hex);
    if (covers.some(({ line, halves }) => taken.has(numberOf({ line: hex.line + line, halves: hex.halves + halves }))) || !hasRoom(map, site, size)) return false;
    const token = { position: storedAbout(map, site.at, size), size };
    return !others.some((other) => standsOnOther(other, token));
  };

  const { x: along, y: across } = pointOf(type, to.x, to.y);
  // Every line and every place of one that a centre whole on the map can be on, and one more at each end; hasRoom says which are. Those of a token wider than the map are past its edges.
  const [least, most] = [-Infinity, Infinity].map((end) => keptCentre(map, { x: end, y: end }, size)).map(({ x, y }) => pointOf(type, x, y));
  const firstLine = Math.floor((least.y - 2 * CENTRE_TO_CORNER) / LINE_APART);
  const [firstPlace, lastPlace] = [Math.floor(least.x) - 1, Math.ceil(most.x)];
  const lines = wholesFrom(firstLine, Math.ceil(most.y / LINE_APART))
    .flatMap((line) => parts.map((part) => ({ line, ...part, away: Math.abs(line * LINE_APART + PART_ACROSS[part.part] - across) })))
    .sort((a, b) => a.away - b.away);
  let best: { site: Site; far: number } | null = null;
  for (const { line, part, covers, away } of lines) {
    if (best && away > best.far + NEARLY) break;
    const before = Math.floor(along - (1 + offsetOf(line)) / 2);
    for (const [start, step] of [[before, -1], [before + 1, 1]]) {
      for (let place = start; place >= firstPlace && place <= lastPlace; place += step) {
        const site: Site = siteOf(type, hexIn(type, line, place), part);
        const far = Math.hypot(site.at.x - to.x, site.at.y - to.y);
        if (best && far > best.far + NEARLY) break;
        if (!isFree(site, covers)) continue;
        best = { site: best ? nearestSite([best.site, site], to) : site, far };
        break;
      }
    }
  }
  return best && inPx(map, best.site.at);
}
