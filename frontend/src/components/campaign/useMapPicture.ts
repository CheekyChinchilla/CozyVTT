// ============================================
// useMapPicture
// The picture chosen in Create Map or Edit Map, loaded once for all that
// needs it: the preview, the size of the map a lined-up grid makes, and the
// search for a printed grid.
// ============================================

import { useEffect, useState } from 'react';

export type MapPicture =
  | { state: 'none' | 'loading' | 'failed' }
  /** `width` and `height` are the picture's own pixels, turned upright. */
  | { state: 'ready'; image: HTMLImageElement; width: number; height: number };

const NONE: MapPicture = { state: 'none' };
const LOADING: MapPicture = { state: 'loading' };
const FAILED: MapPicture = { state: 'failed' };

/** @param picks How many times a picture was picked, so that picking one that did not load tries it again. */
export function useMapPicture(url: string | null, picks = 0): MapPicture {
  const [loaded, setLoaded] = useState<{ url: string; picks: number; picture: MapPicture } | null>(null);

  useEffect(() => {
    if (!url) return;
    let wanted = true;
    const answer = (picture: MapPicture) => { if (wanted) setLoaded({ url, picks, picture }); };
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => {
      const { naturalWidth: width, naturalHeight: height } = image;
      answer(width > 0 && height > 0 ? { state: 'ready', image, width, height } : FAILED);
    };
    image.onerror = () => answer(FAILED);
    image.src = url;
    return () => { wanted = false; };
  }, [url, picks]);

  if (!url) return NONE;
  return loaded?.url === url && loaded.picks === picks ? loaded.picture : LOADING;
}
