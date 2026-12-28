/**
 * rules/markedRuns.ts
 * The places of a map, line by line, with those that are taken marked.
 *
 * ---------------------------------------------------------------------------
 * DUPLICATED FILE: these two copies must stay byte-for-byte identical:
 *   frontend/src/utils/rules/markedRuns.ts
 *   backend/src/utils/rules/markedRuns.ts
 * ---------------------------------------------------------------------------
 * A parity test in the backend suite (__tests__/hexPlaces.test.ts) compares
 * the two files and fails on any difference. Edit one, copy it to the other.
 *
 * A token takes a run of places on each line near it. A run is counted in at
 * its first place and out past its last, and one walk over the table then adds
 * the ends up, so marking costs the same however long a run is. The places a
 * new token may stand on a map of hexes are found by it (hexPlaces.ts), and
 * the squares the server puts one on by itself (its utils/tokenPlacement.ts).
 */

/** Lines of `places` places each, counted from 0. Read it once addUpRuns has gone over it. */
export interface MarkedRuns { lines: number; places: number; marks: Int32Array }

/** A table with nothing marked. */
export function noRuns(lines: number, places: number): MarkedRuns {
  return { lines, places, marks: new Int32Array(lines * (places + 1)) };
}

/** Marks the places of a line from one to another, both of them too: as much of the run as the table has. */
export function markRun({ lines, places, marks }: MarkedRuns, line: number, first: number, last: number): void {
  const from = Math.max(first, 0);
  const past = Math.min(last + 1, places);
  if (line < 0 || line >= lines || !(from < past)) return;
  marks[line * (places + 1) + from] += 1;
  marks[line * (places + 1) + past] -= 1;
}

/** Adds the ends of the runs up, after which each place holds how many runs it is in. */
export function addUpRuns({ lines, places, marks }: MarkedRuns): void {
  for (let line = 0; line < lines; line++) {
    const start = line * (places + 1);
    for (let place = 1; place < places; place++) marks[start + place] += marks[start + place - 1];
  }
}

/** Whether a place of the table is in a run. */
export function isMarked({ places, marks }: MarkedRuns, line: number, place: number): boolean {
  return marks[line * (places + 1) + place] > 0;
}

/** The marked places of a line as runs, the first and the last of each, as long as they can be. */
export function runsMarked(table: MarkedRuns, line: number): [number, number][] {
  const runs: [number, number][] = [];
  let first: number | null = null;
  for (let place = 0; place <= table.places; place++) {
    const isIn = place < table.places && isMarked(table, line, place);
    if (isIn && first === null) first = place;
    if (isIn || first === null) continue;
    runs.push([first, place - 1]);
    first = null;
  }
  return runs;
}
