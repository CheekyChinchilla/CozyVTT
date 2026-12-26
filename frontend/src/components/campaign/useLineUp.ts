// ============================================
// useLineUp
// The grid lined up with the map's picture, as Create Map and Edit Map hold
// it: whether it is, the size of a printed square, or hex, and where the
// first one starts, and what they come to on the picture chosen.
//
// An offset is brought back to the first line of the kind of grid chosen,
// which is further in for hexes than for squares. What was entered for one
// kind is kept while another is looked at, and changed only by hand.
//
// The values belong to the picture they were entered for, by its size in
// pixels. Another picture of that size keeps them. One of another size is
// not lined up, and picking one of the first size again brings them back.
// What is entered before the two can be compared still belongs to the first.
// Where the first picture had not loaded when the other was picked, it is
// loaded here for its size. One that cannot be loaded leaves only what its
// map was saved with: the other is lined up if that gives it the squares of
// the map, as it does for the same file uploaded again. The map's own
// picture never keeps values of another size: it lies as the map is saved.
// ============================================

import { useCallback, useEffect, useMemo, useState } from 'react';
import { MAP_LIMITS } from '@/constants/mapLimits';
import { api } from '@/services/api';
import { toHundredths } from '@/utils/distance';
import { GRID_REPEAT, type GridType } from '@/utils/rules/mapGrid';
import { squareSizeAcross, squaresToHold, toFirstLine } from '@/utils/mapSize';
import type { GridDetectionResult } from '@/utils/detectMapGrid';
import type { PicturePlacement } from './map/picturePlacement';
import { useMapPicture, type MapPicture } from './useMapPicture';

type LinedUp = NonNullable<PicturePlacement>;
export type OffsetSide = 'offsetX' | 'offsetY';

interface Size { width: number; height: number }

/** The grid found in the picture. */
type Found = Pick<GridDetectionResult, 'cellSize' | 'firstLine'>;

/** How a map's picture lies, and the kind of grid it lies under. */
interface Lie { placement: PicturePlacement; gridType: GridType }

/** A map as it is saved: how its picture lies, which picture it is, and its size in squares. */
export interface SavedLie extends Lie { pictureId: string | null; mapSize: Size }

interface Held {
  on: boolean;
  /** Null until it is known: ticked while the picture is still loading. */
  cellSize: number | null;
  /** As typed, which may be the distance to a later line. */
  offsetX: number;
  offsetY: number;
  /** The kind of grid the offsets were entered for. */
  gridType: GridType;
  /** The picture the values were entered for, and its size once it has loaded. */
  pictureId: string | null;
  pictureSize: Size | null;
  /** What the map was lined up with when the form took it, and its size in squares. */
  saved: { placement: LinedUp; gridType: GridType; mapSize: Size } | null;
}

const NEVER: Held = { on: false, cellSize: null, offsetX: 0, offsetY: 0, gridType: 'square', pictureId: null, pictureSize: null, saved: null };

const heldOf = ({ placement, gridType, pictureId, mapSize }: SavedLie): Held => (placement
  ? { on: true, ...placement, gridType, pictureId, pictureSize: null, saved: { placement, gridType, mapSize } }
  : { ...NEVER, pictureId });

export interface LineUp {
  /** The picture is lined up. */
  on: boolean;
  /** What the boxes show. */
  cellSize: number | null;
  offsetX: number;
  offsetY: number;
  /** What the map is saved with: each offset the one to the first line. Null for a stretched picture, or while the square size is not known. */
  placement: PicturePlacement;
  /** Lines are held for this picture, which has loaded: it is lined up, or ticking brings back what was entered. */
  hasLines: boolean;
  /** The squares the picture needs, once it has loaded. */
  squares: Size | null;
  tooLarge: boolean;
  /** A picture's size is still being read, so what the form says of it may change. */
  reading: boolean;
  /** The picture was changed: for one of the same size, which stays lined up as it was, or of another, which is not. */
  changedPicture: 'same size' | 'other size' | null;
  /** Lined up from now on, with the grid `found` in the picture where nothing was entered for it before. */
  tick: (found: Found | null) => void;
  untick: () => void;
  /** Lined up with the grid found, whatever was entered. Offsets are kept where it says nothing of the first line. */
  apply: (found: Found) => void;
  setCellSize: (cellSize: number) => void;
  setOffset: (side: OffsetSide, offset: number) => void;
  /** One press of a box's − or +. */
  stepCellSize: (by: number) => void;
  stepOffset: (side: OffsetSide, by: number) => void;
  /** A box was left: offsets past the first line are brought back to it. */
  settle: () => void;
  /** What is entered is not how a map saved with this lies. Another kind of grid chosen is no difference by itself. */
  differsFrom: (lie: Lie) => boolean;
  /** Start again from a map as it is saved, or from nothing. */
  reset: (saved: SavedLie | null) => void;
}

