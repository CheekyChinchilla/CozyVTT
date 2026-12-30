/**
 * Whether the ground a light reaches is ground somebody can see (litGround.ts).
 *
 * The polygons are the ones the server works out for lights and sight
 * (computeVisibility), so these cases hold the two together: walls, closed
 * doors, gaps, and how far a light reaches.
 */

import { outlineOf } from '../outline';
import { computeVisibility } from '../raycasting';
import { CROSSINGS_AT_MOST, crossingsOf, groundOf, groundOn, groundsMeet, squaresOf, type Ground } from '../litGround';
import type { WallSegment, WallType } from '../../types/walls';

const MAP = { width: 20, height: 20, gridSize: 50 };
const SIDE = MAP.width * MAP.gridSize;
/** The largest map there can be. */
const LARGEST = { width: 500, height: 500, gridSize: 500 };

let made = 0;
const wall = (x1: number, y1: number, x2: number, y2: number, type: WallType = 'wall'): WallSegment => ({ id: `w${(made += 1)}`, x1, y1, x2, y2, type });

/** The four walls of a room, joined at its corners. */
const room = (left: number, top: number, right: number, bottom: number): WallSegment[] => [
  wall(left, top, right, top), wall(right, top, right, bottom), wall(right, bottom, left, bottom), wall(left, bottom, left, top),
];

/** What is seen from a point, as far as walls let it. */
const sight = (x: number, y: number, walls: WallSegment[], map = MAP): Ground =>
  groundOf(outlineOf(computeVisibility({ x, y }, walls, map.width * map.gridSize, map.height * map.gridSize, 0)), { x, y }, map, 'sight');
/** What a light reaches, out to `cells`. */
const reach = (x: number, y: number, cells: number, walls: WallSegment[], map = MAP): Ground =>
  groundOf(outlineOf(computeVisibility({ x, y }, walls, map.width * map.gridSize, map.height * map.gridSize, cells * map.gridSize)), { x, y }, map, 'light');

