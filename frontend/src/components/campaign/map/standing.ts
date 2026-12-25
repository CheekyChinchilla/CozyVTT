// ============================================
// Where a token, or the pointer, is on a map with no grid, in words: how
// far it is from the map's left and top edges, to the nearest whole foot of
// the map's scale. A token is read from its centre, the point the fog goes
// by. On a map of squares there are no words: its square's numbers say it.
// And what a player is told of a move refused because somebody stands there.
//
// Pure: no React, no canvas.
// ============================================

import type { CampaignMap, Position } from '@/types';
import { mapScale, roundPosition, type GridType } from '@/utils/rules/mapGrid';
import type { CentredToken } from '@/utils/tokenCentre';
import { fromEdges, hasGridLines, mapCells, middleOf, standsAnywhere, type CellsOfMap } from './coords';

/** The fields of a stored map the words are made from. */
type MeasuredMap = CellsOfMap & Pick<CampaignMap, 'feetPerSquare' | 'distancePerCell' | 'distanceUnit'>;

/** How far a point is from the left and top edges, each as "20 ft"; null on a map of squares. */
function distances(map: MeasuredMap, at: Position | null): { across: string; down: string } | null {
  if (!at || hasGridLines(map.gridType)) return null;
  const { perCell, unit } = mapScale(map);
  // To a thousandth first, so a half is a half however the product is held.
  const inUnits = (cells: number) => `${Math.round(roundPosition(cells * perCell))} ${unit}`;
  const { across, down } = fromEdges(mapCells(map), at);
  return { across: inUnits(across), down: inUnits(down) };
}

const shown = (d: ReturnType<typeof distances>) => d && `${d.across} across, ${d.down} down`;

/** "20 ft across, 76 ft down" for a point on the map; null on a map of squares. */
export function standingAt(map: MeasuredMap, at: Position): string | null {
  return shown(distances(map, at));
}

/** The same for a token, from its centre; null for one with no place too. */
export function tokenStanding(map: MeasuredMap, token: CentredToken): string | null {
  return shown(distances(map, middleOf(token)));
}

/** The same as a screen reader says it: "20 ft from the left edge, 76 ft from the top edge". */
export function announcedStanding(map: MeasuredMap, token: CentredToken): string | null {
  const d = distances(map, middleOf(token));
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
