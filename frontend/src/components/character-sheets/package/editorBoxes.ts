/**
 * The classes of the boxes on an installed game system's sheet editor, in
 * the theme's colours. A box's text is 16 px, so a phone does not zoom in
 * as it is typed in; a box the form refuses has the danger border. On a
 * touch screen every box is at least 44 px high, so a finger hits it.
 */

/** A box of a field or a section: as wide as its card. */
export const BOX = 'w-full min-w-0 pointer-coarse:min-h-11 px-3 py-2 text-base bg-paper text-ink border border-ink/20 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-brand aria-invalid:border-danger';

/** A box in a table's cell, which is as wide as it needs and scrolls with its table on a narrow screen. */
export const CELL_BOX = 'w-full pointer-coarse:min-h-11 px-2 py-1 text-base bg-paper text-ink border border-ink/20 rounded-md focus:outline-hidden focus:ring-2 focus:ring-brand aria-invalid:border-danger';

/** A checkbox, at a size a finger hits on a touch screen. */
export const CHECKBOX = 'touch-target w-5 h-5 shrink-0 accent-brand cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand';
