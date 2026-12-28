// ============================================
// The GM's wall tools: Draw, Polygon, Select, Split, Erase and Brush, with the
// wall panel they are chosen from, the undo keys and the wall selection
// (useWallSelection). The walls themselves, and their undo history, stay with
// MapCanvas, which draws them and keeps them in step with the server.
// ============================================

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { CampaignMap } from '@/types';
import type { WallSegment, WallType } from '@/types/walls';
import type { WallToolMode, GmWallControlsProps } from '@/components/campaign/GmWallControls';
import { douglasPeucker, edgeSnapPoints } from '@/utils/geometry';
import { randomId } from '@/utils/uuid';
import { MAP_LIMITS, TOO_MANY_WALLS_MESSAGE } from '@/constants/mapLimits';
import { carryChange } from '@/hooks/useWallHistory';
import { rectFromDrag, segmentsInRect } from '../mapSelection';
import { useWallSelection } from '../useWallSelection';
import { cornersApartPx, gridExtentPx, hasGridLines, isHex, mapGrid, snapPx, wholePx } from '../coords';
import { pictureArea, sizeOfPicture, type PicturePlacement } from '../picturePlacement';
import { distToSegment, translateWallSegments, gridSquaresToPx } from '../mapGeometry';
import type { OwnEdits } from '../ownEdits';
import { answeredWithin, pastWallCap, refusalIn, WallSendLog, WALL_LIGHT_ANSWER_TIMEOUT_MS } from '../wallLightCaps';
import { HeldByServer, REFUSED } from '../heldByServer';
import { lineAsItStands, type LinePoint } from '../lineInProgress';
import type { MapLayer } from '../useRenderLoop';
import type { MapControls, MapTool, PointerAt, ToolSocketSource } from './types';
import { DOUBLE_TAP_PX } from '../mapPointer';

interface UseWallToolArgs {
  isGM: boolean;
  currentMap: CampaignMap | null;
  wallMode: WallToolMode;
  setWallMode: (mode: WallToolMode) => void;
  wallSegments: WallSegment[];
  pushWallHistory: (walls: WallSegment[]) => void;
  replaceWallHistory: (walls: WallSegment[]) => void;
  /** Change every history entry, as for someone else's edit (useWallHistory's carry). */
  carryWallHistory: (change: (walls: WallSegment[]) => WallSegment[]) => void;
  undoWalls: () => WallSegment[] | null;
  redoWalls: () => WallSegment[] | null;
  /** The history entry on screen, and putting back a step a refused undo or redo took. */
  wallHistoryIndex: number;
  stepWallHistoryBack: (from: number, to: number) => void;
  canUndoWalls: boolean;
  canRedoWalls: boolean;
  socket: ToolSocketSource | null | undefined;
  ownEdits: OwnEdits;
  mapControls: MapControls;
  /** Set while the right button pans the map under a GM tool. */
  rightPanActiveRef: RefObject<boolean>;
  /** The map picture, which the brush snaps to edges in when grid snap is off. */
  mapImage: HTMLImageElement | null;
  /** How that picture lies under the grid. */
  picturePlacement: PicturePlacement;
  markDirty: (...layers: MapLayer[]) => void;
  /** Tell the GM why a wall was not drawn, or was taken back. */
  refuse: (message: string) => void;
}

/**
 * Returns the closest point (and parameter t in [0,1]) on a segment to (px, py).
 */
function closestPointOnSegment(px: number, py: number, seg: WallSegment): { x: number; y: number; t: number } {
  const dx = seg.x2 - seg.x1;
  const dy = seg.y2 - seg.y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return { x: seg.x1, y: seg.y1, t: 0 };
  const t = Math.max(0, Math.min(1, ((px - seg.x1) * dx + (py - seg.y1) * dy) / lenSq));
  return { x: seg.x1 + t * dx, y: seg.y1 + t * dy, t };
}

// Radius (in screen pixels, divided by the zoom) within which a point snaps
// to an existing endpoint.
const ENDPOINT_SNAP_RADIUS = 16;

/** How far a brush stroke may be from a wall made of it, in cells. */
const BRUSH_TOLERANCE = 0.4;
/**
 * The same where the stroke goes from corner to corner of hexes: less than the
 * 0.189 by which the corners of a line of them are to one side and the other,
 * so the walls keep to the sides of the hexes.
 */
const HEX_BRUSH_TOLERANCE = 0.15;

/** The walls with each target endpoint at `point`. */
function withEndpointsAt(
  walls: readonly WallSegment[],
  targets: Array<{ segId: string; end: 'start' | 'end' }>,
  point: { x: number; y: number },
): WallSegment[] {
  const targetSet = new Set(targets.map((t) => `${t.segId}:${t.end}`));
  const x = Math.round(point.x);
  const y = Math.round(point.y);
  return walls.map((s) => {
    let seg = s;
    if (targetSet.has(`${s.id}:start`)) seg = { ...seg, x1: x, y1: y };
    if (targetSet.has(`${s.id}:end`)) seg = { ...seg, x2: x, y2: y };
    return seg;
  });
}

/**
 * The walls with one put as the server has it, null for gone. Of a wall that
 * is there only its type is put back: the changes of one wall sent by
 * themselves are of that, and what else is undone is undone with its list.
 * One that is not goes where `was`, the list the change was made to, has it:
 * a later wall is drawn over the ones before it, on every page alike.
 */
function withWallAsHeld(walls: WallSegment[], id: string, held: WallSegment | null, was: readonly WallSegment[]): WallSegment[] {
  if (held === null) return walls.filter((w) => w.id !== id);
  if (!walls.some((w) => w.id === id)) {
    if (!was.some((w) => w.id === id)) return [...walls, held];
    return carryChange(was.filter((w) => w.id !== id), was.map((w) => (w.id === id ? held : w)), walls);
  }
  return walls.map((w) => (w.id === id && w.type !== held.type ? { ...w, type: held.type } : w));
}

/** One wall a change sent changes: as it was and as it is, null for not there. */
interface WallChange { id: string; before: WallSegment | null; after: WallSegment | null }

