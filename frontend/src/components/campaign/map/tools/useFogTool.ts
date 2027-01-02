// ============================================
// The GM's fog boxes, Reveal and Hide: the box is anchored on mouse down,
// follows the cursor, and sends the squares it covers when the button is let
// go (map/fogSends.ts).
// ============================================

import { useCallback, useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { FogOperation, FogState } from '@/types/walls';
import type { FogToolMode } from '@/components/campaign/GmFogControls';
import { fogRectFromDrag, fogCellsInRect, type FogRect } from '../fogSelection';
import { fogOperationsForBox } from '../fogSends';
import type { MapLayer } from '../useRenderLoop';
import type { MapControls, MapTool, PointerAt } from './types';
import type { MapEdits } from '../useMapEdits';
import { drawnMapOf, type DrawnMap } from '../picturePlacement';

interface UseFogToolArgs {
  isGM: boolean;
  map: ({ id: string } & DrawnMap) | null | undefined;
  fogMode: FogToolMode;
  setFogMode: (mode: FogToolMode) => void;
  fogState: FogState | null;
  setFogState: Dispatch<SetStateAction<FogState | null>>;
  edits: MapEdits;
  mapControls: MapControls;
  /** True while the right button pans the map under a GM tool (MapCanvas starts it). */
  rightPanActiveRef: RefObject<boolean>;
  markDirty: (...layers: MapLayer[]) => void;
}

export function useFogTool({ isGM, map, fogMode, setFogMode, fogState, setFogState, edits, mapControls, rightPanActiveRef, markDirty }: UseFogToolArgs) {
  const mapId = map?.id;
  // Fog selection drag: anchor is fixed on mousedown, current follows the
  // cursor. Both in map pixels — the fog raster is top-left origin like map
  // pixels, so the box never touches the bottom-left grid convention.
  const fogDragAnchorRef = useRef<{ x: number; y: number } | null>(null);
  const [fogDragCurrent, setFogDragCurrentState] = useState<{ x: number; y: number } | null>(null);
  // The same point as it is now, for the release. A tap's down and up arrive
  // in one event, before the state is drawn, and it still held where a mouse
  // last hovered.
  const fogDragCurrentRef = useRef<{ x: number; y: number } | null>(null);
  const setFogDragCurrent = useCallback((point: { x: number; y: number } | null) => {
    fogDragCurrentRef.current = point;
    setFogDragCurrentState(point);
  }, []);

  // A refusal is told of only while its map is on screen.
  const mapIdRef = useRef(mapId);
  mapIdRef.current = mapId;

  /**
   * Send operations that are drawn already, of the fog as it is held here.
   * If the server refuses one, the fog is asked for again once all are
   * answered, as those before and after it may have been stored, and the GM
   * is told why (useMapEdits.ts).
   */
  const sendFog = useCallback((operations: FogOperation[], grid?: { width: number; height: number }) => {
    if (!map) return;
    // The squares are numbered on the grid held here. The server drops them
    // when the map has another, or its picture has moved, since.
    const drawn = { ...drawnMapOf(map), ...grid };
    for (const operation of operations) {
      edits.send('fog', 'fog:operation', { mapId: map.id, operation, ...drawn }, () => mapIdRef.current !== map.id);
    }
  }, [map, edits]);

  /** Reveal or hide every square of the map. */
  const fogWholeMap = useCallback((reveal: boolean) => {
    if (!edits.canSend()) return;
    sendFog([{ op: reveal ? 'reveal_all' : 'hide_all' }]);
    setFogState((prev) => (prev ? { ...prev, revealed: new Array<boolean>(prev.revealed.length).fill(reveal) } : prev));
  }, [edits, sendFog, setFogState]);

  /**
   * Apply a fog box: optimistic local update, then its operations: one for
   * an ordinary box, reveal_all or hide_all for the whole map, and parts for
   * one too long for a single message (map/fogSends.ts).
   *
   * A rectangle drag produces exactly one call here, which is why the old
   * pending-cells buffer and its 80ms flush interval are gone — those existed
   * only to batch the continuous stream a brush stroke produced.
   */
  const applyFogBox = useCallback((fog: FogState, rect: FogRect) => {
    if (!map || !fogMode || !edits.canSend()) return;

    const reveal = fogMode === 'fog-reveal';
    const cells = fogCellsInRect(fog, rect);

    setFogState((prev) => {
      if (!prev) return prev;
      const revealed = [...prev.revealed];
      for (const idx of cells) {
        if (idx >= 0 && idx < revealed.length) revealed[idx] = reveal;
      }
      return { ...prev, revealed };
    });

    sendFog(fogOperationsForBox(fog, rect, reveal), { width: fog.fogCols, height: fog.fogRows });
  }, [map, fogMode, edits, sendFog, setFogState]);

  /** Finish a fog drag: compute the snapped rectangle once and apply it. */
  const commitFogDrag = useCallback((endX: number, endY: number) => {
    const anchor = fogDragAnchorRef.current;
    fogDragAnchorRef.current = null;
    setFogDragCurrent(null);
    if (!anchor || !fogState) return;

    const rect = fogRectFromDrag(fogState, anchor.x, anchor.y, endX, endY);
    if (!rect) return; // Entirely off the map
    applyFogBox(fogState, rect);
  }, [fogState, applyFogBox, setFogDragCurrent]);

  /** Abandon a drag without changing anything (Escape, right-click, map change). */
  const cancelFogDrag = useCallback(() => {
    fogDragAnchorRef.current = null;
    setFogDragCurrent(null);
  }, [setFogDragCurrent]);

  // Leaving fog mode, or switching maps, drops any drag in progress.
  useEffect(() => {
    cancelFogDrag();
  }, [fogMode, mapId, cancelFogDrag]);

  const tool: MapTool = {
    // Fog selection: anchor the box on mousedown
    down({ e, mapPx }: PointerAt) {
      if (!(fogMode && isGM && fogState)) return false;
      e.preventDefault(); // Prevent native drag — keeps mousemove firing during the drag
      fogDragAnchorRef.current = mapPx;
      setFogDragCurrent(mapPx);
      return true;
    },
    // Fog selection: track the cursor. Also runs with no button held, so the
    // idle single-cell outline follows the mouse before a drag starts.
    move({ e, mapPx }: PointerAt) {
      if (!(fogMode && isGM && fogState)) return false;
      if (rightPanActiveRef.current) {
        mapControls.handleDrag(e);
        markDirty('terrain', 'tokens', 'overlay');
        return true;
      }
      setFogDragCurrent(mapPx);
      markDirty('overlay');
      return true;
    },
    // Commit the fog selection box on mouse release — one operation per drag.
    up() {
      if (fogMode && fogDragAnchorRef.current) {
        const end = fogDragCurrentRef.current ?? fogDragAnchorRef.current;
        commitFogDrag(end.x, end.y);
      }
    },
    // The browser or a second finger took the pointer: the box is abandoned.
    cancel() {
      cancelFogDrag();
    },
    // A box being dragged first, then the tool.
    escape() {
      if (fogDragAnchorRef.current) {
        cancelFogDrag();
        return true;
      }
      if (!fogMode) return false;
      setFogMode(null);
      return true;
    },
  };

  return { tool, fogDragAnchorRef, fogDragCurrent, cancelFogDrag, fogWholeMap };
}
