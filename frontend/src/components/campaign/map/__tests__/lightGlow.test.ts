/**
 * The glow of a light on a player's map is drawn where the light falls and
 * the player's token sees it, as the ground it lights is.
 *
 * It was held to the token's sight alone, so a lamp behind a closed door
 * tinted the player's side of the door, and showed where it stood.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TokenLayer, TokenType, type Token } from '@/types';
import type { LightSource, WallSegment } from '@/types/walls';
import { HEX_GRID_TYPES, type GridType } from '@/utils/rules/mapGrid';
import { isPointVisible, type Point } from '@/utils/raycasting';
import { recordDrawing, RecordedPath, type Call } from '@/test/recordingCanvas';
import { glowAt } from '@/test/glowAt';
import { drawDynamicLighting } from '../layers/drawLights';
import type { Viewport } from '../layers/types';
import { computeVisionState, createVisionCache, type VisionState } from '../vision';

const drawing = recordDrawing();

/** 24 by 16 squares of 50 pixels, cut in two by a wall down the middle with a door in it. */
const viewport: Viewport = { zoom: 1, panOffset: { x: 0, y: 0 }, gridSize: 50, mapWidth: 24, mapHeight: 16, gridType: 'square' };
const WALL_X = 600;
const wall = (id: string, y1: number, y2: number, type: WallSegment['type'] = 'wall'): WallSegment => ({ id, x1: WALL_X, y1, x2: WALL_X, y2, type });
const walls = (door: WallSegment['type']) => [wall('above', 0, 350), wall('door', 350, 450, door), wall('below', 450, 800)];
const lamp = (x: number, y: number, extra: Partial<LightSource> = {}): LightSource => ({ id: 'lamp', x, y, brightRadius: 4, dimRadius: 8, color: '#ffcc66', enabled: true, ...extra });
/** The player's, left of the door: its centre is at 425, 425. */
const mine: Token = {
  id: 'mine', name: 'Scout', type: TokenType.PLAYER, characterId: null, controlledBy: 'player-1', disposition: null, imageUrl: '',
  position: { x: 8, y: 7 }, size: { width: 1, height: 1 }, rotation: 0, layer: TokenLayer.TOKEN, visible: true,
  conditions: [], sightRadius: 0, initiative: null, hp: null, showHpBar: false, metadata: {},
};

/** Points all over the map, none of them on a wall. */
const POINTS: Point[] = Array.from({ length: 30 * 20 }, (_, i) => ({ x: (i % 30) * 40 + 21, y: Math.floor(i / 30) * 40 + 21 }));
const isLeft = ({ x }: Point) => x < WALL_X;

function drawn(lights: LightSource[], segments: WallSegment[], options: { globalIllumination?: boolean; gridType?: GridType } = {}) {
  const at: Viewport = { ...viewport, gridType: options.gridType ?? 'square' };
  const globalIllumination = options.globalIllumination ?? false;
  const vision = computeVisionState([mine], lights, segments, at, { globalIllumination });
  const layer = () => {
    const current = document.createElement('canvas');
    [current.width, current.height] = [1200, 800];
    return { current };
  };
  const [screen, lightLayer] = [layer(), layer()];
  const ctx = screen.current.getContext('2d');
  if (!ctx) throw new Error('the recording canvas has no context');
  drawDynamicLighting(ctx, {
    ...vision, myTokens: [mine], enabledLights: lights, globalIllumination, explored: null, terrainCanvas: null, dpr: 1,
    lightingCanvas: layer(), coverageCanvas: layer(), lightCanvas: lightLayer, memoryMaskCanvas: layer(), memoryCanvas: layer(), compositeCache: { current: null },
  }, at);
  const [onScreen, lighting] = [screen, lightLayer].map(({ current }) => drawing.take(current));
  const seen = (at: Point) => isPointVisible(at, vision.tokenSight[0].poly);
  return {
    /** The points the glow of a light is painted at. */
    glow: (light: LightSource) => POINTS.filter((at) => glowAt(onScreen, light, at)),
    /** Those it lights for the player: where its light layer is painted, and the token sees. */
    lit: (light: LightSource) => POINTS.filter((at) => seen(at) && glowAt(lighting, light, at) && Math.hypot(at.x - light.x, at.y - light.y) < light.dimRadius * 50 - 1),
  };
}

const BEHIND = lamp(630, 400);

