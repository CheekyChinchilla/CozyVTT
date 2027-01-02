/**
 * Reading a UVTT file, and noticing when its picture does not cover its walls.
 *
 * A UVTT holds one map image and the geometry that goes with it. Some exporters
 * crop the image to part of the map and then write out the walls for all of it,
 * which imports as a map with bare areas the GM cannot explain. The parser
 * counts that geometry so the import can ask before going ahead.
 *
 * A wall counts as outside only when **both** ends are. Walls that sit on the
 * map's edge are ordinary, and one endpoint a hair over the line must not set
 * the whole thing off.
 */

import { randomUUID } from 'crypto';
import {
  LINED_UP_TOO_LARGE_WARNING, MAX_UVTT_BYTES_ONCE_READ, NO_SQUARE_SIZE_WARNING, SQUARE_SIZE_DOES_NOT_FIT_WARNING, contentsOfUVTT, mapFromUVTT, type UVTTParseOptions,
} from './uvttParser';
import { MAX_UVTT_TEXT_BYTES, scanUvtt, TOO_MUCH_BESIDE_THE_PICTURE } from './uvttScan';
import { STRETCHED_PICTURE } from '../validators/maps';
import { collected } from '../__tests__/helpers/heldInMemory';
import { timeBudget } from '../__tests__/helpers/timeBudget';

// Wrapped so a test can see whether the parser made an id for anything.
jest.mock('crypto', () => {
  const actual = jest.requireActual<typeof import('crypto')>('crypto');
  return { ...actual, randomUUID: jest.fn(actual.randomUUID) };
});
const uuidMock = randomUUID as unknown as jest.Mock;

/** A 1x1 PNG, enough for the parser to decode and sniff. */
const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

type ReadOptions = UVTTParseOptions & { maxImageBytes?: number };

/** A file in memory read as the import reads one from the disk, `pieceBytes` of it at a time. */
function readUVTT(file: Buffer, options: ReadOptions = {}, pieceBytes = file.length) {
  let decoded: Buffer[] = [];
  const scan = scanUvtt({ begin: () => { decoded = []; }, write: (bytes) => { decoded.push(bytes); } }, options.maxImageBytes);
  for (let at = 0; at < file.length; at += pieceBytes) scan.take(file.subarray(at, at + pieceBytes));
  return { ...contentsOfUVTT(scan.end(), options), imageBuffer: Buffer.concat(decoded) };
}

/** A file read and made into a map in one go, its picture as small as PNG_BASE64 is. */
function parseUVTT(file: Buffer, gridSizePx = 70, options: ReadOptions = {}) {
  const contents = readUVTT(file, options);
  return { ...mapFromUVTT(contents, gridSizePx, { width: 1, height: 1 }), imageBuffer: contents.imageBuffer };
}

type Point = { x: number; y: number };

function uvtt(overrides: {
  mapSize?: Point;
  mapOrigin?: Point;
  lineOfSight?: Point[][];
  objectsLineOfSight?: Point[][];
  portals?: { bounds: Point[]; closed?: boolean }[];
  lights?: { position: Point; range: number; color?: string }[];
  format?: number;
}): Buffer {
  return Buffer.from(
    JSON.stringify({
      format: overrides.format ?? 0.3,
      resolution: {
        map_origin: overrides.mapOrigin ?? { x: 0, y: 0 },
        map_size: overrides.mapSize ?? { x: 10, y: 10 },
        pixels_per_grid: 140,
      },
      line_of_sight: overrides.lineOfSight ?? [],
      objects_line_of_sight: overrides.objectsLineOfSight ?? [],
      portals: overrides.portals ?? [],
      lights: overrides.lights ?? [],
      environment: { baked_lighting: false, ambient_light: '00000000' },
      image: PNG_BASE64,
    })
  );
}

/** Move a polyline by (dx, dy), for building an offset-export fixture. */
const shift = (points: Point[], dx: number, dy: number): Point[] =>
  points.map((p) => ({ x: p.x + dx, y: p.y + dy }));

/** A square of wall starting at (ox, oy), one grid square on a side. */
const square = (ox: number, oy: number): Point[] => [
  { x: ox, y: oy },
  { x: ox + 1, y: oy },
  { x: ox + 1, y: oy + 1 },
  { x: ox, y: oy + 1 },
  { x: ox, y: oy },
];

