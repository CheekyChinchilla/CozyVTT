/**
 * rules/hexPlaces.ts
 * Where the hexes of a map are, which of them a token covers, and where there
 * is room for one more.
 *
 * ---------------------------------------------------------------------------
 * DUPLICATED FILE: these two copies must stay byte-for-byte identical:
 *   frontend/src/utils/rules/hexPlaces.ts
 *   backend/src/utils/rules/hexPlaces.ts
 * ---------------------------------------------------------------------------
 * A parity test in the backend suite (__tests__/hexPlaces.test.ts) compares
 * the two files and fails on any difference. Edit one, copy it to the other.
 *
 * The page sends a new token to a free place and the server keeps it there or
 * finds another, so both ask the same question. What only the page asks of
 * hexes, and all of it that is in map pixels, is in its own
 * components/campaign/map/hexGrid.ts, which is built on this.
 *
 * Two layouts. `hex-rows`: hexes with a point at the top, side by side in
 * rows, each odd row half a hex further right. `hex-columns`: hexes with a
 * flat top, one under another in columns, each odd column half a hex further
 * down. A cell is the distance between the centres of two neighbours, so a
 * hex is one cell wide along its row or column, and from point to point 2/√3
 * of one.
 *
 * The first hex, column 0 and row 0, touches the map's top and left edges.
 * The map is the same box as a map of squares, `cols` by `rows` cells, so its
 * fog, picture and token positions are counted alike. Hexes do not fill it
 * evenly: rows of hexes are √3/2 of a cell apart, an odd row has half a hex at
 * each end, and the edges cut others. A token may stand where its own box, as
 * wide and high as its size, is whole on the map, which is what the server
 * keeps it to (clampTokenPosition). One larger than the map one way, or as
 * large as it with no line of hexes in its middle, is kept to the map's edge
 * that way, a little off the hex it stands on (heldWays).
 *
 * Points are in cells from the top left. A token's position is in cells from
 * the bottom left, and is a CentredToken's or what positionAbout gives.
 *
 * A point equally near two or three hexes, on an edge or at a corner, is in
 * the one whose centre is lowest, and of two as low the one further right, as
 * a square's top and left edges belong to it.
 *
 * Both layouts are one sum: `line` is the row or the column a hex is in and
 * `place` its number there, `along` runs down the line and `across` from line
 * to line. Only `lineOf`, `hexIn` and `pointOf` tell the layouts apart.
 */

import { roundPosition, type HexLayout } from './mapGrid';
import { addUpRuns, isMarked, markRun, noRuns, runsMarked } from './markedRuns';
import { clampTokenPosition, footprintOf, ownReach, sizeInCells, standsOnCorner, standsOnOther, tokenCentre, WIDEST_SIDE, type CentredToken } from '../tokenCentre';

export interface Point { x: number; y: number }
export interface Size { width: number; height: number }

/** The hexes of a map: its layout, and its width and height in cells. */
export interface HexCells { type: HexLayout; cols: number; rows: number }

/** A hex, by its column and row counted from 0 at the top left. One past the map's top or left edge is below 0. */
export interface Hex { col: number; row: number }

// Lengths in cells.
export const CENTRE_TO_CORNER = 1 / Math.sqrt(3);
export const LINE_APART = Math.sqrt(3) / 2;
/** A difference below this, in a length in cells or in its square, is what the arithmetic loses and no more. */
export const NEARLY = 1e-9;

// ── The two layouts as one ──────────────────────────────────────────────────

export const lineOf = (type: HexLayout, { col, row }: Hex): { line: number; place: number } => (type === 'hex-rows' ? { line: row, place: col } : { line: col, place: row });
export const hexIn = (type: HexLayout, line: number, place: number): Hex => (type === 'hex-rows' ? { col: place, row: line } : { col: line, row: place });
/** Its own inverse: of a point it gives `along` as x and `across` as y. */
export const pointOf = (type: HexLayout, along: number, across: number): Point => (type === 'hex-rows' ? { x: along, y: across } : { x: across, y: along });

/** 1 for a line set half a hex further along, else 0. */
export const offsetOf = (line: number): number => Math.abs(line % 2);
/** How far along its line the first hex of it is centred. */
const startOf = (line: number): number => (1 + offsetOf(line)) / 2;