const withinSize = (cellSize: number) =>
  Math.min(MAP_LIMITS.maxImageCellSize, Math.max(MAP_LIMITS.minImageCellSize, toHundredths(cellSize)));

const isSize = (size: Size, { width, height }: Size) => size.width === width && size.height === height;

/** The squares a picture of this size needs. */
const squaresOf = ({ width, height }: Size, { cellSize, offsetX, offsetY }: LinedUp, gridType: GridType): Size => ({
  width: squaresToHold(width, cellSize, offsetX, GRID_REPEAT[gridType].x),
  height: squaresToHold(height, cellSize, offsetY, GRID_REPEAT[gridType].y),
});

/** Where the values held put a picture: each offset is the one to the first line. */
const placementAt = ({ offsetX, offsetY }: Pick<Held, OffsetSide>, cellSize: number, gridType: GridType): LinedUp => ({
  cellSize,
  offsetX: toFirstLine(offsetX, cellSize, GRID_REPEAT[gridType].x),
  offsetY: toFirstLine(offsetY, cellSize, GRID_REPEAT[gridType].y),
});

/** The offsets brought back to the first lines of the grid they were entered for. */
const atFirstLines = (held: Held): Held => (held.cellSize === null ? held : { ...held, ...placementAt(held, held.cellSize, held.gridType) });

/** The values for this kind of grid: as they were typed for the one they were entered for, and brought back to the first lines of any other. */
const under = (held: Held, gridType: GridType): Held =>
  (held.gridType === gridType ? held : atFirstLines({ ...held, gridType }));

/**
 * @param squaresAcross The form's own Width, which a square size starts from.
 * @param gridType The kind of grid chosen in the form.
 * @param drawn The picture was drawn in CozyVTT, on its own squares: picked, it is never lined up.
 * @param saved The map the form edits, which it starts from. A later one is taken with `reset`.
 */
