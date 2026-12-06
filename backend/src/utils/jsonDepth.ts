/**
 * How deeply JSON text from outside may nest objects and lists, and the
 * check of it, made on the text before anything parses it: nothing that
 * walks the parsed data later then meets more levels than this. The count
 * of a text's values, read the same way, is below.
 *
 * A campaign archive's data files (services/campaignImporter.ts) and a game
 * system package (validators/systemPackage/read.ts) are both held to it. An
 * export reaches six levels, at a map token's stat block's proficiencies;
 * the limit is five times that.
 */
export const JSON_DEPTH_MAX = 32;

/**
 * Whether JSON text nests objects and lists more than `max` deep, read
 * without parsing it: a bracket inside a string does not count.
 */
export function jsonNestsDeeperThan(text: string, max: number): boolean {
  let depth = 0;
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (inString) {
      if (c === 0x5c) i++; // a backslash escapes the next character
      else if (c === 0x22) inString = false;
    } else if (c === 0x22) {
      inString = true;
    } else if (c === 0x7b || c === 0x5b) {
      if (++depth > max) return true;
    } else if (c === 0x7d || c === 0x5d) {
      depth--;
    }
  }
  return false;
}

/**
 * Whether JSON text holds more than `max` values and members, read without
 * parsing it: each comma outside a string separates two, so the count stops
 * as soon as it passes `max`.
 */
export function jsonHoldsMoreValuesThan(text: string, max: number): boolean {
  let separators = 0;
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (inString) {
      if (c === 0x5c) i++; // a backslash escapes the next character
      else if (c === 0x22) inString = false;
    } else if (c === 0x22) {
      inString = true;
    } else if (c === 0x2c && ++separators >= max) {
      return true;
    }
  }
  return false;
}
