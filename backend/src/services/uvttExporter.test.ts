/**
 * Writing a map out as a Universal VTT file.
 *
 * Walls are merged into polylines so other tools get tidy chains. The merge
 * has to stay linear: it runs inside the export request, so a quadratic one
 * stalls every other table on the instance for as long as a large map takes.
 */

import { randomBytes } from 'crypto';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { buildUVTT, pictureAsText, uvttBytes } from './uvttExporter';
import type { WallSegment, LightSource } from '../types/walls';
import { STRETCHED_PICTURE } from '../validators/maps';
import { timeBudget } from '../__tests__/helpers/timeBudget';

const GRID = 70;

const seg = (x1: number, y1: number, x2: number, y2: number, type: WallSegment['type'] = 'wall'): WallSegment => ({
  id: `${x1}-${y1}-${x2}-${y2}-${type}`,
  x1: x1 * GRID,
  y1: y1 * GRID,
  x2: x2 * GRID,
  y2: y2 * GRID,
  type,
});

const light = (overrides: Partial<LightSource> = {}): LightSource => ({
  id: 'l1',
  x: 2 * GRID,
  y: 2 * GRID,
  brightRadius: 3,
  dimRadius: 6,
  color: '#ffcc66',
  enabled: true,
  ...overrides,
});

interface Exported {
  line_of_sight: { x: number; y: number }[][];
  portals: { bounds: { x: number; y: number }[]; closed: boolean }[];
  lights: { range: number; bright_range: number; enabled: boolean; intensity: number }[];
}

function exportOf(wallSegments: WallSegment[], lights: LightSource[] = []): Exported {
  const { before, after } = buildUVTT({
    mapWidth: 5000,
    mapHeight: 5000,
    gridSizePx: GRID,
    wallSegments,
    lights,
    picture: { width: 5000 * GRID, height: 5000 * GRID },
    placement: { gridType: 'square', ...STRETCHED_PICTURE },
  });
  return JSON.parse(before + after) as Exported;
}

describe('buildUVTT wall polylines', () => {
  it('joins segments that meet end to start into one chain', () => {
    const { line_of_sight } = exportOf([seg(0, 0, 1, 0), seg(1, 0, 2, 0), seg(2, 0, 2, 1)]);
    expect(line_of_sight).toEqual([[{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 1 }]]);
  });

  it('joins segments drawn in opposite directions', () => {
    const { line_of_sight } = exportOf([seg(0, 0, 1, 0), seg(2, 0, 1, 0), seg(2, 0, 3, 0)]);
    expect(line_of_sight).toHaveLength(1);
    const xs = line_of_sight[0].map((p) => p.x);
    expect(xs === xs.slice().sort((a, b) => a - b) || xs.join() === '3,2,1,0' || xs.join() === '0,1,2,3').toBe(true);
    expect(line_of_sight[0]).toHaveLength(4);
  });

  it('keeps unconnected segments apart and loses none at a junction', () => {
    const segments = [seg(0, 0, 1, 0), seg(1, 0, 2, 0), seg(1, 0, 1, 1), seg(10, 10, 11, 10)];
    const { line_of_sight } = exportOf(segments);
    const pairs = line_of_sight.reduce((n, chain) => n + chain.length - 1, 0);
    expect(pairs).toBe(4);
    expect(line_of_sight.length).toBeGreaterThanOrEqual(2);
  });

  it('closes a loop without running forever', () => {
    const { line_of_sight } = exportOf([seg(0, 0, 1, 0), seg(1, 0, 1, 1), seg(1, 1, 0, 1), seg(0, 1, 0, 0)]);
    expect(line_of_sight).toHaveLength(1);
    expect(line_of_sight[0]).toHaveLength(5);
  });

  it('exports 5000 short separate chains in well under a second', () => {
    const segments: WallSegment[] = [];
    for (let i = 0; i < 2500; i++) {
      segments.push(seg(i * 3, 0, i * 3 + 1, 0), seg(i * 3 + 1, 0, i * 3 + 2, 0));
    }
    const started = Date.now();
    const { line_of_sight } = exportOf(segments);
    expect(line_of_sight).toHaveLength(2500);
    expect(Date.now() - started).toBeLessThan(timeBudget(1000));
  });
});

