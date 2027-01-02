/**
 * Where a glow drawn from a point of the map is painted, read from the calls a
 * recording context kept (recordingCanvas.ts): jsdom paints nothing, so the
 * shapes each fill was drawn in, and those it was held to, are gone through
 * again.
 */

import { isPointVisible, type Point } from '@/utils/raycasting';
import { RecordedPath, type Call } from './recordingCanvas';

type Shape = (at: Point) => boolean;

const covers = (shapes: readonly Shape[], at: Point): boolean => shapes.some((shape) => shape(at));

/** The shapes of a path, added to as its calls are gone through. */
function tracing(): { shapes: Shape[]; add: (call: Call) => void } {
  const shapes: Shape[] = [];
  let corners: Point[] = [];
  const add = ({ method, args }: Call) => {
    const [a, b, c, d] = args.map(Number);
    if (method === 'moveTo') {
      const points = [{ x: a, y: b }];
      corners = points;
      shapes.push((point) => isPointVisible(point, { points }));
    }
    if (method === 'lineTo') corners.push({ x: a, y: b });
    if (method === 'arc') shapes.push((point) => Math.hypot(point.x - a, point.y - b) < c);
    if (method === 'rect') shapes.push((point) => point.x > a && point.x < a + c && point.y > b && point.y < b + d);
  };
  return { shapes, add };
}

/** The shapes a fill or a clip is made with: those of the path it is given, or of the one traced on the context. */
function shapesOf(call: Call, traced: readonly Shape[]): readonly Shape[] {
  const [path] = call.args;
  if (!(path instanceof RecordedPath)) return traced;
  const { shapes, add } = tracing();
  path.calls.forEach(add);
  return shapes;
}

/** Whether a fill of a radial gradient centred on `centre` reaches a point. */
export function glowAt(calls: readonly Call[], centre: Point, at: Point): boolean {
  let path = tracing();
  let clips: (readonly Shape[])[] = [];
  const saved: (readonly Shape[])[][] = [];
  let isGlow = false;
  for (const call of calls) {
    const { method, args } = call;
    if (method === 'save') saved.push(clips);
    if (method === 'restore') clips = saved.pop() ?? clips;
    if (method === 'beginPath') path = tracing();
    path.add(call);
    if (method === 'clip') clips = [...clips, shapesOf(call, path.shapes)];
    if (method === 'createRadialGradient') isGlow = Number(args[0]) === centre.x && Number(args[1]) === centre.y;
    if (method === 'fill') {
      if (isGlow && covers(shapesOf(call, path.shapes), at) && clips.every((clip) => covers(clip, at))) return true;
      isGlow = false;
    }
  }
  return false;
}
