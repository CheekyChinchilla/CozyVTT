/**
 * Where a token may stand on a map of hexes and which hexes it covers
 * (rules/hexPlaces.ts), and the table its search marks (rules/markedRuns.ts):
 * both files are the same in both projects. The page's tests ask them about
 * every layout and size (components/campaign/map/__tests__/hexGrid.test.ts),
 * and tokenPlacement.test.ts about a new token here.
 */

import { readFileSync } from 'fs';
import path from 'path';
import { hexesCovered, isFreePlace, nearestFreePlace, positionAbout, tokenSite, tokensStanding, type HexCells } from '../hexPlaces';
import { addUpRuns, isMarked, markRun, noRuns } from '../markedRuns';
import { HEX_GRID_TYPES } from '../mapGrid';

const token = (x: number, y: number, side = 1) => ({ position: { x, y }, size: { width: side, height: side } });

describe('the table of runs', () => {
  const read = (lines: number, places: number, runs: [number, number, number][]): string[] => {
    const table = noRuns(lines, places);
    for (const [line, first, last] of runs) markRun(table, line, first, last);
    addUpRuns(table);
    return Array.from({ length: lines }, (_, line) => Array.from({ length: places }, (__, place) => (isMarked(table, line, place) ? '#' : '.')).join(''));
  };

  it('holds the places of each run, the first and the last too, on its own line', () => {
    expect(read(3, 6, [[0, 1, 2], [2, 3, 3], [2, 0, 0]])).toEqual(['.##...', '......', '#..#..']);
  });

  it('holds what runs over each other have between them', () => {
    expect(read(1, 8, [[0, 1, 4], [0, 3, 6], [0, 3, 3]])).toEqual(['.######.']);
  });

  it('takes as much of a run as it has places for, and nothing of one on no line of it', () => {
    expect(read(2, 4, [[0, -3, 1], [1, 3, 9], [-1, 0, 3], [2, 0, 3], [0, 4, 9], [0, -5, -1]])).toEqual(['##..', '...#']);
    expect(read(2, 4, [[0, -Infinity, Infinity], [1, 1e300, 1e301], [1e300, 0, 3], [1, 3, 2]])).toEqual(['####', '....']);
  });
});

describe.each(HEX_GRID_TYPES)('on a map of %s', (type) => {
  const map: HexCells = { type, cols: 12, rows: 12 };
  /** A token of a side on the hexes near a place. */
  const stood = (x: number, y: number, side: number) => {
    const size = { width: side, height: side };
    const site = tokenSite(map, token(x, y, side));
    if (!site) throw new Error('a token with a place has a site');
    return { position: positionAbout(map, site.at, size), size };
  };

  it('a token covers 1, 3, 7 and 12 hexes by its size, and none with no place', () => {
    expect([1, 2, 3, 4].map((side) => hexesCovered(map, stood(4, 4, side)).length)).toEqual([1, 3, 7, 12]);
    expect(hexesCovered(map, { position: { x: null, y: 4 } })).toEqual([]);
  });

  it('a place is free where no hex is under two tokens and neither stands on the other', () => {
    const there = stood(4, 4, 3);
    const alone = tokensStanding(map, [there]);
    const covered = new Set(hexesCovered(map, there).map(({ col, row }) => `${col},${row}`));
    let shared = 0;
    for (let x = 0; x < 12; x++) {
      for (let y = 0; y < 12; y++) {
        const other = stood(x, y, 1);
        const isShared = hexesCovered(map, other).some(({ col, row }) => covered.has(`${col},${row}`));
        expect(isFreePlace(map, other, alone)).toBe(!isShared);
        if (isShared) shared += 1;
      }
    }
    expect(shared).toBeGreaterThan(4);
    // Between hexes: the hex it is in is free, and its middle is still on the other's ground.
    const [across, up] = type === 'hex-rows' ? [1, 2.45] : [2.45, 1];
    const between = token(there.position.x + across, there.position.y + up);
    expect(hexesCovered(map, between).some(({ col, row }) => covered.has(`${col},${row}`))).toBe(false);
    expect(isFreePlace(map, between, alone)).toBe(false);
    expect(isFreePlace(map, { position: { x: 'far', y: 1 } }, alone)).toBe(true);
  });

  // The page copies such a token, stored before sizes had a limit, among others of any size.
  it('the nearest free place of a token wider than there may be now is off every other', () => {
    const large: HexCells = { type, cols: 40, rows: 40 };
    for (const wide of [11, 12, 16]) {
      const site = tokenSite(large, token(14, 14, wide));
      const beside = tokenSite(large, token(14 + wide / 2, 14 + wide / 2 + 5, 1));
      if (!site || !beside) throw new Error('a token with a place has a site');
      const others = tokensStanding(large, [{ position: positionAbout(large, beside.at, { width: 1, height: 1 }), size: { width: 1, height: 1 } }]);
      const size = { width: wide, height: wide };
      const free = nearestFreePlace(large, site.at, size, others);
      expect(free && isFreePlace(large, { position: positionAbout(large, free, size), size }, others)).toBe(true);
    }
  });

  it('the nearest free place is the point\'s own hex, or else the nearest to it', () => {
    const one = { width: 1, height: 1 };
    const there = stood(5, 5, 1);
    const site = tokenSite(map, there);
    expect(site && nearestFreePlace(map, site.at, one, [])).toEqual(site?.at);
    const next = site && nearestFreePlace(map, site.at, one, tokensStanding(map, [there]));
    expect(next && site && Math.hypot(next.x - site.at.x, next.y - site.at.y)).toBeCloseTo(1, 9);
    expect(nearestFreePlace({ type, cols: 1, rows: 1 }, { x: 0.5, y: 0.5 }, one, [])).toBeNull();
  });
});

describe('the two copies of', () => {
  it.each(['hexPlaces.ts', 'markedRuns.ts'])('rules/%s are identical', (file) => {
    const root = path.resolve(__dirname, '../../../../..');
    const copy = (project: string) => readFileSync(path.join(root, project, 'src/utils/rules', file), 'utf8');
    expect(copy('frontend')).toBe(copy('backend'));
  });
});
