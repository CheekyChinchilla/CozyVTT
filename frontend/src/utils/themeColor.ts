/**
 * The custom header colour a character sheet saves.
 *
 * The server accepts a preset's name or a six-digit `#rrggbb` colour (see
 * styleAllowlists). The editors' hex box takes what a person types, and `#fff`
 * is a colour every browser understands, so the three-digit form is expanded
 * here. Anything else, from a bare `#` to five digits, is not a colour yet.
 */

import { isHexColor } from './styleAllowlists';
import { AA_LARGE, contrastRatioChannels, over, parseRgb, readableTextOn, relativeLuminance, toChannels } from './color';

/** What the editors say when the hex box holds something that is not a colour. */
export const HEX_COLOUR_HINT = 'Enter a colour as #rgb or #rrggbb';

/** `value` as `#rrggbb`, or null when it is not a hex colour. */
export function toStoredHexColor(value: string): string | null {
  const trimmed = value.trim();
  if (isHexColor(trimmed)) return trimmed;
  const short = /^#([0-9A-Fa-f])([0-9A-Fa-f])([0-9A-Fa-f])$/.exec(trimmed);
  return short ? `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}` : null;
}

/** The channels of a `#rrggbb` colour, with or without its `#`. */
const channelsOf = (hexColor: string): string => {
  const hex = hexColor.replace('#', '');
  return toChannels(parseRgb([0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16)).join(' ')));
};

/**
 * Whether text on a header of this `#rrggbb` colour should be white: true when
 * the readable text colour for it (readableTextOn, which the themes use too)
 * is lighter than the colour, false for dark text. One rule, so a sheet's
 * editor and its read-only view cannot choose differently.
 */
export function shouldUseWhiteText(hexColor: string): boolean {
  const background = channelsOf(hexColor);
  return relativeLuminance(parseRgb(readableTextOn(background))) > relativeLuminance(parseRgb(background));
}

/**
 * The background of a header in a player's own `#rrggbb` colour: a gradient
 * from the colour to a shade a little further from the header's text, darker
 * under white text and lighter under black, so the text reads all along it.
 */
export function headerGradient(hexColor: string, towards: 'to right' | 'to bottom right' = 'to right'): string {
  const end = over(shouldUseWhiteText(hexColor) ? '0 0 0' : '255 255 255', channelsOf(hexColor), 0.13);
  return `linear-gradient(${towards}, ${hexColor}, rgb(${end.split(' ').join(', ')}))`;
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
 *
 * A box is known by its edge, in the text's colour: `boxEdge` is as soft as
 * keeps 3:1 with the header, half of black on a pale one and more on any
 * other. The focused box (in `box`) has a ring. A box whose entry was refused
 * wears `boxRefused` in place of its fill, edge and text: it is a box of the
 * theme's paper with the error colour round it, which reads there whatever
 * the header's colour is, and has a ring of the header's text colour.
 */
export function headerInk(hexColor: string) {
  const white = shouldUseWhiteText(hexColor);
  const header = channelsOf(hexColor);
  const softEdge = over('0 0 0', over('255 255 255', header, 0.3), 0.5);
  return {
    text: white ? 'text-white' : 'text-black',
    button: white ? 'bg-black/20 hover:bg-black/30' : 'bg-white/30 hover:bg-white/45',
    chip: white ? 'bg-black/20' : 'bg-white/30',
    chipFaint: white ? 'bg-black/10' : 'bg-white/15',
    box: `${white ? 'bg-black/20' : 'bg-white/30'} placeholder-current/80 focus:outline-hidden focus:border-current focus:ring-2 focus:ring-current/80`,
    boxEdge: !white && contrastRatioChannels(softEdge, header) >= AA_LARGE ? 'border-current/50' : 'border-current/80',
    boxRefused: `bg-paper text-ink border-2 border-danger-ink placeholder-current/80 focus:outline-hidden focus:ring-2 ${white ? 'focus:ring-white/80' : 'focus:ring-black/80'}`,
    border: white ? 'border-white/20' : 'border-black/20',
  };
}
