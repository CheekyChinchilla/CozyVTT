/**
 * Where a token may stand on a map of hexes and which hexes it covers
 * (rules/hexPlaces.ts), and the table its search marks (rules/markedRuns.ts):
 * both files are the same in both projects. The page's tests ask them about
 * every layout and size (components/campaign/map/__tests__/hexGrid.test.ts),
 * and tokenPlacement.test.ts about a new token here.
 */

import { readFileSync } from 'fs';
import path from 'path';
import { clampTokenPosition } from '../../tokenCentre';
import { centreOn, hasRoom, hexesCovered, isFreePlace, nearestFreePlace, positionAbout, shareHex, siteOf, tokenSite, tokensStanding, type HexCells } from '../hexPlaces';
import { addUpRuns, isMarked, markRun, noRuns, runsMarked } from '../markedRuns';
import { HEX_GRID_TYPES } from '../mapGrid';
import { timeBudget } from '../../../__tests__/helpers/timeBudget';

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

  it('gives what lies together on a line as one run', () => {
    const table = noRuns(3, 8);
    for (const [line, first, last] of [[0, 0, 1], [0, 2, 3], [0, 2, 2], [0, 6, 7], [2, 4, 4]]) markRun(table, line, first, last);
    addUpRuns(table);
    expect([0, 1, 2].map((line) => runsMarked(table, line))).toEqual([[[0, 3], [6, 7]], [], [[4, 4]]]);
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

  it('two tokens share a hex where one is under both, whichever is asked first', () => {
    for (const [a, b] of [[1, 1], [2, 3], [4, 1], [3, 10]]) {
      const there = stood(6, 6, a);
      const covered = new Set(hexesCovered(map, there).map(({ col, row }) => `${col},${row}`));
      for (let i = 0; i < 144; i++) {
        const other = stood(i % 12, Math.floor(i / 12), b);
        const isShared = hexesCovered(map, other).some(({ col, row }) => covered.has(`${col},${row}`));
        expect([shareHex(map, there, other), shareHex(map, other, there)]).toEqual([isShared, isShared]);
      }
    }
    expect(shareHex(map, stood(4, 4, 1), { position: null })).toBe(false);
  });

  // One stored before sizes had a limit covers every hex its circle has the middle of, though no more are listed than the widest has.
  it('a token shares the outer hexes of one wider than there may be now', () => {
    const large: HexCells = { type, cols: 40, rows: 40 };
    const wide = token(13, 13, 14);
    const site = tokenSite(large, wide);
    if (!site) throw new Error('a token with a place has a site');
    const one = { width: 1, height: 1 };
    let shared = 0;
    for (let i = 0; i < 1600; i++) {
      const { at } = siteOf(type, { col: i % 40, row: Math.floor(i / 40) }, 'middle');
      const small = { position: positionAbout(large, at, one), size: one };
      const isUnder = Math.hypot(at.x - site.at.x, at.y - site.at.y) < 7;
      expect([shareHex(large, small, wide), shareHex(large, wide, small)]).toEqual([isUnder, isUnder]);
      if (isUnder) shared += 1;
    }
    expect(shared).toBeGreaterThan(150);
    expect(hexesCovered(large, wide).length).toBeLessThan(100);
  });

  it('one far wider than its map is worked out by the map', () => {
    const start = performance.now();
    for (const side of [1e4, 1e9, 1e300]) {
      const others = tokensStanding(map, Array.from({ length: 200 }, () => token(0, 0, side)));
      expect(typeof isFreePlace(map, stood(11, 11, 1), others)).toBe('boolean');
    }
    expect(performance.now() - start).toBeLessThan(timeBudget(1000));
  });

  /** How many times the larger or the smaller of two numbers is asked for: at least once for each line of hexes gone over, and for each run marked or put beside another. */
  function workOf(search: () => void): number {
    const { min, max } = Math;
    let asked = 0;
    Math.min = (...of) => { asked += 1; return min(...of); };
    Math.max = (...of) => { asked += 1; return max(...of); };
    try {
      search();
    } finally {
      Math.min = min;
      Math.max = max;
    }
    return asked;
  }

  // The server asks while the map is locked, and a map may hold a thousand of them.
  it('each token far wider than its map is gone over line by line once or twice, however many lines a new one is on', () => {
    const large: HexCells = { type, cols: 60, rows: 60 };
    const lines = Math.ceil(60 / (Math.sqrt(3) / 2));
    for (const side of [1, 9, 10]) {
      const size = { width: side, height: side };
      const search = (count: number) => {
        const others = tokensStanding(large, Array.from({ length: count }, () => token(0, 0, 70)));
        let free: { x: number; y: number } | null = null;
        const work = workOf(() => { free = nearestFreePlace(large, { x: 30, y: 30 }, size, others); });
        expect(free).not.toBeNull();
        return work;
      };
      // What each more of them adds.
      expect((search(41) - search(1)) / 40 / lines).toBeLessThan(side === 10 ? 10 : 7);
    }
  });

  it('whether a place is free is asked of a token far wider than its map on the new one\'s own lines alone', () => {
    const large: HexCells = { type, cols: 60, rows: 60 };
    const size = { width: 9, height: 9 };
    // In the corner furthest from the middle of each, which is past the reach of their circles.
    const free = nearestFreePlace(large, { x: 60, y: 0 }, size, tokensStanding(large, [token(0, 0, 70)]));
    if (!free) throw new Error('the corner is free');
    const asked = { position: positionAbout(large, free, size), size };
    const others = tokensStanding(large, Array.from({ length: 40 }, () => token(0, 0, 70)));
    expect(isFreePlace(large, asked, others)).toBe(true);
    expect((workOf(() => { isFreePlace(large, asked, others); }) - workOf(() => { isFreePlace(large, asked, others.slice(0, 1)); })) / 39).toBeLessThan(80);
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
  });

  it('there is none on a map with one place, once it is taken', () => {
    const [one, tiny] = [{ width: 1, height: 1 }, { type, cols: 1, rows: 1 }];
    expect(nearestFreePlace(tiny, { x: 0.5, y: 0.5 }, one, [])).toEqual({ x: 0.5, y: 0.5 });
    expect(nearestFreePlace(tiny, { x: 0.5, y: 0.5 }, one, tokensStanding(tiny, [token(0, 0)]))).toBeNull();
  });

  // The way no hex leaves it whole, the map keeps it to its edge, so it is a little off the hex it stands on.
  it('a token as large as its map one way, or larger, stands on one hex wherever it is put, and is kept there', () => {
    const wrong: string[] = [];
    let held = 0;
    for (let cols = 1; cols <= 11; cols++) {
      for (let rows = 1; rows <= 11; rows++) {
        for (const side of [1, 2, 3, 4, 7, 10].filter((wide) => wide >= Math.min(cols, rows))) {
          const small = { type, cols, rows };
          const size = { width: side, height: side };
          const box = { width: cols, height: rows };
          for (const [x, y] of [[0, 0], [cols / 2, rows / 2], [cols, rows]]) {
            const site = tokenSite(small, { position: clampTokenPosition({ x, y }, size, box), size });
            const position = site && positionAbout(small, centreOn(small, site, size), size);
            const again = position && tokenSite(small, { position, size });
            const isOnMap = position && JSON.stringify(clampTokenPosition(position, size, box)) === JSON.stringify(position);
            held += 1;
            // As large both ways, or larger, it has one place, which may be between the hexes, and so may two by two with a cell to spare.
            const isAlone = Math.max(cols, rows) <= (side === 2 ? 3 : side);
            if (!isAlone && !(isOnMap && site && hasRoom(small, site, size) && JSON.stringify(again) === JSON.stringify(site))) wrong.push(`${cols} by ${rows}, size ${side}, from ${x},${y}`);
          }
        }
      }
    }
    expect(wrong).toEqual([]);
    expect(held).toBeGreaterThan(500);
  });
});

describe('the two copies of', () => {
  it.each(['hexPlaces.ts', 'markedRuns.ts'])('rules/%s are identical', (file) => {
    const root = path.resolve(__dirname, '../../../../..');
    const copy = (project: string) => readFileSync(path.join(root, project, 'src/utils/rules', file), 'utf8');
    expect(copy('frontend')).toBe(copy('backend'));
  });
});