describe('lit ground in sight', () => {
  it('meets where a light stands in the open, near or across the map', () => {
    expect(groundsMeet(sight(100, 100, []), reach(300, 100, 2, []))).toBe(true);
    expect(groundsMeet(sight(100, 100, []), reach(900, 900, 1, []))).toBe(true);
  });

  it('does not meet through a closed door, and does once it is open', () => {
    const between = (door: WallType) => [wall(500, 0, 500, 400), wall(500, 400, 500, 500, door), wall(500, 500, 500, SIDE)];
    const meets = (door: WallType) => groundsMeet(sight(450, 450, between(door)), reach(550, 450, 4, between(door)));
    expect(meets('door-closed')).toBe(false);
    expect(meets('door-locked')).toBe(false);
    expect(meets('door-open')).toBe(true);
    expect(meets('window')).toBe(true);
  });

  // Both reach the wall, so their edges lie along the same line.
  it('does not meet across a wall both of them stand against, however it lies', () => {
    for (const lean of [0, 1, 7, 50, 333, 999]) {
      const upright = [wall(500, 0, 500 + lean, SIDE)];
      expect(groundsMeet(sight(490, 300, upright), reach(520 + lean, 300, 8, upright))).toBe(false);
      const level = [wall(0, 500, SIDE, 500 + lean)];
      expect(groundsMeet(sight(300, 490, level), reach(300, 520 + lean, 8, level))).toBe(false);
    }
  });

  it('does not meet across a wall that lies on one of the lines it looks along', () => {
    for (let eighth = 0; eighth < 16; eighth += 1) {
      const at = 500 + ((eighth + 0.5) * MAP.gridSize) / 8;
      for (const from of [37, 301.7, 512.3, 888]) {
        const level = [wall(0, at, SIDE, at)];
        expect(groundsMeet(sight(from, at - 20, level), reach(SIDE - from, at + 20, 6, level))).toBe(false);
        const upright = [wall(at, 0, at, SIDE)];
        expect(groundsMeet(sight(at - 20, from, upright), reach(at + 20, SIDE - from, 6, upright))).toBe(false);
      }
    }
  });

  // A ray cast right at the corner two walls share can slip between them, and
  // what it sees there is the wider the further away the corner is.
  it.each([
    ['a small map', MAP, 400],
    ['the largest map', LARGEST, 200],
  ])('does not meet a light in a closed room on %s, from anywhere around it', (_label, map, rooms) => {
    const { gridSize } = map;
    const side = map.width * gridSize;
    let seed = 20;
    const next = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
    for (let tries = 0; tries < rooms; tries += 1) {
      const left = side * (0.3 + next() * 0.3);
      const top = side * (0.3 + next() * 0.3);
      const right = left + gridSize * (2 + next() * 3);
      const bottom = top + gridSize * (2 + next() * 3);
      const walls = room(left, top, right, bottom);
      const outside = next() < 0.5
        ? { x: next() * left, y: next() * side }
        : { x: next() * side, y: bottom + next() * (side - bottom) };
      const lit = reach((left + right) / 2, (top + bottom) / 2, 10, walls, map);
      expect(groundsMeet(sight(outside.x, outside.y, walls, map), lit)).toBe(false);
    }
  });

  it('meets lit ground seen through a doorway, with the light itself out of sight', () => {
    // A room to the right of x = 500, its doorway in the middle of the wall. The light is in its top corner.
    const walls = [wall(500, 0, 500, 450), wall(500, 550, 500, SIDE)];
    expect(groundsMeet(sight(100, 500, walls), reach(550, 50, 7, walls))).toBe(false);
    expect(groundsMeet(sight(100, 500, walls), reach(550, 50, 8, walls))).toBe(true);
  });

  it('meets through a gap a few pixels wide', () => {
    for (const gap of [3, 5, 12]) {
      const walls = [wall(500, 0, 500, 503), wall(500, 503 + gap, 500, SIDE)];
      expect(groundsMeet(sight(450, 503 + gap / 2, walls), reach(800, 300, 6, walls))).toBe(true);
      const turned = [wall(0, 500, 503, 500), wall(503 + gap, 500, SIDE, 500)];
      expect(groundsMeet(sight(503 + gap / 2, 450, turned), reach(300, 800, 6, turned))).toBe(true);
    }
  });

  it('ends at the dim radius', () => {
    // Sight along a corridor 50 pixels wide, and a little way up through the opening above it, where the light is.
    const corridor = [wall(0, 500, 400, 500), wall(600, 500, SIDE, 500), wall(0, 550, SIDE, 550)];
    const along = sight(20, 525, corridor);
    expect(groundsMeet(along, reach(500, 285, 4, corridor))).toBe(false);
    expect(groundsMeet(along, reach(500, 285, 5, corridor))).toBe(true);
  });

  it('meets nothing where there is nothing: a light with no place, or one on the far side of the map edge', () => {
    const everywhere = sight(500, 500, []);
    expect(groundsMeet(everywhere, reach(NaN, 100, 4, []))).toBe(false);
    expect(groundsMeet(everywhere, reach(-60, 500, 1, []))).toBe(false);
    expect(groundsMeet(everywhere, reach(SIDE + 200, 500, 100, []))).toBe(false);
  });

  it('asks a polygon that thousands of short walls cut to shreds along fewer lines, and still answers', () => {
    const map = { width: 500, height: 500, gridSize: 100 };
    let seed = 3;
    const next = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
    const posts = Array.from({ length: 2000 }, () => {
      const [x, y, turn] = [20000 + next() * 10000, 20000 + next() * 10000, next() * Math.PI];
      return wall(x, y, x + Math.cos(turn) * 8, y + Math.sin(turn) * 8);
    });
    const walls = [...posts, ...room(24000, 24000, 24500, 24500)];
    const seen = sight(25000, 25000, walls, map);
    const crossed = (ground: Ground) => ground.along.x.ends.length + ground.along.y.ends.length;
    expect(seen.every).toBeGreaterThan(1);
    expect(crossed(seen)).toBeLessThanOrEqual(CROSSINGS_AT_MOST.sight);
    const wide = reach(26000, 26000, 60, walls, map);
    expect(wide.every).toBeGreaterThan(1);
    expect(crossed(wide)).toBeLessThanOrEqual(CROSSINGS_AT_MOST.light);
    expect(groundsMeet(seen, wide)).toBe(true);
    expect(groundsMeet(seen, reach(26000, 26000, 3, walls, map))).toBe(true);
    expect(groundsMeet(seen, reach(24250, 24250, 20, walls, map))).toBe(false);
  });

  it('answers the same whichever is asked of the other', () => {
    const walls = [wall(500, 0, 500, 450), wall(500, 550, 500, SIDE)];
    const [seen, near, far] = [sight(100, 500, walls), reach(550, 500, 3, walls), reach(550, 50, 3, walls)];
    expect([groundsMeet(seen, near), groundsMeet(near, seen)]).toEqual([true, true]);
    expect([groundsMeet(seen, far), groundsMeet(far, seen)]).toEqual([false, false]);
  });
});

