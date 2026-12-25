// ============================================
// useLineUp
// The grid lined up with the map's picture, as Create Map and Edit Map hold
// it: whether it is, the size of a printed square and where the first one
// starts, and what they come to on the picture chosen.
//
// The values belong to the picture they were entered for, by its size in
// pixels. Another picture of that size keeps them. One of another size is
// not lined up, and picking one of the first size again brings them back.
// What is entered before the two can be compared still belongs to the first.
// Where the first picture had not loaded when the other was picked, it is
// loaded here for its size. One that cannot be loaded leaves only what its
// map was saved with: the other is lined up if that gives it the squares of
// the map, as it does for the same file uploaded again.
// ============================================

import { useCallback, useEffect, useMemo, useState } from 'react';
import { MAP_LIMITS } from '@/constants/mapLimits';
import { api } from '@/services/api';
import { toHundredths } from '@/utils/distance';
import { squareSizeAcross, squaresToHold, toFirstLine } from '@/utils/mapSize';
import type { PicturePlacement } from './map/picturePlacement';
import { useMapPicture, type MapPicture } from './useMapPicture';

type LinedUp = NonNullable<PicturePlacement>;
export type OffsetSide = 'offsetX' | 'offsetY';

interface Size { width: number; height: number }

interface Held {
  on: boolean;
  /** Null until it is known: ticked while the picture is still loading. */
  cellSize: number | null;
  /** As typed, which may be the distance to a later line. */
  offsetX: number;
  offsetY: number;
  /** The picture the values were entered for, and its size once it has loaded. */
  pictureId: string | null;
  pictureSize: Size | null;
  /** What the map was lined up with when the form took it, and its size in squares. */
  saved: { placement: LinedUp; mapSize: Size } | null;
}

const NEVER: Held = { on: false, cellSize: null, offsetX: 0, offsetY: 0, pictureId: null, pictureSize: null, saved: null };

export interface LineUp {
  /** The picture is lined up. */
  on: boolean;
  /** What the boxes show. */
  cellSize: number | null;
  offsetX: number;
  offsetY: number;
  /** What the map is saved with: each offset the one to the first line. Null for a stretched picture, or while the square size is not known. */
  placement: PicturePlacement;
  /** The squares the picture needs, once it has loaded. */
  squares: Size | null;
  tooLarge: boolean;
  /** A picture's size is still being read, so what the form says of it may change. */
  reading: boolean;
  /** The picture was changed: for one of the same size, which stays lined up as it was, or of another, which is not. */
  changedPicture: 'same size' | 'other size' | null;
  /** Lined up from now on, with the size `found` in the picture where nothing was entered for it before. */
  tick: (found: number | null) => void;
  untick: () => void;
  /** Lined up with this size, whatever was entered. */
  apply: (cellSize: number) => void;
  setCellSize: (cellSize: number) => void;
  setOffset: (side: OffsetSide, offset: number) => void;
  /** One press of a box's − or +. */
  stepCellSize: (by: number) => void;
  stepOffset: (side: OffsetSide, by: number) => void;
  /** A box was left: offsets past the first line are brought back to it. */
  settle: () => void;
  /** Start again from what a map of this size is saved with, or from nothing. */
  reset: (placement: PicturePlacement, pictureId: string | null, mapSize: Size | null) => void;
}

const withinSize = (cellSize: number) =>
  Math.min(MAP_LIMITS.maxImageCellSize, Math.max(MAP_LIMITS.minImageCellSize, toHundredths(cellSize)));

const isSize = (size: Size, { width, height }: Size) => size.width === width && size.height === height;

/** The squares a picture of this size needs. */
const squaresOf = ({ width, height }: Size, { cellSize, offsetX, offsetY }: LinedUp): Size =>
  ({ width: squaresToHold(width, cellSize, offsetX), height: squaresToHold(height, cellSize, offsetY) });

/** Where the values held put a picture: each offset is the one to the first line. */
const placementAt = ({ offsetX, offsetY }: Pick<Held, OffsetSide>, cellSize: number): LinedUp =>
  ({ cellSize, offsetX: toFirstLine(offsetX, cellSize), offsetY: toFirstLine(offsetY, cellSize) });

const atFirstLines = (held: Held): Held => (held.cellSize === null ? held : {
  ...held,
  offsetX: toFirstLine(held.offsetX, held.cellSize),
  offsetY: toFirstLine(held.offsetY, held.cellSize),
});

/**
 * @param squaresAcross The form's own Width, which a square size starts from.
 * @param drawn The picture was drawn in CozyVTT, on its own squares: picked, it is never lined up.
 */