/** The whole numbers from one up to another. As many as lie between, so it ends where they are too large to tell from the next. */
export const wholesFrom = (first: number, last: number): number[] => Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => first + i);

// ── Where a token may be centred ────────────────────────────────────────────

/**
 * A place a token may be centred on, in cells: a hex's middle, or one of the
 * two corners on the line through it from line to line. Every corner of the
 * pattern is one of those two of exactly one hex.
 */
export interface Site { hex: Hex; part: 'middle' | 'first' | 'last'; at: Point }

const PART_ACROSS = { middle: CENTRE_TO_CORNER, first: 0, last: 2 * CENTRE_TO_CORNER } as const;

export function siteOf(type: HexLayout, hex: Hex, part: Site['part']): Site {
  const { line, place } = lineOf(type, hex);
  return { hex, part, at: pointOf(type, place + startOf(line), line * LINE_APART + PART_ACROSS[part]) };
}

/** The nearest of some sites, and any as near as it. */
function nearestSites(sites: readonly Site[], to: Point): Site[] {
  const far = sites.map(({ at }) => (at.x - to.x) ** 2 + (at.y - to.y) ** 2);
  const least = Math.min(...far) + NEARLY;
  // Asked this way round, a point that is no number leaves them all, and never none.
  return sites.filter((_, i) => !(far[i] > least));
}

/** The nearest of some sites, by the rule above where two or three are equally near. */
export const nearestSite = (sites: readonly Site[], to: Point): Site =>
  nearestSites(sites, to).reduce((best, site) => (site.at.y > best.at.y || (site.at.y === best.at.y && site.at.x > best.at.x) ? site : best));

/** The site of the hex a point is in: one of the two nearest in each of the two lines about it. */
export function middleUnder(type: HexLayout, to: Point): Site {
  const { x: along, y: across } = pointOf(type, to.x, to.y);
  const above = Math.floor((across - CENTRE_TO_CORNER) / LINE_APART);
  const middle = (line: number, further: 0 | 1): Site => siteOf(type, hexIn(type, line, Math.floor(along - startOf(line)) + further), 'middle');
  return nearestSite([middle(above, 0), middle(above, 1), middle(above + 1, 0), middle(above + 1, 1)], to);
}

