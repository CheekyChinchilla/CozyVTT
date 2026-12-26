/**
 * How far either side of a circle's middle it reaches along a line that
 * passes `off` from the middle; 0 where the line misses it. A new token on a
 * map of hexes is kept clear of the others by it (tokenPlacement.ts), a line
 * of hexes at a time.
 */
export function halfChord(radius: number, off: number): number {
  const squared = radius ** 2 - off ** 2;
  return squared > 0 ? Math.sqrt(squared) : 0;
}
