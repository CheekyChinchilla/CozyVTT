// ============================================
// Whether the ground a light reaches is ground somebody sees
//
// What a light reaches and what a token looks out on are both polygons
// (computeVisibility), with a corner for every wall end near them. Whether
// two of them share any ground is asked along the lines of a net laid over
// the map, eight to a cell across and eight down it: along one line each
// polygon is a few stretches, and two lists of stretches are compared in one
// pass. Ground the net misses is under an eighth of a cell both ways.
//
// Two polygons on either side of a wall share its line, which is no ground.
// Nor is what a polygon has past a wall's end for no better reason than that
// its rays are cast a little to either side of the end: a ray right at the
// corner two walls share can slip between them, and the outline cuts the
// corner between the last ray that meets a wall and the first that passes it.
// So ground is as thick, both ways, as those rays are apart (thinnestOn).
//
// Pure: it knows nothing of maps' rows, players or sockets.
// ============================================

import { cornersOf, type Outline } from './outline';
import type { Point } from './raycasting';

/** The lines of the net across and down each cell of the grid. */
const LINES_PER_CELL = 8;

/**
 * The most times a polygon's outline may cross the net's lines. One with
 * more, seen past thousands of short walls on a very large map, is asked
 * along every second line, or fourth, and so on, until it has fewer: a map
 * of 5,000 walls three cells long, 500 cells a side, crosses them about
 * 200,000 times. It bounds what a map's walls can make one polygon cost, in
 * time and in memory. A light's is asked along fewer, as a map may have two
 * hundred of them for each token that looks at it, and so is what fog leaves
 * of a light's (groundOn), which a map of single squares may cut to shreds.
 */
export const CROSSINGS_AT_MOST = { sight: 400_000, light: 50_000, shown: 100_000 };
/** What a polygon is of: what a token looks out on, or what a light reaches. */
export type GroundOf = 'sight' | 'light';

/** The thinnest ground there is, in map pixels, however near. */
const THINNEST_PX = 1;

/** How far apart the rays to either side of a wall's end are cast (computeVisibility), in radians, and a little over for rounding. */
const RAYS_APART = 0.00021;

/**
 * How many lines each way a polygon is asked about one at a time (furtherOn)
 * before it is asked about all of them at once. The first line two polygons
 * both lie on is nearly always ground they share.
 */
const LINES_ASKED_SINGLY = 4;

type Axis = 'x' | 'y';

/** A map's size: its sides in cells, and a cell's side in map pixels. */
export interface MapSize { width: number; height: number; gridSize: number }

/**
 * Where a polygon lies along lines one way. Line `i`'s stretches are the
 * pairs in `ends` from `starts[i]` to `starts[i + 1]`, in order, and none but
 * the lines from `first` up to `end` has any.
 */
interface Stretches { starts: Uint32Array; ends: Float32Array; first: number; end: number }

/** A polygon on a map, and where it lies along the net's lines: `x` those across the map, `y` those down it. */
export interface Ground {
  outline: Outline;
  /** The point it is seen from. */
  centre: Point;
  /** How far apart the net's lines are, and how thin ground is on this map (thinnestOn), in map pixels. */
  step: number;
  thinnest: number;
  /** It is asked along every line of the net, or every second, fourth and so on (CROSSINGS_AT_MOST). */
  every: number;
  along: Record<Axis, Stretches>;
  /** Where it lies along the lines `thinnest` further on than those, once enough of them are asked for, and how many were (furtherOn). */
  further: Partial<Record<Axis, Stretches>>;
  asked: Record<Axis, number>;
}

/** Lines one way: the first at `first`, each `step` past the one before. */
interface Lines { first: number; step: number; count: number }

/** The first of the lines at or past a place. */
const lineFrom = ({ first, step, count }: Lines, at: number): number => Math.min(count, Math.max(0, Math.ceil((at - first) / step)));

/** For each corner of a polygon, the first of the lines that run along `along` at or past it. A side crosses the lines between those of its two ends. */
function linesFromCorners(outline: Outline, along: Axis, lines: Lines): Uint32Array {
  const across = outline[along === 'x' ? 'y' : 'x'];
  const from = new Uint32Array(across.length);
  for (let i = 0; i < across.length; i += 1) from[i] = lineFrom(lines, across[i]);
  return from;
}

/** How many times a polygon's outline crosses the lines that run along `along`. */
function timesCrossed(outline: Outline, along: Axis, lines: Lines): number {
  const from = linesFromCorners(outline, along, lines);
  let times = 0;
  for (let i = 0, j = from.length - 1; i < from.length; j = i, i += 1) times += Math.abs(from[i] - from[j]);
  return times;
}

/**
 * Where a polygon's outline crosses each of the lines that run along `along`,
 * in order along the line.
 *
 * The outline goes round `centre` once, clockwise on the screen from the
 * left, so it crosses a line above the centre from left to right and one
 * below it from right to left. Counted from the top, the lines right of it
 * are crossed downwards and those left of it upwards. Filled in that way
 * round, the crossings are in order as they come, and only a line right at
 * the centre may need sorting.
 */
