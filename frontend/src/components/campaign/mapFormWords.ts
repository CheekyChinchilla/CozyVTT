// ============================================
// mapFormWords
// What Create Map and Edit Map call the boxes and the preview that
// depend on the kind of grid chosen. A map with no grid, or with hexes, is
// still sized by squares, which nobody sees, so its boxes are named after
// the map's scale: "Width (squares of 5 ft)". A line under them says how many
// hexes that is. The same for lining the grid up with the picture, and for
// what a save does to the map. And the line under a map's name in the Map
// Library, which says its size in the same words.
//
// Two questions decide the words (map/coords.ts): whether there are lines to
// line up, which squares and hexes have, and whether what is on the map goes
// by whole squares, which it does on a map of squares alone.
//
// A name between two pairs of asterisks is shown in bold (BoldNames.tsx).
// ============================================

import type { CampaignMap } from '@/types';
import { MAP_LIMITS } from '@/constants/mapLimits';
import { UNIT_NAMES, distanceText, type ScaledMap } from '@/utils/distance';
import { squaresAlong } from '@/utils/mapSize';
import { mapScale, type GridType, type HexLayout, type MapScale } from '@/utils/rules/mapGrid';
import { hasGridLines, hexLinesOf, isHex, takesFractions } from './map/coords';

interface Size { width: number; height: number }

export interface MapFormWords {
  width: string;
  height: string;
  cellSize: string;
  scaleHint: string;
  preview: string;
}

/** The forms' words for a map of this kind of grid, at the scale chosen. */
export function mapFormWords(gridType: GridType, { perCell, unit }: MapScale): MapFormWords {
  const units = UNIT_NAMES[unit].toLowerCase();
  if (takesFractions(gridType)) {
    const cell = distanceText(perCell, unit);
    const size = { width: `Width (squares of ${cell})`, height: `Height (squares of ${cell})` };
    if (isHex(gridType)) {
      return {
        ...size,
        cellSize: 'Grid Size (px/hex)',
        scaleHint: `How many ${units} one hex is, from the middle of one to the middle of the next.`,
        preview: 'Grid Preview',
      };
    }
    return {
      ...size,
      cellSize: `Pixels per ${cell}`,
      scaleHint: `How many ${units} one square of the map's scale is.`,
      preview: 'Map Preview',
    };
  }
  return {
    width: 'Width (grid squares)',
    height: 'Height (grid squares)',
    cellSize: 'Grid Size (px/square)',
    scaleHint: `How many ${units} each grid square represents.`,
    preview: 'Grid Preview',
  };
}

/** What a layout's lines are called, and how a hex is measured in a picture printed so. */
const LAYOUT: Record<HexLayout, { lines: string; next: string; along: string; starts: string }> = {
  'hex-rows': { lines: 'rows', next: 'in its row', along: 'along a row', starts: 'its left side, and its top point' },
  'hex-columns': { lines: 'columns', next: 'in its column', along: 'down a column', starts: 'its left point, and its top side' },
};

/** How many hexes a map of this size has room for: "That is 22 rows of hexes, 20 in one and 19 in the next."; null for a map of another kind. */
export function hexLinesLine(gridType: GridType, { width, height }: Size): string | null {
  const room = hexLinesOf({ type: gridType, cols: width, rows: height });
  if (!room || !isHex(gridType)) return null;
  if (room.lines === 0) return 'A map this small has no room for a whole hex. Tokens on it go exactly where they are put.';
  // One square has room for no line of them, and two for two.
  return `That is ${room.lines} ${LAYOUT[gridType].lines} of hexes, ${room.first} in one and ${room.second || 'none'} in the next.`;
}

/** A map's size as its card in the Map Library says it. */
export function mapSizeLine(map: ScaledMap & Pick<CampaignMap, 'width' | 'height' | 'gridSize' | 'gridType'>): string {
  if (!takesFractions(map.gridType)) return `${map.width}×${map.height} grid · ${map.gridSize}px/sq`;
  const { perCell, unit } = mapScale(map);
  const cell = distanceText(perCell, unit);
  const size = `${map.width}×${map.height} squares of ${cell} · ${map.gridSize}px`;
  return isHex(map.gridType) ? `Hexes · ${size}/hex` : `${size} per ${cell}`;
}

const count = (n: number) => n.toLocaleString('en-US');
const FROM_TO = `from ${count(MAP_LIMITS.minImageCellSize)} to ${count(MAP_LIMITS.maxImageCellSize)}`;

export interface LineUpWords {
  /** The tick box, and the line under it. */
  tick: string;
  hint: { unticked: string; ticked: string };
  /** The size of a square in the picture: its box, and what its two buttons call it. */
  cellSize: string;
  cellSizeName: string;
  cellSizeHint: string;
  /** The line under the two offsets, which a map with no grid has no boxes for. */
  offsetsHint: string;
  /** Another picture was chosen. */
  sameSize: string;
  otherSize: string;
  failed: string;
}

