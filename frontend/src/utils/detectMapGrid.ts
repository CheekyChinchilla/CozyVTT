// ============================================
// detectMapGrid
// Finds the size of the squares printed on a map's picture, and where the
// first of their lines lies.
//
// How it works:
//   1. The picture is drawn twice, once at its full width and once at its
//      full height, the other side at most 512 px, so that no line is lost
//      and a picture of 16,384 px a side stays small in memory.
//   2. Each column (then each row) gets one number: how sharply it differs
//      from the one before it. A printed line is a sharp edge along the whole
//      picture whether it is lighter or darker than the ground.
//   3. That list is slid over itself. It matches at one square's distance and
//      at every multiple, and the longest distance that still matches gives
//      the size to a small part of a pixel.
//   4. Both directions have to give the same size.
//   5. The list is laid over itself a square at a time. The lines then pile
//      up at one place in the square, whose distance from the picture's edge
//      is the offset. Where they pile up at more than one, are missing from a
//      good part of the picture, or run out of step with the size given, the
//      size is given without the offsets.
// ============================================

import { toHundredths } from './distance';

/** How far the picture is drawn across the direction being measured. */
const DEPTH_PX = 512;

/** The most pixels read of a canvas at a time, so that the page can answer in between. */
const PIXELS_AT_ONCE = 1024 * 1024;

/** Squares smaller than this are not looked for. */
const MIN_CELL_PX = 15;

/** Squares larger than this are not looked for. */
const MAX_CELL_PX = 600;

/** How well the list has to match itself for a grid to be offered, 0 to 1. */
const MIN_CONFIDENCE = 0.22;

/** A pattern is a grid only where this many squares fit. */
const MIN_CELLS = 3;

/** A line stands out from the ground this many pixels to each side of it. */
const LINE_REACH_PX = 12;

/**
 * The first match at least this share of the best one is taken for one square.
 * A later one is several squares; an earlier, weaker one is a pattern inside
 * the square.
 */
const FIRST_MATCH_SHARE = 0.6;

/** How much better every second match has to be for two steps to be one square. */
const PAIRED_MATCH = 1.2;

/** How far apart the two directions' sizes may be, as a share of the size. */
const AGREEMENT = 0.01;

/** One direction may show only every second, third or fourth line of the other. */
const MOST_LINES_MISSED = 4;

/**
 * How much of the lines has to be at one place in the square for it to be
 * where they are, 0 to 1. Two lines as strong as each other come to less from
 * about a sixth of a square apart; closer, they are the two sides of one.
 */
const MIN_GATHERED = 0.85;

/** How many of the lines have to be seen where they should be, as a share of them. */
const MIN_PRESENT = 0.75;

/** How many times as strong as the ground between two lines a line has to be to be seen. */
const STANDS_OUT = 2;

/** What is under this share of the strongest place in the square is ground, and no part of a line. */
const LINE_SHARE = 0.4;

/**
 * A first line this near the picture's edge, as a share of a square, is on it:
 * many pictures have their lines drawn just inside each square, and a whole
 * strip of squares would be added for the pixel before them.
 */
const ON_THE_EDGE = 0.03;

/** The least and the most that comes to, in pixels. On large squares the lines are not as much wider. */
const ON_THE_EDGE_PX = { least: 1.5, most: 3 };

/** How far apart the first lines across and down may be read where they are as far in as each other, in pixels. */
const READ_ALIKE_PX = 1;

/**
 * How far the lines of one direction may be from the squares of the size
 * given at the far side of the picture, in pixels. Squares a little taller
 * than they are wide have no one size: each line is further out than the one
 * before it, and where they pile up is no first line.
 */
const MOST_DRIFT_PX = 2;

export interface GridDetectionResult {
  /** Pixels of the picture to one square, to two decimals. */
  cellSize: number;
  /** How certain the size is, 0 to 1. */
  confidence: number;
  /**
   * Pixels from the picture's left and top edges to the first line, to a
   * whole one; null where only the size is certain. It is of the strongest
   * lines this far apart, which on a floor of tiles may not be the grid's.
   */
  firstLine: { x: number; y: number } | null;
}

interface Period { size: number; confidence: number }

/** The size of the squares printed on a loaded picture, or null where no grid is clear. */
export async function detectMapGrid(picture: HTMLImageElement): Promise<GridDetectionResult | null> {
  const { naturalWidth: width, naturalHeight: height } = picture;
  if (!width || !height) return null;
  // Unpacked away from the page where the browser can; drawing it does so otherwise.
  if (typeof picture.decode === 'function') await picture.decode().catch(() => undefined);

  const columns = await edgesAlong(picture, width, Math.min(height, DEPTH_PX), 'across');
  const rows = columns && await edgesAlong(picture, height, Math.min(width, DEPTH_PX), 'down');
  if (!columns || !rows) return null;

  const across = findPeriod(columns);
  const down = findPeriod(rows);
  if (!across || !down) return null;
  const size = sizeBothGive(across, width, down, height);
  if (size === null) return null;
  // Looked for with the size as it is given, so that the two fit the whole picture together.
  const cellSize = toHundredths(size);
  const firstIn = (edges: Float64Array, { size: apart }: Period) => {
    // One direction may show only every second line: its own are looked for.
    const squares = Math.round(apart / cellSize);
    const drift = Math.abs(apart / squares - cellSize) * (edges.length / cellSize);
    return drift > MOST_DRIFT_PX ? null : firstLineIn(edges, cellSize * squares);
  };
  const x = firstIn(columns, across);
  const y = firstIn(rows, down);
  return {
    cellSize,
    confidence: Math.min(1, (across.confidence + down.confidence) / 2),
    firstLine: x === null || y === null ? null : firstOfSquares(x, y, cellSize),
  };
}

