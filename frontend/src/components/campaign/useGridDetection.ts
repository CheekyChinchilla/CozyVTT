// ============================================
// useGridDetection
// The search for a grid printed on the picture chosen in Create Map or Edit
// Map (utils/detectMapGrid.ts), run once for each picture and kept while the
// form changes: a map set to None and back is offered the same one.
// ============================================

import { useEffect, useState } from 'react';
import { detectMapGrid, type GridDetectionResult } from '@/utils/detectMapGrid';
import type { MapPicture } from './useMapPicture';

export interface GridDetection {
  /** `off` before it is asked for or while the picture loads; a failed search is `none`. */
  state: 'off' | 'looking' | 'found' | 'none';
  /** The grid found. */
  grid: GridDetectionResult | null;
  /** The grid found was applied or waved away, and is not suggested again for this picture. */
  settled: boolean;
  settle: () => void;
}

export function useGridDetection(picture: MapPicture, wanted: boolean): GridDetection {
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
  return {
    state: !image ? 'off' : !known ? 'looking' : known.grid ? 'found' : 'none',
    grid: known?.grid ?? null,
    settled: image !== null && settledFor === image,
    settle: () => setSettledFor(image),
  };
}
