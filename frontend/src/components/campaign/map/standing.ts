// ============================================
// Where a token, or the pointer, is, in words. On a map with no grid: how
// far it is from the map's left and top edges, in the map's unit and rounded
// as a straight line is (straightDistance, utils/distance.ts). A token is
// read from its centre, the point the fog goes by. On a map of hexes: the
// row, or the column, and the hex (hexName, hexGrid.ts), a token's being the
// one it is counted from. On a map of squares there are no words: its
// square's numbers say it. A token whose stored position cannot be read has
// no place on a map of any kind, and is said to have none. And what a player
// is told of a move refused because somebody stands there.
//
// Pure: no React, no canvas.
// ============================================

import type { Position } from '@/types';
import { distanceText, straightDistance, type ScaledMap } from '@/utils/distance';
import { mapScale, type GridType } from '@/utils/rules/mapGrid';
import { sizeInCells, type CentredToken, type StoredSize } from '@/utils/tokenCentre';
import { fromEdges, hexesOf, isHex, mapCells, middleOf, standsAnywhere, type CellsOfMap } from './coords';
import { hexAt, hexName, hexOfToken, type Hex, type HexMap } from './hexGrid';

/** The fields of a stored map the words are made from. */
type PlacedOnMap = CellsOfMap & ScaledMap;

/** How far a point is from the left and top edges, each as "20 ft"; null on a map with a grid. */
function distances(map: PlacedOnMap, at: Position): { across: string; down: string } | null {
  if (!standsAnywhere(map.gridType)) return null;
  const { perCell, unit } = mapScale(map);
  const inUnits = (cells: number) => distanceText(straightDistance(cells * perCell, unit), unit);
  const { across, down } = fromEdges(mapCells(map), at);
  return { across: inUnits(across), down: inUnits(down) };
}

const shown = (d: ReturnType<typeof distances>) => d && `${d.across} across, ${d.down} down`;

/** "row 5, hex 4", or on a map in columns "column 5, hex 4", counted from 1 at the top left; null for no hex. */
function hexWords({ type }: HexMap, hex: Hex | null): string | null {
  if (!hex) return null;
  const { of, line, hex: place } = hexName(type, hex);
  return `${of} ${line}, hex ${place}`;
}

const capitalised = (words: string | null) => words && words.charAt(0).toUpperCase() + words.slice(1);

/** "20 ft across, 76 ft down" for a point on the map, or on one of hexes "Row 5, hex 4"; null on a map of squares. */
export function standingAt(map: PlacedOnMap, at: Position): string | null {
  const cells = mapCells(map);
  const hexes = hexesOf(cells);
  if (!hexes) return shown(distances(map, at));
  const { across, down } = fromEdges(cells, at);
  return capitalised(hexWords(hexes, hexAt(hexes, { x: across, y: down })));
}

/** What is said of a token whose stored position puts it nowhere (placeOf). */
const NO_PLACE = 'No place on the map';

/** The same for a token, from its centre, or by the hex it is counted from. One with no place is said to have none, on a map of squares too. */
export function tokenStanding(map: PlacedOnMap, token: CentredToken): string | null {
  const middle = middleOf(token);
  if (!middle) return NO_PLACE;
  const hexes = hexesOf(mapCells(map));
  return hexes ? capitalised(hexWords(hexes, hexOfToken(hexes, token))) : shown(distances(map, middle));
}

/** The same as a screen reader says it: "20 ft from the left edge, 76 ft from the top edge", or "row 5, hex 4". */
export function announcedStanding(map: PlacedOnMap, token: CentredToken): string | null {
  const middle = middleOf(token);
  if (!middle) return NO_PLACE.toLowerCase();
  const hexes = hexesOf(mapCells(map));
  if (hexes) return hexWords(hexes, hexOfToken(hexes, token));
  const d = distances(map, middle);
  return d && `${d.across} from the left edge, ${d.down} from the top edge`;
}

/** Whether a token is longer one way than the other. */
const isLong = (size: StoredSize): boolean => {
  const { width, height } = sizeInCells(size);
  return width !== height;
};

/**
 * What a player is told of the move of a token refused because another
 * creature stands there; `other` is null for one their screen does not draw,
 * whose size is not theirs to know. Where a token may stand anywhere the two
 * may overlap only a little, so it says what to do. On hexes a long token
 * takes a round area (hexesCovered), wider than its picture is drawn, so the
 * hex may look empty: the note says whose ground it is.
 */
export function standingThereNote(other: { name: string; size: StoredSize } | null, moving: { size: StoredSize }, gridType: GridType): string {
  if (other && isHex(gridType) && (isLong(other.size) || isLong(moving.size))) {
    const reach = isLong(other.size) ? `${other.name}'s ground reaches there.` : `Your token's ground reaches ${other.name}.`;
    return `${reach} A long token takes a round area on hexes.`;
  }
  const note = `${other?.name ?? 'Someone'} is already standing there.`;
  return standsAnywhere(gridType) ? `${note} Leave a little more room.` : note;
}
