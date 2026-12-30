/**
 * Spatial Index for Wall Segments
 *
 * A uniform grid over the map. Accelerates ray-segment intersection testing
 * when a map has many wall segments (>200). For smaller maps, the linear
 * scan in raycasting.ts is fast enough.
 *
 * The grid covers the map and nothing beyond it, with at most
 * MAX_CELLS_PER_SIDE cells along either side (the cells grow on a larger
 * map). A wall is in the cells it passes through, taken column by column, not
 * in every cell of its bounding box, and anything past the map's edges is in
 * the edge cells nearest it. What the grid costs therefore depends on the
 * map, never on how far a wall's coordinates reach: one wall reaching ten
 * million pixels used to mean a billion cells, on every sight calculation. A
 * wall off the map stays a candidate in the edge cells, so the grid can
 * return a wall it need not, never miss one.
 *
 * No list of walls is kept for a cell: a grid is asked once, for the walls
 * near one viewer, and thousands of walls as long as the map would each be
 * put in hundreds of lists first.
 */

import type { WallSegment } from '../types/walls';
import { wallEnds, type WallEnds } from './storedGeometry';

/** The most cells the grid has along either side of the map. */
const MAX_CELLS_PER_SIDE = 128;

/** Cells of the grid, from the first to the last along each side. */
interface CellBox { firstCol: number; lastCol: number; firstRow: number; lastRow: number }

export class WallGrid {
  /** Each wall that has a place, once, with where it is. */
  private walls: Map<WallSegment, WallEnds> = new Map();
  private cellSize: number;
  private cols: number;
  private rows: number;

  constructor(walls: WallSegment[], cellSize: number, mapWidth: number, mapHeight: number) {
    const width = Number.isFinite(mapWidth) && mapWidth > 0 ? mapWidth : cellSize;
    const height = Number.isFinite(mapHeight) && mapHeight > 0 ? mapHeight : cellSize;
    this.cellSize = Math.max(cellSize, Math.max(width, height) / MAX_CELLS_PER_SIDE);
    this.cols = Math.max(1, Math.ceil(width / this.cellSize));
    this.rows = Math.max(1, Math.ceil(height / this.cellSize));
    for (const wall of walls) {
      const ends = wallEnds(wall);
      if (ends) this.walls.set(wall, ends);
    }
  }

  /** The column holding x, clamped to the grid. */
  private col(x: number): number {
    return Math.min(this.cols - 1, Math.max(0, Math.floor(x / this.cellSize)));
  }

  /** The row holding y, clamped to the grid. */
  private row(y: number): number {
    return Math.min(this.rows - 1, Math.max(0, Math.floor(y / this.cellSize)));
  }

  /** Whether a wall passes through any of these cells. */
  private isIn(box: CellBox, ends: WallEnds): boolean {
    // Left to right, so each column is visited once.
    const leftFirst = ends.x1 <= ends.x2;
    const ax = leftFirst ? ends.x1 : ends.x2;
    const ay = leftFirst ? ends.y1 : ends.y2;
    const bx = leftFirst ? ends.x2 : ends.x1;
    const by = leftFirst ? ends.y2 : ends.y1;
    const firstCol = this.col(ax);
    const lastCol = this.col(bx);
    const slope = bx > ax ? (by - ay) / (bx - ax) : 0;
    // A hair either way, so a wall that runs along a cell boundary is on
    // both sides of it whatever the rounding.
    const pad = this.cellSize * 1e-6;

    const upTo = Math.min(lastCol, box.lastCol);
    for (let c = Math.max(firstCol, box.firstCol); c <= upTo; c++) {
      // The stretch of the wall inside this column (the end columns take
      // whatever lies past the map's edge as well), and the rows it covers.
      const left = c === firstCol ? ax : c * this.cellSize;
      const right = c === lastCol ? bx : (c + 1) * this.cellSize;
      const yLeft = bx > ax ? ay + (left - ax) * slope : ay;
      const yRight = bx > ax ? ay + (right - ax) * slope : by;
      if (this.row(Math.min(yLeft, yRight) - pad) <= box.lastRow && this.row(Math.max(yLeft, yRight) + pad) >= box.firstRow) return true;
    }
    return false;
  }

  /**
   * Query segments within a bounding box (x±radius, y±radius).
   * Returns a de-duplicated list of candidate segments. Each wall is itself:
   * two that share an id are both returned, where de-duplicating by id used
   * to drop the second, and sight passed through it.
   */
  query(x: number, y: number, radius: number): WallSegment[] {
    const box: CellBox = {
      firstCol: this.col(x - radius),
      lastCol: this.col(x + radius),
      firstRow: this.row(y - radius),
      lastRow: this.row(y + radius),
    };
    const result: WallSegment[] = [];
    for (const [wall, ends] of this.walls) {
      if (this.isIn(box, ends)) result.push(wall);
    }
    return result;
  }
}
