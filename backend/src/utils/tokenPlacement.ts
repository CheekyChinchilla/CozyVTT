/**
 * Where, and under what name, a token goes when it is added with no drop
 * position (Add to Map, a library creature, a token template). The client
 * names the square it is looking at, or on a map of hexes the hex it found
 * free; the server settles the rest under the map's lock, from the tokens as
 * they are then, so two GMs adding at once cannot take the same place or the
 * same number. And where a token goes that was put beside another, as a copy
 * is, when something has come to stand there meanwhile.
 */

import { isClearPlace, nearestClearPlace } from './rules/clearPlaces';
import { isFreePlace, nearestFreePlace, positionAbout, tokenSite, tokensStanding } from './rules/hexPlaces';
import { gridTypeOf, HEX_GRID_TYPES, type HexLayout } from './rules/mapGrid';
import { clampTokenPosition, footprintOf, placeOf } from './tokenCentre';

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

/** A map as a token is placed on it. */
interface PlacedMap { width: number; height: number; gridType: string }

const hexLayoutOf = (map: PlacedMap): HexLayout | undefined => {
  const gridType = gridTypeOf(map.gridType);
  return HEX_GRID_TYPES.find((hex) => hex === gridType);
};

const onLayer = (others: readonly PlacedToken[], layer: string): PlacedToken[] => others.filter((other) => (other.layer ?? 'token') === layer);

/**
 * Where a token of `size` on `layer` goes on a map of hexes: where it was
 * asked for, kept on the map, as the page found that place and asks the same
 * question of it (rules/hexPlaces.ts). Where a token of the layer has come to
 * be in its way it is the free place nearest to that one, and with none free
 * it stays where it was asked for.
 */
function placeOnHexes(type: HexLayout, asked: Point, size: Size, layer: string, map: PlacedMap, others: readonly PlacedToken[]): Point {
  const hexes = { type, cols: map.width, rows: map.height };
  const token = { position: clampTokenPosition(asked, size, map), size };
  const there = tokensStanding(hexes, onLayer(others, layer));
  const site = tokenSite(hexes, token);
  if (!site || isFreePlace(hexes, token, there)) return token.position;
  const free = nearestFreePlace(hexes, site.at, size, there);
  return free ? positionAbout(hexes, free, size) : token.position;
}

/**
 * Where a token of `size` on `layer` added with no drop position goes: on a
 * map of hexes as placeOnHexes says, and on every other the nearest free
 * square.
 */
export function placeWithNoDrop(
  asked: Point,
  size: Size,
  layer: string,
  map: PlacedMap,
  others: readonly PlacedToken[],
): Point {
  const hexes = hexLayoutOf(map);
  return hexes ? placeOnHexes(hexes, asked, size, layer, map, others) : nearestFreePosition(asked, size, layer, map, others);
}

/**
 * Where a token of `size` on `layer` goes that was put beside another, as a
 * copy is: where it was asked for, while no token of the layer is in its way
 * there, by the page's own question (rules/clearPlaces.ts, or on a map of
 * hexes rules/hexPlaces.ts). It is otherwise the nearest place where none is,
 * by whole squares from there, and with none left where it was asked for.
 */
export function placeKeptClear(asked: Point, size: Size, layer: string, map: PlacedMap, others: readonly PlacedToken[]): Point {
  const hexes = hexLayoutOf(map);
  if (hexes) return placeOnHexes(hexes, asked, size, layer, map, others);
  const type = gridTypeOf(map.gridType);
  const start = clampTokenPosition(asked, size, map);
  const there = onLayer(others, layer);
  if (isClearPlace(type, start, size, there)) return start;
  return nearestClearPlace({ type, cols: map.width, rows: map.height }, start, size, there) ?? start;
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
