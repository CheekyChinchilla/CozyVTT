/**
 * How a button that is one of a few choices looks, not chosen and chosen: a
 * token's type, a map's scale, where a file is kept. Its edge is the one the
 * text boxes beside it have, so it is seen as a thing to press, and the chosen
 * one has a second line inside its edge as well as its tint or its fill.
 * Give the button its own `border` or `border-2`.
 */

export const CHOICE = 'border-field-edge text-stone-gray hover:border-brand-ink';
export const CHOICE_ON = 'border-brand-ink inset-ring inset-ring-brand-ink bg-moss-green/10 text-brand-ink';
/** Chosen, where the choice is one to notice while it is in force: Advantage left on. */
export const CHOICE_WARNING = 'border-warning-ink inset-ring inset-ring-warning-ink bg-warning/15 text-warning-ink';
export const CHOICE_FILLED = 'border-brand-ink bg-moss-green text-brand-text';

/**
 * A picture chosen from a grid of them, and a card, which has `border-2` chosen
 * or not. Their line lies inside their edge, so the ring round what has the
 * keyboard, drawn 2 px outside it, is told from it. The other pictures need no
 * edge: a picture shows where it is.
 */
export const PICTURE_CHOSEN = 'border-brand-ink border-4';
export const CARD_CHOSEN = 'border-brand-ink inset-ring-2 inset-ring-brand-ink';
