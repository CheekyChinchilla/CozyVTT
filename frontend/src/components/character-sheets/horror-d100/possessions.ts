/**
 * The Horror d100 possessions box: one item per line, written
 * "Item Name - Notes".
 */

import { SHEET_LONG_TEXT_MAX, SHEET_SHORT_TEXT_MAX } from '@/constants/sheetLimits';
import type { HorrorD100SheetPossession } from '@/types/game-systems/horrorD100Sheet';

/**
 * The possessions a box says. A line is split at its first " - " only, since
 * the notes may hold one too ("sharp - old"). Blank lines are dropped and each
 * part is trimmed; one that begins with a dash is all name, since an item
 * without a name is not one the sheet can hold.
 */
export function parsePossessions(text: string): HorrorD100SheetPossession[] {
  return text
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => line.trimStart())
    .map((line) => {
      const at = line.indexOf(' - ');
      return at > 0
        ? { name: line.slice(0, at).trim(), notes: line.slice(at + 3).trim() }
        : { name: line.trim(), notes: '' };
    });
}

/**
 * The possessions as the server takes them: one stored with no name, from an
 * older sheet, becomes what its line in the box says.
 */
export const namedPossessions = (items: readonly HorrorD100SheetPossession[]): HorrorD100SheetPossession[] =>
  items.flatMap((item) => (item.name.trim() ? [item] : parsePossessions(formatPossessions([item]))));

/** The box's text for a list of possessions; an item with no notes has no " - ". */
export function formatPossessions(items: readonly HorrorD100SheetPossession[]): string {
  return items.map((item) => `${item.name}${item.notes ? ` - ${item.notes}` : ''}`).join('\n');
}

/** Whether an item's name and its notes are as short as the server keeps them. */
export const possessionFits = ({ name, notes }: HorrorD100SheetPossession): boolean =>
  name.length <= SHEET_SHORT_TEXT_MAX && (notes?.length ?? 0) <= SHEET_LONG_TEXT_MAX;
