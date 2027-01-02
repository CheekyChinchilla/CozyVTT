// ============================================
// useMapControls Hook
// Manages zoom, pan, and coordinate conversions for map canvas
// ============================================

import { useState, useCallback, useMemo, useRef } from 'react';
import type { GridType } from '@/utils/rules/mapGrid';
import { gridExtentPx, gridSquaresToPx, mapGrid, positionAt, tokenRectPx } from '@/components/campaign/map/coords';

interface MapControlsConfig {
  /** Grid size in pixels (e.g., 50 means each grid cell is 50x50 pixels at 1x zoom) */
  gridSize: number;
  /** Map width in grid cells */
  mapWidth: number;
  /** Map height in grid cells */
  mapHeight: number;
  /** The map's kind of grid */
  gridType: GridType;
  /** The size of the view, in CSS pixels; 0 by 0 while it is not measured. */
  canvas?: { width: number; height: number };
  /** The lowest zoom, except on a map that shows whole only below it: that one goes as far out as it takes. */
  minZoom?: number;
  /** Maximum zoom level */
  maxZoom?: number;
}

interface GridCoordinates {
  x: number;
  y: number;
}

interface ScreenCoordinates {
  x: number;
  y: number;
}

interface PanOffset {
  x: number;
  y: number;
}

/**
 * The pan that keeps the map point under the screen point `about` where it
 * is when the zoom is multiplied by `ratio`:
 * (about - pan) / zoom = (about - newPan) / newZoom.
 */
function panKeeping(about: ScreenCoordinates, pan: PanOffset, ratio: number): PanOffset {
  return { x: about.x + (pan.x - about.x) * ratio, y: about.y + (pan.y - about.y) * ratio };
}

/** The zoom that shows a whole map in a view, with a twentieth of the view left on each side; null where either has no size. */
function zoomToFit(map: { w: number; h: number }, view: { width: number; height: number }): number | null {
  if (!map.w || !map.h || !view.width || !view.height) return null;
  return Math.min((view.width * 0.9) / map.w, (view.height * 0.9) / map.h);
}

const NOT_MEASURED = { width: 0, height: 0 };