/** The six corners of a hex as sites, in order round it from its first. */
export function cornersOf(type: HexLayout, hex: Hex): Site[] {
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

/** The parts of a hex a token of `size` may be centred on: those two of its corners, or its middle (standsOnCorner). */
const partsFor = (size: Size): readonly Site['part'][] => (standsOnCorner(size) ? ['first', 'last'] : ['middle']);

/** The site a token of `size` put down at a point goes to, the map's edges not asked. */
export function siteUnder(type: HexLayout, to: Point, size: Size): Site {
  const middle = middleUnder(type, to);
  return standsOnCorner(size) ? nearestSite(cornersOf(type, middle.hex), to) : middle;
}

// ── On the map ──────────────────────────────────────────────────────────────

/** The position of a token of `size` centred on a point, before it is rounded. */
const positionOf = (map: HexCells, at: Point, { width, height }: Size): Point => ({ x: at.x - width / 2, y: map.rows - at.y - height / 2 });

/** The position of a token of `size` centred on a point as it is sent and stored, to a thousandth of a cell. */
export function positionAbout(map: HexCells, at: Point, size: Size): Point {
  const { x, y } = positionOf(map, at, size);
  return { x: roundPosition(x), y: roundPosition(y) };
}

/** The map's box, as clampTokenPosition takes it. */
const boxOf = ({ cols, rows }: HexCells): Size => ({ width: cols, height: rows });

/** A point moved, by no more than it must be, so that a token of `size` centred there is whole on the map, or at its corner the way it is larger. */
export function keptCentre(map: HexCells, at: Point, size: Size): Point {
  const position = clampTokenPosition(positionOf(map, at, size), size, boxOf(map));
  return { x: position.x + size.width / 2, y: map.rows - position.y - size.height / 2 };
}

/** The most that rounding a position to a thousandth of a cell moves it. */
const HALF_A_THOUSANDTH = 0.0005;

/** The ways a map has no hex that leaves a token whole on it: along the lines, and from line to line. */
interface Held { along: boolean; across: boolean }

/**
 * Which way no hex of the map leaves a token of `size` whole on it: along the
 * lines where it is longer than they are, and from line to line where it is
 * larger than the map, or as large with none of the lines in the map's middle.
 */
function heldWays(map: HexCells, size: Size): Held {
  const covers = footprintOf(size);
  // How far it may go each way; below 0 it is larger than the map.
  const { x: along, y: across } = pointOf(map.type, map.cols - covers.width, map.rows - covers.height);
  const [least, most] = [-Infinity, Infinity].map((end) => { const at = keptCentre(map, { x: end, y: end }, size); return pointOf(map.type, at.x, at.y).y; });
  const isWhole = partsFor(size).some((part) => {
    const lines = ((least + most) / 2 - PART_ACROSS[part]) / LINE_APART;
    return Math.abs(lines - Math.round(lines)) * LINE_APART <= across / 2 + HALF_A_THOUSANDTH;
  });
  return { along: along < 0, across: !isWhole };
}

/** Where the centre of a token of `size` on a site is: there, or the way the map holds it (heldWays) where it is kept. */
export function centreOn(map: HexCells, { at }: Site, size: Size, held: Held = heldWays(map, size)): Point {
  const [there, kept] = [at, keptCentre(map, at, size)].map(({ x, y }) => pointOf(map.type, x, y));
  return pointOf(map.type, held.along ? kept.x : there.x, held.across ? kept.y : there.y);
}

/**
 * Whether there is room for a token of `size` on a site: it is whole on the
 * map there, by the position it is stored at. The way no hex leaves it whole
 * (heldWays) it is kept to the map, and has room on the site it is nearest to
 * then, so the same place never stands for two.
 */
export function hasRoom(map: HexCells, { hex, part, at }: Site, size: Size): boolean {
  const { x, y } = positionAbout(map, at, size);
  const kept = clampTokenPosition({ x, y }, size, boxOf(map));
  if (kept.x === x && kept.y === y) return true;
  const { x: along, y: across } = pointOf(map.type, kept.x - x, kept.y - y);
  const held = heldWays(map, size);
  if ((along !== 0 && !held.along) || (across !== 0 && !held.across)) return false;
  const under = siteUnder(map.type, keptCentre(map, at, size), size);
  return under.part === part && under.hex.col === hex.col && under.hex.row === hex.row;
}

/** How many lines, and places in a line, from the hex under a point on the map the nearest one with room can be. */
const ROOM_REACH = 2;

/**
 * The nearest site with room for a token of `size` to a point already kept on
 * the map (keptCentre); null where the map has none. Of several as near it is
 * the highest of those that leave the token on the hex `own` (tokenSite),
 * where that is given and one does.
 */
export function siteWithRoom(map: HexCells, to: Point, size: Size, own: Hex | null = null): Site | null {
  const under = siteUnder(map.type, to, size);
  if (!own && hasRoom(map, under, size)) return under;
  const { line, place } = lineOf(map.type, under.hex);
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

/**
 * The site a token stands on: the one it would go to if it were put down where
 * it is, for one off the hexes and on a map with no room for it as well. Null
 * for one with no place (placeOf).
 */
export function tokenSite(map: HexCells, token: CentredToken): Site | null {
  const centre = tokenCentre(token, 1, map.rows);
  const size = sizeInCells(token.size);
  if (!centre) return null;
  const kept = keptCentre(map, centre, size);
  return siteWithRoom(map, kept, size) ?? siteUnder(map.type, kept, size);
}

// ── The hexes a token covers ────────────────────────────────────────────────

/** Places of one line in a row, from the first to the last of them. */
export interface Run { line: number; first: number; last: number }

/** Goes over the sites of one part that are nearer to a point than `radius`, a run for each line, of the lines from one to another where they are given. */
function eachRunWithin(type: HexLayout, part: Site['part'], at: Point, radius: number, [from, to]: readonly [number, number], visit: (line: number, first: number, last: number) => void): void {
  const { x: along, y: across } = pointOf(type, at.x, at.y);
  const lineAt = (far: number): number => (far - PART_ACROSS[part]) / LINE_APART;
  const first = Math.max(from, Math.ceil(lineAt(across - radius)));
  // As many as lie between, so it ends where they are too large to tell from the next.
  const count = Math.min(to, Math.floor(lineAt(across + radius))) - first + 1;
  for (let i = 0; i < count; i++) {
    const line = first + i;
    const off = line * LINE_APART + PART_ACROSS[part] - across;
    const half = Math.sqrt(Math.max(0, radius ** 2 - off ** 2));
    const [left, right] = [Math.floor(along - half - startOf(line)) + 1, Math.ceil(along + half - startOf(line)) - 1];
    if (left <= right) visit(line, left, right);
  }
}

/** Every line there is. */
const ALL_LINES = [-Infinity, Infinity] as const;

/** The runs eachRunWithin goes over. */
function runsWithin(type: HexLayout, part: Site['part'], at: Point, radius: number, lines: readonly [number, number] = ALL_LINES): Run[] {
  const runs: Run[] = [];
  eachRunWithin(type, part, at, radius, lines, (line, first, last) => { runs.push({ line, first, last }); });
  return runs;
}

/** The longer side of a token, by which it is as wide whichever way it is turned. */
const longerOf = ({ width, height }: Size): number => Math.max(width, height);

/** Whether a token is wider than there may be now (WIDEST_SIDE), as one a map has held since before there was a limit may be. */
const isTooWide = (size: Size): boolean => longerOf(size) > WIDEST_SIDE;

/** A hex is under a token where its middle is nearer to the token's site than this. */
const coveredWithin = (size: Size): number => longerOf(size) / 2 - NEARLY;

/** The last line and the last place of the hexes about a map: those on it, or a line or a place past it. The first of each is -1. */
function lastAbout(map: HexCells): { line: number; place: number } {
  const { x: along, y: across } = pointOf(map.type, map.cols, map.rows);
  return { line: Math.ceil(across / LINE_APART), place: Math.ceil(along) };
}

/** The hexes about the map (lastAbout) that are nearer to a point than `radius`: a run for each line, of the lines from one to another. */
function runsAboutMap(map: HexCells, at: Point, radius: number, [from, to]: readonly [number, number]): Run[] {
  const past = lastAbout(map);
  return runsWithin(map.type, 'middle', at, radius, [Math.max(-1, from), Math.min(past.line, to)])
    .map(({ line, first, last }) => ({ line, first: Math.max(-1, first), last: Math.min(past.place, last) }))
    .filter(({ first, last }) => first <= last);
}

/**
 * The hexes a token of `size` covers from a site, a run for each line: those
 * whose centres are inside a circle as wide as it is, and always the hex it is
 * counted from, which is the one its site is in. One that is not square is as
 * wide as its longer side, as for where it stands (standsOnCorner), so it
 * covers as many whichever way it is turned and at every corner. One too wide
 * (isTooWide) may be as wide as any number, so of its hexes only those about
 * the map are given. Only those of the lines from one to another, where they
 * are given.
 */
function runsUnder(map: HexCells, { at }: Site, size: Size, lines: readonly [number, number] = ALL_LINES): Run[] {
  const radius = coveredWithin(size);
  const runs = isTooWide(size) ? runsAboutMap(map, at, radius, lines) : runsWithin(map.type, 'middle', at, radius, lines);
  const { line, place } = lineOf(map.type, middleUnder(map.type, at).hex);
  if (line < lines[0] || line > lines[1]) return runs;
  const hasOwn = runs.some((run) => run.line === line && run.first <= place && place <= run.last);
  return hasOwn ? runs : [...runs, { line, first: place, last: place }];
}

/** A token's size, or the widest there may be for one too wide (isTooWide). */
const upToWidest = (size: Size): Size => (isTooWide(size) ? { width: WIDEST_SIDE, height: WIDEST_SIDE } : size);

/**
 * The hexes a token covers (runsUnder); none for one with no place. At the
 * map's edge some may be past it. They are listed for each token at each
 * click, so of one too wide (isTooWide) only as many as the widest has.
 */
export function hexesCovered(map: HexCells, token: CentredToken): Hex[] {
  const site = tokenSite(map, token);
  if (!site) return [];
  return runsUnder(map, site, upToWidest(sizeInCells(token.size))).flatMap(({ line, first, last }) => wholesFrom(first, last).map((place) => hexIn(map.type, line, place)));
}

// ── A place that is free ────────────────────────────────────────────────────

/** A token on a map of hexes, as another is kept off it. */
export interface Standing {
  token: CentredToken;
  size: Size;
  /** Where its centre is as it is stored. */
  centre: Point;
  /** What it stands on (tokenSite). */
  site: Site;
  /**
   * Whether to share no hex with it is to be clear of it: it is stored on its
   * site, and is not too wide (isTooWide). It and another such token stand on
   * each other (standsOnOther) only where a hex is under both.
   */
  isItsHexes: boolean;
}

/** The tokens of a list that have a place, and where each stands. */
export function tokensStanding(map: HexCells, tokens: readonly CentredToken[]): Standing[] {
  return tokens.flatMap((token) => {
    const [site, centre] = [tokenSite(map, token), tokenCentre(token, 1, map.rows)];
    if (!site || !centre) return [];
    const size = sizeInCells(token.size);
    const stored = positionAbout(map, site.at, size);
    return [{ token, size, centre, site, isItsHexes: !isTooWide(size) && stored.x === token.position?.x && stored.y === token.position.y }];
  });
}

/** How far along its line a hex is, in halves of a hex, in which every line is alike. */
const halvesOf = (line: number, place: number): number => 2 * place + offsetOf(line);

/** The hexes a token of `size` covers from a site (runsUnder), counted from the site's own hex, in lines and in halves. */
function coversFrom(map: HexCells, site: Site, size: Size): Run[] {
  const own = lineOf(map.type, site.hex);
  const from = halvesOf(own.line, own.place);
  return runsUnder(map, site, size).map(({ line, first, last }) => ({ line: line - own.line, first: halvesOf(line, first) - from, last: halvesOf(line, last) - from }));
}

/** What a new token of `size` centred on one part of a hex covers (coversFrom), wherever that hex is. It is counted as the widest there may be where it is wider, as no new one is. */
const newCovers = (map: HexCells, part: Site['part'], size: Size): Run[] => coversFrom(map, siteOf(map.type, { col: 0, row: 0 }, part), upToWidest(size));

/**
 * Asks where a token that covers `own` (newCovers) would share a hex with
 * another token: a run for each line, of how far from the other one's hex its
 * own would be, in lines and in halves of a hex. It is the same wherever the
 * two are, so it is worked out once for each size there is; for one too wide
 * (isTooWide), of whose hexes only those about the map are counted, each time.
 */
function sharingWith(map: HexCells, own: readonly Run[]): (other: Standing) => Run[] {
  const known = new Map<string, Run[]>();
  return (other) => {
    const shape = `${other.site.part} ${longerOf(other.size)}`;
    const held = known.get(shape);
    if (held) return held;
    // The hexes under a token lie evenly either side of its centre on every line, so what is taken of a line is one run.
    const lines = new Map<number, Run>();
    for (const theirs of coversFrom(map, other.site, other.size)) {
      for (const ours of own) {
        const line = theirs.line - ours.line;
        const [first, last] = [theirs.first - ours.last, theirs.last - ours.first];
        const run = lines.get(line);
        lines.set(line, run ? { line, first: Math.min(run.first, first), last: Math.max(run.last, last) } : { line, first, last });
      }
    }
    const runs = [...lines.values()];
    if (!isTooWide(other.size)) known.set(shape, runs);
    return runs;
  };
}

/** Asks whether a token of `size` on a site shares a hex with another. */
function sharedFrom(map: HexCells, site: Site, size: Size): (other: Standing) => boolean {
  const sharing = sharingWith(map, newCovers(map, site.part, size));
  const own = lineOf(map.type, site.hex);
  const hexes = runsUnder(map, site, upToWidest(size));
  const lines = hexes.map(({ line }) => line);
  const near: [number, number] = [Math.min(...lines), Math.max(...lines)];
  return (other) => {
    // One too wide may have hexes on every line of the map, so only those on the token's own few lines are worked out.
    if (isTooWide(other.size) && !isTooWide(size)) {
      return runsUnder(map, other.site, other.size, near).some((theirs) => hexes.some((ours) => ours.line === theirs.line && ours.first <= theirs.last && theirs.first <= ours.last));
    }
    const from = lineOf(map.type, other.site.hex);
    const along = halvesOf(own.line, own.place) - halvesOf(from.line, from.place);
    return sharing(other).some((run) => run.line === own.line - from.line && run.first <= along && along <= run.last);
  };
}

/**
 * The hexes about the map under any of the tokens too wide (isTooWide), a run
 * for as many of a line as lie together. Each is gone over once, line by line,
 * and a thousand of them cover no more than the map has, so what the search
 * does with their ground is bound by the map and not by how many there are.
 */
function wideGround(map: HexCells, others: readonly Standing[]): Run[] {
  const wide = others.filter(({ size }) => isTooWide(size));
  if (wide.length === 0) return [];
  const past = lastAbout(map);
  const covered = noRuns(past.line + 2, past.place + 2);
  const cover = (line: number, first: number, last: number): void => markRun(covered, line + 1, first + 1, last + 1);
  for (const { site: { at }, size } of wide) {
    // The hex it is counted from (runsUnder). With that further off than hexes can be counted, its size is no token's, and it is passed over.
    const { line, place } = lineOf(map.type, middleUnder(map.type, at).hex);
    if (!Number.isSafeInteger(line) || !Number.isSafeInteger(halvesOf(line, place))) continue;
    cover(line, place, place);
    eachRunWithin(map.type, 'middle', at, coveredWithin(size), [-1, past.line], cover);
  }
  addUpRuns(covered);
  return wholesFrom(-1, past.line).flatMap((line) => runsMarked(covered, line + 1).map(([first, last]) => ({ line, first: first - 1, last: last - 1 })));
}

/** Whether a hex is under both of two tokens (runsUnder). Never for one with no place. */
export function shareHex(map: HexCells, one: CentredToken, another: CentredToken): boolean {
  // Every hex of the second is counted, and of the first as many as the widest there may be has.
  const [first, second] = longerOf(sizeInCells(one.size)) <= longerOf(sizeInCells(another.size)) ? [one, another] : [another, one];
  const site = tokenSite(map, first);
  if (!site) return false;
  return tokensStanding(map, [second]).some(sharedFrom(map, site, sizeInCells(first.size)));
}

/**
 * Whether a token at a position is in nobody's way: no hex is under it and
 * under one of `others`, and it stands on none of them, nor they on it
 * (standsOnOther), which one that was put on no hex may, and one wider than
 * there may be now.
 */
export function isFreePlace(map: HexCells, token: CentredToken, others: readonly Standing[]): boolean {
  const site = tokenSite(map, token);
  if (!site) return true;
  const isShared = sharedFrom(map, site, sizeInCells(token.size));
  return !others.some((other) => isShared(other) || standsOnOther(other.token, token));
}

/** More than rounding a position to a thousandth of a cell moves a token's centre. */
const ROUNDED_OFF = 0.001;

/**
 * The centre nearest to a point that a token of `size` can have, whole on the
 * map, where it is free (isFreePlace); null where the map has none. It is the
 * place the token would go to if it were put down at the point (siteWithRoom)
 * where that is free, and of several others as near the lowest, then the one
 * furthest left.
 *
 * The places each other token takes are marked, a run for each line near it,
 * those of the tokens too wide (isTooWide) from the ground they cover together
 * (wideGround), and then it goes out from the point line by line, both ways
 * along each, and stops where nothing nearer is left. So no token is compared
 * with a place, and a place is asked about once: the server asks this while
 * the map is locked, and a map may hold a thousand tokens and a quarter of a
 * million hexes.
 */
export function nearestFreePlace(map: HexCells, at: Point, size: Size, others: readonly Standing[]): Point | null {
  const { type } = map;
  const to = keptCentre(map, at, size);
  const start = siteWithRoom(map, to, size);
  if (!start) return null;
  // Every line and every place of one that a centre whole on the map can be on, and one more at each end; hasRoom says which are. Those of a token wider than the map are past its edges.
  const [least, most] = [-Infinity, Infinity].map((end) => keptCentre(map, { x: end, y: end }, size)).map(({ x, y }) => pointOf(type, x, y));
  const held = heldWays(map, size);
  const isHeld = held.along || held.across;
  const [firstLine, lastLine] = [Math.floor((least.y - 2 * CENTRE_TO_CORNER) / LINE_APART), Math.ceil(most.y / LINE_APART)];
  const [firstPlace, lastPlace] = [Math.floor(least.x) - 1, Math.ceil(most.x)];

  const reachOf = (other: Standing): number => Math.max(ownReach(size), ownReach(other.size)) + ROUNDED_OFF;
  // Kept off its hex by the map, it has few places, a line or two of them, and each is asked for itself whether it stands on another.
  const isOnOther = (centre: Point): boolean =>
    isHeld && others.some((other) => Math.hypot(centre.x - other.centre.x, centre.y - other.centre.y) < reachOf(other));

  const ground = wideGround(map, others);
  const parts = partsFor(size).map((part) => {
    const taken = noRuns(lastLine - firstLine + 1, lastPlace - firstPlace + 1);
    const own = newCovers(map, part, size);
    const sharing = sharingWith(map, own);
    /** Marks the places from one to another of a line, given in halves of a hex. */
    const take = (line: number, first: number, last: number): void => markRun(taken, line - firstLine, (first - offsetOf(line)) / 2 - firstPlace, (last - offsetOf(line)) / 2 - firstPlace);
    for (const { line, first, last } of ground) {
      for (const ours of own) take(line - ours.line, halvesOf(line, first) - ours.last, halvesOf(line, last) - ours.first);
    }
    for (const other of others) {
      if (!isTooWide(other.size)) {
        const from = lineOf(type, other.site.hex);
        const along = halvesOf(from.line, from.place);
        for (const run of sharing(other)) take(from.line + run.line, along + run.first, along + run.last);
      }
      if (isHeld || (other.isItsHexes && !isTooWide(size))) continue;
      eachRunWithin(type, part, other.centre, reachOf(other), [firstLine, lastLine], (line, first, last) => markRun(taken, line - firstLine, first - firstPlace, last - firstPlace));
    }
    addUpRuns(taken);
    return { part, isTaken: (line: number, place: number): boolean => isMarked(taken, line - firstLine, place - firstPlace) };
  });

  const own = lineOf(type, start.hex);
  const startCentre = centreOn(map, start, size, held);
  if (parts.some(({ part, isTaken }) => part === start.part && !isTaken(own.line, own.place)) && !isOnOther(startCentre)) return startCentre;

  const { x: along, y: across } = pointOf(type, to.x, to.y);
  const awayOf = (line: number, part: Site['part']): number => {
    const { x, y } = centreOn(map, siteOf(type, hexIn(type, line, 0), part), size, held);
    return Math.abs(pointOf(type, x, y).y - across);
  };
  const lines = wholesFrom(firstLine, lastLine)
    .flatMap((line) => parts.map((part) => ({ line, ...part, away: awayOf(line, part.part) })))
    .sort((a, b) => a.away - b.away);
  let best: { at: Point; far: number } | null = null;
  for (const { line, part, isTaken, away } of lines) {
    if (best && away > best.far + NEARLY) break;
    const nearest = along - startOf(line);
    for (const [from, step] of [[Math.floor(nearest), -1], [Math.floor(nearest) + 1, 1]]) {
      // No further along than the best yet is from the point. Held along its line, it is as far wherever its hex is.
      const reach = best && !held.along ? Math.sqrt(Math.max(0, (best.far + NEARLY) ** 2 - away ** 2)) : Infinity;
      for (let place = from; place >= firstPlace && place <= lastPlace && Math.abs(place - nearest) <= reach; place += step) {
        if (isTaken(line, place)) continue;
        const site = siteOf(type, hexIn(type, line, place), part);
        if (!hasRoom(map, site, size)) continue;
        const centre = centreOn(map, site, size, held);
        if (isOnOther(centre)) continue;
        const far = Math.hypot(centre.x - to.x, centre.y - to.y);
        const isBefore: boolean = !best || far < best.far - NEARLY
          || (far < best.far + NEARLY && (centre.y > best.at.y + NEARLY || (centre.y > best.at.y - NEARLY && centre.x < best.at.x)));
        if (isBefore) best = { at: centre, far };
        break;
      }
    }
  }
  return best && best.at;
}