export function useLineUp({ picture, pictureId, squaresAcross, drawn }: {
  picture: MapPicture; pictureId: string | null; squaresAcross: number; drawn: boolean;
}): LineUp {
  const [held, setHeld] = useState<Held>(NEVER);
  const [width, height] = picture.state === 'ready' ? [picture.width, picture.height] : [0, 0];
  const loaded = width > 0;

  const own = held.pictureId === pictureId;
  const sizeUnknown = held.on && held.pictureSize === null;
  const first = useMapPicture(sizeUnknown && !own && pictureId && held.pictureId ? api.getAssetUrl(held.pictureId, 'maps') : null);
  const fits = () => {
    if (held.pictureSize !== null) return isSize(held.pictureSize, { width, height });
    if (first.state !== 'failed' || held.saved === null) return true;
    return isSize(held.saved.mapSize, squaresOf({ width, height }, held.saved.placement));
  };
  const otherSize = loaded && !fits();
  const on = held.on && pictureId !== null && !otherSize && (own || !drawn);

  // The size of the picture the values were entered for, once it is known.
  const source = own ? picture : first;
  const [ownWidth, ownHeight] = source.state === 'ready' ? [source.width, source.height] : [0, 0];
  useEffect(() => {
    if (!sizeUnknown || !(ownWidth > 0)) return;
    setHeld((before) => (before.pictureSize === null ? { ...before, pictureSize: { width: ownWidth, height: ownHeight } } : before));
  }, [sizeUnknown, ownWidth, ownHeight]);

  const cellSize = !on ? null : held.cellSize ?? (loaded ? squareSizeAcross(width, squaresAcross) : null);
  const { offsetX, offsetY } = held;
  // The same object until a number changes: the preview is drawn again for a new one.
  const placement = useMemo(() => (cellSize === null ? null : placementAt({ offsetX, offsetY }, cellSize)), [cellSize, offsetX, offsetY]);
  const squares = placement && loaded ? squaresOf({ width, height }, placement) : null;

  /** The picture before and this one can be compared. */
  const compared = loaded && (held.pictureSize !== null || first.state === 'failed');
  const thisPicture = { pictureId, pictureSize: loaded ? { width, height } : own ? held.pictureSize : null };
  /** The values changed by hand. They are this picture's from now on, unless that could still turn out to be of another size than the one they came from. */
  const change = (made: (before: Held) => Partial<Held>) => setHeld((before) => {
    const now = { ...before, cellSize: before.cellSize ?? cellSize, ...(own || compared || before.cellSize === null ? thisPicture : {}) };
    return { ...now, ...made(now) };
  });
  /** Ticked: with the values from before where they fit this picture, a size given as `sure` over them, and otherwise from `found` or the squares across. */
  const start = (sure: number | null, found: number | null) => change((before) => {
    const again = before.cellSize !== null && !otherSize && (own || before.pictureSize !== null);
    const size = sure ?? (again ? before.cellSize : found);
    return atFirstLines({
      ...before,
      ...(again ? {} : thisPicture),
      on: true,
      cellSize: size !== null ? withinSize(size) : loaded ? squareSizeAcross(width, squaresAcross) : null,
      offsetX: again ? before.offsetX : 0,
      offsetY: again ? before.offsetY : 0,
    });
  });

  const reset = useCallback((saved: PicturePlacement, id: string | null, mapSize: Size | null) => {
    setHeld(saved
      ? { on: true, ...saved, pictureId: id, pictureSize: null, saved: mapSize && { placement: saved, mapSize } }
      : { ...NEVER, pictureId: id });
  }, []);

  return {
    on,
    cellSize,
    offsetX,
    offsetY,
    placement,
    squares,
    tooLarge: squares !== null && Math.max(squares.width, squares.height) > MAP_LIMITS.maxSide,
    reading: picture.state === 'loading' || first.state === 'loading',
    changedPicture: !held.on || own || !loaded ? null : otherSize ? 'other size' : on && held.pictureSize !== null ? 'same size' : null,
    tick: (found) => start(null, found),
    untick: () => setHeld((before) => ({ ...atFirstLines(before), on: false })),
    apply: (size) => start(size, null),
    setCellSize: (size) => change(() => ({ cellSize: size })),
    setOffset: (side, offset) => change(() => ({ [side]: offset })),
    stepCellSize: (by) => change((before) => atFirstLines({ ...before, cellSize: withinSize((before.cellSize ?? 0) + by) })),
    stepOffset: (side, by) => change((before) => {
      // One back from the picture's edge is one short of the next line in.
      const size = before.cellSize ?? 0;
      return size > 0 ? { [side]: toFirstLine(toHundredths(toFirstLine(before[side], size) + by + size), size) } : {};
    }),
    settle: () => setHeld(atFirstLines),
    reset,
  };
}