export function useMapControls(config: MapControlsConfig) {
  const {
    gridSize,
    mapWidth,
    mapHeight,
    gridType,
    canvas = NOT_MEASURED,
    minZoom: usualMinZoom = 0.5,
    maxZoom = 3,
  } = config;

  const grid = useMemo(
    () => mapGrid({ width: mapWidth, height: mapHeight, gridSize, gridType }),
    [mapWidth, mapHeight, gridSize, gridType]
  );

  const minZoom = Math.min(usualMinZoom, zoomToFit(gridExtentPx(grid), canvas) ?? usualMinZoom);

  // State
  const [zoom, setZoom] = useState<number>(1);
  const [panOffset, setPanOffset] = useState<PanOffset>({ x: 0, y: 0 });

  // Refs for drag tracking
  const isDraggingRef = useRef(false);
  const dragStartRef = useRef<ScreenCoordinates>({ x: 0, y: 0 });
  const panStartRef = useRef<PanOffset>({ x: 0, y: 0 });

  /**
   * Clamp zoom level to min/max bounds. The lowest rises as the view grows,
   * as when a side panel is closed, which may leave the map below it: then
   * the zoom it is changed `from` is the lowest, so zooming out never zooms in.
   */
  const clampZoom = useCallback(
    (value: number, from: number): number => {
      return Math.max(Math.min(minZoom, from), Math.min(maxZoom, value));
    },
    [minZoom, maxZoom]
  );

  // The view as it was last set, which every change works from. State only
  // updates on the next render, so two wheel notches before it both read the
  // old zoom and the second undid the first.
  const viewRef = useRef<{ zoom: number; pan: PanOffset }>({ zoom: 1, pan: { x: 0, y: 0 } });
  const setView = useCallback((nextZoom: number, nextPan: PanOffset) => {
    viewRef.current = { zoom: nextZoom, pan: nextPan };
    setZoom(nextZoom);
    setPanOffset(nextPan);
  }, []);

  /**
   * Zoom to `value`, keeping the screen point `about` where it is. Without
   * one the pan is left alone, which zooms about the map's top-left corner.
   */
  const zoomTo = useCallback(
    (value: number, about?: ScreenCoordinates) => {
      const { zoom: current, pan } = viewRef.current;
      const next = clampZoom(value, current);
      if (!about) {
        setView(next, pan);
        return;
      }
      setView(next, panKeeping(about, pan, next / current));
    },
    [clampZoom, setView]
  );

  /**
   * Zoom by a step of the wheel or a button, about `about`. Below the usual
   * lowest zoom, where only a very large map goes, a step at most doubles or
   * halves the zoom, since the whole way there is less than one; on the way
   * out it stops at that zoom first.
   */
  const zoomBy = useCallback((step: number, about?: ScreenCoordinates) => {
    const { zoom: current } = viewRef.current;
    const stop = current > usualMinZoom ? usualMinZoom : current / 2;
    const most = current < usualMinZoom ? current * 2 : Infinity;
    zoomTo(Math.min(most, Math.max(stop, current + step)), about);
  }, [zoomTo, usualMinZoom]);

  /** Zoom in by 0.25, about `about` (the canvas centre, for the button). */
  const zoomIn = useCallback((about?: ScreenCoordinates) => { zoomBy(0.25, about); }, [zoomBy]);

  /** Zoom out by 0.25, about `about` (the canvas centre, for the button). */
  const zoomOut = useCallback((about?: ScreenCoordinates) => { zoomBy(-0.25, about); }, [zoomBy]);

  /**
   * Set zoom to specific value
   */
  const setZoomLevel = useCallback(
    (value: number) => {
      zoomTo(value);
    },
    [zoomTo]
  );

  /**
   * Fit the entire map within the canvas, centered with a small margin.
   * This is the preferred "reset view" for map switches and the Reset button.
   */
  const fitToScreen = useCallback(
    (canvasWidth: number, canvasHeight: number) => {
      const { w: mapWidthPx, h: mapHeightPx } = gridExtentPx(grid);
      const whole = zoomToFit({ w: mapWidthPx, h: mapHeightPx }, { width: canvasWidth, height: canvasHeight });
      if (whole === null) return;
      const fitZoom = Math.min(maxZoom, whole);

      // Center the scaled map in the canvas
      const panX = (canvasWidth - mapWidthPx * fitZoom) / 2;
      const panY = (canvasHeight - mapHeightPx * fitZoom) / 2;

      setView(fitZoom, { x: panX, y: panY });
    },
    [grid, maxZoom, setView]
  );

  /**
   * Handle mouse wheel zoom
   * Zooms towards mouse cursor position
   */
  const handleWheel = useCallback(
    (e: WheelEvent, canvasRect: DOMRect) => {
      e.preventDefault();

      // Calculate mouse position relative to canvas
      const mouseX = e.clientX - canvasRect.left;
      const mouseY = e.clientY - canvasRect.top;

      // A tenth per mouse notch, which browsers send as 100 pixels or 3
      // lines; a trackpad's small deltas zoom a little each. Capped at a
      // button's step, for a hard flick.
      const pixels = e.deltaMode === 1 ? e.deltaY * (100 / 3) : e.deltaMode === 2 ? e.deltaY * 800 : e.deltaY;
      const step = Math.max(-0.25, Math.min(0.25, -pixels / 1000));

      // Zoom towards the cursor: the world coordinate under the mouse stays fixed.
      zoomBy(step, { x: mouseX, y: mouseY });
    },
    [zoomBy]
  );

  // The zoom a two-finger pinch began at, which each step of it scales.
  const pinchZoomRef = useRef(1);

  /** A pinch begins: its scale is measured from the zoom now. */
  const pinchStart = useCallback(() => {
    pinchZoomRef.current = viewRef.current.zoom;
  }, []);

  /**
   * A step of a pinch: the pan follows the fingers' centre by `dx`, `dy`, then
   * the zoom becomes the pinch's starting zoom times `scale`, about `centre`,
   * clamped as the wheel's is. Moving the pan first keeps the map under the
   * fingers; zooming about the new centre first would drift by the centre's
   * move times the change in zoom. All in canvas pixels.
   */
  const pinchBy = useCallback(
    (scale: number, centre: ScreenCoordinates, dx: number, dy: number) => {
      const { zoom: current, pan } = viewRef.current;
      const next = clampZoom(pinchZoomRef.current * scale, pinchZoomRef.current);
      setView(next, panKeeping(centre, { x: pan.x + dx, y: pan.y + dy }, next / current));
    },
    [clampZoom, setView]
  );

  /** Pan the view by `dx`, `dy` canvas pixels, keeping the zoom. */
  const panBy = useCallback((dx: number, dy: number) => {
    const { zoom: current, pan } = viewRef.current;
    setView(current, { x: pan.x + dx, y: pan.y + dy });
  }, [setView]);

  /**
   * Start dragging (pan) from a pointer's page position
   */
  const startDrag = useCallback(
    (e: { clientX: number; clientY: number }) => {
      isDraggingRef.current = true;
      dragStartRef.current = { x: e.clientX, y: e.clientY };
      panStartRef.current = { ...viewRef.current.pan };
    },
    []
  );

  /**
   * Handle drag movement (pan)
   */
  const handleDrag = useCallback((e: { clientX: number; clientY: number }) => {
    if (!isDraggingRef.current) return;

    const deltaX = e.clientX - dragStartRef.current.x;
    const deltaY = e.clientY - dragStartRef.current.y;

    setView(viewRef.current.zoom, {
      x: panStartRef.current.x + deltaX,
      y: panStartRef.current.y + deltaY,
    });
  }, [setView]);

  /**
   * Stop dragging (pan)
   */
  const stopDrag = useCallback(() => {
    isDraggingRef.current = false;
  }, []);

  /**
   * Convert screen coordinates to grid coordinates
   * Screen coords = mouse position on canvas
   * Grid coords = grid cell position (0,0 = bottom-left, the usual VTT convention),
   * or the exact point where the map has no grid
   */
  const screenToGrid = useCallback(
    (screen: ScreenCoordinates): GridCoordinates => {
      // Remove pan offset and zoom to get map pixels
      return positionAt(grid, {
        x: (screen.x - panOffset.x) / zoom,
        y: (screen.y - panOffset.y) / zoom,
      });
    },
    [zoom, panOffset, grid]
  );

  /**
   * Convert grid coordinates to screen coordinates
   * Grid coords = grid cell position (0,0 = bottom-left)
   * Screen coords = top-left pixel position on canvas (accounting for zoom and pan)
   */
  const gridToScreen = useCallback(
    (cell: GridCoordinates): ScreenCoordinates => {
      const corner = tokenRectPx(grid, cell, { width: 1, height: 1 });

      // Apply zoom and pan to get screen coordinates
      return { x: corner.x * zoom + panOffset.x, y: corner.y * zoom + panOffset.y };
    },
    [zoom, panOffset, grid]
  );

  /**
   * Check if grid coordinates are within map bounds
   */
  const isWithinBounds = useCallback(
    (cell: GridCoordinates): boolean => {
      return cell.x >= 0 && cell.x < mapWidth && cell.y >= 0 && cell.y < mapHeight;
    },
    [mapWidth, mapHeight]
  );

  /**
   * Get current scaled grid size (accounting for zoom)
   */
  const getScaledGridSize = useCallback((): number => {
    return gridSquaresToPx(1, gridSize) * zoom;
  }, [gridSize, zoom]);

  return {
    // State
    zoom,
    panOffset,
    isDragging: isDraggingRef.current,

    // Zoom controls
    zoomIn,
    zoomOut,
    setZoomLevel,
    fitToScreen,

    // Pan controls
    panBy,
    startDrag,
    handleDrag,
    stopDrag,

    // Coordinate conversion
    screenToGrid,
    gridToScreen,
    isWithinBounds,
    getScaledGridSize,

    // Event handlers
    handleWheel,
    pinchStart,
    pinchBy,

    // Bounds
    minZoom,
    maxZoom,
  };
}
