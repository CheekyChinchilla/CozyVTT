// ============================================
// The places a token of a hex map had at each size it was given, so that a
// size chosen again puts it back exactly. Where it is now does not say where
// it was: a token two wide stands on a corner, one wide on a hex, and several
// corners are as near to the hex. Edit Token keeps these while it is open.
// They are for this page alone: the server is sent the place, and checks it
// as it does any other.
// ============================================

import type { Position, Size } from '@/types';
import { placeOf, sizeInCells, type CentredToken } from '@/utils/tokenCentre';
import { resizedPosition, type GridCells } from './coords';

/** A token as it stood at one of its sizes. */
interface Stood {
  size: Size;
  position: Position;
}

const isSameSize = (a: Size, b: Size): boolean => a.width === b.width && a.height === b.height;
const isSamePlace = (a: Position, b: Position): boolean => a.x === b.x && a.y === b.y;
const isSameGrid = (a: GridCells, b: GridCells): boolean => a.type === b.type && a.cols === b.cols && a.rows === b.rows;

/** The position to send with a token's new size; null where the size alone is sent (resizedPosition). */
export type ResizeInPlace = (cells: GridCells, token: CentredToken & { id: string }, size: Size) => Position | null;

/**
 * Remembers one token at a time, from one change of its size to the next. Any
 * other change to where it stands, its size or the map's grid, from this page
 * or another, and it starts again from there.
 */
export function createSizePlaces(): ResizeInPlace {
  let last: { tokenId: string; cells: GridCells; left: Stood; had: Stood[] } | null = null;
  return (cells, token, size) => {
    const nearest = resizedPosition(cells, token, size);
    const place = placeOf(token.position);
    if (!nearest || !place) {
      last = null;
      return null;
    }
    const now: Stood = { size: sizeInCells(token.size), position: place };
    const isAsLeft = last?.tokenId === token.id && isSameGrid(last.cells, cells)
      && isSameSize(last.left.size, now.size) && isSamePlace(last.left.position, now.position);
    const had = last && isAsLeft ? last.had : [];
    const position = had.find((stood) => isSameSize(stood.size, size))?.position ?? nearest;
    last = { tokenId: token.id, cells, left: { size, position }, had: [now, ...had.filter((stood) => !isSameSize(stood.size, now.size))] };
    return position;
  };
}
