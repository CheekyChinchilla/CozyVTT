/**
 * How a button of the map's toolbar looks while its tool is on: a tint and a
 * second line inside its edge. Under the pointer the tint deepens, where a
 * button that is off fills with the brand, so the two are told apart there
 * too. Classes for a secondary Button (components/ui/Button.tsx).
 */
export const TOOL_ON = 'bg-moss-green/20 inset-ring inset-ring-brand-ink hover:bg-moss-green/30 hover:text-brand-ink';

/** The same for the spirit tokens' button, in the spirit colour. */
export const SPIRIT_TOOL_ON = 'bg-spirit-purple/15 text-spirit-ink inset-ring inset-ring-spirit-ink hover:bg-spirit-purple/25 hover:text-spirit-ink';
