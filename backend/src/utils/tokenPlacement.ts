/**
 * Where, and under what name, a token goes when it is added with no drop
 * position (Add to Map, a library creature, a token template). The client
 * names the square it is looking at, or on a map of hexes the hex it found
 * free; the server settles the rest under the map's lock, from the tokens as
 * they are then, so two GMs adding at once cannot take the same place or the
 * same number.
 */

import { FIRST_HEX_MIDDLE, GRID_REPEAT, gridTypeOf, HEX_GRID_TYPES, roundPosition, type HexLayout } from './rules/mapGrid';
import { halfChord } from './tokenCircles';
import { clampTokenPosition, footprintOf, ownReach, placeOf, sizeInCells, standsOnCorner, standsOnOther } from './tokenCentre';

type Point = { x: number; y: number };
type Size = { width: number; height: number };

/** What a placed token covers: its square and the footprint's size, on its layer. */
export interface PlacedToken {
  position: Point;
  size?: Size;
  layer?: string;
}

/** The longest a token's name may be (validators/tokens.ts TokenNameSchema). */
const NAME_MAX = 200;

/**
 * The square nearest `start` where a token of `size` on `layer` stands on
 * squares no other token of that layer covers, the footprint wholly on the
 * map. Nearest is by straight-line distance from `start` to the square, a
 * tie going to the lower row and then the lower column. `start` is pulled
 * back onto the map first, as any placement is. With no free square left
 * the token is put at `start`, as a placement always was.
 *
 * The answer is a whole square on every map. On a map with no grid `start`
 * may be a fraction, and a token standing across two squares covers both.
 */
export function nearestFreePosition(
  start: Point,
  size: Size,
  layer: string,
  map: { width: number; height: number },
  others: readonly PlacedToken[],
): Point {
  const from = clampTokenPosition(start, size, map);
  const cols = map.width;
  const rows = map.height;

  // Squares covered by other tokens on this layer, as running totals so that
  // whether a footprint is clear is a few additions however many tokens
  // there are.
  const covered = new Uint8Array(cols * rows);
  for (const other of others) {
    if ((other.layer ?? 'token') !== layer) continue;
    // One with no place on the map covers none of it.
    const place = placeOf(other.position);
    if (!place) continue;
    const { width, height } = footprintOf(other.size);
    const x0 = Math.max(0, Math.floor(place.x));
    const y0 = Math.max(0, Math.floor(place.y));
    const x1 = Math.min(cols, Math.ceil(place.x + width));
    const y1 = Math.min(rows, Math.ceil(place.y + height));
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) covered[y * cols + x] = 1;
  }
  const stride = cols + 1;
  const totals = new Int32Array(stride * (rows + 1));
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      totals[(y + 1) * stride + x + 1] = covered[y * cols + x] + totals[y * stride + x + 1] + totals[(y + 1) * stride + x] - totals[y * stride + x];
    }
  }
  const clear = (x: number, y: number): boolean =>
    totals[(y + size.height) * stride + x + size.width] - totals[y * stride + x + size.width] - totals[(y + size.height) * stride + x] + totals[y * stride + x] === 0;

  let best: Point | null = null;
  let bestDistance = Infinity;
  const lastX = cols - size.width;
  const lastY = rows - size.height;
  for (let y = 0; y <= lastY; y++) {
    for (let x = 0; x <= lastX; x++) {
      const distance = (x - from.x) ** 2 + (y - from.y) ** 2;
      if (distance >= bestDistance || !clear(x, y)) continue;
      best = { x, y };
      bestDistance = distance;
    }
  }
  return best ?? clampTokenPosition({ x: Math.round(from.x), y: Math.round(from.y) }, size, map);
}

/** More than rounding positions to a thousandth of a cell can take off the distance between two tokens. */
const ROUNDED_OFF = 0.01;
/** Distances nearer to each other than this, in square cells, are the same one. */
const NEARLY = 1e-9;

/**
 * The nearest free hex to the one a token stands on at `from`, by the
 * straight line, a tie going to the lower row and then the lower column; null
 * where there is none. A hex is free where the token would be whole on the
 * map, and a circle as wide as its longer side clear of the same circle of
 * every other token on `layer`.
 *
 * Where the hexes are is the page's to know, and `from` is on one. The
 * pattern is the same again a whole repeat away (GRID_REPEAT) and half a
 * repeat away both across and up, and nowhere between, so those steps go
 * from hex to hex. A token centred where three hexes meet goes by them to
 * another such corner of the same kind: there are two, one with a hex above
 * it and one with a hex below. The other kind is tried when none of the first
 * is free.
 *
 * Every line of hexes is walked once, and each other token compared with the
 * line and not with its hexes: this runs while the map is locked, and a map
 * may hold a thousand tokens and a quarter of a million hexes.
 */
