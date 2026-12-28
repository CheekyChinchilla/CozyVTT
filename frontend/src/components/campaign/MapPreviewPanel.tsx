// ============================================
// MapPreviewPanel
// The preview beside the settings of Create Map and Edit Map: the picture
// under the grid, how close it is looked at, and the grid found in it. With
// the grid lined up it goes to a corner and closer still, where a size that
// is a little out shows. Its owner gives it a key for each picture, so each
// starts whole.
// ============================================

import { useState } from 'react';
import { Loader2, Sparkles, ZoomIn, ZoomOut } from 'lucide-react';
import type { GridDetectionResult } from '@/utils/detectMapGrid';
import { squaresAlong } from '@/utils/mapSize';
import type { GridType } from '@/utils/rules/mapGrid';
import BoldNames from './BoldNames';
import MapGridPreview, { PREVIEW_MIDDLE, zoomWithLines, type PreviewPart } from './MapGridPreview';
import { hasGridLines, isHex } from './map/coords';
import type { PicturePlacement } from './map/picturePlacement';
import type { GridDetection } from './useGridDetection';
import type { MapPicture } from './useMapPicture';

const PARTS: readonly { name: string; part: PreviewPart }[] = [
  { name: 'Middle', part: PREVIEW_MIDDLE },
  { name: 'Top left', part: { x: 'left', y: 'top' } },
  { name: 'Top right', part: { x: 'right', y: 'top' } },
  { name: 'Bottom left', part: { x: 'left', y: 'bottom' } },
  { name: 'Bottom right', part: { x: 'right', y: 'bottom' } },
];

// The slider moves by doublings, so that a step looks the same at 1× and at 40×.
const LEAST_ZOOM = -3.3;
const USUAL_ZOOM = 4;
const doublings = (zoom: number) => Math.ceil(Math.log2(zoom) * 10) / 10;

const hint = 'text-xs text-stone-gray text-center leading-relaxed';