export const READING_PICTURE = "Reading the picture's size…";

/** What Grid Size is on a map whose grid is lined up; null on a map with no grid. */
export function gridSizeHint(gridType: GridType): string | null {
  if (!hasGridLines(gridType)) return null;
  const drawn = isHex(gridType) ? 'a hex is drawn on the map, from the middle of one to the middle of the next' : 'a square is drawn on the map';
  return `How large ${drawn}. It need not match the picture.`;
}

/** What the forms say of lining the grid up with the picture, or on a map with no grid of the picture's scale. */
export function lineUpWords(gridType: GridType, { perCell, unit }: MapScale): LineUpWords {
  const unticked = 'The picture is stretched to fill the squares you enter.';
  if (!hasGridLines(gridType)) {
    const cell = distanceText(perCell, unit);
    return {
      tick: "Set the picture's scale",
      hint: { unticked, ticked: 'The picture keeps its shape, at the scale you enter.' },
      cellSize: `Picture Pixels per ${cell}`,
      cellSizeName: `Picture Pixels per ${cell}`,
      cellSizeHint: `How many of the picture's pixels ${cell} is, ${FROM_TO}.`,
      offsetsHint: '',
      sameSize: 'This picture is the same size as the one before, so its scale stays as it was.',
      otherSize: "This picture is not the size of the one before, so **Set the picture's scale** has been unticked. Tick it to set the scale of this one.",
      failed: 'The picture did not load, so its scale cannot be set. Choose it again, or choose another.',
    };
  }
  const printed = isHex(gridType)
    ? {
      hint: { unticked, ticked: 'The picture keeps its shape, and the grid is laid over the hexes printed on it.' },
      cellSizeName: 'Hex Size in Picture',
      cellSizeHint: `How many of the picture's pixels from the middle of one printed hex to the middle of the next ${LAYOUT[gridType].next}, ${FROM_TO}. Measure ten hexes ${LAYOUT[gridType].along} and divide by ten.`,
      offsetsHint: `Where a printed hex starts in the picture: ${LAYOUT[gridType].starts}. Any whole hex will do: the numbers are brought back to the first one.`,
    }
    : {
      hint: { unticked, ticked: 'The picture keeps its shape, and the grid is laid over the squares printed on it.' },
      cellSizeName: 'Square Size in Picture',
      cellSizeHint: `How many of the picture's pixels one printed square is across, ${FROM_TO}. Measure ten squares and divide by ten.`,
      offsetsHint: 'Where the first whole square starts in the picture. You can enter the distance to any printed line: it is brought back to the first one.',
    };
  return {
    ...printed,
    tick: 'Line the grid up',
    cellSize: `${printed.cellSizeName} (px)`,
    sameSize: 'This picture is the same size as the one before, so the grid stays lined up as it was.',
    otherSize: 'This picture is not the size of the one before, so **Line the grid up** has been unticked. Tick it to line the grid up with this one.',
    failed: 'The picture did not load, so the grid cannot be lined up with it. Choose it again, or choose another.',
  };
}

/** "squares", or on a map with no grid or with hexes "squares of 5 ft". */
const squaresOf = (gridType: GridType, { perCell, unit }: MapScale) =>
  takesFractions(gridType) ? `squares of ${distanceText(perCell, unit)}` : 'squares';

/** How many squares a lined-up picture is, and the size of the map that holds it. */
export function pictureSquaresLine(gridType: GridType, scale: MapScale, picture: Size, cellSize: number, map: Size): string {
  const squares = squaresOf(gridType, scale);
  return `Your picture is ${squaresAlong(picture.width, cellSize)} ${squares} across and ${squaresAlong(picture.height, cellSize)} down. The map will be ${map.width} by ${map.height} ${squares}.`;
}

/** Why a map this large cannot be made. */
export function tooManySquares(gridType: GridType, scale: MapScale, { width, height }: Size): string {
  const side = width > MAP_LIMITS.maxSide ? `${count(width)} ${squaresOf(gridType, scale)} across` : `${count(height)} ${squaresOf(gridType, scale)} down`;
  const remedy = hasGridLines(gridType) ? `enter a larger ${isHex(gridType) ? 'hex' : 'square'} size` : `enter more pixels per ${distanceText(scale.perCell, scale.unit)}`;
  return `At this size the map would be ${side}. A map can have up to ${MAP_LIMITS.maxSide} on each side, so ${remedy}.`;
}

/** What a save does to a map given another size, or whose picture is lined up, moved or let go. */
export interface SaveMoves {
  gridType: GridType;
  scale: MapScale;
  from: Size;
  to: Size;
  /** The same picture moves by a square or more under the grid (movedASquare). */
  bySquare: boolean;
}