function crossings(outline: Outline, centre: Point, along: Axis, lines: Lines): Stretches {
  const across = along === 'x' ? 'y' : 'x';
  const [placeAlong, placeAcross] = [outline[along], outline[across]];
  const { first, step, count } = lines;
  const corners = cornersOf(outline);
  const from = linesFromCorners(outline, along, lines);

  const starts = new Uint32Array(count + 1);
  let [firstLine, endLine] = [count, 0];
  for (let i = 0, j = corners - 1; i < corners; j = i, i += 1) {
    firstLine = Math.min(firstLine, from[i]);
    endLine = Math.max(endLine, from[i]);
    for (let line = Math.min(from[j], from[i]), end = Math.max(from[j], from[i]); line < end; line += 1) starts[line + 1] += 1;
  }
  for (let line = 0; line < count; line += 1) starts[line + 1] += starts[line];

  const ends = new Float32Array(starts[count]);
  const middle = lineFrom(lines, centre[across]);
  /** Whether a line's crossings come in the order they lie along it, or the other way about. */
  const inOrder = (line: number) => (along === 'x') === (line < middle);
  const next = Uint32Array.from({ length: count }, (_, line) => (inOrder(line) ? starts[line] : starts[line + 1] - 1));
  const top = along === 'x' ? 0 : Math.max(0, outline.x.findIndex((x) => x >= centre.x));
  for (let n = 0; n < corners; n += 1) {
    const [i, j] = [(top + n) % corners, (top + n + corners - 1) % corners];
    if (from[i] === from[j]) continue;
    const slope = (placeAlong[i] - placeAlong[j]) / (placeAcross[i] - placeAcross[j]);
    for (let line = Math.min(from[j], from[i]), end = Math.max(from[j], from[i]); line < end; line += 1) {
      ends[next[line]] = placeAlong[j] + (first + line * step - placeAcross[j]) * slope;
      next[line] += inOrder(line) ? 1 : -1;
    }
  }
  for (let line = 0; line < count; line += 1) {
    for (let i = starts[line] + 1; i < starts[line + 1]; i += 1) {
      if (ends[i] < ends[i - 1]) {
        ends.subarray(starts[line], starts[line + 1]).sort();
        break;
      }
    }
  }
  return { starts, ends, first: firstLine, end: endLine };
}

/** The stretches longer than `thinnest` that line `line` of `a` and line `other` of `b` have in both. */
function shared(a: Stretches, line: number, b: Stretches, other: number, thinnest: number): number[] {
  const found: number[] = [];
  let [i, j] = [a.starts[line], b.starts[other]];
  const [endOfA, endOfB] = [a.starts[line + 1], b.starts[other + 1]];
  while (i < endOfA && j < endOfB) {
    const from = a.ends[i] > b.ends[j] ? a.ends[i] : b.ends[j];
    const aEndsFirst = a.ends[i + 1] < b.ends[j + 1];
    const to = aEndsFirst ? a.ends[i + 1] : b.ends[j + 1];
    if (to - from > thinnest) found.push(from, to);
    if (aEndsFirst) i += 2;
    else j += 2;
  }
  return found;
}

/** Stretches in order, as the only line there is. */
const asOneLine = (ends: number[]): Stretches => ({ starts: Uint32Array.of(0, ends.length), ends: Float32Array.from(ends), first: 0, end: 1 });

/** The thinnest ground on a map, in its pixels: as thick as the rays are apart where they have crossed all of it. */
const thinnestOn = ({ width, height, gridSize }: MapSize): number => Math.max(THINNEST_PX, Math.hypot(width, height) * gridSize * RAYS_APART);

/** How many numbers a ground holds, along the net's lines both ways. */
export const crossingsOf = ({ along }: Ground): number => along.x.ends.length + along.y.ends.length;

/** How many bytes a ground takes besides its outline, with what has been worked out of it since it was made (furtherOn). */
export const groundBytes = ({ along, further }: Ground): number => [along.x, along.y, further.x, further.y]
  .reduce((sum, lines) => sum + (lines ? lines.starts.byteLength + lines.ends.byteLength : 0), 0);

/** The net's lines on a map each way, or every second of them, or fourth, and so on. */
function netOver({ width, height, gridSize }: MapSize, every: number): Record<Axis, Lines> {
  const step = gridSize / LINES_PER_CELL;
  const lines = (cells: number): Lines => ({ first: step / 2, step: step * every, count: Math.ceil((cells * LINES_PER_CELL) / every) });
  return { x: lines(height), y: lines(width) };
}

/** Which of the net's lines a polygon is asked along, and about how many times its outline crosses those. */
export function linesAsked(outline: Outline, map: MapSize, of: GroundOf): { every: number; times: number } {
  const net = netOver(map, 1);
  const times = timesCrossed(outline, 'x', net.x) + timesCrossed(outline, 'y', net.y);
  let every = 1;
  while (times / every > CROSSINGS_AT_MOST[of]) every *= 2;
  return { every, times: Math.ceil(times / every) };
}

