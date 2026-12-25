// ============================================
// MapGridPreview
// Renders the selected map image with a grid overlay so the GM
// can verify their Width/Height/GridSize settings line up with
// any existing grid baked into the image. A map with no grid shows
// its picture alone. Create Map and Edit Map both draw it.
//
// It draws in a 280 by 280 space of CSS pixels, held at the ratio
// the map's own canvases use (effectiveDpr), so the picture and the
// lines are sharp on a phone or a high-density screen.
// ============================================

import { useEffect, useRef } from 'react';
import type { GridType } from '@/utils/rules/mapGrid';
import { hasGridLines } from './map/coords';
import { effectiveDpr } from './map/layerCanvas';
import type { MapPicture } from './useMapPicture';

const PREVIEW_PX = 280;

export default function MapGridPreview({
  picture,
  width,
  height,
  gridSize,
  gridType,
  zoom,
}: {
  picture: MapPicture;
  width: number;
  height: number;
  gridSize: number;
  gridType: GridType;
  zoom: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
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

    const mapPixelW = width * gridSize;
    const mapPixelH = height * gridSize;

    // Scale the entire map to fit inside PREVIEW_PX, then apply zoom on top
    const baseScale = Math.min(PREVIEW_PX / mapPixelW, PREVIEW_PX / mapPixelH);
    const scale = baseScale * zoom;

    const drawW = mapPixelW * scale;
    const drawH = mapPixelH * scale;
    // Center the scaled map in the preview canvas
    const offsetX = (PREVIEW_PX - drawW) / 2;
    const offsetY = (PREVIEW_PX - drawH) / 2;

    ctx.drawImage(picture.image, offsetX, offsetY, drawW, drawH);

    if (!hasGridLines(gridType)) return;

    // Grid overlay, clipped to the map bounds so lines don't bleed outside
    const cellSize = gridSize * scale;
    ctx.save();
    ctx.beginPath();
    ctx.rect(offsetX, offsetY, drawW, drawH);
    ctx.clip();

    ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.lineWidth = 1;

    for (let x = 0; x <= width; x++) {
      ctx.beginPath();
      ctx.moveTo(offsetX + x * cellSize, offsetY);
      ctx.lineTo(offsetX + x * cellSize, offsetY + drawH);
      ctx.stroke();
    }
    for (let y = 0; y <= height; y++) {
      ctx.beginPath();
      ctx.moveTo(offsetX, offsetY + y * cellSize);
      ctx.lineTo(offsetX + drawW, offsetY + y * cellSize);
      ctx.stroke();
    }

    ctx.restore();
  }, [picture, width, height, gridSize, gridType, zoom, dpr]);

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
