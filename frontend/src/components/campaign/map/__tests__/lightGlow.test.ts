/**
 * The glow of a light on a player's map is drawn where the light falls and
 * the player's token sees it, as the ground it lights is.
 *
 * It was held to the token's sight alone, so a lamp behind a closed door
 * tinted the player's side of the door, and showed where it stood.
 */
import { describe, expect, it } from 'vitest';
import type { Token } from '@/types';
import type { LightSource, WallSegment } from '@/types/walls';
import { HEX_GRID_TYPES, type GridType } from '@/utils/rules/mapGrid';
import { isPointVisible, type Point } from '@/utils/raycasting';
import { recordDrawing } from '@/test/recordingCanvas';
import { glowAt } from '@/test/glowAt';
import { drawDynamicLighting } from '../layers/drawLights';
import type { Viewport } from '../layers/types';
import { computeVisionState } from '../vision';

const drawing = recordDrawing();

/** 24 by 16 squares of 50 pixels, cut in two by a wall down the middle with a door in it. */
const viewport: Viewport = { zoom: 1, panOffset: { x: 0, y: 0 }, gridSize: 50, mapWidth: 24, mapHeight: 16, gridType: 'square' };
const WALL_X = 600;
const wall = (id: string, y1: number, y2: number, type: WallSegment['type'] = 'wall'): WallSegment => ({ id, x1: WALL_X, y1, x2: WALL_X, y2, type });
const walls = (door: WallSegment['type']) => [wall('above', 0, 350), wall('door', 350, 450, door), wall('below', 450, 800)];
const lamp = (x: number, y: number, extra: Partial<LightSource> = {}): LightSource => ({ id: 'lamp', x, y, brightRadius: 4, dimRadius: 8, color: '#ffcc66', enabled: true, ...extra });
/** The player's, left of the door: its centre is at 425, 425. */
const mine = { id: 'mine', position: { x: 8, y: 7 }, size: { width: 1, height: 1 }, sightRadius: 0 } as unknown as Token;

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

describe('the glow of a light on a player\'s map', () => {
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