function nearestFreeHex(
  from: Point,
  size: Size,
  layer: string,
  map: { width: number; height: number; gridType: HexLayout },
  others: readonly PlacedToken[],
): Point | null {
  const { width, height } = sizeInCells(size);
  const own = ownReach(size);
  // Where this token would share the middle of each other one, and how near to that it may stand.
  const kept = others.flatMap((other): KeptFrom[] => {
    const place = (other.layer ?? 'token') === layer ? placeOf(other.position) : null;
    if (!place) return [];
    const covers = sizeInCells(other.size);
    return [{
      x: place.x + (covers.width - width) / 2,
      y: place.y + (covers.height - height) / 2,
      apart: Math.max(0, own + ownReach(other.size) - ROUNDED_OFF),
    }];
  });

  const nearest = nearestOfPattern(from, from, size, map, kept);
  if (nearest || !standsOnCorner(size)) return nearest;
  // The pattern turned half way round about a hex's middle is itself, with
  // its two kinds of corner changed about.
  const middle = FIRST_HEX_MIDDLE[map.gridType];
  const turned = { x: 2 * middle.x - from.x - width, y: 2 * (map.height - middle.y) - from.y - height };
  return nearestOfPattern(turned, from, size, map, kept);
}

/** A place a token is kept from, and by how far. */
interface KeptFrom { x: number; y: number; apart: number }

/** The free place nearest to `from` among those whole hexes away from `start`, which may be off the map (nearestFreeHex). */
function nearestOfPattern(
  start: Point,
  from: Point,
  size: Size,
  map: { width: number; height: number; gridType: HexLayout },
  kept: readonly KeptFrom[],
): Point | null {
  // Lines of hexes are half a repeat apart, and the hexes of one a whole
  // repeat, every second line half a one further along.
  const repeat = GRID_REPEAT[map.gridType];
  const last = clampTokenPosition({ x: Infinity, y: Infinity }, size, map);
  let best: Point | null = null;
  let bestDistance = Infinity;
  for (let line = Math.floor(-start.y / (repeat.y / 2)); ; line++) {
    const up = start.y + line * (repeat.y / 2);
    const y = roundPosition(up);
    if (y > last.y) return best;
    const lineDistance = (up - from.y) ** 2;
    if (y < 0 || lineDistance > bestDistance - NEARLY) continue;
    const along = start.x + (line % 2 === 0 ? 0 : repeat.x / 2);
    const placeAt = (at: number): number => roundPosition(along + at * repeat.x);
    /** The first place of the line further along than `x`, which a token stored far off the map may put anywhere: past its edges they are all alike. */
    const firstPast = (x: number): number => {
      const near = Math.max(-1, Math.min(x, last.x + 1));
      let at = Math.floor((near - along) / repeat.x);
      while (placeAt(at) <= near) at++;
      return at;
    };
    // Each other token takes the places of the line inside its circle, one
    // run of them. Runs are counted in at the first place and out past the
    // last, so the line is walked once whatever they cover.
    const first = firstPast(-Number.EPSILON);
    const count = Math.max(0, firstPast(last.x) - first);
    const runs = new Int32Array(count + 1);
    const inLine = (at: number): number => Math.max(0, Math.min(at - first, count));
    for (const other of kept) {
      const half = halfChord(other.apart, y - other.y);
      if (half === 0) continue;
      runs[inLine(firstPast(other.x - half))] += 1;
      runs[inLine(firstPast(other.x + half))] -= 1;
    }
    let covering = 0;
    for (let i = 0; i < count; i++) {
      covering += runs[i];
      if (covering > 0) continue;
      const distance = (along + (first + i) * repeat.x - from.x) ** 2 + lineDistance;
      if (distance > bestDistance - NEARLY) continue;
      best = clampTokenPosition({ x: placeAt(first + i), y }, size, map);
      bestDistance = distance;
    }
  }
}

/**
 * Where a token of `size` on `layer` added with no drop position goes. On a
 * map of hexes that is where it was asked for, kept on the map: the page
 * found the nearest free hex. Where another token of the layer has come to
 * stand there (standsOnOther) it is the nearest free hex to that one, and
 * with none free it stays where it was asked for. On every other map it is
 * the nearest free square.
 */
export function placeWithNoDrop(
  asked: Point,
  size: Size,
  layer: string,
  map: { width: number; height: number; gridType: string },
  others: readonly PlacedToken[],
): Point {
  const type = gridTypeOf(map.gridType);
  const gridType = HEX_GRID_TYPES.find((hex) => hex === type);
  if (!gridType) return nearestFreePosition(asked, size, layer, map, others);
  const position = clampTokenPosition(asked, size, map);
  const isTaken = others.some((other) => (other.layer ?? 'token') === layer && standsOnOther(other, { position, size }));
  if (!isTaken) return position;
  return nearestFreeHex(position, size, layer, { width: map.width, height: map.height, gridType }, others) ?? position;
}

const sameName = (a: string): string => a.trim().toLowerCase();

/**
 * `name` as it goes on the map: unchanged when no token there has it, else
 * numbered from 2 on, the first number no token there has ("Goblin 2"). A
 * name that already ends in a number is numbered on from its own name
 * ("Goblin 2" beside "Goblin 2" becomes "Goblin 3"). Names are the same
 * whatever their case and the spaces around them. The stored creature's own
 * name is never changed: this names the token alone.
 */
export function numberedName(name: string, onMap: readonly unknown[]): string {
  const taken = new Set(onMap.filter((held) => typeof held === 'string').map(sameName));
  if (!taken.has(sameName(name))) return name;
  const root = name.trim().replace(/\s+\d+$/, '') || name.trim();
  for (let n = 2; ; n++) {
    const suffix = ` ${n}`;
    const candidate = `${root.slice(0, NAME_MAX - suffix.length)}${suffix}`;
    if (!taken.has(sameName(candidate))) return candidate;
  }
}