export default function MapPreviewPanel({ title, picture, width, height, gridType, placement, liningUp, detection, onApply }: {
  title: string;
  picture: MapPicture;
  width: number;
  height: number;
  gridType: GridType;
  placement: PicturePlacement;
  /** The form's Line the grid up is ticked. */
  liningUp: boolean;
  detection: GridDetection;
  /** Line the grid up with the one found. */
  onApply: (found: GridDetectionResult) => void;
}) {
  const [zoom, setZoom] = useState(1);
  const [part, setPart] = useState(PARTS[0]);
  const lines = hasGridLines(gridType);
  // Squares alone are looked for in a picture: hexes are measured.
  const isSquares = gridType === 'square';
  const measured = isHex(gridType) && detection.state !== 'off';
  const close = liningUp && lines;

  // Lined up, until two squares fill the preview; else far enough that a very large map's lines are well apart.
  const withLines = lines ? zoomWithLines(width, height) : 0;
  const mostZoom = Math.max(USUAL_ZOOM, close ? Math.max(width, height) / 2 : 2 * withLines);
  const shown = Math.min(zoom, mostZoom);
  // The two hints on zooming in are about lines that are drawn, so neither shows with this one.
  const tooClose = picture.state === 'ready' && shown < withLines;
  const suggested = isSquares && picture.state === 'ready' && !detection.settled ? detection.grid : null;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <span className="block text-sm font-medium text-stone-gray">{title}</span>
        <div className="flex items-center gap-2">
          {detection.state === 'looking' && !measured && (
            <span className="flex items-center gap-1 text-xs text-stone-gray">
              <Loader2 className="w-3 h-3 animate-spin" />
              Analysing…
            </span>
          )}
          <span className="text-xs text-stone-gray tabular-nums">{shown.toFixed(2)}×</span>
        </div>
      </div>

      {close && (
        <div role="group" aria-label="Part of the picture shown" className="flex flex-wrap gap-1.5">
          {PARTS.map((choice) => (
            <button
              key={choice.name}
              type="button"
              aria-pressed={part === choice}
              onClick={() => setPart(choice)}
              className={`touch-target px-2 py-1 rounded-lg text-xs transition-colors border ${
                part === choice
                  ? 'bg-moss-green text-brand-text border-moss-green'
                  : 'bg-paper-white text-stone-gray border-moss-green/30 hover:border-moss-green/60'
              }`}
            >
              {choice.name}
            </button>
          ))}
        </div>
      )}

      <MapGridPreview
        picture={picture}
        width={width}
        height={height}
        gridType={gridType}
        placement={placement}
        zoom={shown}
        part={close ? part.part : PREVIEW_MIDDLE}
      />

      {/* Zoom control */}
      <div>
        <div className="flex items-center gap-2">
          <ZoomOut className="w-4 h-4 text-stone-gray shrink-0" />
          <input
            type="range"
            min={LEAST_ZOOM}
            max={doublings(mostZoom)}
            step="0.1"
            value={Math.log2(shown)}
            onChange={(e) => setZoom(2 ** parseFloat(e.target.value))}
            className="flex-1 min-w-0 accent-moss-green cursor-pointer"
            aria-label="Preview zoom level"
            aria-valuetext={`${shown.toFixed(2)}×`}
          />
          <ZoomIn className="w-4 h-4 text-stone-gray shrink-0" />
        </div>
        {/* It stays in the page, so that a screen reader reads each change of it. */}
        <p role="status" className={tooClose ? `${hint} mt-3` : ''}>
          {tooClose ? 'The grid\'s lines are too close together to draw here. Zoom in to see them.' : ''}
        </p>
      </div>

      {/* A grid found in the picture is offered for a map of squares alone, and kept for when Square is chosen again. */}
      {suggested && picture.state === 'ready' && (
        <div className="flex items-start gap-2 p-2.5 bg-warning/10 border border-warning/30 rounded-lg">
          <Sparkles className="w-4 h-4 text-warning-ink shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <p className="text-xs font-medium text-warning-ink">Grid detected</p>
            <p className="text-xs text-warning-ink mt-0.5">
              Squares of {suggested.cellSize} px in the picture, about {squaresAlong(picture.width, suggested.cellSize)} across
              and {squaresAlong(picture.height, suggested.cellSize)} down ({Math.round(suggested.confidence * 100)}% confidence in the size).{' '}
              {suggested.firstLine
                ? <>The first whole one seems to start {suggested.firstLine.x} px from the left and {suggested.firstLine.y} px from the top. <BoldNames text="**Apply** fills in the size and both offsets." /></>
                : <BoldNames text="**Apply** fills in the size alone, so set the offsets by hand." />}
            </p>
          </div>
          <div className="flex gap-1 shrink-0">
            <button
              type="button"
              onClick={() => onApply(suggested)}
              className="touch-target text-xs px-2 py-1 bg-warning/15 border border-warning/30 text-warning-ink rounded-sm hover:bg-warning/20 transition-colors"
            >
              Apply
            </button>
            <button
              type="button"
              onClick={detection.dismiss}
              className="touch-target text-xs px-2 py-1 text-warning-ink hover:text-warning-ink transition-colors"
              aria-label="Dismiss suggestion"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {isSquares && detection.state === 'none' && (
        <p className={hint}>
          {liningUp
            ? 'No grid found in this picture. Enter the size of its squares, and check it here.'
            : <>No grid detected automatically. <BoldNames text="Tick **Line the grid up** to set it by hand." /></>}
        </p>
      )}
      {measured && (
        <p className={hint}>
          {liningUp
            ? 'CozyVTT does not look for printed hexes. Enter their size, and check it here.'
            : <BoldNames text="CozyVTT does not look for printed hexes. Tick **Line the grid up** and measure them." />}
        </p>
      )}
      {close && !tooClose && <p className={hint}>Zoom in and look at each corner. The grid&apos;s lines should sit on your picture&apos;s own in all four.</p>}
      {lines && !liningUp && !measured && !tooClose && detection.state !== 'none' && (
        <p className={hint}>Zoom in to verify the grid aligns with the lines on your map image.</p>
      )}
    </div>
  );
}
