// ============================================
// The line of walls the GM is drawing, point by point.
//
// Each wall of it is sent as its end is placed, and the server may refuse
// one, or someone else take it away, before the line is done. What is drawn
// of the line, and where the next wall starts, go by the walls that are
// there.
//
// Pure: no React, no socket.
// ============================================

/** A point placed, and the wall that leads to it from the one before; the first has none. */
export interface LinePoint { x: number; y: number; wallId?: string }

/**
 * The points of a line whose walls are among `walls`. The line goes on from
 * the last point a wall still leads to, or from its start. A wall gone from
 * the middle leaves a gap: the point behind it keeps no `wallId`, as a first
 * point has none.
 */
export function lineAsItStands(points: readonly LinePoint[], walls: ReadonlyArray<{ id: string }>): readonly LinePoint[] {
  if (points.length < 2) return points;
  const held = new Set(walls.map((wall) => wall.id));
  const line = points.map(({ x, y, wallId }) => (wallId !== undefined && held.has(wallId) ? { x, y, wallId } : { x, y }));
  while (line.length > 1 && line[line.length - 1].wallId === undefined) line.pop();
  // A point neither ending a wall nor starting one is off the line, but for the one it goes on from.
  return line.filter((point, i) => i === line.length - 1 || point.wallId !== undefined || line[i + 1].wallId !== undefined);
}
