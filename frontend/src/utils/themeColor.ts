/**
 * The custom header colour a character sheet saves.
 *
 * The server accepts a preset's name or a six-digit `#rrggbb` colour (see
 * styleAllowlists). The editors' hex box takes what a person types, and `#fff`
 * is a colour every browser understands, so the three-digit form is expanded
 * here. Anything else, from a bare `#` to five digits, is not a colour yet.
 */

import { isHexColor, THEME_COLOR_PATTERN } from './styleAllowlists';
import { AA_LARGE, AA_TEXT, contrastRatioChannels, over, parseRgb, readableTextOn, relativeLuminance, toChannels } from './color';

/** What the editors say when the hex box holds something that is not a colour. */
export const HEX_COLOUR_HINT = 'Enter a colour as #rgb or #rrggbb';

/** `value` as `#rrggbb`, or null when it is not a hex colour. */
export function toStoredHexColor(value: string): string | null {
  const trimmed = value.trim();
  if (isHexColor(trimmed)) return trimmed;
  const short = /^#([0-9A-Fa-f])([0-9A-Fa-f])([0-9A-Fa-f])$/.exec(trimmed);
  return short ? `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}` : null;
}

/** The header colour an editor opens with. */
export interface OpenedColour<Preset> {
  preset: Preset;
  /** The player's own colour, which the header has in place of the preset's; empty for none. */
  custom: string;
  /**
   * A saved preset name the list no longer has. It is drawn as the first
   * preset and saved back as it was, until another colour is picked, so
   * opening and saving a sheet leaves it alone.
   */
  unlisted: string | null;
}

/**
 * The colour a sheet was saved with, read among an editor's `presets`. A
 * three-digit colour is expanded, so it opens as itself and not as the first
 * preset.
 */
export function openedColour<Preset extends { name: string }>(presets: readonly Preset[], saved: string | undefined): OpenedColour<Preset> {
  const listed = presets.find((preset) => preset.name === saved);
  const custom = listed || !saved ? null : toStoredHexColor(saved);
  const unlisted = saved && !listed && custom === null && THEME_COLOR_PATTERN.test(saved) ? saved : null;
  return { preset: listed ?? presets[0], custom: custom ?? '', unlisted };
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

/** What a mixed colour's whole channels may take from its contrast. */
const ROUNDED = 0.05;

/** The parts of the header's text colour a placeholder may be, softest first, written whole for Tailwind to find. */
const HINTS = [
  [0.45, 'placeholder-current/45'], [0.5, 'placeholder-current/50'], [0.55, 'placeholder-current/55'], [0.6, 'placeholder-current/60'],
  [0.65, 'placeholder-current/65'], [0.7, 'placeholder-current/70'], [0.75, 'placeholder-current/75'], [0.8, 'placeholder-current/80'],
  [0.85, 'placeholder-current/85'], [0.9, 'placeholder-current/90'],
] as const;

/** The fills a box may have, faintest first: darker than the header under white text and lighter under black. */
const BOX_FILLS = {
  white: [[0.2, 'bg-black/20'], [0.3, 'bg-black/30'], [0.4, 'bg-black/40']],
  black: [[0.3, 'bg-white/30'], [0.4, 'bg-white/40']],
} as const;

/** How many times the contrast of an empty box's placeholder what is typed there has. */
const TYPED_OVER_HINT = 1.5;

/**
 * The fill of a box on this header, and the softest placeholder that reads in
 * it, there and on a shade of the header a little nearer to its text, as the
 * dark presets run to. A header of a middling colour leaves its text little
 * over 4.5:1, and the placeholder no room to be softer, so a box there has a
 * stronger fill: the faintest on which the two are told apart.
 */
function boxOn(header: string, white: boolean): { fill: string; part: number; hint: string } {
  const [label, tone, fills] = white ? ['255 255 255', '0 0 0', BOX_FILLS.white] as const : ['0 0 0', '255 255 255', BOX_FILLS.black] as const;
  const grounds = white ? [header, over(label, header, 0.15)] : [header];
  const choices = fills.map(([part, fill]) => {
    const boxes = grounds.map((ground) => over(tone, ground, part));
    const contrasts = (share: number) => boxes.map((box) => contrastRatioChannels(over(label, box, share), box));
    const [share, hint] = HINTS.find(([least]) => contrasts(least).every((ratio) => ratio >= AA_TEXT + ROUNDED)) ?? HINTS[HINTS.length - 1];
    const typed = contrasts(1);
    return { fill, part, hint, apart: Math.min(...contrasts(share).map((ratio, i) => typed[i] / ratio)) };
  });
  return choices.find(({ apart }) => apart >= TYPED_OVER_HINT) ?? choices[choices.length - 1];
}

/**
 * The classes for what sits on a sheet's header of this `#rrggbb` colour: its
 * text, the ring round what has the keyboard, the translucent fills and
 * borders of its buttons, chips and picture, and the boxes an editor has there. The fills under a label move the header
 * away from the label's colour (darker under white text, lighter under black),
 * so a label on a button, a chip or in a box is never harder to read than on
 * the header itself. There is one colour for words: some headers leave it
 * little over 4.5:1, so a softer one falls below. The placeholder of an empty
 * box is that colour in the least part that reads on the box's own fill, which
 * is as strong as it takes for the two to be told apart (`boxOn`).
 *
 * A box is known by its edge, in the text's colour: `boxEdge` is as soft as
 * keeps 3:1 with the header, half of black on a pale one and more on any
 * other. The focused box (in `box`) has a ring. A box whose entry was refused
 * wears `boxRefused` in place of its fill, edge and text: it is a box of the
 * theme's paper with the error colour round it, which reads there whatever
 * the header's colour is, with the theme's own placeholder, and has a ring of
 * the header's text colour.
 */
export function headerInk(hexColor: string) {
  const white = shouldUseWhiteText(hexColor);
  const header = channelsOf(hexColor);
  const { fill, part, hint } = boxOn(header, white);
  const softEdge = over('0 0 0', over('255 255 255', header, part), 0.5);
  return {
    text: white ? 'text-white' : 'text-black',
    ring: white ? 'focus-on-dark' : 'focus-on-light',
    button: white ? 'bg-black/20 hover:bg-black/30' : 'bg-white/30 hover:bg-white/45',
    chip: white ? 'bg-black/20' : 'bg-white/30',
    chipFaint: white ? 'bg-black/10' : 'bg-white/15',
    box: `${fill} ${hint} focus:outline-hidden focus:border-current focus:ring-2 focus:ring-current/80`,
    boxEdge: !white && contrastRatioChannels(softEdge, header) >= AA_LARGE ? 'border-current/50' : 'border-current/80',
    boxRefused: `bg-paper text-ink border-2 border-danger-ink focus:outline-hidden focus:ring-2 ${white ? 'focus:ring-white/80' : 'focus:ring-black/80'}`,
    border: white ? 'border-white/20' : 'border-black/20',
  };
}
