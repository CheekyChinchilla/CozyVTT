// ============================================
// Where a token, or the pointer, is on a map with no grid, in words: how
// far it is from the map's left and top edges, in the map's unit and rounded
// as a straight line is (straightDistance, utils/distance.ts). A token is
// read from its centre, the point the fog goes by. On a map of squares there
// are no words: its square's numbers say it. A token whose stored position
// cannot be read has no place on a map of either kind, and is said to have
// none. And what a player is told of a move refused because somebody stands
// there.
//
// Pure: no React, no canvas.
// ============================================

import type { Position } from '@/types';
import { distanceText, straightDistance, type ScaledMap } from '@/utils/distance';
import { mapScale, type GridType } from '@/utils/rules/mapGrid';
import type { CentredToken } from '@/utils/tokenCentre';
import { fromEdges, hasGridLines, mapCells, middleOf, standsAnywhere, type CellsOfMap } from './coords';

/** The fields of a stored map the words are made from. */
type PlacedOnMap = CellsOfMap & ScaledMap;

/** How far a point is from the left and top edges, each as "20 ft"; null on a map of squares. */
function distances(map: PlacedOnMap, at: Position): { across: string; down: string } | null {
  if (hasGridLines(map.gridType)) return null;
  const { perCell, unit } = mapScale(map);
  const inUnits = (cells: number) => distanceText(straightDistance(cells * perCell, unit), unit);
  const { across, down } = fromEdges(mapCells(map), at);
  return { across: inUnits(across), down: inUnits(down) };
}

const shown = (d: ReturnType<typeof distances>) => d && `${d.across} across, ${d.down} down`;

/** "20 ft across, 76 ft down" for a point on the map; null on a map of squares. */
export function standingAt(map: PlacedOnMap, at: Position): string | null {
  return shown(distances(map, at));
}

/** What is said of a token whose stored position puts it nowhere (placeOf). */
const NO_PLACE = 'No place on the map';

/** The same for a token, from its centre. One with no place is said to have none, on a map of squares too. */
export function tokenStanding(map: PlacedOnMap, token: CentredToken): string | null {
  const middle = middleOf(token);
  return middle ? shown(distances(map, middle)) : NO_PLACE;
}

/** The same as a screen reader says it: "20 ft from the left edge, 76 ft from the top edge". */
export function announcedStanding(map: PlacedOnMap, token: CentredToken): string | null {
  const middle = middleOf(token);
  if (!middle) return NO_PLACE.toLowerCase();
  const d = distances(map, middle);
  return d && `${d.across} from the left edge, ${d.down} from the top edge`;
}

/**
 * What a player is told of a move refused because a creature stands there;
 * `name` is null for one their screen does not draw. Where a token may stand
 * anywhere the two may overlap only a little, so it says what to do.
 */
export function standingThereNote(name: string | null, gridType: GridType): string {
  const note = `${name ?? 'Someone'} is already standing there.`;
  return standsAnywhere(gridType) ? `${note} Leave a little more room.` : note;
}
