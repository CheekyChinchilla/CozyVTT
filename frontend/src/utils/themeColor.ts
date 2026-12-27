/**
 * The custom header colour a character sheet saves.
 *
 * The server accepts a preset's name or a six-digit `#rrggbb` colour (see
 * styleAllowlists). The editors' hex box takes what a person types, and `#fff`
 * is a colour every browser understands, so the three-digit form is expanded
 * here. Anything else, from a bare `#` to five digits, is not a colour yet.
 */

import { isHexColor } from './styleAllowlists';
import { parseRgb, readableTextOn, relativeLuminance, toChannels } from './color';

/** What the editors say when the hex box holds something that is not a colour. */
export const HEX_COLOUR_HINT = 'Enter a colour as #rgb or #rrggbb';

/** `value` as `#rrggbb`, or null when it is not a hex colour. */
export function toStoredHexColor(value: string): string | null {
  const trimmed = value.trim();
  if (isHexColor(trimmed)) return trimmed;
  const short = /^#([0-9A-Fa-f])([0-9A-Fa-f])([0-9A-Fa-f])$/.exec(trimmed);
  return short ? `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}` : null;
}

/**
 * Whether text on a header of this `#rrggbb` colour should be white: true when
 * the readable text colour for it (readableTextOn, which the themes use too)
 * is lighter than the colour, false for dark text. One rule, so a sheet's
 * editor and its read-only view cannot choose differently.
 */
export function shouldUseWhiteText(hexColor: string): boolean {
  const hex = hexColor.replace('#', '');
  const background = parseRgb([0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16)).join(' '));
  const text = parseRgb(readableTextOn(toChannels(background)));
  return relativeLuminance(text) > relativeLuminance(background);
}

/**
 * The classes for what sits on a sheet's header of this `#rrggbb` colour: its
 * text, the translucent fills and borders of its buttons, chips and picture,
 * and the boxes an editor has there. The fills under a label move the header
 * away from the label's colour (darker under white text, lighter under black),
 * so a label on a button, a chip or in a box is never harder to read than on
 * the header itself. There is one colour for words: some headers leave it
 * little over 4.5:1, so a softer one falls below. The placeholder of an empty
 * box can be softer than what is typed there, on the box's own fill.
 */
export function headerInk(hexColor: string) {
  const white = shouldUseWhiteText(hexColor);
  return {
    text: white ? 'text-white' : 'text-black',
    button: white ? 'bg-black/20 hover:bg-black/30' : 'bg-white/30 hover:bg-white/45',
    chip: white ? 'bg-black/20' : 'bg-white/30',
    chipFaint: white ? 'bg-black/10' : 'bg-white/15',
    box: white ? 'bg-black/20 placeholder-current/80' : 'bg-white/30 placeholder-current/80',
    border: white ? 'border-white/20' : 'border-black/20',
  };
}
