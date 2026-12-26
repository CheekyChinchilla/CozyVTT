/**
 * Where, and under what name, a token goes when it is added with no drop
 * position (Add to Map, a library creature, a token template). The client
 * names the square it is looking at, or on a map of hexes the hex it found
 * free; the server settles the rest under the map's lock, from the tokens as
 * they are then, so two GMs adding at once cannot take the same place or the
 * same number.
 */

import { GRID_REPEAT, gridTypeOf, HEX_GRID_TYPES, roundPosition, type HexLayout } from './rules/mapGrid';
import { clampTokenPosition, footprintOf, ownReach, placeOf, sizeInCells, standsOnOther } from './tokenCentre';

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

/** How far from the hex asked for a free one is looked for first, in cells. */
const FIRST_LOOK = 4;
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
 * another such corner.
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
  // The middle of each other token and how near this one's may come to it, squared.
  const kept = others.flatMap((other) => {
    const place = (other.layer ?? 'token') === layer ? placeOf(other.position) : null;
    if (!place) return [];
    const covers = sizeInCells(other.size);
    return [{ x: place.x + covers.width / 2, y: place.y + covers.height / 2, apart: Math.max(0, own + ownReach(other.size) - ROUNDED_OFF) ** 2 }];
  // The widest first: on a crowded map they settle most hexes.
  }).sort((a, b) => b.apart - a.apart);
  const isFree = ({ x, y }: Point): boolean =>
    !kept.some((other) => (x + width / 2 - other.x) ** 2 + (y + height / 2 - other.y) ** 2 < other.apart);

  const half = { x: GRID_REPEAT[map.gridType].x / 2, y: GRID_REPEAT[map.gridType].y / 2 };
  for (let reach = FIRST_LOOK; ; reach *= 2) {
    // The half repeats from the first place in reach and on the map to the last, one more each way for the rounding.
    const [left, right] = [Math.floor(-Math.min(reach, from.x) / half.x) - 1, Math.ceil(Math.min(reach, map.width - from.x) / half.x) + 1];
    const [down, up] = [Math.floor(-Math.min(reach, from.y) / half.y) - 1, Math.ceil(Math.min(reach, map.height - from.y) / half.y) + 1];
    let best: Point | null = null;
    // Past the reach there may be a nearer one outside the box.
    let bestDistance = reach ** 2;
    for (let j = down; j <= up; j++) {
      // An even number of halves in all: a whole repeat, or half of one both ways.
      for (let i = left + Math.abs((left + j) % 2); i <= right; i += 2) {
        const distance = (i * half.x) ** 2 + (j * half.y) ** 2;
        if (distance > bestDistance - NEARLY) continue;
        const place = { x: roundPosition(from.x + i * half.x), y: roundPosition(from.y + j * half.y) };
        const whole = clampTokenPosition(place, size, map);
        if (whole.x !== place.x || whole.y !== place.y || !isFree(place)) continue;
        best = whole;
        bestDistance = distance;
      }
    }
    if (best || reach > map.width + map.height) return best;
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