export function useWallTool({
  isGM, currentMap, wallMode, setWallMode, wallSegments,
  pushWallHistory, replaceWallHistory, carryWallHistory, undoWalls, redoWalls, wallHistoryIndex, stepWallHistoryBack, canUndoWalls, canRedoWalls,
  socket, ownEdits, mapControls, rightPanActiveRef, mapImage, picturePlacement, markDirty, refuse,
}: UseWallToolArgs) {
  // Wall tool state (GM only)
  const [wallType, setWallType] = useState<WallType>('wall');
  // On a map with no grid Snap to grid is not offered and is off, whatever
  // it was set to: a switch nobody sees must not move a point. It is off
  // that lets Snap to endpoint work.
  const canSnapToGrid = !currentMap || hasGridLines(currentMap.gridType);
  const [snapToGridSet, setSnapToGrid] = useState(true);
  const snapToGrid = canSnapToGrid && snapToGridSet;
  const [snapToEndpointSet, setSnapToEndpoint] = useState(false);
  const snapToEndpoint = snapToEndpointSet && !snapToGrid;
  const [pointsPlaced, setWallInProgress] = useState<LinePoint[]>([]); // current polyline points
  // The line goes with its walls: one refused, or taken away, is off it too.
  const wallInProgress = useMemo(() => lineAsItStands(pointsPlaced, wallSegments), [pointsPlaced, wallSegments]);
  const [hoveredWallId, setHoveredWallId] = useState<string | null>(null);
  const [wallColor, setWallColor] = useState('#f97316'); // default orange
  const [splitHoverPoint, setSplitHoverPoint] = useState<{ x: number; y: number; wallId: string } | null>(null);
  const wallEraseBrushActiveRef = useRef(false);
  const wallErasedIdsRef = useRef<Set<string>>(new Set());
  // Polygon drawing mode state
  const [polygonPoints, setPolygonPoints] = useState<{ x: number; y: number }[]>([]);
  /** Screen-space radius within which clicking the first polygon point closes the shape. */
  const POLYGON_CLOSE_RADIUS = 14;
  const WALL_ERASE_RADIUS = 24; // map-space pixels
  // Brush wall-painting mode state
  const [brushSize, setBrushSize] = useState(20);
  const wallBrushActiveRef = useRef(false);
  const wallBrushPointsRef = useRef<Array<{ x: number; y: number }>>([]);
  const [nearEndpoint, setNearEndpoint] = useState(false);
  // The panel's Add to selection: Shift held down, for a finger or a pen.
  // It lasts while the Select tool is up.
  const [addToSelection, setAddToSelection] = useState(false);

  // The map an answer from the server is for has to be the one on screen
  // for it to change anything: the history starts again on a new map.
  const mapIdRef = useRef(currentMap?.id);
  mapIdRef.current = currentMap?.id;
  const historyIndexRef = useRef(wallHistoryIndex);
  historyIndexRef.current = wallHistoryIndex;
  const wallsRef = useRef(wallSegments);
  wallsRef.current = wallSegments;
  // What the server has answered of the wall edits sent on this map
  // (map/wallLightCaps.ts), so a refusal a later stored list carried stays.
  const [sendLog] = useState(() => new WallSendLog());
  /** The walls changed one by one on this page and not answered for, as the server has them. */
  const [heldWalls] = useState(() => new HeldByServer<WallSegment>());
  /**
   * Take back what the server refused: the change is made to every history
   * entry and any drag in progress, as someone else's edit is, so neither
   * undo nor a drop puts it back. Set once carryIntoDrags is made, below.
   */
  const takeBackRef = useRef<(change: (walls: WallSegment[]) => WallSegment[]) => void>(carryWallHistory);

  /**
   * Send the whole wall list to everyone, as undo and redo do. `before` is
   * the list it replaces: if the server refuses it, that is put back, with
   * whatever has changed since, and the GM is told why, unless a later list
   * that carried it is stored (WallSendLog). An undo or a redo passes its
   * `step`, which a refusal puts back instead, while nothing has been done
   * since, so the next Ctrl+Z tries again.
   */
  const sendWalls = useCallback((segments: WallSegment[], before: WallSegment[], step?: { from: number; to: number }) => {
    const socketInstance = socket?.getSocket();
    if (!socketInstance || !currentMap) return;
    const mapId = currentMap.id;
    const seq = sendLog.sent(true);
    socketInstance.emit('walls:replace', ownEdits.tag({ mapId, segments }), answeredWithin(WALL_LIGHT_ANSWER_TIMEOUT_MS, (reply) => {
      if (mapIdRef.current !== mapId) return;
      const why = refusalIn(reply);
      if (why === null) {
        // It carried every wall changed before it.
        heldWalls.heardAll(segments);
        sendLog.stored(seq);
        return;
      }
      sendLog.refused(seq, () => {
        if (step && historyIndexRef.current === step.from) stepWallHistoryBack(step.from, step.to);
        else takeBackRef.current((walls) => carryChange(segments, before, walls));
        refuse(why);
      });
    }));
  }, [socket, currentMap, ownEdits, refuse, sendLog, heldWalls, stepWallHistoryBack]);

  /**
   * Send, as one event, a change of walls that is drawn already. `changes`
   * is each wall it changes, as it was and as it is, null for not there. If
   * the server refuses it, each is put back as the server has it and whoever
   * sent it is told why, as for a list.
   */
  const sendChange = useCallback((event: string, payload: object, changes: readonly WallChange[]) => {
    const socketInstance = socket?.getSocket();
    if (!socketInstance || !currentMap) return;
    const mapId = currentMap.id;
    const seq = sendLog.sent(false);
    const was = wallsRef.current;
    for (const { id, before } of changes) heldWalls.sent(id, before);
    socketInstance.emit(event, ownEdits.tag({ mapId, ...payload }), answeredWithin(WALL_LIGHT_ANSWER_TIMEOUT_MS, (reply) => {
      if (mapIdRef.current !== mapId) return;
      const why = refusalIn(reply);
      const held = changes.flatMap(({ id, after }) => {
        const now = heldWalls.answered(id, why === null ? after : REFUSED);
        return now === undefined ? [] : [{ id, now }];
      });
      const putRight = () => {
        if (held.length > 0) takeBackRef.current((walls) => held.reduce((list, { id, now }) => withWallAsHeld(list, id, now, was), walls));
      };
      if (why === null) {
        sendLog.stored(seq);
        putRight();
        return;
      }
      sendLog.refused(seq, () => {
        putRight();
        refuse(why);
      });
    }));
  }, [socket, currentMap, ownEdits, refuse, sendLog, heldWalls]);

  /** Send a new wall, or a door opened, closed or locked (sendChange). */
  const sendWall = useCallback((before: WallSegment | null, after: WallSegment) => {
    sendChange(before === null ? 'wall:add' : 'wall:update', { segment: after }, [{ id: after.id, before, after }]);
  }, [sendChange]);

  /** Send a wall split into `parts`, or with a door or a window put in it: all of it is made, or none (sendChange). */
  const sendSplit = useCallback((wall: WallSegment, parts: WallSegment[]) => {
    sendChange('wall:split', { segmentId: wall.id, segments: parts }, [
      { id: wall.id, before: wall, after: null }, ...parts.map((part) => ({ id: part.id, before: null, after: part })),
    ]);
  }, [sendChange]);

  /**
   * Whether an edit that takes the walls from `before` to `after` in number
   * may be drawn: one past the map's cap is not, and the GM is told why.
   */
  const roomFor = useCallback((before: number, after: number): boolean => {
    if (!pastWallCap(before, after)) return true;
    refuse(TOO_MANY_WALLS_MESSAGE);
    return false;
  }, [refuse]);

  /**
   * Send the whole wall list to everyone and add it to the undo stack, unless
   * it would take the map past its cap. `before` is the list it replaces:
   * the walls on screen, or where a drag began.
   *
   * Bulk edits all go out this way: one message that replaces the array, which
   * is what the server validates and what "clear all" has always used.
   */
  const commitWalls = useCallback((next: WallSegment[], before: WallSegment[] = wallSegments) => {
    if (!roomFor(before.length, next.length)) return;
    pushWallHistory(next);
    sendWalls(next, before);
  }, [pushWallHistory, sendWalls, wallSegments, roomFor]);

  const {
    selectedWallIds, setSelectedWallIds,
    wallMarquee, setWallMarquee, wallMarqueeRef,
    wallMoveRef,
    wallDragEndpointRef,
    selectedEndpoint, setSelectedEndpoint,
    moveSelectedWalls, deleteSelectedWalls, selectedSegmentType,
  } = useWallSelection({ wallSegments, commitWalls });

  /**
   * Check if a point lies on any wall segment (within threshold).
   * Returns the segment and the projected point, or null.
   */
  const findWallAtPoint = useCallback((px: number, py: number, threshold: number): { seg: WallSegment; point: { x: number; y: number; t: number } } | null => {
    for (const seg of wallSegments) {
      if (seg.type !== 'wall') continue; // only snap to plain walls
      const d = distToSegment(px, py, seg);
      if (d <= threshold) {
        const cp = closestPointOnSegment(px, py, seg);
        return { seg, point: cp };
      }
    }
    return null;
  }, [wallSegments]);

  /**
   * Replace a section of an existing wall with a door/window segment.
   * Given two points on the same wall, splits the wall into up to 3 pieces:
   *   wallA (original type) | newSeg (door/window) | wallB (original type)
   * If a point is near an endpoint of the wall, that stub is omitted.
   */
  const buildWallReplace = (
    pt1: { x: number; y: number; t: number },
    pt2: { x: number; y: number; t: number },
    wall: WallSegment,
    newType: WallType,
  ): WallSegment[] => {
    // Ensure t1 < t2 along the wall
    const [tA, tB] = pt1.t < pt2.t ? [pt1, pt2] : [pt2, pt1];

    const MIN_STUB = 5; // minimum stub length in px to keep (otherwise merge into door endpoint)
    const wallLen = Math.hypot(wall.x2 - wall.x1, wall.y2 - wall.y1);

    const result: WallSegment[] = [];

    // Stub A: from wall start to door start
    const stubALen = tA.t * wallLen;
    if (stubALen >= MIN_STUB) {
      result.push({
        id: randomId(),
        x1: wall.x1, y1: wall.y1,
        x2: Math.round(tA.x), y2: Math.round(tA.y),
        type: wall.type,
      });
    }

    // The door/window segment itself
    result.push({
      id: randomId(),
      x1: Math.round(tA.x), y1: Math.round(tA.y),
      x2: Math.round(tB.x), y2: Math.round(tB.y),
      type: newType,
    });

    // Stub B: from door end to wall end
    const stubBLen = (1 - tB.t) * wallLen;
    if (stubBLen >= MIN_STUB) {
      result.push({
        id: randomId(),
        x1: Math.round(tB.x), y1: Math.round(tB.y),
        x2: wall.x2, y2: wall.y2,
        type: wall.type,
      });
    }

    return result;
  };

  /**
   * A point as the tools place it: with Snap to grid on, the nearest corner of a
   * square or a hex, in whole pixels, so walls drawn and brushed to one corner meet.
   */
  const snapPoint = useCallback((mapPx: { x: number; y: number }): { x: number; y: number } => {
    if (currentMap && snapToGrid) {
      return wholePx(snapPx(mapGrid(currentMap), mapPx, 'line'));
    }
    if (snapToEndpoint) {
      // Find the nearest existing segment endpoint within the snap radius.
      const r = ENDPOINT_SNAP_RADIUS / mapControls.zoom;
      let bestDist = r;
      let best: { x: number; y: number } | null = null;
      for (const seg of wallSegments) {
        for (const pt of [{ x: seg.x1, y: seg.y1 }, { x: seg.x2, y: seg.y2 }]) {
          const d = Math.hypot(pt.x - mapPx.x, pt.y - mapPx.y);
          if (d < bestDist) { bestDist = d; best = pt; }
        }
      }
      if (best) return best;
    }
    return mapPx;
  }, [currentMap, snapToGrid, snapToEndpoint, mapControls.zoom, wallSegments]);

  /**
   * The same for a brush stroke, with a corner where it truly is: whole pixels
   * would flatten a line of the smallest hexes, so the stroke is simplified
   * first and its walls are put in whole pixels after.
   */
  const brushPoint = (mapPx: { x: number; y: number }): { x: number; y: number } =>
    currentMap && snapToGrid ? snapPx(mapGrid(currentMap), mapPx, 'line') : snapPoint(mapPx);

  /** Inverse of the canvas's screen-to-map conversion. */
  const mapPxToScreen = (mx: number, my: number) => ({
    x: mx * mapControls.zoom + mapControls.panOffset.x,
    y: my * mapControls.zoom + mapControls.panOffset.y,
  });

  // Close Polygon — commits all polygon edges as one wall history entry
  const closePolygon = useCallback(() => {
    if (polygonPoints.length < 3 || !currentMap) {
      setPolygonPoints([]);
      return;
    }
    const newSegs: WallSegment[] = [];
    for (let i = 0; i < polygonPoints.length; i++) {
      const a = polygonPoints[i];
      const b = polygonPoints[(i + 1) % polygonPoints.length];
      newSegs.push({
        id: randomId(),
        x1: a.x, y1: a.y,
        x2: b.x, y2: b.y,
        type: wallType,
      });
    }
    setPolygonPoints([]);
    commitWalls([...wallSegments, ...newSegs]);
  }, [polygonPoints, wallSegments, wallType, currentMap, commitWalls]);

  // A new map starts with nothing half-drawn or held from the last one: a line
  // or polygon would join the old map's points to the new map's, and a
  // selection names walls the new map does not have.
  useEffect(() => {
    sendLog.reset();
    heldWalls.reset();
    setWallInProgress([]);
    setPolygonPoints([]);
    setSelectedWallIds(new Set());
    setSelectedEndpoint(null);
    setWallMarquee(null);
    wallMarqueeRef.current = null;
    wallMoveRef.current = null;
    wallDragEndpointRef.current = null;
    setSplitHoverPoint(null);
    setHoveredWallId(null);
    wallEraseBrushActiveRef.current = false;
    wallErasedIdsRef.current = new Set();
    wallBrushActiveRef.current = false;
    wallBrushPointsRef.current = [];
  }, [currentMap?.id, sendLog, heldWalls, setSelectedWallIds, setSelectedEndpoint, setWallMarquee, wallMarqueeRef, wallMoveRef, wallDragEndpointRef]);

  // Clear polygon when leaving polygon mode, and a half-drawn line when
  // leaving Draw: only its own tool draws it, and kept, it took the next
  // Escape, Ctrl+Z or Undo in another tool, and Draw chosen again carried on
  // from its point. Leaving by the light or fog tools comes here too.
  useEffect(() => {
    if (wallMode !== 'wall-polygon') {
      setPolygonPoints([]);
    }
    if (wallMode !== 'wall-draw') {
      setWallInProgress([]);
    }
  }, [wallMode]);

  /**
   * A change someone else made, carried into any drag in progress. A drag
   * previews from the walls as they were when it began and its drop puts that
   * back as the undo point, so without this a player's door toggle in the
   * middle of the GM's drag was undone for everyone.
   */
  const carryIntoDrags = useCallback((change: (walls: WallSegment[]) => WallSegment[]) => {
    if (wallMoveRef.current) wallMoveRef.current.preDragState = change(wallMoveRef.current.preDragState);
    const endpoint = wallDragEndpointRef.current;
    if (endpoint?.preDragState) endpoint.preDragState = change(endpoint.preDragState);
  }, [wallMoveRef, wallDragEndpointRef]);
  takeBackRef.current = (change) => {
    carryWallHistory(change);
    carryIntoDrags(change);
  };

  /** Step the walls back one edit, or forward again, and send the result. */
  const undoEdit = () => {
    const from = wallHistoryIndex;
    const prev = undoWalls();
    if (prev !== null) sendWalls(prev, wallSegments, { from: from - 1, to: from });
  };
  const redoEdit = () => {
    const from = wallHistoryIndex;
    const next = redoWalls();
    if (next !== null) sendWalls(next, wallSegments, { from: from + 1, to: from });
  };

  /**
   * The click count of the last press that ended what was being drawn as
   * the second of a double tap or double-click. The quick presses after it
   * count from one again, so a third starts a new line, or a new polygon,
   * where it lands, and a fourth is that one's second.
   */
  const doubleTapAtRef = useRef(0);

  /**
   * Whether a second click or tap ends what is being drawn; one that does is
   * used up (doubleTapAtRef). A finger's or a pen's taps count as one within
   * a fingertip's room (DOUBLE_TAP_PX). With Snap to grid, where the corners
   * of the grid are that far apart on screen or further, their second must
   * land on the corner the first placed, so two quick taps on neighbouring
   * corners add the wall between them; two taps on one corner would add a wall
   * of no length. Where they are closer, as at a low zoom, a fingertip cannot
   * pick one out, and the second tap within the room ends the line. A mouse's
   * double-click ends it as it always has.
   */
  const secondPressEnds = (e: PointerAt['e'], snapped: { x: number; y: number }, last: { x: number; y: number } | undefined) => {
    // A count that started again is a new run of presses.
    if (e.detail <= doubleTapAtRef.current) doubleTapAtRef.current = 0;
    if (e.detail - doubleTapAtRef.current < 2) return false;
    const ends = e.kind === 'mouse' || !snapToGrid
      || (currentMap !== null && cornersApartPx(mapGrid(currentMap)) * mapControls.zoom < DOUBLE_TAP_PX)
      || (last !== undefined && last.x === snapped.x && last.y === snapped.y);
    if (ends) doubleTapAtRef.current = e.detail;
    return ends;
  };

  /** The walls with those selected carried by (dx, dy). */
  const selectionMovedBy = (walls: WallSegment[], selection: ReadonlySet<string>, dx: number, dy: number) =>
    walls.map((seg) => (selection.has(seg.id) ? translateWallSegments([seg], dx, dy)[0] : seg));

  const tool: MapTool = {
    down({ e, mapPx, screenX, screenY }: PointerAt) {
      // Wall-draw mode: place a point (or finish polyline on double-click)
      if (wallMode === 'wall-draw' && isGM) {
        const snapped = snapPoint(mapPx);

        // The point the first press placed, whatever has become of its wall since.
        if (secondPressEnds(e, snapped, pointsPlaced[pointsPlaced.length - 1])) {
          // The first click of the double-click placed the last point; end the line there.
          setWallInProgress([]);
          return true;
        }

        if (wallInProgress.length === 0) {
          // For door/window types, snap the starting point to an existing wall if close
          let startPt = snapped;
          if (wallType !== 'wall') {
            const snapThreshold = 14 / mapControls.zoom;
            const wallHit = findWallAtPoint(snapped.x, snapped.y, snapThreshold);
            if (wallHit) {
              startPt = { x: Math.round(wallHit.point.x), y: Math.round(wallHit.point.y) };
            }
          }
          setWallInProgress([startPt]);
          return true;
        }

        // Add new segment from last point to this point
        const prevPt = wallInProgress[wallInProgress.length - 1];

        // ── Snap-to-wall replacement for doors/windows ──
        // When drawing a non-wall type, check if both endpoints lie on the same wall.
        // If so, replace that wall section instead of just overlaying.
        const isDoorOrWindow = wallType !== 'wall';
        if (isDoorOrWindow) {
          const snapThreshold = 14 / mapControls.zoom;
          const hitA = findWallAtPoint(prevPt.x, prevPt.y, snapThreshold);
          const hitB = findWallAtPoint(snapped.x, snapped.y, snapThreshold);

          if (hitA && hitB && hitA.seg.id === hitB.seg.id) {
            // Both points land on the same wall — do a replace
            const parts = buildWallReplace(hitA.point, hitB.point, hitA.seg, wallType);
            const newSegs = wallSegments.filter((s) => s.id !== hitA.seg.id).concat(parts);
            if (!roomFor(wallSegments.length, newSegs.length)) return true;
            pushWallHistory(newSegs);
            sendSplit(hitA.seg, parts);

            // End the polyline after placing a door/window
            setWallInProgress([]);
            return true;
          }
        }

        // Default: just add the segment normally
        const newSeg: WallSegment = {
          id: randomId(),
          x1: prevPt.x, y1: prevPt.y,
          x2: snapped.x, y2: snapped.y,
          type: wallType,
        };

        // Drawn at once (pushed to undo history) and sent, unless the map
        // has no room for it; a refusal takes it back.
        if (!roomFor(wallSegments.length, wallSegments.length + 1)) return true;
        pushWallHistory([...wallSegments, newSeg]);
        sendWall(null, newSeg);

        setWallInProgress([...wallInProgress, { ...snapped, wallId: newSeg.id }]);
        return true;
      }

      // Wall-polygon mode: place corners; close on click-near-first-point or double-click
      if (wallMode === 'wall-polygon' && isGM) {
        const snapped = snapPoint(mapPx);

        if (secondPressEnds(e, snapped, polygonPoints[polygonPoints.length - 1])) {
          // Closed once it has three corners, as Done waits for; before that
          // the corners placed stay, and the double tap adds none.
          if (polygonPoints.length >= 3) closePolygon();
          return true;
        }

        // Check if clicking near the first point (close the polygon)
        if (polygonPoints.length >= 3) {
          const firstPt = polygonPoints[0];
          const firstScreen = mapPxToScreen(firstPt.x, firstPt.y);
          // Both in canvas pixels; the page position is somewhere else.
          const distToFirst = Math.hypot(screenX - firstScreen.x, screenY - firstScreen.y);
          if (distToFirst <= POLYGON_CLOSE_RADIUS) {
            closePolygon();
            return true;
          }
        }

        setPolygonPoints((prev) => [...prev, snapped]);
        return true;
      }

      // Wall-select mode: click near an endpoint to start dragging, or click a wall to select it
      if (wallMode === 'wall-select' && isGM) {
        // Check for endpoint hit first (drag-to-move)
        const epHitRadius = 10 / mapControls.zoom;
        let bestEpDist = epHitRadius;
        let bestEpPoint: { x: number; y: number } | null = null;
        for (const seg of wallSegments) {
          for (const pt of [{ x: seg.x1, y: seg.y1 }, { x: seg.x2, y: seg.y2 }]) {
            const d = Math.hypot(pt.x - mapPx.x, pt.y - mapPx.y);
            if (d < bestEpDist) { bestEpDist = d; bestEpPoint = pt; }
          }
        }
        if (bestEpPoint) {
          const targets: Array<{ segId: string; end: 'start' | 'end' }> = [];
          for (const seg of wallSegments) {
            if (Math.round(seg.x1) === Math.round(bestEpPoint.x) && Math.round(seg.y1) === Math.round(bestEpPoint.y)) {
              targets.push({ segId: seg.id, end: 'start' });
            }
            if (Math.round(seg.x2) === Math.round(bestEpPoint.x) && Math.round(seg.y2) === Math.round(bestEpPoint.y)) {
              targets.push({ segId: seg.id, end: 'end' });
            }
          }
          if (targets.length > 0) {
            wallDragEndpointRef.current = { targets, point: { ...bestEpPoint }, preDragState: [...wallSegments], hasDragged: false };
            return true;
          }
        }
        // No endpoint hit — fall through to segment selection
        setSelectedEndpoint(null);
        const hitThreshold = 12 / mapControls.zoom;
        const hit = wallSegments.find((s) => distToSegment(mapPx.x, mapPx.y, s) <= hitThreshold);
        const additive = e.shiftKey || addToSelection;

        if (hit) {
          if (additive) {
            // Shift adds one, or takes it back out.
            setSelectedWallIds((prev) => {
              const next = new Set(prev);
              if (next.has(hit.id)) next.delete(hit.id);
              else next.add(hit.id);
              return next;
            });
            return true;
          }
          // Grabbing something already selected moves the whole selection;
          // grabbing anything else selects just that one, ready to be moved.
          const selection = selectedWallIds.has(hit.id) ? selectedWallIds : new Set([hit.id]);
          if (selection !== selectedWallIds) setSelectedWallIds(selection);
          wallMoveRef.current = {
            startX: mapPx.x,
            startY: mapPx.y,
            preDragState: [...wallSegments],
            selection,
            hasDragged: false,
          };
          return true;
        }

        // Empty space: drag out a box. Shift keeps what was already selected.
        wallMarqueeRef.current = { startX: mapPx.x, startY: mapPx.y, additive };
        if (!additive) setSelectedWallIds(new Set());
        setWallMarquee(rectFromDrag(mapPx.x, mapPx.y, mapPx.x, mapPx.y));
        return true;
      }

      // Wall-split mode: click to split segment at the closest point
      if (wallMode === 'wall-split' && isGM) {
        const hitThreshold = 14 / mapControls.zoom;
        const hit = wallSegments.find((s) => distToSegment(mapPx.x, mapPx.y, s) <= hitThreshold);
        if (hit) {
          const cp = closestPointOnSegment(mapPx.x, mapPx.y, hit);
          // Reject if the split point is too close to an endpoint (less than 10px from either end)
          const dA = Math.hypot(cp.x - hit.x1, cp.y - hit.y1);
          const dB = Math.hypot(cp.x - hit.x2, cp.y - hit.y2);
          if (dA < 10 || dB < 10) return true;
          const segA: WallSegment = { id: randomId(), x1: hit.x1, y1: hit.y1, x2: cp.x, y2: cp.y, type: hit.type };
          const segB: WallSegment = { id: randomId(), x1: cp.x, y1: cp.y, x2: hit.x2, y2: hit.y2, type: hit.type };
          const newSegs = wallSegments.filter((s) => s.id !== hit.id).concat(segA, segB);
          if (!roomFor(wallSegments.length, newSegs.length)) return true;
          pushWallHistory(newSegs);
          sendSplit(hit, [segA, segB]);
        }
        return true;
      }

      // Wall-erase mode: start erasing brush
      if (wallMode === 'wall-erase' && isGM) {
        wallEraseBrushActiveRef.current = true;
        wallErasedIdsRef.current = new Set();
        const r = WALL_ERASE_RADIUS / mapControls.zoom;
        wallSegments.forEach((s) => {
          if (distToSegment(mapPx.x, mapPx.y, s) <= r) wallErasedIdsRef.current.add(s.id);
        });
        markDirty('overlay');
        return true;
      }

      // Wall-brush mode: start painting
      if (wallMode === 'wall-brush' && isGM) {
        wallBrushActiveRef.current = true;
        const snapped = brushPoint(mapPx);
        wallBrushPointsRef.current = [{ x: snapped.x, y: snapped.y }];
        markDirty('overlay');
        return true;
      }
      return false;
    },
    move({ e, mapPx }: PointerAt) {
      // Wall-select mode: drag endpoint or update hover
      if (wallMode === 'wall-select' && isGM) {
        if (rightPanActiveRef.current) { mapControls.handleDrag(e); markDirty('terrain', 'tokens', 'overlay'); return true; }
        // Drag endpoint in progress
        if (wallDragEndpointRef.current && (e.buttons & 1)) {
          const snapped = snapPoint(mapPx);
          if (!wallDragEndpointRef.current.hasDragged) {
            const orig = wallDragEndpointRef.current.point;
            if (Math.hypot(snapped.x - orig.x, snapped.y - orig.y) > 2 / mapControls.zoom) {
              wallDragEndpointRef.current.hasDragged = true;
            }
          }
          if (!wallDragEndpointRef.current.hasDragged) { markDirty('overlay'); return true; }
          wallDragEndpointRef.current.point = { x: snapped.x, y: snapped.y };
          const { targets, point } = wallDragEndpointRef.current;
          replaceWallHistory(withEndpointsAt(wallSegments, targets, point));
          markDirty('overlay');
          return true;
        }
        // Dragging the selection to a new place
        if (wallMoveRef.current && (e.buttons & 1)) {
          const move = wallMoveRef.current;
          const dx = mapPx.x - move.startX;
          const dy = mapPx.y - move.startY;
          if (!move.hasDragged && Math.hypot(dx, dy) > 2 / mapControls.zoom) {
            move.hasDragged = true;
          }
          if (!move.hasDragged) { markDirty('overlay'); return true; }
          // Previewed against where the drag began, so the offset never
          // compounds. Changes from others reach preDragState (carryIntoDrags).
          move.offset = { dx, dy };
          replaceWallHistory(selectionMovedBy(move.preDragState, move.selection, dx, dy));
          markDirty('overlay');
          return true;
        }

        // Dragging a box over empty space
        if (wallMarqueeRef.current && (e.buttons & 1)) {
          const { startX, startY } = wallMarqueeRef.current;
          setWallMarquee(rectFromDrag(startX, startY, mapPx.x, mapPx.y));
          markDirty('overlay');
          return true;
        }

        // Check endpoint proximity for cursor
        const epHitRadius = 10 / mapControls.zoom;
        let isNearEp = false;
        for (const seg of wallSegments) {
          for (const pt of [{ x: seg.x1, y: seg.y1 }, { x: seg.x2, y: seg.y2 }]) {
            if (Math.hypot(pt.x - mapPx.x, pt.y - mapPx.y) < epHitRadius) { isNearEp = true; break; }
          }
          if (isNearEp) break;
        }
        setNearEndpoint(isNearEp);
        // Normal hover highlight
        const hitThreshold = 12 / mapControls.zoom;
        const hit = wallSegments.find((s) => distToSegment(mapPx.x, mapPx.y, s) <= hitThreshold);
        setHoveredWallId(hit?.id ?? null);
        markDirty('overlay');
        return true;
      }

      // Wall-split mode: update split hover point
      if (wallMode === 'wall-split' && isGM) {
        if (rightPanActiveRef.current) mapControls.handleDrag(e);
        const hitThreshold = 14 / mapControls.zoom;
        const hit = wallSegments.find((s) => distToSegment(mapPx.x, mapPx.y, s) <= hitThreshold);
        if (hit) {
          const cp = closestPointOnSegment(mapPx.x, mapPx.y, hit);
          setSplitHoverPoint({ x: cp.x, y: cp.y, wallId: hit.id });
        } else {
          setSplitHoverPoint(null);
        }
        markDirty('overlay');
        return true;
      }

      // Wall-erase mode: continue erasing while left mouse button held; pan on right
      if (wallMode === 'wall-erase' && isGM) {
        if (rightPanActiveRef.current) {
          mapControls.handleDrag(e);
        } else if (wallEraseBrushActiveRef.current) {
          const r = WALL_ERASE_RADIUS / mapControls.zoom;
          wallSegments.forEach((s) => {
            if (distToSegment(mapPx.x, mapPx.y, s) <= r) wallErasedIdsRef.current.add(s.id);
          });
        }
        markDirty('overlay');
        return true;
      }

      // Wall-brush mode: continue painting stroke
      if (wallMode === 'wall-brush' && isGM) {
        if (rightPanActiveRef.current) {
          mapControls.handleDrag(e);
        } else if (wallBrushActiveRef.current) {
          const snapped = brushPoint(mapPx);
          const pts = wallBrushPointsRef.current;
          const last = pts[pts.length - 1];
          if (last && Math.hypot(snapped.x - last.x, snapped.y - last.y) >= 3) {
            pts.push({ x: snapped.x, y: snapped.y });
          }
        }
        markDirty('overlay');
        return true;
      }

      // Wall-polygon mode: handle right-pan; re-render for ghost line update
      if (wallMode === 'wall-polygon' && isGM) {
        if (rightPanActiveRef.current) mapControls.handleDrag(e);
        markDirty('overlay');
        return true;
      }

      // Wall-draw mode: just re-render for ghost line update (cursor moves)
      if (wallMode === 'wall-draw' && isGM) {
        if (rightPanActiveRef.current) mapControls.handleDrag(e);
        markDirty('overlay');
        return true;
      }
      return false;
    },
    up() {
      // Commit a move of the selection
      if (wallMoveRef.current) {
        const { hasDragged, preDragState: preDrag, selection, offset } = wallMoveRef.current;
        wallMoveRef.current = null;
        if (hasDragged) {
          // Built again from where the drag began: a change from someone else
          // since the last pointer move reached preDragState, but put its own
          // unmoved copy on screen.
          const finalSegments = offset ? selectionMovedBy(preDrag, selection, offset.dx, offset.dy) : wallSegments;
          // Put the pre-drag state back on the stack, then the result, so undo
          // returns the walls where they started.
          replaceWallHistory(preDrag);
          commitWalls(finalSegments, preDrag);
        }
      }

      // Settle the box, taking in everything it touched
      if (wallMarqueeRef.current) {
        const { additive } = wallMarqueeRef.current;
        const rect = wallMarquee;
        wallMarqueeRef.current = null;
        setWallMarquee(null);
        if (rect) {
          const caught = segmentsInRect(wallSegments, rect);
          setSelectedWallIds((prev) => (additive ? new Set([...prev, ...caught]) : caught));
        }
        markDirty('overlay');
      }

      // Commit wall endpoint drag or select endpoint for merge
      if (wallDragEndpointRef.current) {
        const { hasDragged, preDragState: preDrag, point, targets } = wallDragEndpointRef.current;
        wallDragEndpointRef.current = null;
        if (hasDragged) {
          if (preDrag) replaceWallHistory(preDrag);
          // The endpoints set again: a change from someone else since the last
          // pointer move may have put their wall back as it was.
          commitWalls(withEndpointsAt(wallSegments, targets, point), preDrag ?? wallSegments);
          setSelectedEndpoint(null);
        } else {
          if (preDrag) replaceWallHistory(preDrag);
          setSelectedEndpoint({ x: Math.round(point.x), y: Math.round(point.y) });
          setSelectedWallIds(new Set());
        }
      }

      // Commit wall erase brush
      if (wallMode === 'wall-erase' && wallEraseBrushActiveRef.current) {
        wallEraseBrushActiveRef.current = false;
        const erased = wallErasedIdsRef.current;
        if (erased.size > 0) {
          commitWalls(wallSegments.filter((s) => !erased.has(s.id)));
          wallErasedIdsRef.current = new Set();
          markDirty('overlay');
        }
      }

      // Commit wall brush stroke → simplify to wall segments
      if (wallMode === 'wall-brush' && wallBrushActiveRef.current) {
        wallBrushActiveRef.current = false;
        const rawPoints = wallBrushPointsRef.current;
        wallBrushPointsRef.current = [];

        if (rawPoints.length >= 2 && currentMap) {
          const gridPx = gridSquaresToPx(1, currentMap.gridSize ?? 50);
          const isOnHexes = snapToGrid && isHex(mapGrid(currentMap).type);
          const epsilon = gridPx * (isOnHexes ? HEX_BRUSH_TOLERANCE : BRUSH_TOLERANCE);
          let simplified = douglasPeucker(rawPoints, epsilon);
          if (!snapToGrid && mapImage && simplified.length >= 2) {
            const area = pictureArea(currentMap, picturePlacement, sizeOfPicture(mapImage));
            // No further than on the largest grid a map may have, which bounds what is read.
            const reach = Math.min(gridPx, MAP_LIMITS.maxGridSize) * 0.6;
            simplified = edgeSnapPoints(simplified, { image: mapImage, area }, gridExtentPx(mapGrid(currentMap)), reach);
          }
          if (simplified.length >= 2) {
            const newSegs: WallSegment[] = [];
            for (let i = 0; i < simplified.length - 1; i++) {
              const a = simplified[i]!;
              const b = simplified[i + 1]!;
              const from = wholePx(a);
              const to = wholePx(b);
              newSegs.push({ id: randomId(), x1: from.x, y1: from.y, x2: to.x, y2: to.y, type: wallType });
            }
            commitWalls([...wallSegments, ...newSegs]);
          }
        }
        markDirty('overlay');
      }
    },
    // The browser or a second finger took the pointer: a drag puts the walls
    // back as they were before it, and a box or a stroke is dropped unsent.
    // Points already placed on a line or a polygon stay.
    cancel() {
      const moving = wallMoveRef.current;
      wallMoveRef.current = null;
      if (moving?.hasDragged) replaceWallHistory(moving.preDragState);
      const endpoint = wallDragEndpointRef.current;
      wallDragEndpointRef.current = null;
      if (endpoint?.hasDragged && endpoint.preDragState) replaceWallHistory(endpoint.preDragState);
      if (wallMarqueeRef.current) {
        wallMarqueeRef.current = null;
        setWallMarquee(null);
      }
      wallEraseBrushActiveRef.current = false;
      wallErasedIdsRef.current = new Set();
      wallBrushActiveRef.current = false;
      wallBrushPointsRef.current = [];
      markDirty('overlay');
    },
    escape() {
      // Polygon mode: clear in-progress polygon first
      if (polygonPoints.length > 0) {
        setPolygonPoints([]);
        return true;
      }
      if (wallInProgress.length > 0) {
        setWallInProgress([]);
        return true;
      }
      if (wallMode === 'wall-select' && selectedWallIds.size > 0) {
        // Drop the selection before the tool, the same two-stage escape the
        // half-drawn wall above gets: letting go of what is held should not
        // also put the tool away.
        setSelectedWallIds(new Set());
        return true;
      }
      if (wallMode) {
        setWallMode(null);
        return true;
      }
      return false;
    },
  };

  /**
   * Wall selection keys, only while that tool is up so they do not steal
   * Ctrl+A or Delete from the rest of the page. True when the key was used.
   */
  const selectKey = (e: KeyboardEvent): boolean => {
    if (wallMode !== 'wall-select' || !currentMap) return false;
    const isCtrl = e.ctrlKey || e.metaKey;
    if (isCtrl && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      setSelectedWallIds(new Set(wallSegments.map((seg) => seg.id)));
      return true;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && selectedWallIds.size > 0) {
      e.preventDefault();
      deleteSelectedWalls();
      return true;
    }
    const nudge: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    const direction = nudge[e.key];
    if (direction && selectedWallIds.size > 0) {
      e.preventDefault();
      // A whole grid square with Shift, otherwise a pixel at a time for
      // lining something up by eye.
      const step = e.shiftKey ? gridSquaresToPx(1, currentMap.gridSize) : 1;
      moveSelectedWalls(direction[0] * step, direction[1] * step);
      return true;
    }
    return false;
  };

  /** Ctrl+Z: the last polygon corner, then a half-drawn line, then an edit. */
  const undoKey = () => {
    // Polygon mode: Ctrl+Z removes last placed point (not a server undo)
    if (polygonPoints.length > 0) {
      setPolygonPoints((prev) => prev.slice(0, -1));
      return;
    }
    if (wallInProgress.length > 0) {
      // Cancel in-progress wall drawing first
      setWallInProgress([]);
      return;
    }
    undoEdit();
  };

  /** What the wall panel shows and does; MapCanvas adds what crosses tools. */
  const panel: GmWallControlsProps = {
    wallMode,
    onWallModeChange: (mode) => {
      setWallMode(mode);
      if (mode !== 'wall-select') { setSelectedWallIds(new Set()); setSelectedEndpoint(null); wallDragEndpointRef.current = null; setNearEndpoint(false); setAddToSelection(false); }
      if (mode !== 'wall-split') setSplitHoverPoint(null);
      if (mode !== 'wall-erase') { wallEraseBrushActiveRef.current = false; wallErasedIdsRef.current = new Set(); }
      if (mode !== 'wall-brush') { wallBrushActiveRef.current = false; wallBrushPointsRef.current = []; }
      if (mode !== 'wall-polygon') setPolygonPoints([]);
    },
    onCollapse: () => {
      setWallMode(null);
      setAddToSelection(false);
      setSelectedWallIds(new Set());
      setSelectedEndpoint(null);
      wallDragEndpointRef.current = null;
      setNearEndpoint(false);
      setSplitHoverPoint(null);
      wallEraseBrushActiveRef.current = false;
      wallErasedIdsRef.current = new Set();
      wallBrushActiveRef.current = false;
      wallBrushPointsRef.current = [];
      setWallInProgress([]);
      setPolygonPoints([]);
    },
    wallType,
    onWallTypeChange: setWallType,
    canSnapToGrid,
    snapToGrid,
    onSnapToGridChange: (v) => { setSnapToGrid(v); if (v) setSnapToEndpoint(false); },
    snapToEndpoint,
    onSnapToEndpointChange: setSnapToEndpoint,
    wallCount: wallSegments.length,
    onClearAll: () => commitWalls([]),
    // The keyboard's Undo: a corner or a half-drawn line comes first.
    canUndo: canUndoWalls || polygonPoints.length > 0 || wallInProgress.length > 0,
    canRedo: canRedoWalls,
    onUndo: undoKey,
    onRedo: redoEdit,
    wallColor,
    onWallColorChange: setWallColor,
    selectedSegmentType,
    onSelectedTypeChange: (newType) => {
      if (selectedWallIds.size === 0 || !currentMap) return;
      // Applies to everything selected, so a boxful of walls can become
      // windows in one go.
      commitWalls(wallSegments.map((s) =>
        selectedWallIds.has(s.id) ? { ...s, type: newType } : s
      ));
    },
    selectedCount: selectedWallIds.size,
    onDeleteSelected: deleteSelectedWalls,
    addToSelection,
    onAddToSelectionChange: setAddToSelection,
    lineInProgress: wallInProgress.length > 0,
    // A double-click's end of the line: its walls are already sent.
    onFinishLine: () => setWallInProgress([]),
    polygonCorners: polygonPoints.length,
    onClosePolygon: closePolygon,
    onDropPolygon: () => setPolygonPoints([]),
    selectedEndpoint: wallMode === 'wall-select' && selectedEndpoint ? (() => {
      const ep = selectedEndpoint;
      let count = 0;
      let type: WallType | null = null;
      let sameType = true;
      for (const seg of wallSegments) {
        const atStart = Math.round(seg.x1) === ep.x && Math.round(seg.y1) === ep.y;
        const atEnd = Math.round(seg.x2) === ep.x && Math.round(seg.y2) === ep.y;
        if (atStart || atEnd) {
          count++;
          if (type === null) type = seg.type;
          else if (seg.type !== type) sameType = false;
        }
      }
      return count === 2 && sameType ? ep : null;
    })() : null,
    onMergeEndpoint: () => {
      if (!selectedEndpoint || !currentMap) return;
      const ep = selectedEndpoint;
      const touching: Array<{ seg: WallSegment; end: 'start' | 'end' }> = [];
      for (const seg of wallSegments) {
        if (Math.round(seg.x1) === ep.x && Math.round(seg.y1) === ep.y) touching.push({ seg, end: 'start' });
        if (Math.round(seg.x2) === ep.x && Math.round(seg.y2) === ep.y) touching.push({ seg, end: 'end' });
      }
      if (touching.length !== 2) return;
      const [a, b] = touching;
      if (a!.seg.type !== b!.seg.type) return;
      const keepA = a!.end === 'start' ? { x: a!.seg.x2, y: a!.seg.y2 } : { x: a!.seg.x1, y: a!.seg.y1 };
      const keepB = b!.end === 'start' ? { x: b!.seg.x2, y: b!.seg.y2 } : { x: b!.seg.x1, y: b!.seg.y1 };
      const merged: WallSegment = {
        id: randomId(),
        x1: Math.round(keepA.x), y1: Math.round(keepA.y),
        x2: Math.round(keepB.x), y2: Math.round(keepB.y),
        type: a!.seg.type,
      };
      const removeIds = new Set([a!.seg.id, b!.seg.id]);
      commitWalls(wallSegments.filter((s) => !removeIds.has(s.id)).concat(merged));
      setSelectedEndpoint(null);
    },
    brushSize,
    onBrushSizeChange: setBrushSize,
  };

  return {
    tool, selectKey, undoKey, redoKey: redoEdit, panel,
    commitWalls, sendWall, heldWalls, carryIntoDrags,
    wallType, wallColor, snapToGrid, brushSize, snapPoint, findWallAtPoint,
    wallInProgress, polygonPoints, splitHoverPoint, hoveredWallId, nearEndpoint,
    wallErasedIdsRef, wallBrushPointsRef, WALL_ERASE_RADIUS, POLYGON_CLOSE_RADIUS,
    selectedWallIds, setSelectedWallIds, wallMarquee, wallDragEndpointRef, selectedEndpoint,
    deleteSelectedWalls, moveSelectedWalls,
  };
}
