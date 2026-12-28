/**
 * The edge of a spot of colour that a person picks, or that shows what was
 * picked. The colour itself may be the panel's own, so the edge is what shows
 * where it lies: the one the text boxes have, and the theme's colour with a
 * ring round it on the spot that is chosen.
 */

export const SWATCH = 'border-field-edge';
export const SWATCH_CHOSEN = 'border-brand-ink ring-2 ring-brand-ink scale-110';

/** The browser's box for any other colour. Its line is wider while the colour chosen is its own, inside its edge as the browser fills the box over a ring there. */
export const PICKER = 'border border-field-edge';
export const PICKER_CHOSEN = 'border-4 border-brand-ink';
