/**
 * Where a glow drawn from a point of the map is painted, read from the calls a
 * recording context kept (recordingCanvas.ts): jsdom paints nothing, so the
 * shapes each fill was drawn in, and those it was held to, are gone through
 * again.
 */

import { isPointVisible, type Point } from '@/utils/raycasting';
import type { Call } from './recordingCanvas';

type Shape = (at: Point) => boolean;

const covers = (shapes: readonly Shape[], at: Point): boolean => shapes.some((shape) => shape(at));

/** Whether a fill of a radial gradient centred on `centre` reaches a point. */
export function glowAt(calls: readonly Call[], centre: Point, at: Point): boolean {
  let path: Shape[] = [];
  let corners: Point[] = [];
  let clips: Shape[][] = [];
  const saved: Shape[][][] = [];
  let isGlow = false;
  for (const { method, args } of calls) {
    const [a, b, c, d] = args.map(Number);
    if (method === 'save') saved.push(clips);
    if (method === 'restore') clips = saved.pop() ?? clips;
    if (method === 'beginPath') path = [];
    if (method === 'moveTo') {
      const points = [{ x: a, y: b }];
      corners = points;
      path.push((point) => isPointVisible(point, { points }));
    }
    if (method === 'lineTo') corners.push({ x: a, y: b });
    if (method === 'arc') path.push((point) => Math.hypot(point.x - a, point.y - b) < c);
    if (method === 'rect') path.push((point) => point.x > a && point.x < a + c && point.y > b && point.y < b + d);
    if (method === 'clip') clips = [...clips, path];
    if (method === 'createRadialGradient') isGlow = a === centre.x && b === centre.y;
    if (method === 'fill') {
      if (isGlow && covers(path, at) && clips.every((clip) => covers(clip, at))) return true;
      isGlow = false;
    }
  }
  return false;
}