describe.each([['kept as a path', true], ['traced each time, where there are no paths to keep', false]])('the glow of a light on a player\'s map, its outline %s', (_how, paths) => {
  beforeEach(() => { if (paths) vi.stubGlobal('Path2D', RecordedPath); });

  it.each([
    ['a closed door', walls('door-closed'), BEHIND],
    ['a locked door', walls('door-locked'), BEHIND],
    ['a wall', walls('wall'), BEHIND],
  ] as const)('does not come through %s', (_what, segments, light) => {
    const { glow, lit } = drawn([light], [...segments]);
    expect(lit(light)).toEqual([]);
    expect(glow(light)).toEqual([]);
  });

  it.each([
    ['the wall', lamp(WALL_X, 200)], ['the closed door', lamp(WALL_X, 400)], ['the end of the door', lamp(WALL_X, 350)],
  ] as const)('of a lamp standing exactly on %s is on neither side, as it lights neither', (_what, light) => {
    const { glow, lit } = drawn([light], walls('door-closed'));
    expect(lit(light)).toEqual([]);
    expect(glow(light)).toEqual([]);
  });

  it.each([['door-open'], ['window']] as const)('comes through a door that is a %s, where the light falls and no wider', (door) => {
    const { glow, lit } = drawn([BEHIND], walls(door));
    expect(glow(BEHIND)).toEqual(lit(BEHIND));
    expect(glow(BEHIND).filter(isLeft).length).toBeGreaterThan(10);
    // Behind the wall beside the door, on the player's own side.
    expect(glow(BEHIND)).not.toContainEqual({ x: 581, y: 221 });
  });

  it('is all round a lamp on the player\'s own side, up to the wall', () => {
    const light = lamp(400, 300);
    const { glow, lit } = drawn([light], walls('door-closed'));
    expect(glow(light)).toEqual(lit(light));
    expect(glow(light).length).toBeGreaterThan(100);
    expect(glow(light).every(isLeft)).toBe(true);
  });

  // Each by its own light: a lamp beside the token does not let the other's through.
  it('is held to its own light, with another lamp on the player\'s side', () => {
    const near = { ...lamp(400, 300), id: 'near' };
    const { glow } = drawn([near, BEHIND], walls('door-closed'));
    expect(glow(BEHIND)).toEqual([]);
    expect(glow(near).length).toBeGreaterThan(100);
  });

  it('does not come through a closed door with Global Illumination on', () => {
    expect(drawn([BEHIND], walls('door-closed'), { globalIllumination: true }).glow(BEHIND)).toEqual([]);
  });

  it.each(HEX_GRID_TYPES)('does not come through a closed door on a map of %s', (gridType) => {
    expect(drawn([BEHIND], walls('door-closed'), { gridType }).glow(BEHIND)).toEqual([]);
  });

  it('is a disc of its dim radius where no wall is near', () => {
    const light = lamp(300, 400, { brightRadius: 2, dimRadius: 5 });
    const { glow } = drawn([light], []);
    const reach = (at: Point) => Math.hypot(at.x - light.x, at.y - light.y);
    expect(glow(light)).toEqual(POINTS.filter((at) => reach(at) < 250));
  });

  // Its bright part is painted apart from its dim one.
  it('with no dim part past its bright one is held to where it falls too', () => {
    const light = lamp(630, 400, { brightRadius: 6, dimRadius: 6 });
    expect(drawn([light], walls('door-closed')).glow(light)).toEqual([]);
    expect(drawn([light], walls('door-open')).glow(light).filter(isLeft).length).toBeGreaterThan(5);
  });
});

/**
 * The overlay is drawn on every frame of a pan, a drag or a ruler, so what a
 * light costs it is counted: the corners of the outlines traced.
 */
