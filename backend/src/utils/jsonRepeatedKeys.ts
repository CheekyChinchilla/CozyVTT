/**
 * The keys JSON text writes more than once in one object, found on the text
 * before anything parses it: JSON.parse keeps the last of them and says
 * nothing, so two texts that differ in what the earlier ones held would be
 * read as the same data.
 *
 * It is for text from outside, and is asked only once the text is held to
 * its size and its nesting (utils/jsonDepth.ts). The text is read once, a
 * character at a time, and nothing is called for what nests in it. What is
 * kept while it reads:
 *
 * - one entry for each object or list still open, `maxDepth` at most, and
 *   the walk gives up at an object or list beyond that;
 * - for each object still open, the different keys it has shown, `maxKeys`
 *   at most. A key past those is not kept or compared, which is right only
 *   because an object with more than `maxKeys` different keys is the
 *   caller's to refuse. An object's keys are let go when it closes;
 * - the paths it answers with, `listed` at most, where it stops.
 *
 * So it never holds more than `maxDepth` times `maxKeys` keys, and every key
 * is a piece of the text or no longer than the piece it was read from.
 *
 * A key is compared as JSON.parse reads it: `"a"` and `"a"` are one
 * key, and a symbol written as two `\u` escapes is the symbol. Nothing else
 * is set aside: letter case, spaces and the ways Unicode can write one
 * letter all make different keys, as they do for JSON.parse.
 *
 * For text that is not JSON the answer means nothing, though it is still
 * made within the same bounds and without throwing. The caller parses the
 * text, and believes the answer only when that succeeds.
 */

export interface RepeatedKeyLimits {
  /** How deep objects and lists may nest; the limit the text was already held to. */
  maxDepth: number;
  /** The most different keys one object may have; a wider one is the caller's to refuse. */
  maxKeys: number;
  /** The most paths to answer with. */
  listed: number;
}

const QUOTE = 0x22;
const BACKSLASH = 0x5c;

/** What follows the backslash of a two-character escape, and the character it stands for. */
const SHORT_ESCAPES: ReadonlyMap<number, string> = new Map([
  [0x22, '"'], [0x5c, '\\'], [0x2f, '/'], [0x62, '\b'], [0x66, '\f'], [0x6e, '\n'], [0x72, '\r'], [0x74, '\t'],
]);

/** The value of a hexadecimal digit; -1 for any other character. */
function hexDigit(code: number): number {
  if (code >= 0x30 && code <= 0x39) return code - 0x30;
  if (code >= 0x61 && code <= 0x66) return code - 0x61 + 10;
  if (code >= 0x41 && code <= 0x46) return code - 0x41 + 10;
  return -1;
}

/** The number four hexadecimal digits at `at` write; -1 when one of them is no such digit. */
function fourHexDigits(text: string, at: number): number {
  let unit = 0;
  for (let i = at; i < at + 4; i++) {
    const digit = hexDigit(text.charCodeAt(i));
    if (digit < 0) return -1;
    unit = unit * 16 + digit;
  }
  return unit;
}

/**
 * The text between a string's quotes, from `start` up to `end`, with each
 * escape replaced by what it stands for. A `\u` escape is one UTF-16 unit,
 * so the two escapes of a symbol outside the first plane come out as that
 * symbol. An escape JSON does not have is left out: such text is not JSON.
 */
function unescaped(text: string, start: number, end: number): string {
  let out = '';
  let from = start;
  for (let i = start; i < end; i++) {
    if (text.charCodeAt(i) !== BACKSLASH) continue;
    out += text.slice(from, i);
    const next = text.charCodeAt(i + 1);
    // The four digits of a \u escape must all be inside the string.
    const unit = next === 0x75 && i + 5 < end ? fourHexDigits(text, i + 2) : -1;
    if (unit >= 0) {
      out += String.fromCharCode(unit);
      i += 5;
    } else {
      const short = SHORT_ESCAPES.get(next);
      if (short !== undefined) out += short;
      i += 1;
    }
    from = i + 1;
  }
  return from < end ? out + text.slice(from, end) : out;
}

/**
 * Where each key that one object writes more than once is: the keys and
 * list positions that lead to it, the key itself last. A key is named once
 * however often it is written, and the paths are in the order the text
 * meets each second writing.
 */
export function jsonRepeatedKeys(text: string, { maxDepth, maxKeys, listed }: RepeatedKeyLimits): PropertyKey[][] {
  const found: PropertyKey[][] = [];
  if (listed <= 0) return found;

  // One entry for each object or list that is open, the outermost first.
  /** The key of the member being read, or the position in a list. */
  const at: PropertyKey[] = [];
  /** An object's keys so far, each with whether it has been named as repeated; null for a list. */
  const keys: (Map<string, boolean> | null)[] = [];
  /** Whether the next text of an object is a key: at its start, and after each comma. */
  const awaitsKey: boolean[] = [];
  /** A map for each level, made once and emptied for each object that opens there. */
  const maps: Map<string, boolean>[] = [];
  let depth = 0;

  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === QUOTE) {
      // To the closing quote: a backslash escapes the character after it.
      const start = i + 1;
      let escaped = false;
      let end = start;
      for (; end < text.length; end++) {
        const inside = text.charCodeAt(end);
        if (inside === QUOTE) break;
        if (inside === BACKSLASH) {
          escaped = true;
          end++;
        }
      }
      if (end >= text.length) return found; // a text that never closes
      i = end;
      const top = depth - 1;
      if (top < 0 || !awaitsKey[top]) continue;

      awaitsKey[top] = false;
      const key = escaped ? unescaped(text, start, end) : text.slice(start, end);
      at[top] = key;
      const seen = keys[top] as Map<string, boolean>;
      const named = seen.get(key);
      if (named === undefined) {
        if (seen.size < maxKeys) seen.set(key, false);
      } else if (!named) {
        seen.set(key, true);
        found.push(at.slice(0, depth));
        if (found.length >= listed) return found;
      }
    } else if (c === 0x7b || c === 0x5b) {
      if (depth >= maxDepth) return found;
      if (c === 0x7b) {
        const map = maps[depth] ?? (maps[depth] = new Map<string, boolean>());
        keys[depth] = map;
        awaitsKey[depth] = true;
        at[depth] = '';
      } else {
        keys[depth] = null;
        awaitsKey[depth] = false;
        at[depth] = 0;
      }
      depth++;
    } else if (c === 0x7d || c === 0x5d) {
      if (depth > 0) {
        depth--;
        keys[depth]?.clear();
      }
    } else if (c === 0x2c && depth > 0) {
      const top = depth - 1;
      if (keys[top] !== null) awaitsKey[top] = true;
      else at[top] = (at[top] as number) + 1;
    }
  }
  return found;
}