/** Lets the page answer before the next part of the work. */
const pause = () => new Promise<void>((resolve) => { window.setTimeout(resolve, 0); });

/**
 * How sharply each column of the picture ('across') or each row ('down')
 * differs from the one before it, or null where there is no canvas to read.
 */
async function edgesAlong(
  picture: HTMLImageElement,
  length: number,
  depth: number,
  direction: 'across' | 'down',
): Promise<Float64Array | null> {
  const across = direction === 'across';
  const canvas = document.createElement('canvas');
  canvas.width = across ? length : depth;
  canvas.height = across ? depth : length;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  // Under the clear parts of a picture, a ground as far from dark lines as from light ones.
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(picture, 0, 0, canvas.width, canvas.height);

  const edges = new Float64Array(length);
  const step = Math.max(1, Math.floor(PIXELS_AT_ONCE / depth));
  for (let start = 0; start < length; start += step) {
    await pause();
    // One more line before the part, for its first line to be compared with.
    const from = Math.max(0, start - 1);
    const count = Math.min(length, start + step) - from;
    const { data } = across
      ? ctx.getImageData(from, 0, count, depth)
      : ctx.getImageData(0, from, depth, count);
    const brightness = (line: number, at: number) => {
      const i = (across ? at * count + line : line * depth + at) * 4;
      return 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    };
    for (let at = 0; at < depth; at++) {
      let before = brightness(0, at);
      for (let line = 1; line < count; line++) {
        const here = brightness(line, at);
        edges[from + line] += Math.abs(here - before);
        before = here;
      }
    }
  }
  // Its memory is given back at once: a phone holds only a few canvases this size.
  canvas.width = 0;
  canvas.height = 0;
  return edges;
}

/** The list with the ground around each line taken away, and one pixel's jitter with it. */
function linesIn(edges: Float64Array): Float64Array {
  const n = edges.length;
  const sums = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) sums[i + 1] = sums[i] + edges[i];
  const apart = edges.map((edge, i) => {
    const from = Math.max(0, i - LINE_REACH_PX);
    const to = Math.min(n, i + LINE_REACH_PX + 1);
    return edge - (sums[to] - sums[from]) / (to - from);
  });
  return apart.map((_, i) => (apart[Math.max(0, i - 1)] + 2 * apart[i] + apart[Math.min(n - 1, i + 1)]) / 4);
}

/** How alike the list and itself moved by `lag` are: 1 is the same, 0 nothing alike. */
function likeness(lines: Float64Array, lag: number): number {
  let both = 0;
  let first = 0;
  let second = 0;
  for (let i = 0, j = lag; j < lines.length; i++, j++) {
    both += lines[i] * lines[j];
    first += lines[i] * lines[i];
    second += lines[j] * lines[j];
  }
  return first > 0 && second > 0 ? both / Math.sqrt(first * second) : 0;
}

/** Where the match is best between whole pixels, from the three around its top. */
function topBetween(match: (lag: number) => number, lag: number): number {
  const [before, top, after] = [match(lag - 1), match(lag), match(lag + 1)];
  const bend = before - 2 * top + after;
  return bend < 0 ? lag + (before - after) / (2 * bend) : lag;
}

/** How far apart the lines are along one direction, or null where they are not evenly spaced. */
function findPeriod(edges: Float64Array): Period | null {
  const n = edges.length;
  const longest = Math.min(Math.floor(n / MIN_CELLS), MAX_CELL_PX);
  if (longest < MIN_CELL_PX) return null;

  const lines = linesIn(edges);
  const known = new Map<number, number>();
  const match = (lag: number) => {
    const before = known.get(lag);
    if (before !== undefined) return before;
    const found = likeness(lines, lag);
    known.set(lag, found);
    return found;
  };

  // Looked for from below the smallest square, so that a finer pattern is
  // known for one and its multiples are not taken for squares.
  const tops: number[] = [];
  for (let lag = 3; lag <= longest; lag++) {
    if (match(lag) > MIN_CONFIDENCE && match(lag) > match(lag - 1) && match(lag) >= match(lag + 1)) tops.push(lag);
  }
  const best = Math.max(...tops.map(match));
  const first = tops.find((lag) => match(lag) >= best * FIRST_MATCH_SHARE);
  if (first === undefined || first < MIN_CELL_PX) return null;

  let size = topBetween(match, first);
  if (size * 2 <= longest && isHalfASquare(match, size, n)) size = topBetween(match, Math.round(size * 2));

  // Twice as far each time: a peak read over many squares gives one square closer.
  for (let squares = 2; squares * size + 1 < n / 2; squares *= 2) {
    const about = Math.round(squares * size);
    let top = about;
    for (let lag = about - 2; lag <= about + 2; lag++) if (match(lag) > match(top)) top = lag;
    if (match(top) < match(first) / 2) break;
    size = topBetween(match, top) / squares;
  }
  return { size, confidence: match(first) };
}

