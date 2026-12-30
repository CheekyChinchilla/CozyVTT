import { z } from 'zod';
import { THEME_COLOR_PATTERN } from '../../utils/styleAllowlists';
import { sheetShortTextSchema } from './sheetText';

/**
 * Fields the app stores on every character sheet, whatever the game system.
 *
 * `themeColor` is the header colour chosen in the editor: the name of one of
 * the editor's presets ("Classic Red") or a `#RRGGBB` colour from the custom
 * picker. It ends up inside a CSS gradient on the sheet, so the pattern the
 * sheets re-check at render is the one enforced here.
 */

export const themeColorSchema = z
  .string()
  .max(40)
  .regex(THEME_COLOR_PATTERN, 'Must be one of the preset colours or a colour written as #RRGGBB')
  .optional();

/**
 * The keys CozyVTT keeps on every game system's sheet, beside what the
 * system's own sheet holds: the header colour, and the display name of the
 * character's owner, which the server writes when the character is made.
 * Each built-in schema declares them among its own fields; a schema built
 * from a game system package starts from these.
 */
export const SHEET_CHROME = {
  themeColor: themeColorSchema,
  playerName: sheetShortTextSchema.min(1).optional(),
} as const;