describe('parseUVTT', () => {
  describe('geometry the map image covers', () => {
    it('reports nothing out of bounds for a map that fits', () => {
      const result = parseUVTT(uvtt({ lineOfSight: [square(2, 2)] }));
      expect(result.outOfBounds).toEqual({ walls: 0, doors: 0, lights: 0 });
    });

    it('leaves a wall running along the map edge alone', () => {
      const edge: Point[] = [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: 10 },
      ];
      expect(parseUVTT(uvtt({ lineOfSight: [edge] })).outOfBounds.walls).toBe(0);
    });

    it('leaves a wall with one end just over the line alone', () => {
      // Half outside is how a building meets the edge of its own picture.
      const straddling: Point[] = [
        { x: 9, y: 5 },
        { x: 11, y: 5 },
      ];
      expect(parseUVTT(uvtt({ lineOfSight: [straddling] })).outOfBounds.walls).toBe(0);
    });
  });

  describe('geometry the map image does not cover', () => {
    it('counts a wall whose both ends are past the right edge', () => {
      const result = parseUVTT(uvtt({ lineOfSight: [square(20, 2)] }));
      // A closed square is four segments.
      expect(result.outOfBounds.walls).toBe(4);
      expect(result.wallCount).toBe(4);
    });

    it('counts a wall at negative coordinates, which is how a crop reads', () => {
      expect(parseUVTT(uvtt({ lineOfSight: [square(-5, 2)] })).outOfBounds.walls).toBe(4);
    });

    it('counts doors and lights separately from walls', () => {
      const result = parseUVTT(
        uvtt({
          lineOfSight: [square(20, 2)],
          portals: [{ bounds: [{ x: 21, y: 3 }, { x: 21, y: 4 }] }],
          lights: [{ position: { x: 22, y: 3 }, range: 4 }],
        })
      );
      expect(result.outOfBounds).toEqual({ walls: 4, doors: 1, lights: 1 });
    });

    it('counts only what is outside when a file holds both', () => {
      const result = parseUVTT(uvtt({ lineOfSight: [square(2, 2), square(20, 2)] }));
      expect(result.wallCount).toBe(8);
      expect(result.outOfBounds.walls).toBe(4);
    });

    it('still returns every segment, because nothing is discarded', () => {
      const result = parseUVTT(uvtt({ lineOfSight: [square(2, 2), square(20, 2)] }));
      expect(result.wallSegments).toHaveLength(8);
    });
  });

  describe('the shape of what it returns', () => {
    it('converts grid units to pixels with the given grid size', () => {
      const result = parseUVTT(uvtt({ lineOfSight: [[{ x: 1, y: 2 }, { x: 3, y: 4 }]] }), 70);
      expect(result.wallSegments[0]).toMatchObject({ x1: 70, y1: 140, x2: 210, y2: 280 });
    });

    it('reads the map size', () => {
      const result = parseUVTT(uvtt({ mapSize: { x: 24, y: 33 } }));
      expect(result.mapWidth).toBe(24);
      expect(result.mapHeight).toBe(33);
    });
  });

  describe('map_origin, which says where the picture sits in the source map', () => {
    // A tool exporting a region of a larger map writes the region's offset here
    // and leaves the coordinates in the full map's space. Subtracting it is what
    // puts the geometry back on the picture. Confirmed against the reference
    // importer, which does ((point.x - origin.x) * pixelsPerGrid).
    const room = square(2, 2);

    it('lands geometry in the same place as an unshifted file', () => {
      const plain = parseUVTT(uvtt({ lineOfSight: [room] }));
      const offset = parseUVTT(
        uvtt({ mapOrigin: { x: 5, y: 3 }, lineOfSight: [shift(room, 5, 3)] })
      );
      expect(offset.wallSegments.map(({ id, ...rest }) => rest)).toEqual(
        plain.wallSegments.map(({ id, ...rest }) => rest)
      );
    });

    it('does not call an offset file out of bounds', () => {
      // Without the subtraction this geometry reads as x 7..8 against a 10-wide
      // map, then as x 12..13 once the origin grows, and starts prompting.
      const offset = parseUVTT(
        uvtt({ mapOrigin: { x: 10, y: 10 }, lineOfSight: [shift(room, 10, 10)] })
      );
      expect(offset.outOfBounds).toEqual({ walls: 0, doors: 0, lights: 0 });
    });

    it('moves doors and lights by the same amount', () => {
      const offset = parseUVTT(
        uvtt({
          mapOrigin: { x: 4, y: 1 },
          portals: [{ bounds: [{ x: 6, y: 3 }, { x: 6, y: 4 }] }],
          lights: [{ position: { x: 7, y: 2 }, range: 4 }],
        })
      );
      // (6-4, 3-1) and (7-4, 2-1) in grid units, times the 70px default.
      expect(offset.wallSegments[0]).toMatchObject({ x1: 140, y1: 140, x2: 140, y2: 210 });
      expect(offset.lightSources[0]).toMatchObject({ x: 210, y: 70 });
    });

    it('treats a missing origin as zero rather than throwing', () => {
      const noOrigin = Buffer.from(
        JSON.stringify({
          format: 0.3,
          resolution: { map_size: { x: 10, y: 10 }, pixels_per_grid: 140 },
          line_of_sight: [room],
          image: PNG_BASE64,
        })
      );
      expect(parseUVTT(noOrigin).wallSegments[0]).toMatchObject({ x1: 140, y1: 140 });
    });
  });

  describe('object walls, which Dungeondraft keeps separately', () => {
    // Furniture, pillars and crates live in objects_line_of_sight. They block
    // sight, but whether a table should is the GM's call, so they come in only
    // when asked for.
    const walls = [square(2, 2)];
    const furniture = [square(4, 4)];

    it('leaves them out by default', () => {
      const result = parseUVTT(uvtt({ lineOfSight: walls, objectsLineOfSight: furniture }));
      expect(result.wallCount).toBe(4);
      expect(result.objectWallCount).toBe(4);
    });

    it('includes them when asked, in the same array', () => {
      const result = parseUVTT(
        uvtt({ lineOfSight: walls, objectsLineOfSight: furniture }),
        70,
        { includeObjectWalls: true }
      );
      expect(result.wallCount).toBe(8);
      expect(result.wallSegments).toHaveLength(8);
    });

    it('counts none when the file has no such array', () => {
      expect(parseUVTT(uvtt({ lineOfSight: walls })).objectWallCount).toBe(0);
    });

    it('counts object walls outside the picture too, when they are included', () => {
      const result = parseUVTT(
        uvtt({ lineOfSight: walls, objectsLineOfSight: [square(20, 2)] }),
        70,
        { includeObjectWalls: true }
      );
      expect(result.outOfBounds.walls).toBe(4);
    });
  });

  describe('light colours', () => {
    const light = (color: string) => ({ position: { x: 2, y: 2 }, range: 4, color });

    it('takes a six-digit hex, with or without the hash', () => {
      expect(parseUVTT(uvtt({ lights: [light('ff8800')] })).lightSources[0].color).toBe('#ff8800');
      expect(parseUVTT(uvtt({ lights: [light('#FF8800')] })).lightSources[0].color).toBe('#ff8800');
    });

    it('takes eight digits, dropping the leading alpha pair', () => {
      // UVTT writes AARRGGBB. Dropping the trailing pair instead would give
      // #7fff88, a different colour, which is why this is pinned.
      expect(parseUVTT(uvtt({ lights: [light('7fff8800')] })).lightSources[0].color).toBe('#ff8800');
    });

    it('falls back for anything that is not a colour', () => {
      expect(parseUVTT(uvtt({ lights: [light('octarine')] })).lightSources[0].color).toBe('#ffcc66');
    });
  });

  describe('files it refuses', () => {
    it.each([
      ['not JSON at all', Buffer.from('this is not json')],
      ['null, which is JSON', Buffer.from('null')],
      ['no resolution', Buffer.from(JSON.stringify({ image: PNG_BASE64 }))],
      ['no image', Buffer.from(JSON.stringify({ resolution: { map_size: { x: 1, y: 1 } }, line_of_sight: [] }))],
    ])('%s', (_label, buffer) => {
      expect(() => parseUVTT(buffer)).toThrow(/Invalid UVTT file/);
    });
  });
  describe('files too big to build, refused before anything is built', () => {
    beforeEach(() => uuidMock.mockClear());
    afterEach(() => jest.restoreAllMocks());

    /** A file whose single polyline has `points` points, all on one spot. */
    const manyPoints = (points: number): Buffer => {
      const body = '{"x":0,"y":0},'.repeat(points - 1) + '{"x":0,"y":0}';
      return Buffer.from(
        `{"format":0.3,"resolution":{"map_size":{"x":10,"y":10},"pixels_per_grid":140},` +
          `"line_of_sight":[[${body}]],"portals":[],"lights":[],"image":"${PNG_BASE64}"}`
      );
    };

    it('refuses a million tiny polyline points without making a segment of any', () => {
      const started = Date.now();
      expect(() => parseUVTT(manyPoints(1_000_000))).toThrow(/more than a map can hold/i);
      expect(uuidMock).not.toHaveBeenCalled();
      expect(Date.now() - started).toBeLessThan(timeBudget(5000));
    }, 30000);

    it('refuses a file with far more points than a map holds before reading it as JSON', () => {
      // Reading 2.7 million points as JSON took the backend past its memory
      // limit, so the count has to come before the parse.
      const parse = jest.spyOn(JSON, 'parse');
      expect(() => parseUVTT(manyPoints(400_000))).toThrow(/more than a map can hold/i);
      expect(parse).not.toHaveBeenCalled();
    }, 30000);

    it('still reads a file with a great many furniture points it leaves out', () => {
      const furniture = Array.from({ length: 2_000 }, (_, i) =>
        Array.from({ length: 50 }, (_, j) => ({ x: (i + j) % 10, y: j % 10 }))
      );
      const lineOfSight = [[{ x: 0, y: 0 }, { x: 1, y: 0 }]];
      expect(parseUVTT(uvtt({ lineOfSight, objectsLineOfSight: furniture })).wallSegments).toHaveLength(1);
    });

    it('counts walls and doors together against the limit', () => {
      const lineOfSight = [Array.from({ length: 4000 }, (_, i) => ({ x: i % 10, y: 0 }))];
      const portals = Array.from({ length: 1100 }, () => ({
        bounds: [{ x: 0, y: 0 }, { x: 1, y: 0 }],
      }));
      expect(() => parseUVTT(uvtt({ lineOfSight, portals }))).toThrow(/5000/);
    });

    it('accepts a file exactly at the wall limit', () => {
      const lineOfSight = [Array.from({ length: 5001 }, (_, i) => ({ x: i % 10, y: 0 }))];
      expect(parseUVTT(uvtt({ lineOfSight })).wallSegments).toHaveLength(5000);
    });

    it('suggests leaving the furniture out when that would bring it under', () => {
      const big = [Array.from({ length: 3001 }, (_, i) => ({ x: i % 10, y: 0 }))];
      const buffer = uvtt({ lineOfSight: big, objectsLineOfSight: big });
      expect(() => parseUVTT(buffer, 70, { includeObjectWalls: true })).toThrow(/furniture/i);
      expect(parseUVTT(buffer).wallSegments).toHaveLength(3000);
    });

    it('refuses more than 200 lights without making any', () => {
      const lights = Array.from({ length: 201 }, () => ({ position: { x: 1, y: 1 }, range: 2 }));
      expect(() => parseUVTT(uvtt({ lights }))).toThrow(/200 lights/);
      expect(uuidMock).not.toHaveBeenCalled();
    });

    it('refuses a picture over the size limit before decoding it', () => {
      const decode = jest.spyOn(Buffer, 'from');
      expect(() => parseUVTT(uvtt({}), 70, { maxImageBytes: 10 })).toThrow(/picture.*too large/i);
      expect(decode.mock.calls.some((args) => (args as unknown[])[1] === 'base64')).toBe(false);
    });

    it('measures a picture behind a data: prefix without the prefix', () => {
      const prefixed = Buffer.from(
        JSON.stringify({
          resolution: { map_size: { x: 1, y: 1 } },
          line_of_sight: [],
          image: `data:image/png;base64,${PNG_BASE64}`,
        })
      );
      const exact = Buffer.from(PNG_BASE64, 'base64').length;
      expect(parseUVTT(prefixed, 70, { maxImageBytes: exact }).imageBuffer).toHaveLength(exact);
      expect(() => parseUVTT(prefixed, 70, { maxImageBytes: exact - 1 })).toThrow(/too large/i);
    });
  });

  describe('lights written by CozyVTT', () => {
    it('reads back a bright radius and a switched-off light', () => {
      const buffer = Buffer.from(
        JSON.stringify({
          resolution: { map_size: { x: 10, y: 10 } },
          line_of_sight: [],
          lights: [
            { position: { x: 1, y: 1 }, range: 8, bright_range: 6, enabled: false },
            { position: { x: 2, y: 2 }, range: 8, bright_range: 99 },
            { position: { x: 3, y: 3 }, range: 8 },
          ],
          image: PNG_BASE64,
        })
      );
      const [off, clamped, plain] = parseUVTT(buffer).lightSources;
      expect(off).toMatchObject({ brightRadius: 6, dimRadius: 8, enabled: false });
      expect(clamped).toMatchObject({ brightRadius: 8, enabled: true });
      expect(plain).toMatchObject({ brightRadius: 4, enabled: true });
    });
  });
});

