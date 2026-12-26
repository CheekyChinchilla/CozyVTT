/**
 * rules/clearPlaces.ts
 * Whether one token is in another's way on a map of squares or one with no
 * grid, and the nearest place where none is.
 *
 * ---------------------------------------------------------------------------
 * DUPLICATED FILE: these two copies must stay byte-for-byte identical:
 *   frontend/src/utils/rules/clearPlaces.ts
 *   backend/src/utils/rules/clearPlaces.ts
 * ---------------------------------------------------------------------------
 * A parity test in the backend suite (__tests__/clearPlaces.test.ts) compares
 * the two files and fails on any difference. Edit one, copy it to the other.
 *
 * The page works out with it where a copy of a token goes, and the server
 * asks it again as it stores the copy, by the tokens there are then. A map of
 * hexes is hexPlaces.ts's.
 *
 * Positions are in cells from the map's bottom left corner, as they are
 * stored.
 */

import { roundPosition, type GridType } from './mapGrid';
import { footprintOf, placeOf, sizeInCells, type CentredToken } from '../tokenCentre';

interface Point { x: number; y: number }
interface Size { width: number; height: number }

/** A map as it is asked about here: how it is laid out, which is not in hexes, and its size in cells. */
export interface CellsOfBoxes { type: GridType; cols: number; rows: number }

/** How much of a square two tokens may share, across or up, and still stand side by side where there is no grid. */
const SHOULDER_ROOM = 0.1;

/** Whether two tokens share more of one side of the map, across or up, than they may (boxesOverlap). */
const sharesRoom = (type: GridType, from: number, length: number, otherFrom: number, otherLength: number): boolean =>
  roundPosition(Math.min(from + length, otherFrom + otherLength) - Math.max(from, otherFrom)) > (type === 'none' ? SHOULDER_ROOM : 0);

/**
 * Whether two tokens stand in each other's space: on a map of squares, when
 * they cover a square between them; with no grid, when they share more than a
 * tenth of a square both across and up. What they share is counted to a
 * thousandth, as positions are kept, so a tenth is a tenth wherever they stand.
 */
export function boxesOverlap(type: GridType, a: { position: Point; size: Size }, b: { position: Point; size: Size }): boolean {
  return sharesRoom(type, a.position.x, a.size.width, b.position.x, b.size.width)
    && sharesRoom(type, a.position.y, a.size.height, b.position.y, b.size.height);
}

/** Whether a token of `size` at a position is in none of the others' way. One with no place (placeOf) is in nobody's. */
export function isClearPlace(type: GridType, position: Point, size: Size, others: readonly CentredToken[]): boolean {
  return !others.some((other) => {
    const place = placeOf(other.position);
    return place !== null && boxesOverlap(type, { position, size }, { position: place, size: sizeInCells(other.size) });
  });
}

/** A side of a map as a token may be put along it: `count` places a whole square apart, the first of them at `first`. */
interface Steps { first: number; count: number }

/**
 * The places along a side where a token `length` long shares more with
 * another than it may (sharesRoom): from the first one given up to the last,
 * which is not one of them. They are always in a row.
 */
function stepsSharing(type: GridType, { first, count }: Steps, length: number, otherFrom: number, otherLength: number): [number, number] {
  const shares = (step: number): boolean => sharesRoom(type, first + step, length, otherFrom, otherLength);
  let from = Math.min(count, Math.max(0, Math.floor(otherFrom - length - first)));
  let to = Math.max(from, Math.min(count, Math.ceil(otherFrom + otherLength - first) + 1));
  while (from < to && !shares(from)) from++;
  while (to > from && !shares(to - 1)) to--;
  return [from, to];
}

/**
 * The clear place fewest squares from a position on the map, by whole ones
 * from it, the token whole on the map; of several as near, the one furthest
 * right, then the highest. Null where there is none.
 *
 * Each other token takes a rectangle of places, whose corners are marked, and
 * one walk over the places adds the marks up: comparing every place with
 * every token held the page for seconds on a large crowded map.
 */
export function nearestClearPlace({ type, cols, rows }: CellsOfBoxes, start: Point, size: Size, others: readonly CentredToken[]): Point | null {
  const covers = footprintOf(size);
  const stepsAlong = (at: number, room: number): Steps => ({ first: at - Math.floor(at), count: Math.floor(at) + Math.floor(room - at) + 1 });
  const across = stepsAlong(start.x, cols - covers.width);
  const up = stepsAlong(start.y, rows - covers.height);
  if (across.count <= 0 || up.count <= 0) return null;

  const stride = across.count + 1;
  const marks = new Int32Array(stride * (up.count + 1));
  for (const other of others) {
    const place = placeOf(other.position);
    if (!place) continue;
    const { width, height } = sizeInCells(other.size);
    const [left, right] = stepsSharing(type, across, size.width, place.x, width);
    const [bottom, top] = stepsSharing(type, up, size.height, place.y, height);
    marks[bottom * stride + left] += 1;
    marks[bottom * stride + right] -= 1;
    marks[top * stride + left] -= 1;
    marks[top * stride + right] += 1;
  }

  let best: Point | null = null;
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
  return best && { x: roundPosition(best.x), y: roundPosition(best.y) };
}