describe('the work a frame does for the lights', () => {
  /** 200 by 200 squares of 50 pixels, on a screen that shows 24 by 16 of them. */
  const big: Viewport = { ...viewport, mapWidth: 200, mapHeight: 200 };
  const SCREEN = { width: 1200, height: 800 };
  /** A short post every 330 pixels each way, so that every outline has corners. */
  const posts: WallSegment[] = Array.from({ length: 30 * 30 }, (_, i) => {
    const [x, y] = [(i % 30) * 330 + 40, Math.floor(i / 30) * 330 + 40];
    return { id: `post-${i}`, x1: x, y1: y, x2: x + 20, y2: y + 10, type: 'wall' };
  });
  /** 100 lamps of 8 squares' reach, one in every 20 by 20 squares. */
  const lamps = Array.from({ length: 100 }, (_, i) => lamp((i % 10) * 1000 + 510, Math.floor(i / 10) * 1000 + 510, { id: `lamp-${i}` }));

  const corners = (calls: readonly Call[]) => calls.filter(({ method }) => method === 'moveTo' || method === 'lineTo').length;
  const cornersOf = (vision: VisionState, which: (light: LightSource) => boolean, lights: readonly LightSource[] = lamps) =>
    vision.lightVision.reduce((sum, { poly }, i) => sum + (which(lights[i]) ? poly.points.length : 0), 0);

  /** A screen drawn to frame by frame, with its composite kept as the map keeps it. */
  function screen(dpr = 1) {
    const holder = () => ({ current: null });
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = [SCREEN.width * dpr, SCREEN.height * dpr];
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('the recording canvas has no context');
    const kept = { lightingCanvas: holder(), coverageCanvas: holder(), lightCanvas: holder(), memoryMaskCanvas: holder(), memoryCanvas: holder(), compositeCache: holder() };
    /** One frame: the calls it made on the screen, and the paths it made. */
    return (vision: VisionState, lights: readonly LightSource[], view: Partial<Viewport> = {}) => {
      RecordedPath.made = [];
      drawDynamicLighting(ctx, { ...vision, ...kept, myTokens: [mine], enabledLights: lights, globalIllumination: false, explored: null, terrainCanvas: null, dpr }, { ...big, ...view });
      const calls = drawing.take(canvas);
      return { calls, paths: RecordedPath.made, glows: (light: LightSource) => calls.some(({ method, args }) => method === 'createRadialGradient' && args[0] === light.x && args[1] === light.y) };
    };
  }

  const seeAll = computeVisionState([mine], lamps, posts, big);
  const sightCorners = seeAll.tokenSight[0].poly.points.length;
  /** Those whose circle comes onto the screen, at zoom 1 and no pan. */
  const onScreen = ({ x, y }: LightSource) => x - 400 < SCREEN.width && y - 400 < SCREEN.height;

  it('traces no outline of a light whose reach is off the screen', () => {
    const { calls } = screen()(seeAll, lamps);
    const near = cornersOf(seeAll, onScreen);
    expect(lamps.filter(onScreen)).toHaveLength(2);
    expect(near).toBeGreaterThan(50);
    // Each lamp's for its bright glow and its dim one, and the token's for its own glow and to hold the lamps to.
    expect(corners(calls)).toBe(2 * near + 2 * sightCorners);
    expect(cornersOf(seeAll, () => true)).toBeGreaterThan(20 * near);
  });

  it('traces the outline of a light once, and draws it from that as the view moves', () => {
    vi.stubGlobal('Path2D', RecordedPath);
    const frame = screen();
    const first = frame(seeAll, lamps);
    // The token's, and the lamps' on the screen.
    expect(first.paths.map(({ calls }) => corners(calls)).reduce((a, b) => a + b, 0)).toBe(cornersOf(seeAll, onScreen) + sightCorners);
    for (const panOffset of [{ x: 0, y: 0 }, { x: -30, y: 12 }, { x: 40, y: -20 }]) {
      const next = frame(seeAll, lamps, { panOffset });
      expect(next.paths).toEqual([]);
      expect(corners(next.calls)).toBe(sightCorners);
      expect(lamps.filter(next.glows)).toEqual(lamps.filter(onScreen));
    }
  });

  it('traces it again when the light moves, or a wall does', () => {
    vi.stubGlobal('Path2D', RecordedPath);
    const cache = createVisionCache();
    const frame = screen();
    const [one, two] = lamps;
    const traced = (lights: LightSource[], segments: WallSegment[]) => frame(cache.compute([mine], lights, segments, big), lights).paths.length;
    // The token's outline and two lamps'.
    expect(traced([one, two], posts)).toBe(3);
    expect(traced([one, two], posts)).toBe(0);
    expect(traced([{ ...one, x: one.x + 50 }, two], posts)).toBe(1);
    expect(traced([{ ...one, x: one.x + 50 }, two], posts.slice(1))).toBe(3);
  });

  // The reach of each is 400 map pixels, or 6 squares where only its bright part has any.
  it.each([
    ['left', { x: -390, y: 300 }, { x: -410, y: 300 }],
    ['right', { x: 1590, y: 300 }, { x: 1610, y: 300 }],
    ['top', { x: 500, y: -390 }, { x: 500, y: -410 }],
    ['bottom', { x: 500, y: 1190 }, { x: 500, y: 1210 }],
  ])('draws a light that reaches over the %s side of the screen, and none that stops short of it', (_side, over, short) => {
    // Panned so that the screen's corner is at 2,000, 2,000 of the map.
    const place = ({ x, y }: Point, extra: Partial<LightSource> = {}) => lamp(x + 2000, y + 2000, extra);
    const panned = { panOffset: { x: -2000, y: -2000 } };
    for (const dpr of [1, 2]) {
      const drawnAt = (light: LightSource, view: Partial<Viewport>) =>
        screen(dpr)(computeVisionState([mine], [light], [], big), [light], view).glows(light);
      expect(drawnAt(place(over), panned)).toBe(true);
      expect(drawnAt(place(short), panned)).toBe(false);
      expect(drawnAt(place(over, { brightRadius: 8, dimRadius: 0 }), panned)).toBe(true);
      // Drawn at half the size the screen shows twice as much, and past its near sides no more.
      const half = { zoom: 0.5, panOffset: { x: -1000, y: -1000 } };
      expect(drawnAt(place(over), half)).toBe(true);
      expect(drawnAt(place(short), half)).toBe(short.x > 0 && short.y > 0);
    }
  });
});