describe('lit ground in sight, on the squares a page shows', () => {
  /** The squares at these columns and rows, from the top left. */
  const shown = (...squares: Array<[number, number]>) => squaresOf(MAP, (square) => squares.some(([column, row]) => square === row * MAP.width + column));
  // From 400 to 600 each way, so on the squares 8 to 11.
  const [seen, lit] = [sight(100, 500, []), reach(500, 500, 2, [])];

  it('meets on any one of the squares both lie on, and on no other', () => {
    for (let row = 6; row < 14; row += 1) {
      for (let column = 6; column < 14; column += 1) {
        // A round light leaves a corner of its square dark, not the whole of any here.
        const on = row >= 8 && row < 12 && column >= 8 && column < 12;
        expect([column, row, groundsMeet(seen, groundOn(lit, shown([column, row])))]).toEqual([column, row, on]);
      }
    }
  });

  it('meets on none where none is shown, and as it does without where all are', () => {
    expect(groundsMeet(seen, groundOn(lit, shown()))).toBe(false);
    expect(groundsMeet(seen, groundOn(lit, squaresOf(MAP, () => true)))).toBe(true);
    expect(groundsMeet(seen, groundOn(reach(-60, 500, 1, []), squaresOf(MAP, () => true)))).toBe(false);
  });

  it('does not meet on a square lit on the one side of a wall and seen on the other', () => {
    const walls = [wall(525, 0, 525, SIDE)];
    expect(groundsMeet(sight(100, 500, walls), groundOn(reach(700, 500, 6, walls), shown([10, 10])))).toBe(false);
    // Past the end of the wall they share the ground, but on the square there.
    const short = [wall(525, 0, 525, 600)];
    const [past, beyond] = [sight(100, 500, short), reach(700, 500, 6, short)];
    expect(groundsMeet(past, beyond)).toBe(true);
    expect(groundsMeet(past, groundOn(beyond, shown([10, 10])))).toBe(false);
    expect(groundsMeet(past, groundOn(beyond, shown([12, 13])))).toBe(true);
  });

  it('has none where nothing it reaches is shown', () => {
    expect(crossingsOf(groundOn(lit, shown([2, 2], [12, 10])))).toBe(0);
    expect(crossingsOf(groundOn(lit, shown([11, 10])))).toBeGreaterThan(0);
  });

  // Every second square of the largest map cuts what one light reaches into far more pieces than its walls can.
  it('is asked along fewer lines where the fog cuts it to shreds, and still answers', () => {
    const everywhere = reach(125_000, 125_000, 500, [], LARGEST);
    const chequered = squaresOf(LARGEST, (square) => (square + Math.floor(square / LARGEST.width)) % 2 === 0);
    const cut = groundOn(everywhere, chequered);
    expect(everywhere.every).toBe(1);
    expect(cut.every).toBeGreaterThan(1);
    expect(crossingsOf(cut)).toBeLessThanOrEqual(CROSSINGS_AT_MOST.shown);
    expect(groundsMeet(sight(1000, 1000, [], LARGEST), cut)).toBe(true);
    // The same light through a wall, with all of what is shown on the far side of it.
    const walls = [wall(125_000, 0, 125_000, 250_000)];
    const [here, there] = [sight(1000, 1000, walls, LARGEST), reach(200_000, 125_000, 500, walls, LARGEST)];
    expect(groundsMeet(here, groundOn(there, chequered))).toBe(false);
  });
});