describe('buildUVTT windows, doors and lights', () => {
  it('does not turn a window into a sight-blocking wall', () => {
    const { line_of_sight, portals } = exportOf([seg(0, 0, 1, 0), seg(3, 0, 4, 0, 'window')]);
    expect(line_of_sight).toHaveLength(1);
    expect(portals).toHaveLength(1);
    expect(portals[0].closed).toBe(false);
  });

  it('keeps a switched-off light, marked as off', () => {
    const { lights } = exportOf([], [light({ enabled: false }), light({ id: 'l2' }), { ...light(), enabled: JSON.parse('"false"') }]);
    expect(lights).toHaveLength(3);
    expect(lights[0]).toMatchObject({ enabled: false, intensity: 0 });
    expect(lights[1]).toMatchObject({ enabled: true, intensity: 1 });
    expect(lights[2]).toMatchObject({ enabled: false, intensity: 0 });
  });

  it('writes the bright radius as well as the range', () => {
    const { lights } = exportOf([], [light()]);
    expect(lights[0]).toMatchObject({ range: 6, bright_range: 3 });
  });
});

describe('buildUVTT with a stored wall or light that has no place', () => {
  it('writes the others alone', () => {
    const odd = (entry: string) => JSON.parse(entry);
    const out = exportOf(
      [seg(0, 0, 1, 0), odd('{"type":"wall","x1":"a","y1":null}'), odd('{"type":"door-closed","x1":70,"y1":70}')],
      [light(), odd('{"enabled":true,"dimRadius":5}')],
    );
    expect(out.line_of_sight).toEqual([[{ x: 0, y: 0 }, { x: 1, y: 0 }]]);
    expect(out.portals).toEqual([]);
    expect(out.lights).toHaveLength(1);
  });

  it('writes a light stored as text as the numbers it is read as', () => {
    const { lights } = exportOf([], [JSON.parse('{"enabled":true,"x":"70","y":null,"brightRadius":"2","dimRadius":"5"}'), JSON.parse('{"enabled":true,"x":70,"y":70}')]);
    expect(lights).toMatchObject([
      { position: { x: 1, y: 0 }, range: 5, bright_range: 2 },
      { position: { x: 1, y: 1 }, range: 3, bright_range: 0 },
    ]);
  });

  it('writes a wall whose ends are text or null where they are read as', () => {
    const odd = (entry: string) => JSON.parse(entry);
    const out = exportOf([odd('{"type":"wall","x1":"70","y1":null,"x2":"140","y2":"0"}'), odd('{"type":"door-closed","x1":70,"y1":"70","x2":"140","y2":70}')]);
    expect(out.line_of_sight).toEqual([[{ x: 1, y: 0 }, { x: 2, y: 0 }]]);
    expect(out.portals[0].bounds).toEqual([{ x: 1, y: 1 }, { x: 2, y: 1 }]);
  });
});

describe('the picture of a file', () => {
  let dir: string;
  beforeAll(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cozyvtt-uvtt-picture-')); });
  afterAll(() => fs.rm(dir, { recursive: true, force: true }));

  // Whole pieces of it and part of one, with and without padding at the end.
  it.each([0, 1, 2, 3, 48 * 1024 - 1, 48 * 1024, 48 * 1024 + 1, 150_001])('of %i bytes is written as if it were all one text', async (bytes) => {
    const picture = randomBytes(bytes);
    const filePath = path.join(dir, `${bytes}`);
    await fs.writeFile(filePath, picture);
    const text = buildUVTT({
      mapWidth: 4, mapHeight: 4, gridSizePx: GRID, wallSegments: [seg(0, 0, 1, 0)], lights: [light({ color: 'é' })],
      picture: { width: 280, height: 280 }, placement: { gridType: 'square', ...STRETCHED_PICTURE },
    });
    const file = await fs.open(filePath);
    const pieces: string[] = [];
    try {
      for await (const piece of pictureAsText(file, bytes)) pieces.push(piece);
      await expect((async () => { for await (const _piece of pictureAsText(file, bytes + 1)); })()).rejects.toThrow('shorter');
    } finally {
      await file.close();
    }
    const written = Buffer.from(text.before + pieces.join('') + text.after);
    const said = JSON.parse(text.before + text.after) as Record<string, unknown>;
    expect(written.equals(Buffer.from(JSON.stringify({ ...said, image: picture.toString('base64') })))).toBe(true);
    expect(uvttBytes(text, bytes)).toBe(written.length);
  });
});