/** Painted ground often repeats at half a square; the whole ones then match clearly better. */
function isHalfASquare(match: (lag: number) => number, size: number, n: number): boolean {
  const average = (steps: number[]) => {
    const lags = steps.map((step) => Math.round(step * size)).filter((lag) => lag + 1 < n / 2);
    return lags.reduce((sum, lag) => sum + Math.max(match(lag - 1), match(lag), match(lag + 1)), 0) / Math.max(1, lags.length);
  };
  return average([2, 4, 6]) > average([1, 3, 5]) * PAIRED_MATCH;
}

/** The size both directions give, the longer one counting for more, or null where they disagree. */
function sizeBothGive(across: Period, width: number, down: Period, height: number): number | null {
  const smaller = Math.min(across.size, down.size);
  const larger = Math.max(across.size, down.size);
  const times = Math.round(larger / smaller);
  if (times > MOST_LINES_MISSED || Math.abs(larger / times - smaller) > smaller * AGREEMENT) return null;
  return times > 1 ? smaller : (across.size * width + down.size * height) / (width + height);
}

/**
 * How far from the picture's edge the first line lies, for lines this far
 * apart, or null where they are not all at one place in the square, or are not
 * at every square. The place is an angle, one turn to the square, so that
 * lines on both sides of the picture's edge are near each other.
 */
function firstLineIn(edges: Float64Array, apart: number): number | null {
  const lines = linesIn(edges);
  const places = Array.from({ length: Math.round(apart) }, () => ({ total: 0, cos: 0, sin: 0 }));
  lines.forEach((line, at) => {
    const turn = at / apart - Math.floor(at / apart);
    const place = places[Math.min(places.length - 1, Math.floor(turn * places.length))];
    place.total += line;
    place.cos += line * Math.cos(2 * Math.PI * turn);
    place.sin += line * Math.sin(2 * Math.PI * turn);
  });

  const strongest = Math.max(...places.map(({ total }) => total));
  const onLine = places.filter(({ total }) => total > 0 && total >= strongest * LINE_SHARE);
  const sum = (part: 'total' | 'cos' | 'sin') => onLine.reduce((all, place) => all + place[part], 0);
  const [total, cos, sin] = [sum('total'), sum('cos'), sum('sin')];
  if (!(total > 0) || Math.hypot(cos, sin) < total * MIN_GATHERED) return null;

  const first = (Math.atan2(sin, cos) / (2 * Math.PI)) * apart;
  return isAtEverySquare(lines, first, apart) ? first : null;
}

/**
 * The first of the squares' lines in the picture across and down, in whole
 * pixels, from where one of them lies each way. Lines as far in both ways are
 * both on the picture's edge or both not, however each was read.
 */
function firstOfSquares(lineX: number, lineY: number, cellSize: number): { x: number; y: number } {
  const pastEdge = (line: number) => line - Math.round(line / cellSize) * cellSize;
  const [x, y] = [pastEdge(lineX), pastEdge(lineY)];
  const alike = Math.abs(x - y) <= READ_ALIKE_PX;
  const near = Math.min(ON_THE_EDGE_PX.most, Math.max(ON_THE_EDGE_PX.least, cellSize * ON_THE_EDGE));
  const first = (past: number) => {
    if (Math.abs(alike ? (x + y) / 2 : past) <= near) return 0;
    return Math.round(past < 0 ? past + cellSize : past);
  };
  return { x: first(x), y: first(y) };
}

/** How strong the lines are at each of these places, a square or more apart, with a few pixels to each side for one a little out. */
function strengthsFrom(lines: Float64Array, first: number, apart: number): number[] {
  const strengths: number[] = [];
  const reach = Math.floor(Math.min(LINE_REACH_PX / 2, apart / 5));
  for (let line = first < 1 ? first + apart : first; line < lines.length; line += apart) {
    const near = lines.subarray(Math.max(0, Math.round(line) - reach), Math.round(line) + reach + 1);
    strengths.push(Math.max(0, ...near));
  }
  return strengths;
}

const middling = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

/**
 * Whether there is a line at every square, or nearly: one as strong as most,
 * and that stands out from what is halfway between two. Printed ones go right
 * across the picture. Walls and floors repeat at a square's distance too, but
 * only where the map has them, and on any part of the square.
 */
function isAtEverySquare(lines: Float64Array, first: number, apart: number): boolean {
  const strengths = strengthsFrom(lines, first, apart);
  const least = middling(strengths) * LINE_SHARE;
  const ground = middling(strengthsFrom(lines, first + apart / 2, apart)) * STANDS_OUT;
  return strengths.filter((strength) => strength >= least && strength > ground).length >= strengths.length * MIN_PRESENT;
}