export function useLineUp({ picture, pictureId, squaresAcross, gridType, drawn, saved = null }: {
  picture: MapPicture; pictureId: string | null; squaresAcross: number; gridType: GridType; drawn: boolean; saved?: SavedLie | null;
}): LineUp {
  const [held, setHeld] = useState<Held>(() => (saved ? heldOf(saved) : NEVER));
  const [width, height] = picture.state === 'ready' ? [picture.width, picture.height] : [0, 0];
  const loaded = width > 0;

  const own = held.pictureId === pictureId;
  const sizeUnknown = held.on && held.pictureSize === null;
  const first = useMapPicture(sizeUnknown && !own && pictureId && held.pictureId ? api.getAssetUrl(held.pictureId, 'maps') : null);
  const fits = () => {
    if (held.pictureSize !== null) return isSize(held.pictureSize, { width, height });
    if (first.state !== 'failed' || held.saved === null) return true;
    return isSize(held.saved.mapSize, squaresOf({ width, height }, held.saved.placement, held.saved.gridType));
  };
  const otherSize = loaded && !fits();
  if (otherSize && !own && saved && pictureId === saved.pictureId) setHeld(heldOf(saved));
  const on = held.on && pictureId !== null && !otherSize && (own || !drawn);

  // The size of the picture the values were entered for, once it is known.
  const source = own ? picture : first;
  const [ownWidth, ownHeight] = source.state === 'ready' ? [source.width, source.height] : [0, 0];
  useEffect(() => {
    if (!sizeUnknown || !(ownWidth > 0)) return;
    setHeld((before) => (before.pictureSize === null ? { ...before, pictureSize: { width: ownWidth, height: ownHeight } } : before));
  }, [sizeUnknown, ownWidth, ownHeight]);

  const cellSize = !on ? null : held.cellSize ?? (loaded ? squareSizeAcross(width, squaresAcross) : null);
  const { offsetX, offsetY } = under(held, gridType);
  // The same object until a number changes: the preview is drawn again for a new one.
  const placement = useMemo(() => (cellSize === null ? null : placementAt({ offsetX, offsetY }, cellSize, gridType)), [cellSize, offsetX, offsetY, gridType]);
  const squares = placement && loaded ? squaresOf({ width, height }, placement, gridType) : null;

  /** The picture before and this one can be compared. */
  const compared = loaded && (held.pictureSize !== null || first.state === 'failed');
  const thisPicture = { pictureId, pictureSize: loaded ? { width, height } : own ? held.pictureSize : null };
  /** The values changed by hand, from what the boxes show. They are this picture's from now on, unless that could still turn out to be of another size than the one they came from. */
  const change = (made: (before: Held) => Partial<Held>) => setHeld((before) => {
    const now = { ...under(before, gridType), cellSize: before.cellSize ?? cellSize, ...(own || compared || before.cellSize === null ? thisPicture : {}) };
    return { ...now, ...made(now) };
  });
  /** Ticked: with the values from before where they fit this picture, a grid given as `sure` over them, and otherwise from `found` or the squares across. */
  const start = (sure: Found | null, found: Found | null) => change((before) => {
    const again = before.cellSize !== null && !otherSize && (own || before.pictureSize !== null);
    const grid = sure ?? (again ? null : found);
    const size = grid ? grid.cellSize : again ? before.cellSize : null;
    return atFirstLines({
      ...before,
      ...(again ? {} : thisPicture),
      on: true,
      cellSize: size !== null ? withinSize(size) : loaded ? squareSizeAcross(width, squaresAcross) : null,
      offsetX: grid?.firstLine?.x ?? (again ? before.offsetX : 0),
      offsetY: grid?.firstLine?.y ?? (again ? before.offsetY : 0),
    });
  });

  const differsFrom = ({ placement: from, gridType: grid }: Lie) => {
    if (!held.on || !from) return held.on !== (from !== null);
    if (held.cellSize === null || held.gridType !== grid) return true;
    const now = placementAt(held, held.cellSize, grid);
    return now.cellSize !== from.cellSize || now.offsetX !== from.offsetX || now.offsetY !== from.offsetY;
  };
  const reset = useCallback((from: SavedLie | null) => setHeld(from ? heldOf(from) : NEVER), []);

  return {
    on,
    cellSize,
    offsetX,
    offsetY,
    placement,
    hasLines: loaded && (on || (held.cellSize !== null && !otherSize && (own || compared))),
    squares,
    tooLarge: squares !== null && Math.max(squares.width, squares.height) > MAP_LIMITS.maxSide,
    reading: picture.state === 'loading' || first.state === 'loading',
    changedPicture: !held.on || own || !loaded ? null : otherSize ? 'other size' : on && held.pictureSize !== null ? 'same size' : null,
    tick: (found) => start(null, found),
    untick: () => setHeld((before) => ({ ...atFirstLines(before), on: false })),
    apply: (found) => start(found, null),
    setCellSize: (size) => change(() => ({ cellSize: size })),
    setOffset: (side, offset) => change(() => ({ [side]: offset })),
    stepCellSize: (by) => change((before) => atFirstLines({ ...before, cellSize: withinSize((before.cellSize ?? 0) + by) })),
    stepOffset: (side, by) => change((before) => {
      // One back from the picture's edge is one short of the next line in.
      const size = before.cellSize ?? 0;
      const repeat = GRID_REPEAT[gridType][side === 'offsetX' ? 'x' : 'y'];
      return size > 0 ? { [side]: toFirstLine(toHundredths(toFirstLine(before[side], size, repeat) + by + size * repeat), size, repeat) } : {};
    }),
    settle: () => setHeld(atFirstLines),
    differsFrom,
    reset,
  };
}
