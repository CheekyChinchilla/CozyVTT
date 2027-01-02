/**
 * GmWallControls
 * GM-only wall segment drawing tool controls panel.
 * Supports wall type selection, snap-to-grid, delete mode,
 * custom wall color, split mode, erase brush, brush paint tool,
 * and inline type picker for selected segments.
 */

import { useEffect, useId, useRef, useState } from 'react';
import type { WallType } from '@/types/walls';
import { ConfirmPulse } from './ConfirmPulse';

export type WallToolMode = 'wall-draw' | 'wall-select' | 'wall-split' | 'wall-erase' | 'wall-polygon' | 'wall-brush' | null;

export const WALL_PRESET_COLORS = [
  { label: 'Orange (default)', value: '#f97316' },
  { label: 'White', value: '#ffffff' },
  { label: 'Yellow', value: '#facc15' },
  { label: 'Cyan', value: '#22d3ee' },
  { label: 'Red', value: '#ef4444' },
  { label: 'Green', value: '#4ade80' },
];

export interface GmWallControlsProps {
  wallMode: WallToolMode;
  onWallModeChange: (mode: WallToolMode) => void;
  onCollapse?: () => void;
  wallType: WallType;
  onWallTypeChange: (type: WallType) => void;
  /** The map has a grid to snap to; where it has none, Snap to grid is not offered. */
  canSnapToGrid: boolean;
  snapToGrid: boolean;
  onSnapToGridChange: (snap: boolean) => void;
  snapToEndpoint: boolean;
  onSnapToEndpointChange: (snap: boolean) => void;
  wallCount: number;
  onClearAll: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
  wallColor: string;
  onWallColorChange: (color: string) => void;
  selectedSegmentType?: WallType | null;
  onSelectedTypeChange?: (type: WallType) => void;
  /** How many walls the Select tool holds, of whatever types. */
  selectedCount?: number;
  onDeleteSelected?: () => void;
  /** A click or a box adds to the selection, as Shift does. */
  addToSelection?: boolean;
  onAddToSelectionChange?: (on: boolean) => void;
  /** A line is being drawn: Done ends it, as a double-click or Esc does. */
  lineInProgress?: boolean;
  onFinishLine?: () => void;
  /** Corners placed of a polygon not yet closed. */
  polygonCorners?: number;
  /** Close the polygon, as a double-click does; Cancel drops it, as Esc does. */
  onClosePolygon?: () => void;
  onDropPolygon?: () => void;
  selectedEndpoint?: { x: number; y: number } | null;
  onMergeEndpoint?: () => void;
  brushSize?: number;
  onBrushSizeChange?: (v: number) => void;
}

const WALL_TYPE_COLORS: Record<WallType, string> = {
  'wall':        'bg-orange-500/20 text-orange-300 border-orange-400/80 inset-ring inset-ring-orange-400/80',
  'door-closed': 'bg-violet-500/20 text-violet-300 border-violet-400 inset-ring inset-ring-violet-400',
  'door-open':   'bg-green-500/20 text-green-400 border-green-400/80 inset-ring inset-ring-green-400/80',
  'door-locked': 'bg-red-500/20 text-red-300 border-red-400 inset-ring inset-ring-red-400',
  'window':      'bg-blue-400/20 text-blue-300 border-blue-400 inset-ring inset-ring-blue-400',
};

const WALL_TYPE_LABELS: Record<WallType, string> = {
  'wall':        'Wall',
  'door-closed': 'Door',
  'door-open':   'Open Door',
  'door-locked': 'Locked',
  'window':      'Window',
};

const ALL_WALL_TYPES: WallType[] = ['wall', 'door-closed', 'door-open', 'door-locked', 'window'];

/** Done, which ends a line or closes a polygon. */
const FINISH_BUTTON = 'touch-target px-2 py-1.5 rounded text-xs font-medium transition-colors border bg-emerald-600/30 text-emerald-300 border-emerald-400/80 hover:bg-emerald-600/40 disabled:opacity-40 disabled:cursor-not-allowed';

