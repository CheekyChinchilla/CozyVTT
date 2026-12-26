// ============================================
// useGridDetection
// The search for a grid printed on the picture chosen in Create Map or Edit
// Map (utils/detectMapGrid.ts), run once for each picture and kept while the
// form changes: a map set to None and back is offered the same one. Once it
// was waved away, or the picture was lined up with it by whichever way, it is
// not offered again, also where another picture was picked in between. That is
// remembered by the picture's address: each time one is picked it is loaded
// into an element of its own. One lined up is offered again where its lines
// have gone to another picture, since nothing lines it up then.
// ============================================

import { useCallback, useEffect, useState } from 'react';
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
  /** The picture is lined up with the grid found. */
  settle: () => void;
  /** The grid found is waved away. */
  dismiss: () => void;
  /** Every picture is offered its grid again, in a form that starts again. */
  reset: () => void;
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

/**
 * @param linedUp How the picture is lined up with a map's squares; null where it is not, or the map has none.
 * @param hasLines Lines are held for this picture (useLineUp), lined up now or not.
 */
export function useGridDetection(picture: MapPicture, wanted: boolean, linedUp: PicturePlacement, hasLines: boolean): GridDetection {
  const [answer, setAnswer] = useState<{ image: HTMLImageElement; grid: GridDetectionResult | null } | null>(null);
  // Pictures by address.
  const [laid, setLaid] = useState<readonly string[]>([]);
  const [dismissed, setDismissed] = useState<readonly string[]>([]);
  const reset = useCallback(() => { setLaid([]); setDismissed([]); }, []);
  const image = wanted && picture.state === 'ready' ? picture.image : null;
  const address = image?.src ?? null;

  useEffect(() => {
    if (!image) return;
    let current = true;
    void detectMapGrid(image).catch(() => null).then((grid) => { if (current) setAnswer({ image, grid }); });
    return () => { current = false; };
  }, [image]);

  const known = image !== null && answer?.image === image ? answer : null;
  const mark = (by: typeof setLaid) => { if (address !== null) by((before) => [...before, address]); };
  if (known?.grid && address !== null && !laid.includes(address) && isLaidBy(known.grid, linedUp)) mark(setLaid);
  return {
    state: !image ? 'off' : !known ? 'looking' : known.grid ? 'found' : 'none',
    grid: known?.grid ?? null,
    settled: address !== null && (dismissed.includes(address) || (hasLines && laid.includes(address))),
    settle: () => mark(setLaid),
    dismiss: () => mark(setDismissed),
    reset,
  };
}