/**
 * Whether the grid is lined up with the picture is decided from numbers the
 * file states and the size the picture really has. The file can state
 * anything, so each number is written into it here as JSON text.
 */
describe('lining the grid up with the picture', () => {
  const PICTURE = { width: 1408, height: 704 };
  interface Stated { size?: string; perGrid?: string | null; origin?: string | null; wall?: string }

  function made({ size = '{"x":20,"y":10}', perGrid = '70.4', origin = '{"x":0,"y":0}', wall }: Stated, picture = PICTURE) {
    const resolution = [`"map_size":${size}`];
    if (perGrid !== null) resolution.push(`"pixels_per_grid":${perGrid}`);
    if (origin !== null) resolution.push(`"map_origin":${origin}`);
    const file = `{"resolution":{${resolution.join(',')}},"line_of_sight":[${wall ?? ''}],"image":"${PNG_BASE64}"}`;
    const { mapWidth, mapHeight, placement, stretchedBecause, wallSegments, outOfBounds } = mapFromUVTT(readUVTT(Buffer.from(file)), 70, picture);
    return { size: [mapWidth, mapHeight], placement, stretchedBecause, wallSegments, outOfBounds };
  }
  const linedUp = (imageCellSize: number, size = [20, 10], imageOffsetX = 0, imageOffsetY = 0) =>
    ({ size, placement: { imageCellSize, imageOffsetX, imageOffsetY }, stretchedBecause: null });
  const stretched = (stretchedBecause: string, size = [20, 10]) => ({ size, placement: STRETCHED_PICTURE, stretchedBecause });

  it('takes the square size the file gives, to two decimal places', () => {
    expect(made({})).toMatchObject(linedUp(70.4));
    expect(made({ perGrid: '70.40004' })).toMatchObject(linedUp(70.4));
    expect(made({ perGrid: '4' }, { width: 80, height: 40 })).toMatchObject(linedUp(4));
    expect(made({ perGrid: '2000', size: '{"x":2,"y":1}' }, { width: 4000, height: 2000 })).toMatchObject(linedUp(2000, [2, 1]));
  });

  it.each([null, 'null', '0', '-70.4', '3.99', '2000.01', '1e308', '1e999', '-1e999', '"70.4"', '""', 'true', '[70.4]', '{"x":70.4}', '{"valueOf":70.4}'])(
    'stretches the picture where the square size is %s', (perGrid) => {
      expect(made({ perGrid })).toMatchObject(stretched(NO_SQUARE_SIZE_WARNING));
    });

  it.each([
    ['two pixels over', { width: 1410, height: 702 }, true],
    ['two pixels under', { width: 1406, height: 706 }, true],
    ['three pixels wider', { width: 1411, height: 704 }, false],
    ['three pixels lower', { width: 1408, height: 701 }, false],
    ['at half the resolution', { width: 704, height: 352 }, false],
    ['at twice the resolution', { width: 2816, height: 1408 }, false],
    ['on its side', { width: 704, height: 1408 }, false],
  ])('believes the file only where the picture has the size its numbers come to: %s', (_what, picture, believed) => {
    expect(made({}, picture)).toMatchObject(believed ? linedUp(70.4) : stretched(SQUARE_SIZE_DOES_NOT_FIT_WARNING));
  });

  // Two pixels are half of a square of 4: the grid would be that far off at the picture's far edge.
  it.each([
    [4, 80, true],
    [4, 81, false],
    [4, 82, false],
    [10, 201, true],
    [10, 202, false],
    [20, 402, true],
    [20, 403, false],
    [200, 4002, true],
    [200, 4003, false],
  ])('believes squares of %d px over a picture %d px wide only within a tenth of a square: %s', (cell, width, believed) => {
    expect(made({ perGrid: String(cell) }, { width, height: 10 * cell }))
      .toMatchObject(believed ? linedUp(cell) : stretched(SQUARE_SIZE_DOES_NOT_FIT_WARNING));
  });

  // The size kept has two decimals, so over many squares it can leave the
  // picture although the size stated does not.
  it('compares the size it keeps', () => {
    expect(made({ perGrid: '32.0049', size: '{"x":500,"y":10}' }, { width: 16002, height: 320 })).toMatchObject(linedUp(32, [500, 10]));
    expect(made({ perGrid: '32.0074', size: '{"x":500,"y":10}' }, { width: 16003, height: 320 }))
      .toMatchObject(linedUp(32.01, [500, 10]));
    expect(made({ perGrid: '30.0049', size: '{"x":500,"y":10}' }, { width: 15003, height: 300 }))
      .toMatchObject(stretched(SQUARE_SIZE_DOES_NOT_FIT_WARNING, [500, 10]));
  });

  it('gives what is left of a picture past its last whole square a square of its own', () => {
    expect(made({ size: '{"x":20.5,"y":10}' }, { width: 1443, height: 704 })).toMatchObject(linedUp(70.4, [21, 10]));
    // A fifth of a pixel over 12 squares is none, as in the map forms.
    expect(made({ size: '{"x":20,"y":12.0028}' }, { width: 1408, height: 845 })).toMatchObject(linedUp(70.4, [20, 12]));
  });

  it('stretches the picture where that would make the map too large', () => {
    expect(made({ perGrid: '10', size: '{"x":500,"y":10}' }, { width: 5000, height: 100 })).toMatchObject(linedUp(10, [500, 10]));
    expect(made({ perGrid: '10', size: '{"x":500.3,"y":10}' }, { width: 5003, height: 100 })).toMatchObject(stretched(LINED_UP_TOO_LARGE_WARNING, [500, 10]));
  });

  const WALL = '[{"x":6,"y":3},{"x":8,"y":3}]';
  it.each([
    ['a whole number of squares', '{"x":5,"y":1}', linedUp(70.4), [70, 140, 210, 140]],
    ['part of the way through a square', '{"x":5.25,"y":1.5}', linedUp(70.4, [21, 11], 52.8, 35.2), [70, 140, 210, 140]],
    ['left of the corner and above it', '{"x":-0.25,"y":-2}', linedUp(70.4, [21, 10], 17.6), [490, 350, 630, 350]],
    ['a hair past a line', '{"x":5.00001,"y":1}', linedUp(70.4), [70, 140, 210, 140]],
    ['a hair before a line', '{"x":4.99999,"y":1}', linedUp(70.4), [70, 140, 210, 140]],
    ['at text, read as 0', '{"x":"5","y":null}', linedUp(70.4), [420, 210, 560, 210]],
    ['nowhere', null, linedUp(70.4), [420, 210, 560, 210]],
    ['at null', 'null', linedUp(70.4), [420, 210, 560, 210]],
  ])('keeps walls on the picture where its corner stands %s', (_what, origin, map, [x1, y1, x2, y2]) => {
    expect(made({ origin, wall: WALL })).toMatchObject({ ...map, wallSegments: [{ x1, y1, x2, y2 }] });
  });

  // The offset is kept to hundredths, and a last strip of under a pixel gets
  // no square: neither may put a wall on the picture's edge outside the map.
  it.each([
    ['right', { origin: '{"x":30.34,"y":0}', size: '{"x":20.66,"y":10}', wall: '[{"x":51,"y":0},{"x":51,"y":10}]' }, { width: 1454, height: 704 }, [1470, 0, 1470, 700]],
    ['bottom', { size: '{"x":20,"y":12.0028}', wall: '[{"x":0,"y":12.0028},{"x":20,"y":12.0028}]' }, { width: 1408, height: 845 }, [0, 840, 1400, 840]],
    ['left', { origin: '{"x":4.99999,"y":0}', wall: '[{"x":4.99999,"y":0},{"x":4.99999,"y":10}]' }, PICTURE, [-0, 0, -0, 700]],
  ])('counts a wall along the picture\'s %s edge as inside it', (_edge, stated, picture, [x1, y1, x2, y2]) => {
    expect(made(stated, picture)).toMatchObject({ stretchedBecause: null, outOfBounds: { walls: 0 }, wallSegments: [{ x1, y1, x2, y2 }] });
  });

  it.each(['{"x":1e999,"y":0}', '{"x":0,"y":-1e999}'])('stretches the picture where its corner is at %s', (origin) => {
    expect(made({ origin })).toMatchObject(stretched(SQUARE_SIZE_DOES_NOT_FIT_WARNING));
  });

  // The route refuses a map with no such size, or one of none.
  it.each([
    ...['"10"', 'true', '[10]', 'null', '{"valueOf":1,"toString":1}'].map((y): [string, number[]] => [`{"x":20,"y":${y}}`, [20, NaN]]),
    ['{"x":20}', [20, NaN]],
    ['{"x":1e999,"y":10}', [Infinity, 10]],
    ['{"x":0,"y":0}', [0, 0]],
    ['{"x":-20,"y":-10}', [-20, -10]],
  ])('makes no lined-up map of the size %s', (size, squares) => {
    for (const picture of [PICTURE, { width: 1, height: 1 }]) {
      expect(made({ size }, picture)).toMatchObject(stretched(SQUARE_SIZE_DOES_NOT_FIT_WARNING, squares));
    }
  });
});