/** The ground of a map that lies in the polygon seen from `centre` (computeVisibility). */
export function groundOf(outline: Outline, centre: Point, map: MapSize, of: GroundOf): Ground {
  const { every } = linesAsked(outline, map, of);
  const net = netOver(map, every);
  return {
    outline, centre, step: map.gridSize / LINES_PER_CELL, thinnest: thinnestOn(map), every,
    along: { x: crossings(outline, centre, 'x', net.x), y: crossings(outline, centre, 'y', net.y) },
    further: {},
    asked: { x: 0, y: 0 },
  };
}

/** Where a polygon lies along the line `thinnest` further on than the net's line `line`: worked out for that line alone the first few times, and then for all of them and kept. */
function furtherOn(ground: Ground, along: Axis, line: number): { lines: Stretches; at: number } {
  const { outline, centre, step, thinnest, every, further, asked } = ground;
  const first = step / 2 + thinnest;
  asked[along] += 1;
  if (!further[along] && asked[along] <= LINES_ASKED_SINGLY) return { lines: crossings(outline, centre, along, { first: first + line * step, step, count: 1 }), at: 0 };
  const count = ground.along[along].starts.length - 1;
  return { lines: further[along] ??= crossings(outline, centre, along, { first, step: step * every, count }), at: line / every };
}

/** Some of a map's squares, as the runs of them along each row and down each column. */
export type Squares = Record<Axis, Stretches>;

/** The squares of a map that are `among` those asked for, by their numbers from the top left, row by row. */
export function squaresOf({ width, height, gridSize }: MapSize, among: (square: number) => boolean): Squares {
  const runs = (lines: number, along: number, squareAt: (line: number, at: number) => number): Stretches => {
    const starts = new Uint32Array(lines + 1);
    const ends: number[] = [];
    for (let line = 0; line < lines; line += 1) {
      let inRun = false;
      for (let at = 0; at <= along; at += 1) {
        const is = at < along && among(squareAt(line, at));
        if (is !== inRun) ends.push(at * gridSize);
        inRun = is;
      }
      starts[line + 1] = ends.length;
    }
    return { starts, ends: Float32Array.from(ends), first: 0, end: lines };
  };
  return {
    x: runs(height, width, (row, column) => row * width + column),
    y: runs(width, height, (column, row) => row * width + column),
  };
}

/** As much of every `each`th of a polygon's lines as lies on some squares of a map, or null where that comes to more than `atMost` numbers. */
function stretchesOn(of: Stretches, every: number, each: number, squares: Stretches, thinnest: number, atMost: number): Stretches | null {
  const lines = Math.ceil((of.starts.length - 1) / each);
  const starts = new Uint32Array(lines + 1);
  const ends: number[] = [];
  let [first, end] = [lines, 0];
  for (let line = 0; line < lines; line += 1) {
    const from = line * each;
    if (from >= of.first && from < of.end) {
      const on = shared(of, from, squares, Math.floor((from * every) / LINES_PER_CELL), thinnest);
      if (on.length > 0) [first, end] = [Math.min(first, line), line + 1];
      for (const at of on) ends.push(at);
      if (ends.length > atMost && lines > 1) return null;
    }
    starts[line + 1] = ends.length;
  }
  return { starts, ends: Float32Array.from(ends), first, end };
}

/** As much of a polygon's ground as lies on these squares of the map: none where it comes to no crossings (crossingsOf). Where they cut it into more than CROSSINGS_AT_MOST it is asked along fewer lines, which finds less of it and never more. */
export function groundOn(ground: Ground, squares: Squares): Ground {
  const { every, thinnest, along } = ground;
  for (let each = 1; ; each *= 2) {
    const on = (axis: Axis) => stretchesOn(along[axis], every, each, squares[axis], thinnest, CROSSINGS_AT_MOST.shown / 2);
    const x = on('x');
    const y = x && on('y');
    if (!x || !y) continue;
    // Where the lines are the same ones, so are those further on.
    return each === 1 ? { ...ground, along: { x, y } } : { ...ground, every: every * each, along: { x, y }, further: {}, asked: { x: 0, y: 0 } };
  }
}

/** Whether two polygons of one map share any ground: a stretch of a line, and the same stretch of the line `thinnest` further on. */
export function groundsMeet(a: Ground, b: Ground): boolean {
  const { thinnest } = a;
  const every = Math.max(a.every, b.every);
  const meetAlong = (along: Axis): boolean => {
    const [ofA, ofB] = [a.along[along], b.along[along]];
    const from = Math.ceil(Math.max(ofA.first * a.every, ofB.first * b.every) / every) * every;
    const to = Math.min(ofA.end * a.every, ofB.end * b.every);
    for (let line = from; line < to; line += every) {
      const here = shared(ofA, line / a.every, ofB, line / b.every, thinnest);
      if (here.length === 0) continue;
      const [furtherA, furtherB] = [furtherOn(a, along, line), furtherOn(b, along, line)];
      const further = shared(furtherA.lines, furtherA.at, furtherB.lines, furtherB.at, thinnest);
      if (shared(asOneLine(here), 0, asOneLine(further), 0, thinnest).length > 0) return true;
    }
    return false;
  };
  return meetAlong('x') || meetAlong('y');
}
