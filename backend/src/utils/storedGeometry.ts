// ============================================
// Where the walls and lights a map has stored are, and how far its lights
// reach and its tokens see in the dark.
//
// DUPLICATED FILE: these two copies must stay byte-for-byte identical:
//   backend/src/utils/storedGeometry.ts
//   frontend/src/utils/storedGeometry.ts
// backend/src/__tests__/keepInStep.test.ts fails while they differ.
//
// They are JSON lists that nothing checks as they are read, so a number may
// be there as text, as null or not at all. Everything that asks where a wall
// or a light is asks here, so what is drawn, what is sent and what hides or
// lights a token are worked out from the same numbers.
// ============================================

import type { LightSource, WallSegment } from '../types/walls';

/**
 * A stored number, or NaN where what is stored gives none. It is read as
 * arithmetic reads it, so a wall stands where a sum on its ends puts it: text
 * that is a number is that number, blank text, null, false and an empty list
 * are 0, true is 1, and a list of one value is that value. A longer list and
 * an object give none. An object is never turned into a number: its `valueOf`
 * or `toString` may be a stored field, and asking for one would throw.
 */
export function storedNumber(stored: unknown): number {
  const held: unknown = Array.isArray(stored) && stored.length < 2 ? stored[0] ?? null : stored;
  return typeof held === 'object' && held !== null ? NaN : Number(held);
}

/** Where a wall runs, in map pixels. */
export type WallEnds = Pick<WallSegment, 'x1' | 'y1' | 'x2' | 'y2'>;

/**
 * Where a wall is, or null for one with an end that gives no number: it has
 * no place, so it stands in nobody's way.
 */
export function wallEnds(wall: WallEnds): WallEnds | null {
  const ends = { x1: storedNumber(wall.x1), y1: storedNumber(wall.y1), x2: storedNumber(wall.x2), y2: storedNumber(wall.y2) };
  return Number.isFinite(ends.x1) && Number.isFinite(ends.y1) && Number.isFinite(ends.x2) && Number.isFinite(ends.y2) ? ends : null;
}

/** A coordinate as a number where it gives one, and otherwise as it is stored. */
export function coordinateAsRead(stored: number): number {
  const read = storedNumber(stored);
  return Number.isFinite(read) ? read : stored;
}

/**
 * A wall as everything reads it: each end that gives a number as that number,
 * and any other as it is stored. The wall itself where nothing differs.
 */
export function wallAsRead(wall: WallSegment): WallSegment {
  const read = { x1: coordinateAsRead(wall.x1), y1: coordinateAsRead(wall.y1), x2: coordinateAsRead(wall.x2), y2: coordinateAsRead(wall.y2) };
  return read.x1 === wall.x1 && read.y1 === wall.y1 && read.x2 === wall.x2 && read.y2 === wall.y2 ? wall : { ...wall, ...read };
}

/** The middle of a wall, where a door's mark is drawn and a door is seen; null for one with no place (wallEnds). */
export function wallMiddle(wall: WallEnds): { x: number; y: number } | null {
  const ends = wallEnds(wall);
  return ends && { x: (ends.x1 + ends.x2) / 2, y: (ends.y1 + ends.y2) / 2 };
}

/** How far a light reaches where neither of its radii is stored, in cells. */
const DEFAULT_DIM_RADIUS = 3;

/** A stored radius, never below 0: null where there is none, and 0 where what is stored gives no number. */
function radiusAsRead(stored: unknown): number | null {
  if (stored === undefined || stored === null) return null;
  const read = storedNumber(stored);
  return Number.isFinite(read) ? Math.max(0, read) : 0;
}

/**
 * How far a token makes things out in the dark, in cells, by the sight radius
 * stored for it. None stored, or one that gives no number, is 0: it needs light.
 */
export function sightRadiusInCells(stored: unknown): number {
  return radiusAsRead(stored) ?? 0;
}

/**
 * A light as everything reads it: its place and its radii as numbers. With no
 * dim radius stored, or one of 0, it reaches as far as its bright one, and with
 * neither stored DEFAULT_DIM_RADIUS cells. A side of its place that gives no
 * number stays as it is stored. It is on only where that is stored as true. The
 * light itself where nothing differs.
 */
export function lightAsRead(light: LightSource): LightSource {
  const bright = radiusAsRead(light.brightRadius);
  const dim = radiusAsRead(light.dimRadius) ?? (bright === null ? DEFAULT_DIM_RADIUS : 0);
  const read = {
    x: coordinateAsRead(light.x),
    y: coordinateAsRead(light.y),
    brightRadius: bright ?? 0,
    dimRadius: dim || (bright ?? 0),
    enabled: light.enabled === true,
  };
  return read.x === light.x && read.y === light.y && read.brightRadius === light.brightRadius && read.dimRadius === light.dimRadius
    && read.enabled === light.enabled
    ? light
    : { ...light, ...read };
}

/** Whether a light, as lightAsRead gives it, is anywhere. */
export function lightHasPlace(light: LightSource): boolean {
  return Number.isFinite(light.x) && Number.isFinite(light.y);
}

/** The lights that light anything, as lightAsRead gives them: on, somewhere and with a radius. */
export function lightsThatShine(lights: readonly LightSource[]): LightSource[] {
  return lights.map(lightAsRead).filter((light) =>
    light.enabled && lightHasPlace(light) && (light.brightRadius > 0 || light.dimRadius > 0));
}