/**
 * A map picture can be most of a 54 MB file. Turned into one string, then
 * parsed as JSON into another, then decoded, the picture was held three times
 * over, and three such imports at once took the backend close to its memory
 * limit. The picture is now decoded straight from where it sits in the file,
 * in pieces, and only the rest of the file is read as JSON.
 */
describe('reading a large picture', () => {
  afterEach(() => jest.restoreAllMocks());

  /** A file whose picture is `bytes` of noise behind a PNG signature. */
  function withPicture(bytes: number, prefix = ''): { file: Buffer; picture: Buffer } {
    const picture = Buffer.alloc(bytes, 7);
    Buffer.from(PNG_BASE64, 'base64').copy(picture);
    const file = Buffer.from(
      JSON.stringify({
        format: 0.3,
        resolution: { map_origin: { x: 0, y: 0 }, map_size: { x: 10, y: 10 }, pixels_per_grid: 140 },
        line_of_sight: [[{ x: 1, y: 1 }, { x: 2, y: 1 }]],
        portals: [],
        lights: [{ position: { x: 3, y: 3 }, range: 4 }],
        image: `${prefix}${picture.toString('base64')}`,
      })
    );
    return { file, picture };
  }

  it('never reads the whole file as one string, or the picture as JSON', () => {
    const { file, picture } = withPicture(6 * 1024 * 1024);
    const parse = jest.spyOn(JSON, 'parse');
    const toString = jest.spyOn(Buffer.prototype, 'toString');

    const parsed = parseUVTT(file);

    expect(parsed.imageBuffer.equals(picture)).toBe(true);
    expect(parsed.wallSegments).toHaveLength(1);
    expect(parsed.lightSources).toHaveLength(1);
    const longestParsed = Math.max(...parse.mock.calls.map(([text]) => String(text).length));
    expect(longestParsed).toBeLessThan(64 * 1024);
    const longestString = Math.max(...toString.mock.results.map((r) => String(r.value).length));
    expect(longestString).toBeLessThanOrEqual(64 * 1024);
  });

  it('reads a picture behind a data: prefix the same way', () => {
    const { file, picture } = withPicture(64 * 1024, 'data:image/png;base64,');
    const parse = jest.spyOn(JSON, 'parse');
    expect(parseUVTT(file).imageBuffer.equals(picture)).toBe(true);
    expect(Math.max(...parse.mock.calls.map(([text]) => String(text).length))).toBeLessThan(4 * 1024);
  });

  it('still reads a picture written with escaped slashes', () => {
    const picture = Buffer.from(PNG_BASE64, 'base64');
    const escaped = PNG_BASE64.replace(/\//g, '\\/');
    const file = Buffer.from(
      `{"resolution":{"map_size":{"x":1,"y":1}},"line_of_sight":[],"image":"${escaped}"}`
    );
    expect(parseUVTT(file).imageBuffer.equals(picture)).toBe(true);
  });

  it('takes the last picture when a file names two, as JSON would', () => {
    const first = Buffer.from('first picture');
    const second = Buffer.from(PNG_BASE64, 'base64');
    const file = Buffer.from(
      `{"image":"${first.toString('base64')}","resolution":{"map_size":{"x":1,"y":1}},` +
        `"line_of_sight":[],"image":"${PNG_BASE64}"}`
    );
    expect(parseUVTT(file).imageBuffer.equals(second)).toBe(true);
  });

  it('ignores an "image" that is not the file\'s own', () => {
    const file = Buffer.from(
      `{"resolution":{"map_size":{"x":1,"y":1}},"line_of_sight":[],` +
        `"environment":{"image":"bm90IHRoaXM="},"image":"${PNG_BASE64}"}`
    );
    expect(parseUVTT(file).imageBuffer.equals(Buffer.from(PNG_BASE64, 'base64'))).toBe(true);
  });
});

describe('a file read in pieces', () => {
  const place = '"resolution":{"map_size":{"x":3,"y":2}},"line_of_sight":[[{"x":0,"y":0},{"x":1,"y":0}]]';
  const escaped = PNG_BASE64.replace(/\//g, '\\/').replace('i', '\\u0069');
  const files: Array<[string, string]> = [
    ['with a plain picture', `{${place},"image":"${PNG_BASE64}"}`],
    ['with its picture first, behind an address', `{"image":"data:image/png;base64,${PNG_BASE64}",${place}}`],
    ['with escapes in its picture', `{"image":"${escaped}",${place}}`],
    ['with its picture broken into lines', `{"image":"${PNG_BASE64.replace(/.{20}/g, '$&\\r\\n')}",${place}}`],
    ['with the key of its picture written by numbers', `{"\\u0069mage":"${PNG_BASE64}",${place}}`],
    ['with two pictures', `{"image":"${Buffer.from('another').toString('base64')}",${place},"image":"${PNG_BASE64}"}`],
    ['with other text that is no picture', `{"note":"café \\"image\\": 日本語 \\\\","environment":{"image":"bm90IHRoaXM="},${place},"image":"${PNG_BASE64}"}`],
  ];

  it.each(files)('comes to the same whatever they are, %s', (_what, text) => {
    const file = Buffer.from(text);
    const whole = readUVTT(file);
    expect(whole).toMatchObject({ mapSize: { x: 3, y: 2 }, walls: [[{ x: 0, y: 0 }, { x: 1, y: 0 }]] });
    expect(whole.imageBuffer.toString('base64')).toBe(PNG_BASE64);
    for (const pieceBytes of [1, 2, 3, 5, 64, 131]) expect(readUVTT(file, {}, pieceBytes)).toEqual(whole);
  });

  it('is refused as before where it is cut short, in its picture or after it', () => {
    const text = files[1][1];
    for (const length of [30, 60, text.length - 1]) {
      expect(() => readUVTT(Buffer.from(text.slice(0, length)), {}, 7)).toThrow('Invalid UVTT file: not valid JSON');
    }
  });
});

describe('a file with a great deal beside its picture', () => {
  afterEach(() => jest.restoreAllMocks());

  it('is refused once it is past what a file may hold, and nothing more of it is kept', () => {
    const scan = scanUvtt({ begin: () => undefined, write: () => undefined });
    scan.take(Buffer.from('{"note":"'));
    const piece = Buffer.alloc(64 * 1024, 'a');
    let taken = 0;
    expect(() => {
      for (; taken < 2 * MAX_UVTT_TEXT_BYTES; taken += piece.length) scan.take(piece);
    }).toThrow(TOO_MUCH_BESIDE_THE_PICTURE);
    expect(taken).toBeLessThanOrEqual(MAX_UVTT_TEXT_BYTES);
  });

  it('takes no more memory for its text where that comes in many small pieces', async () => {
    await collected();
    const before = process.memoryUsage().heapUsed;
    const scan = scanUvtt({ begin: () => undefined, write: () => undefined });
    // What is beside each of the pictures is a piece of its own.
    const pictures = Buffer.from('"image":"",'.repeat(1_000));
    scan.take(Buffer.from('{'));
    for (let i = 0; i < 100; i += 1) scan.take(pictures);
    await collected();
    expect(process.memoryUsage().heapUsed - before).toBeLessThan(2_000_000);
    expect(scan.end().text).toHaveLength(1 + 100 * pictures.length);
  });

  it('may have a picture of any size within its limit, which is not counted', () => {
    const scan = scanUvtt({ begin: () => undefined, write: () => undefined });
    scan.take(Buffer.from('{"image":"'));
    const piece = Buffer.alloc(64 * 1024, 'A');
    for (let taken = 0; taken < 2 * MAX_UVTT_TEXT_BYTES; taken += piece.length) scan.take(piece);
    scan.take(Buffer.from('"}'));
    expect(scan.end()).toEqual({ text: Buffer.from('{"image":""}'), hasPicture: true });
  });

  it('is refused unread where what it holds would take far more memory than its text', () => {
    const parse = jest.spyOn(JSON, 'parse');
    // Little text for each object, as the walls of a map are never written.
    const file = Buffer.from(`{"line_of_sight":[${'{"x":{}},'.repeat(300_000)}0],"image":"${PNG_BASE64}"}`);
    expect(() => readUVTT(file)).toThrow(TOO_MUCH_BESIDE_THE_PICTURE);
    expect(parse).not.toHaveBeenCalled();
  });

  it.each([['é'], ['日']])('is counted at two bytes for each character where one of them is %s', (character) => {
    const ofNotes = (length: number, last: string) => Buffer.from(`{"line_of_sight":[],"resolution":{"map_size":{"x":1,"y":1}},"note":"${'a'.repeat(length)}","format":"${last}","image":"${PNG_BASE64}"}`);
    // The text and the note read from it come to under the limit at one byte each, and past it at two for the text.
    const length = MAX_UVTT_BYTES_ONCE_READ * 0.4;
    expect(readUVTT(ofNotes(length, 'a'))).toMatchObject({ mapSize: { x: 1, y: 1 } });
    expect(() => readUVTT(ofNotes(length, character))).toThrow(TOO_MUCH_BESIDE_THE_PICTURE);
  });

  it('is read where it is the largest a map can hold, with ten times that in furniture', () => {
    const polylines = (count: number) => Array.from({ length: count }, (_, i) => Array.from({ length: 26 }, (_, j) => ({ x: i + 0.123456, y: j + 0.654321 })));
    const file = uvtt({ lineOfSight: polylines(200), objectsLineOfSight: polylines(2_000) });
    expect(parseUVTT(file)).toMatchObject({ wallCount: 5_000, objectWallCount: 50_000 });
  });
});

