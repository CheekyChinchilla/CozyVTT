// ============================================
// useGridDetection
// The search for a grid printed on the picture chosen in Create Map or Edit
// Map (utils/detectMapGrid.ts), run once for each picture and kept while the
// form changes: a map set to None and back is offered the same one. Once the
// picture has been lined up with it, by whichever way, it is not offered again.
// ============================================

import { useEffect, useState } from 'react';
import { detectMapGrid, type GridDetectionResult } from '@/utils/detectMapGrid';
import type { PicturePlacement } from './map/picturePlacement';
import type { MapPicture } from './useMapPicture';

export interface GridDetection {
  /** `off` before it is asked for or while the picture loads; a failed search is `none`. */
  state: 'off' | 'looking' | 'found' | 'none';
  /** The grid found. */
  grid: GridDetectionResult | null;
  /** The picture was lined up with the grid found, or that was waved away, and it is not suggested again for this picture. */
  settled: boolean;
  settle: () => void;
}

/** How far apart two offsets put the lines, in pixels: one just short of a square is next to 0. */
function linesApart(offset: number, other: number, cellSize: number): number {
  const apart = Math.abs(offset - other) % cellSize;
  return Math.min(apart, cellSize - apart);
}

/** Whether the picture lies as the grid found would lay it, each offset to a pixel. */
function isLaidBy({ cellSize, firstLine }: GridDetectionResult, placement: PicturePlacement): boolean {
  if (placement?.cellSize !== cellSize) return false;
  return firstLine === null
    || (linesApart(placement.offsetX, firstLine.x, cellSize) < 1 && linesApart(placement.offsetY, firstLine.y, cellSize) < 1);
}

/** @param linedUp How the picture is lined up with a map's squares; null where it is not, or the map has none. */
export function useGridDetection(picture: MapPicture, wanted: boolean, linedUp: PicturePlacement): GridDetection {
  const [answer, setAnswer] = useState<{ image: HTMLImageElement; grid: GridDetectionResult | null } | null>(null);
  const [settledFor, setSettledFor] = useState<HTMLImageElement | null>(null);
  const image = wanted && picture.state === 'ready' ? picture.image : null;

  useEffect(() => {
    if (!image) return;
    let current = true;
    void detectMapGrid(image).catch(() => null).then((grid) => { if (current) setAnswer({ image, grid }); });
    return () => { current = false; };
  }, [image]);

  const known = image !== null && answer?.image === image ? answer : null;
  if (known?.grid && settledFor !== image && isLaidBy(known.grid, linedUp)) setSettledFor(image);
  return {
    state: !image ? 'off' : !known ? 'looking' : known.grid ? 'found' : 'none',
    grid: known?.grid ?? null,
    settled: image !== null && settledFor === image,
    settle: () => setSettledFor(image),
  };
}
