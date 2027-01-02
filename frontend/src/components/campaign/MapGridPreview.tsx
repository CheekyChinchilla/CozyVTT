// ============================================
// MapGridPreview
// Renders the selected map image with a grid overlay so the GM
// can verify their Width/Height settings line up with
// any existing grid baked into the image. A map with no grid shows
// its picture alone. Create Map and Edit Map both draw it, in
// MapPreviewPanel.
//
// The picture lies on the map where the map's own canvas draws it
// (map/picturePlacement.ts), and is cut at the map's edge the same.
//
// It draws in a 280 by 280 space of CSS pixels, held at the ratio
// the map's own canvases use (effectiveDpr), so the picture and the
// lines are sharp on a phone or a high-density screen.
// ============================================

import { useEffect, useRef } from 'react';
import { MAP_LIMITS } from '@/constants/mapLimits';
import type { GridType } from '@/utils/rules/mapGrid';
import { hasGridLines, isHex } from './map/coords';
import { effectiveDpr } from './map/layerCanvas';
import { drawHexGrid, HEX_GRID_LIMITS } from './map/layers/drawHexGrid';
import { drawPictureOver, pictureArea, type PicturePlacement } from './map/picturePlacement';
import type { MapPicture } from './useMapPicture';

const PREVIEW_PX = 280;

/** Which part of a map larger than the preview is shown: its middle, or the corner at that side. */
export interface PreviewPart { x: 'left' | 'middle' | 'right'; y: 'top' | 'middle' | 'bottom' }

export const PREVIEW_MIDDLE: PreviewPart = { x: 'middle', y: 'middle' };

/** A map's side as it is previewed: a size on its way to being typed may make thousands of squares. */
const previewed = (side: number): number => Math.min(side, MAP_LIMITS.maxSide);

/** The zoom from which the lines are drawn: closer than on the map itself (HEX_GRID_LIMITS) they are left out here too. */
export const zoomWithLines = (width: number, height: number): number =>
  (HEX_GRID_LIMITS.leastAcrossPx * Math.max(previewed(width), previewed(height))) / PREVIEW_PX;

/** Where the map starts in the preview, along one side. A map that fits is centred, whichever part is asked for. */
function startOf(drawn: number, side: PreviewPart['x'] | PreviewPart['y']): number {
  if (drawn <= PREVIEW_PX || side === 'middle') return (PREVIEW_PX - drawn) / 2;
  return side === 'left' || side === 'top' ? 0 : PREVIEW_PX - drawn;
}

/** How much of the map the preview shows along one side: from where, and how far. All of one that fits it, but for the last digits of the sum. */
function shownOf(start: number, drawn: number): [from: number, length: number] {
  if (drawn <= PREVIEW_PX + 0.001) return [start, drawn];
  const from = Math.max(0, start);
  return [from, Math.min(PREVIEW_PX, start + drawn) - from];
}

export default function MapGridPreview({
  picture,
  width,
  height,
  gridType,
  placement,
  zoom,
  part = PREVIEW_MIDDLE,
}: {
  picture: MapPicture;
  width: number;
  height: number;
  gridType: GridType;
  placement: PicturePlacement;
  zoom: number;
  part?: PreviewPart;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { x, y } = part;
  const dpr = effectiveDpr(window.devicePixelRatio, PREVIEW_PX, PREVIEW_PX);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Clear with parchment background
    ctx.clearRect(0, 0, PREVIEW_PX, PREVIEW_PX);
    ctx.fillStyle = '#E8E0D0';
    ctx.fillRect(0, 0, PREVIEW_PX, PREVIEW_PX);

    if (picture.state === 'none') {
      ctx.fillStyle = '#9C8E7A';
      ctx.font = '13px Georgia, serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const lines = hasGridLines(gridType) ? ['Select a map image', 'to preview the grid'] : ['Select a map image'];
      lines.forEach((line, i) => ctx.fillText(line, PREVIEW_PX / 2, PREVIEW_PX / 2 + 20 * i - 10 * (lines.length - 1)));
      return;
    }
    if (picture.state !== 'ready') return;

    const columns = previewed(width);
    const rows = previewed(height);

    // Scale the entire map to fit inside PREVIEW_PX, then apply zoom on top.
    // How large a square is drawn on the map itself makes no difference here.
    const cellSize = Math.min(PREVIEW_PX / columns, PREVIEW_PX / rows) * zoom;
    const drawW = columns * cellSize;
    const drawH = rows * cellSize;
    const offsetX = startOf(drawW, x);
    const offsetY = startOf(drawH, y);

    // The picture, drawn as far as the map and the preview both go
    const area = pictureArea({ width: columns, height: rows, gridType, gridSize: cellSize }, placement, picture);
    const [left, across] = shownOf(offsetX, drawW);
    const [top, down] = shownOf(offsetY, drawH);
    drawPictureOver(ctx, picture.image, { ...area, x: offsetX + area.x, y: offsetY + area.y }, { x: left, y: top, w: across, h: down });

    if (!hasGridLines(gridType)) return;

    ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.lineWidth = 1;

    if (isHex(gridType)) {
      ctx.save();
      ctx.translate(offsetX, offsetY);
      drawHexGrid(ctx, { type: gridType, cols: columns, rows, cellPx: cellSize }, { x: -offsetX, y: -offsetY, w: PREVIEW_PX, h: PREVIEW_PX }, 1);
      ctx.restore();
      return;
    }

    if (zoom < zoomWithLines(columns, rows)) return;

    // Grid overlay, clipped to the map bounds so lines don't bleed outside
    ctx.save();
    ctx.beginPath();
    ctx.rect(offsetX, offsetY, drawW, drawH);
    ctx.clip();

    for (let column = 0; column <= columns; column++) {
      ctx.beginPath();
      ctx.moveTo(offsetX + column * cellSize, offsetY);
      ctx.lineTo(offsetX + column * cellSize, offsetY + drawH);
      ctx.stroke();
    }
    for (let row = 0; row <= rows; row++) {
      ctx.beginPath();
      ctx.moveTo(offsetX, offsetY + row * cellSize);
      ctx.lineTo(offsetX + drawW, offsetY + row * cellSize);
      ctx.stroke();
    }

    ctx.restore();
  }, [picture, width, height, gridType, placement, zoom, x, y, dpr]);

  return (
    <canvas
      ref={canvasRef}
      width={Math.floor(PREVIEW_PX * dpr)}
      height={Math.floor(PREVIEW_PX * dpr)}
      className="w-full rounded-sm border border-moss-green/30 bg-parchment/50"
      style={{ aspectRatio: '1 / 1' }}
      aria-label={hasGridLines(gridType) ? 'Grid alignment preview' : 'Map preview'}
    />
  );
}
