/**
 * The walls near a point as they were found when every wall was filed under
 * each cell it passes through. It is what WallGrid (utils/spatialIndex.ts),
 * which files none, is held to, so keep it as it is.
 */

import { wallEnds, type WallEnds } from '../../utils/storedGeometry';
import type { WallSegment } from '../../types/walls';

const MAX_CELLS_PER_SIDE = 128;

export class WallsByCell {
  private cells: Map<number, WallSegment[]> = new Map();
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
      if (ends) this.insert(wall, ends);
    }
  }

  private col(x: number): number {
    return Math.min(this.cols - 1, Math.max(0, Math.floor(x / this.cellSize)));
  }

  private row(y: number): number {
    return Math.min(this.rows - 1, Math.max(0, Math.floor(y / this.cellSize)));
  }

  private insert(wall: WallSegment, ends: WallEnds): void {
    const leftFirst = ends.x1 <= ends.x2;
    const ax = leftFirst ? ends.x1 : ends.x2;
    const ay = leftFirst ? ends.y1 : ends.y2;
    const bx = leftFirst ? ends.x2 : ends.x1;
    const by = leftFirst ? ends.y2 : ends.y1;
    const firstCol = this.col(ax);
    const lastCol = this.col(bx);
    const slope = bx > ax ? (by - ay) / (bx - ax) : 0;
    const pad = this.cellSize * 1e-6;
    for (let c = firstCol; c <= lastCol; c++) {
      const left = c === firstCol ? ax : c * this.cellSize;
      const right = c === lastCol ? bx : (c + 1) * this.cellSize;
      const yLeft = bx > ax ? ay + (left - ax) * slope : ay;
      const yRight = bx > ax ? ay + (right - ax) * slope : by;
      const firstRow = this.row(Math.min(yLeft, yRight) - pad);
      const lastRow = this.row(Math.max(yLeft, yRight) + pad);
      for (let r = firstRow; r <= lastRow; r++) {
        const key = c * this.rows + r;
        const bucket = this.cells.get(key);
        if (bucket) bucket.push(wall);
        else this.cells.set(key, [wall]);
      }
    }
  }

  query(x: number, y: number, radius: number): WallSegment[] {
    const found = new Set<WallSegment>();
    for (let cx = this.col(x - radius); cx <= this.col(x + radius); cx++) {
      for (let cy = this.row(y - radius); cy <= this.row(y + radius); cy++) {
        for (const wall of this.cells.get(cx * this.rows + cy) ?? []) found.add(wall);
      }
    }
    return [...found];
  }
}