// Not kept here: it sets how the next thing is drawn, or changes the one selected at once.
export default function GmWallControls({
  wallMode,
  onWallModeChange,
  wallType,
  onWallTypeChange,
  canSnapToGrid,
  snapToGrid,
  onSnapToGridChange,
  snapToEndpoint,
  onSnapToEndpointChange,
  wallCount,
  onClearAll,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
  wallColor,
  onWallColorChange,
  selectedSegmentType,
  onSelectedTypeChange,
  selectedCount = 0,
  onDeleteSelected,
  addToSelection = false,
  onAddToSelectionChange,
  lineInProgress = false,
  onFinishLine,
  polygonCorners = 0,
  onClosePolygon,
  onDropPolygon,
  selectedEndpoint,
  onMergeEndpoint,
  brushSize = 20,
  onBrushSizeChange,
  onCollapse,
}: GmWallControlsProps) {
  const [confirmClear, setConfirmClear] = useState(false);
  // Done, and Cancel for a polygon, come in under the mode buttons as the
  // first point is placed. The stack is capped and scrolls on a short
  // screen, which left them out of sight; each time they appear they are
  // brought into view, and left alone while they stay.
  const finishing = (wallMode === 'wall-draw' && lineInProgress && !!onFinishLine) || (wallMode === 'wall-polygon' && polygonCorners > 0);
  const finishRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (finishing) finishRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [finishing]);
  // Folded away to begin with, like the other map tools: a GM arriving at the
  // table wants to see the map, not three open panels over it.
  const [collapsed, setCollapsed] = useState(true);
  const bodyId = useId();

  const handleClearAll = () => {
    if (!confirmClear) { setConfirmClear(true); return; }
    setConfirmClear(false);
    onClearAll();
  };

  const toggleMode = (mode: WallToolMode) => {
    onWallModeChange(wallMode === mode ? null : mode);
  };

  return (
    <div className="focus-on-dark flex flex-col gap-0 text-stone-300 bg-stone-800/90 rounded-lg border border-warm-amber/20 min-w-[200px] overflow-hidden">
      {/* Header with collapse toggle */}
      <button
        type="button"
        aria-expanded={!collapsed}
        aria-controls={bodyId}
        className="focus-inside w-full flex items-center justify-between px-2 py-1.5 cursor-pointer hover:bg-stone-700/50 select-none"
        onClick={() => {
          const next = !collapsed;
          setCollapsed(next);
          if (next) onCollapse?.();
        }}
      >
        <span className="text-xs text-amber-300 font-medium uppercase tracking-wide">
          Walls
          {wallCount > 0 && (
            <>{' '}<span className="text-stone-300 normal-case">({wallCount})</span></>
          )}
        </span>
        <span className="text-stone-300 text-xs" aria-hidden="true">{collapsed ? '▶' : '▼'}</span>
      </button>

      {!collapsed && (
        <div id={bodyId} className="flex flex-col gap-2 p-2 pt-1">
          {/* Mode buttons: Draw / Select / Split / Erase */}
          <div className="grid grid-cols-2 gap-1">
            <button
              aria-pressed={wallMode === 'wall-draw'}
              onClick={() => toggleMode('wall-draw')}
              className={`px-2 py-1.5 rounded text-xs font-medium transition-colors border ${
                wallMode === 'wall-draw'
                  ? 'bg-orange-600/30 text-orange-300 border-orange-400/80 inset-ring inset-ring-orange-400/80'
                  : 'bg-stone-700/50 text-stone-300 border-stone-400/75 hover:bg-stone-700'
              }`}
              title="Draw walls - click to place points, double-click to finish"
              aria-label="Wall draw mode"
            >
              ✏️ Draw
            </button>
            <button
              aria-pressed={wallMode === 'wall-select'}
              onClick={() => toggleMode('wall-select')}
              className={`px-2 py-1.5 rounded text-xs font-medium transition-colors border ${
                wallMode === 'wall-select'
                  ? 'bg-sky-600/30 text-sky-300 border-sky-400/80 inset-ring inset-ring-sky-400/80'
                  : 'bg-stone-700/50 text-stone-300 border-stone-400/75 hover:bg-stone-700'
              }`}
              title="Select a wall segment to change its type or delete it"
              aria-label="Wall select mode"
            >
              ↗ Select
            </button>
            <button
              aria-pressed={wallMode === 'wall-split'}
              onClick={() => toggleMode('wall-split')}
              className={`px-2 py-1.5 rounded text-xs font-medium transition-colors border ${
                wallMode === 'wall-split'
                  ? 'bg-yellow-600/30 text-yellow-400 border-yellow-400/80 inset-ring inset-ring-yellow-400/80'
                  : 'bg-stone-700/50 text-stone-300 border-stone-400/75 hover:bg-stone-700'
              }`}
              title="Split a wall segment - hover over a wall to preview the split point, click to split"
              aria-label="Wall split mode"
            >
              ✂ Split
            </button>
            <button
              aria-pressed={wallMode === 'wall-erase'}
              onClick={() => toggleMode('wall-erase')}
              className={`px-2 py-1.5 rounded text-xs font-medium transition-colors border ${
                wallMode === 'wall-erase'
                  ? 'bg-red-600/30 text-red-300 border-red-400 inset-ring inset-ring-red-400'
                  : 'bg-stone-700/50 text-stone-300 border-stone-400/75 hover:bg-stone-700'
              }`}
              title="Erase walls - drag to brush-erase multiple segments"
              aria-label="Wall erase mode"
            >
              🗑 Erase
            </button>
          </div>
          {/* Polygon + Brush mode */}
          <div className="grid grid-cols-2 gap-1">
            <button
              aria-pressed={wallMode === 'wall-polygon'}
              onClick={() => toggleMode('wall-polygon')}
              className={`px-2 py-1.5 rounded text-xs font-medium transition-colors border ${
                wallMode === 'wall-polygon'
                  ? 'bg-emerald-600/30 text-emerald-300 border-emerald-400/80 inset-ring inset-ring-emerald-400/80'
                  : 'bg-stone-700/50 text-stone-300 border-stone-400/75 hover:bg-stone-700'
              }`}
              title="Polygon mode - click corners to draw a closed room perimeter"
              aria-label="Polygon wall mode"
            >
              ⬡ Polygon
            </button>
            <button
              aria-pressed={wallMode === 'wall-brush'}
              onClick={() => toggleMode('wall-brush')}
              className={`px-2 py-1.5 rounded text-xs font-medium transition-colors border ${
                wallMode === 'wall-brush'
                  ? 'bg-teal-600/30 text-teal-300 border-teal-400/80 inset-ring inset-ring-teal-400/80'
                  : 'bg-stone-700/50 text-stone-300 border-stone-400/75 hover:bg-stone-700'
              }`}
              title={`Brush mode - paint over walls to trace them.${canSnapToGrid ? ' Use snap-to-grid for straight walls.' : ''}`}
              aria-label="Brush wall mode"
            >
              🖌 Brush
            </button>
          </div>

          {/* What a double-click or Esc ends, as buttons: a finger or a pen
              has no Esc, and a double tap is easy to miss. A line's walls
              are sent click by click, so only a polygon has anything to
              cancel. These and the controls below are named by what they
              show, so a voice command finds them; the longer wording is
              the tooltip. */}
          {wallMode === 'wall-draw' && lineInProgress && onFinishLine && (
            <div ref={finishRef}>
              <button
                type="button"
                onClick={onFinishLine}
                className={`w-full ${FINISH_BUTTON}`}
                title="Finish the line, as a double-click or Esc does"
              >
                Done
              </button>
            </div>
          )}
          {wallMode === 'wall-polygon' && polygonCorners > 0 && (
            <div ref={finishRef} className="grid grid-cols-2 gap-1">
              <button
                type="button"
                onClick={onClosePolygon}
                disabled={polygonCorners < 3}
                className={FINISH_BUTTON}
                title={polygonCorners < 3 ? 'Place at least three corners first' : 'Close the shape, as a double-click does'}
              >
                Done
              </button>
              <button
                type="button"
                onClick={onDropPolygon}
                className="touch-target px-2 py-1.5 rounded text-xs font-medium transition-colors border bg-stone-700/50 text-stone-300 border-stone-400/75 hover:bg-stone-700"
                title="Drop the corners, as Esc does"
              >
                Cancel
              </button>
            </div>
          )}

          {/* Brush size slider (brush mode) */}
          {wallMode === 'wall-brush' && onBrushSizeChange && (
            <div className="flex flex-col gap-0.5">
              <div className="flex justify-between text-xs text-stone-300 px-1">
                <span>Brush size</span>
                <span>{brushSize}px</span>
              </div>
              <input
                type="range"
                min={8}
                max={60}
                step={2}
                value={brushSize}
                onChange={(e) => onBrushSizeChange(Number(e.target.value))}
                className="w-full accent-teal-500"
                aria-label="Brush size for wall painting"
              />
            </div>
          )}

          {/* The selection: its type, when it is all one, and Delete, for
              any selection, as the Delete key. */}
          {wallMode === 'wall-select' && selectedCount > 0 && (
            <div className="flex flex-col gap-1 pt-1 border-t border-sky-500/30">
              {selectedSegmentType != null && (
                <>
                  <span className="text-xs text-sky-300 px-1">Change type</span>
                  <div className="grid grid-cols-2 gap-1">
                    {ALL_WALL_TYPES.map((t) => (
                      <button
                        key={t}
                        aria-pressed={selectedSegmentType === t}
                        onClick={() => onSelectedTypeChange?.(t)}
                        className={`px-2 py-1 rounded text-xs font-medium transition-colors border ${
                          selectedSegmentType === t
                            ? WALL_TYPE_COLORS[t]
                            : 'bg-stone-700/50 text-stone-300 border-stone-400/75 hover:bg-stone-700'
                        }`}
                        aria-label={`Set type: ${WALL_TYPE_LABELS[t]}`}
                      >
                        {WALL_TYPE_LABELS[t]}
                      </button>
                    ))}
                  </div>
                </>
              )}
              <button
                onClick={onDeleteSelected}
                className="w-full touch-target px-2 py-1 mt-0.5 rounded-sm text-xs font-medium bg-red-700/30 text-red-300 border border-red-400 hover:bg-red-700/50 transition-colors"
                title={selectedCount === 1 ? 'Delete the selected wall segment' : `Delete the ${selectedCount} selected wall segments`}
              >
                {selectedCount === 1 ? 'Delete segment' : `Delete ${selectedCount} segments`}
              </button>
            </div>
          )}

          {/* Shift's adding to the selection, for a finger or a pen. */}
          {wallMode === 'wall-select' && onAddToSelectionChange && (
            <label className="flex items-center gap-2 px-1 cursor-pointer touch-target" title="Add to the selection, as Shift does">
              <input
                type="checkbox"
                checked={addToSelection}
                onChange={(e) => onAddToSelectionChange(e.target.checked)}
                className="accent-sky-500"
              />
              <span className="text-xs text-stone-300">Add to selection</span>
            </label>
          )}

          {/* Selected endpoint — merge option (wall-select mode, endpoint clicked) */}
          {wallMode === 'wall-select' && selectedEndpoint != null && selectedSegmentType == null && (
            <div className="flex flex-col gap-1 pt-1 border-t border-sky-500/30">
              <span className="text-xs text-sky-300 px-1">Selected point</span>
              <button
                onClick={onMergeEndpoint}
                className="w-full px-2 py-1 rounded-sm text-xs font-medium bg-sky-700/30 text-sky-300 border border-sky-400/80 hover:bg-sky-700/50 transition-colors"
                aria-label="Merge wall segments at this point"
              >
                Merge point
              </button>
              <span className="text-[10px] text-stone-300 px-1">Remove this point and join the two segments into one straight wall</span>
            </div>
          )}

          {/* Wall type selector (draw, polygon, brush modes) */}
          {(wallMode === 'wall-draw' || wallMode === 'wall-polygon' || wallMode === 'wall-brush') && (
            <div className="flex flex-col gap-1">
              <span className="text-xs text-stone-300 px-1">Draw type</span>
              <div className="grid grid-cols-2 gap-1">
                {ALL_WALL_TYPES.map((t) => (
                  <button
                    key={t}
                    aria-pressed={wallType === t}
                    onClick={() => onWallTypeChange(t)}
                    className={`px-2 py-1 rounded text-xs font-medium transition-colors border ${
                      wallType === t
                        ? WALL_TYPE_COLORS[t]
                        : 'bg-stone-700/50 text-stone-300 border-stone-400/75 hover:bg-stone-700'
                    }`}
                    aria-label={`Wall type: ${WALL_TYPE_LABELS[t]}`}
                  >
                    {WALL_TYPE_LABELS[t]}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Undo / Redo buttons */}
          {(onUndo || onRedo) && (
            <div className="flex gap-1">
              <button
                onClick={onUndo}
                disabled={!canUndo}
                className="flex-1 px-2 py-1 rounded-sm text-xs font-medium bg-stone-700/50 text-stone-300 border border-stone-400/75 hover:bg-stone-700 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                title="Undo the last corner, the line being drawn or the last wall change (Ctrl+Z)"
                aria-label="Undo wall edit"
              >
                ↩ Undo
              </button>
              <button
                onClick={onRedo}
                disabled={!canRedo}
                className="flex-1 px-2 py-1 rounded-sm text-xs font-medium bg-stone-700/50 text-stone-300 border border-stone-400/75 hover:bg-stone-700 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                title="Redo wall change (Ctrl+Y)"
                aria-label="Redo wall edit"
              >
                ↪ Redo
              </button>
            </div>
          )}

          {/* Wall color picker */}
          <div className="flex flex-col gap-1">
            <span className="text-xs text-stone-300 px-1">Wall color</span>
            <div className="flex gap-1 flex-wrap px-1">
              {WALL_PRESET_COLORS.map((c) => (
                <button
                  key={c.value}
                  aria-pressed={wallColor === c.value}
                  onClick={() => onWallColorChange(c.value)}
                  title={c.label}
                  className={`w-5 h-5 rounded-full border-2 transition-transform hover:scale-110 ${wallColor === c.value ? 'border-white' : 'border-stone-400'}`}
                  style={{ backgroundColor: c.value }}
                  aria-label={`Wall color: ${c.label}`}
                />
              ))}
              <input
                type="color"
                value={wallColor}
                onChange={(e) => onWallColorChange(e.target.value)}
                className="w-5 h-5 rounded-sm cursor-pointer border border-stone-400 bg-transparent p-0"
                title="Custom wall color"
                aria-label="Custom wall color picker"
              />
            </div>
          </div>

          {/* Snap to grid, on a map that has one */}
          {canSnapToGrid && (
            <label className="flex items-center gap-2 px-1 cursor-pointer">
              <input
                type="checkbox"
                checked={snapToGrid}
                onChange={(e) => {
                  onSnapToGridChange(e.target.checked);
                  if (e.target.checked) onSnapToEndpointChange(false);
                }}
                className="accent-amber-400"
                aria-label="Snap wall points to grid"
              />
              <span className="text-xs text-stone-300">Snap to grid</span>
            </label>
          )}

          {/* Snap to nearest endpoint — only available when grid snap is off */}
          <label className={`flex items-center gap-2 px-1 ${snapToGrid ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'}`}>
            <input
              type="checkbox"
              checked={snapToEndpoint}
              disabled={snapToGrid}
              onChange={(e) => onSnapToEndpointChange(e.target.checked)}
              className="accent-amber-400"
              aria-label="Snap wall points to nearest existing endpoint"
            />
            <span className="text-xs text-stone-300">Snap to endpoint</span>
          </label>

          {/* Clear all */}
          {wallCount > 0 && (
            <div className="pt-1 border-t border-stone-700/50">
              <button
                onClick={handleClearAll}
                className={`relative w-full px-2 py-1 rounded text-xs font-medium transition-colors ${
                  confirmClear
                    ? 'bg-red-600 text-white'
                    : 'bg-stone-700/50 text-stone-300 border border-stone-400/75 hover:bg-red-700/30 hover:text-red-300'
                }`}
                title={confirmClear ? 'Click again to confirm: delete all walls' : 'Delete all wall segments'}
                aria-label="Clear all wall segments"
                onBlur={() => setConfirmClear(false)}
              >
                {confirmClear && <ConfirmPulse ring="ring-red-300" />}
                {confirmClear ? 'Confirm clear all?' : `Clear all (${wallCount})`}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
