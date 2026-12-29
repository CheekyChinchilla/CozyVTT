/**
 * The wall grid finds every wall a sight calculation needs.
 *
 * It is a pre-filter: computeVisibility casts rays only against the walls it
 * returns, so a wall it misses is a wall players see through. Checked here
 * against a brute-force answer, with walls that reach far off the map, where
 * the grid clamps them to its edges.
 */

import { WallGrid } from '../spatialIndex';
import type { WallSegment } from '../../types/walls';
import { timeBudget } from '../../__tests__/helpers/timeBudget';
import { WallsByCell } from '../../__tests__/helpers/wallsByCell';

/** A small deterministic generator, so a failure can be replayed. */
function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** Whether the segment passes through the axis-aligned box (Liang–Barsky). */
function segmentTouchesBox(w: WallSegment, minX: number, minY: number, maxX: number, maxY: number): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = w.x2 - w.x1;
  const dy = w.y2 - w.y1;
  for (const [p, q] of [[-dx, w.x1 - minX], [dx, maxX - w.x1], [-dy, w.y1 - minY], [dy, maxY - w.y1]]) {
    if (p === 0) {
      if (q < 0) return false;
    } else {
      const t = q / p;
      if (p < 0) t0 = Math.max(t0, t);
      else t1 = Math.min(t1, t);
      if (t0 > t1) return false;
    }
  }
  return true;
}

describe('WallGrid', () => {
  const mapW = 3000;
  const mapH = 2000;

  it('returns every wall that passes through the query box, on and off the map', () => {
    const rand = random(1234);
    const coord = (span: number) => (rand() * 1.6 - 0.3) * span; // a third off either edge
    const walls: WallSegment[] = Array.from({ length: 400 }, (_, i) => ({
      id: `w${i}`,
      x1: coord(mapW), y1: coord(mapH),
      x2: rand() < 0.1 ? coord(mapW) * 50 : coord(mapW), // some reach far off the map
      y2: coord(mapH),
      type: 'wall',
    }));
    // Axis-aligned walls on cell boundaries, where rounding would show.
    walls.push({ id: 'v', x1: 512, y1: 0, x2: 512, y2: 2000, type: 'wall' });
    walls.push({ id: 'h', x1: 0, y1: 768, x2: 3000, y2: 768, type: 'wall' });
    const grid = new WallGrid(walls, 256, mapW, mapH);

    for (let q = 0; q < 300; q++) {
      const x = coord(mapW);
      const y = coord(mapH);
      const r = rand() * 1500;
      const found = new Set(grid.query(x, y, r));
      const missed = walls.filter((w) => segmentTouchesBox(w, x - r, y - r, x + r, y + r) && !found.has(w));
      expect(missed.map((w) => w.id)).toEqual([]);
    }
  });

  it.each([['of a map that divides into whole cells', 2560, 1536], ['of a map that does not', 3000, 2000], ['of one so wide that its cells are wider', 41_000, 7000]])('returns the walls it returned when they were filed by cell, %s', (_what, width, height) => {
    const rand = random(width);
    /** A side of a point: anywhere on the map or a third off it, on a cell's edge, or a hair from one. */
    const coord = (span: number) => {
      const at = (rand() * 1.6 - 0.3) * span;
      const kind = rand();
      return kind < 0.6 ? at : Math.round(at / 256) * 256 + (kind < 0.8 ? 0 : (rand() - 0.5) * 1e-3);
    };
    const walls = Array.from({ length: 500 }, (_, i): WallSegment => {
      const [x1, y1, kind] = [coord(width), coord(height), rand()];
      const x2 = kind < 0.2 ? x1 : kind < 0.3 ? coord(width) * 50 : coord(width);
      const y2 = kind < 0.05 || (kind > 0.3 && kind < 0.5) ? y1 : coord(height);
      return { id: `w${i}`, x1, y1, x2, y2, type: 'wall' };
    });
    // Laid over each other, and one in the list twice.
    walls.push(...walls.slice(0, 20).map((w) => ({ ...w })), walls[0]);
    const [grid, byCell] = [new WallGrid(walls, 256, width, height), new WallsByCell(walls, 256, width, height)];
    for (let q = 0; q < 300; q++) {
      const [x, y, r] = [coord(width), coord(height), rand() * (q % 10 === 0 ? width : 700)];
      const found = grid.query(x, y, r);
      expect(new Set(found)).toEqual(new Set(byCell.query(x, y, r)));
      expect(new Set(found).size).toBe(found.length);
    }
  });

  it('returns two walls that share an id, each as itself', () => {
    // Sight takes its candidates from here; dropping the second wall with a
    // repeated id let players see through it on a map of more than 200 walls.
    const a: WallSegment = { id: 'same', x1: 100, y1: 100, x2: 200, y2: 100, type: 'wall' };
    const b: WallSegment = { id: 'same', x1: 2000, y1: 1500, x2: 2100, y2: 1500, type: 'wall' };
    const found = new WallGrid([a, b], 256, mapW, mapH).query(1500, 1000, 3000);
    expect(found).toHaveLength(2);
    expect(found).toEqual(expect.arrayContaining([a, b]));
  });

  it('takes well under 50 ms over a wall reaching ten million pixels', () => {
    const walls: WallSegment[] = Array.from({ length: 200 }, (_, i) => ({
      id: `w${i}`, x1: i * 10, y1: 100, x2: i * 10 + 5, y2: 100, type: 'wall',
    }));
    walls.push({ id: 'far', x1: 0, y1: 0, x2: 1e7, y2: 1e7, type: 'wall' });
    const started = performance.now();
    const found = new WallGrid(walls, 256, 2500, 2500).query(1250, 1250, 4000);
    expect(performance.now() - started).toBeLessThan(timeBudget(50));
    expect(found).toHaveLength(201);
  });

  it('costs the same however far past the map the walls reach', () => {
    const across = (reach: number): WallSegment[] => Array.from({ length: 1000 }, (_, i) => ({
      id: `w${i}`, x1: -reach, y1: (i * 7) % 2500 - reach, x2: 2500 + reach, y2: 2500 - ((i * 7) % 2500) + reach, type: 'wall',
    }));
    const cost = (walls: WallSegment[]) => {
      const started = performance.now();
      new WallGrid(walls, 256, 2500, 2500).query(1250, 1250, 4000);
      return performance.now() - started;
    };
    cost(across(0)); // warm up
    expect(cost(across(1e7))).toBeLessThan(cost(across(0)) * 3 + 20);
  });
});