export const sameSquares = ({ from, to }: SaveMoves) => from.width === to.width && from.height === to.height;

const FOG_RESET = 'fog of war goes back to fully covered and what your players have explored is forgotten.';

const fogReset = ({ gridType, scale, from, to }: SaveMoves) =>
  `The map goes from ${from.width} by ${from.height} ${squaresOf(gridType, scale)} to ${to.width} by ${to.height}, so its ${FOG_RESET}`;

/** What is said of the fog where the same picture lies otherwise under the grid, or null where all of it stays. */
const fogOfMoved = (moves: SaveMoves): string | null => {
  if (!sameSquares(moves)) return fogReset(moves);
  const { gridType, scale: { perCell, unit } } = moves;
  return moves.bySquare
    ? `The picture moves by ${takesFractions(gridType) ? distanceText(perCell, unit) : 'a square'} or more, so the map's ${FOG_RESET}`
    : null;
};

const CANNOT_UNDO = 'Changing it back later does not undo this.';

/** Edit Map's map was changed on another screen, while something of how its picture lies was changed in the form and not saved. */
export const CHANGED_ELSEWHERE = {
  picture: 'This map was given another picture on another screen, and this form now shows it. Check the numbers and the preview before you save.',
  lie: "This map's picture, or how it lies on the map, was changed on another screen. What you changed here is kept, and the rest of this form shows the map as it is now. Check the preview before you save.",
} as const;

/** The same picture lies otherwise under the grid: everything on the map follows it. */
export function pictureMovesNotice(moves: SaveMoves): string[] {
  const squares = !takesFractions(moves.gridType);
  const what = squares
    ? "Saving moves this map's walls, doors, lights and drawings with the picture. Each token goes to the square nearest to where it stood on the picture, so two that are close together may land on the same one."
    : "Saving moves this map's tokens, walls, doors, lights and drawings with the picture.";
  const kept = squares
    ? 'Fog of war and explored areas stay on the same squares of the grid, and the picture moves a little under them.'
    : 'Fog of war and explored areas stay where they are on the map, and the picture moves a little under them.';
  return [`${what} ${CANNOT_UNDO}`, fogOfMoved(moves) ?? kept];
}

/** Another picture, on a map lined up before the save or by it: nothing follows it. */
export function newPictureNotice(moves: SaveMoves, wasLinedUp: boolean): string[] {
  const lines = hasGridLines(moves.gridType);
  const stay = `Walls, lights, drawings and tokens ${takesFractions(moves.gridType) ? 'stay where they are on the map' : 'keep their squares'} when the picture changes.`;
  const follow = wasLinedUp
    ? `If this is a sharper copy of the same picture, ${lines ? 'line the grid up with it' : 'set its scale'} before you save, and they stay on the same spots of it.`
    : `To have them follow the picture, save it first, then ${lines ? 'line the grid up' : 'set its scale'}.`;
  return [`${stay} ${follow}`, ...(sameSquares(moves) ? [] : [fogReset(moves)])];
}

/**
 * What changing the kind of grid does to the tokens, or null where it does
 * nothing. `moves` where the save takes them with the picture as well, whose
 * own notice then says how they come to stand on squares (pictureMovesNotice).
 */
export function tokensOnNewGrid(from: GridType, to: GridType, moves: boolean): string | null {
  if (from === to) return null;
  if (isHex(to)) {
    return moves
      ? 'Each token goes onto a hex the next time it is moved.'
      : 'Tokens stay where they are when you save, and each goes onto a hex the next time it is moved.';
  }
  return takesFractions(to) || moves
    ? null
    : 'Saving moves every token on this map to the nearest whole square. Two tokens that are close together may land on the same square.';
}

/** Another number of squares: what was revealed and explored on the old ones goes. */
export const mapSizeNotice = (moves: SaveMoves): string => `${fogReset(moves)} ${CANNOT_UNDO}`;

/** The question asked before a save that gives the map another size, where the one that moves what is on the map is not asked. */
export function mapSizeQuestion(moves: SaveMoves): { title: string; message: string; confirm: string } {
  return { title: "Change this map's size?", message: mapSizeNotice(moves), confirm: 'Change and Save' };
}

/** The question asked before a save that moves what is on the map. */
export function pictureMovesQuestion(moves: SaveMoves): { title: string; message: string; confirm: string } {
  const fog = fogOfMoved(moves);
  return {
    title: 'Move what is on this map?',
    message: `Saving moves this map's walls, doors, lights, drawings and tokens with the picture. ${CANNOT_UNDO}${fog === null ? '' : ` ${fog}`}`,
    confirm: 'Move and Save',
  };
}
