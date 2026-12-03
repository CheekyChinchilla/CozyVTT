/**
 * JSON text from outside read with every key exactly as it is written.
 *
 * JSON.parse in some Node versions can read a key written with an escape
 * (`"a"`, `"\n"`) as another key: one that an object built earlier in
 * the process, from any text or by any code, holds at the same place among
 * the same keys before it, when that key matches the start of the escaped
 * key's text and decodes to as many characters. Seen on Node 24 and on
 * Node 26 up to 26.11 at least; Node 26.13 reads every such key right. The
 * key read wrongly always holds a backslash; a key written with no escape
 * is always read right. CozyVTT runs on any Node 26, and a production image
 * built earlier holds an earlier one, so reading such a text here keeps
 * every supported version safe.
 *
 * So a text with no key written with an escape is handed to JSON.parse as
 * it is. One with any is read twice: first as it is, so a text JSON.parse
 * refuses is refused here the same way; then with every key put in place
 * of a plain one, numbered in the order they are written, each read on its
 * own and put back. Read on its own, a key is a string, which JSON.parse
 * reads right. The objects are built again in the order of the text, so a
 * key written twice in one object keeps the last value as JSON.parse does,
 * and a key such as `__proto__` is an object's own key as it is there.
 *
 * Messages on the live table are read by the socket library's own parser
 * and not by this. Someone who writes an escaped key there can come out
 * only with a key they could have written plainly, and the web client
 * writes none.
 */

import { randomBytes } from 'crypto';
import type { JsonValue } from '../validators/systemPackage/canonical';

const QUOTE = 0x22;
const BACKSLASH = 0x5c;
const COLON = 0x3a;

function isSpace(code: number): boolean {
  return code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d;
}

interface KeySpans {
  /** Where each key's text starts and ends, its quotes included, in order. */
  spans: Array<readonly [number, number]>;
  /** Whether any key is written with an escape. */
  escaped: boolean;
}

/**
 * The keys of a text JSON.parse has accepted: each string followed by a
 * colon, past any spaces. Read once, a character at a time.
 */
function keySpans(text: string): KeySpans {
  const spans: Array<readonly [number, number]> = [];
  let escaped = false;
  let i = 0;
  while (i < text.length) {
    if (text.charCodeAt(i) !== QUOTE) {
      i++;
      continue;
    }
    const start = i;
    let holdsEscape = false;
    i++;
    while (i < text.length && text.charCodeAt(i) !== QUOTE) {
      if (text.charCodeAt(i) === BACKSLASH) {
        holdsEscape = true;
        i += 2;
      } else {
        i++;
      }
    }
    const end = i + 1;
    i = end;
    let next = end;
    while (next < text.length && isSpace(text.charCodeAt(next))) next++;
    if (text.charCodeAt(next) === COLON) {
      spans.push([start, end]);
      if (holdsEscape) escaped = true;
    }
  }
  return { spans, escaped };
}

/** How many random prefixes are drawn before the text is searched for a free numbered one. */
const PREFIX_DRAWS = 4;

/**
 * A prefix the text does not hold, for the plain keys put in place of its
 * own. Each try costs one pass over the text, and there are a fixed number
 * of them, so the cost is linear in the text whatever it holds. A random
 * prefix is one the text cannot have been written to hold; should every
 * draw be in the text, the smallest `#k<n>#` it does not hold is found in
 * one more pass.
 */
function unusedPrefix(text: string): string {
  for (let draw = 0; draw < PREFIX_DRAWS; draw++) {
    const prefix = `#k${randomBytes(8).toString('hex')}#`;
    if (!text.includes(prefix)) return prefix;
  }
  // Every `#k<digits>` followed by `#`, read once. The lookahead leaves the
  // closing `#` to start the next one, as in `#k0#k1#`.
  const taken = new Set<number>();
  for (const match of text.matchAll(/#k(\d+)(?=#)/g)) taken.add(Number(match[1]));
  let n = 0;
  while (taken.has(n)) n++;
  return `#k${n}#`;
}

type Container = JsonValue[] | { [key: string]: JsonValue };

/**
 * The value with each stand-in key replaced by the key it stands for, built
 * without recursion: a text may nest as deep as JSON.parse allows.
 */
function restoreKeys(root: JsonValue, prefix: string, keys: readonly string[]): JsonValue {
  const keyOf = (stand: string): string => (stand.startsWith(prefix) ? keys[Number(stand.slice(prefix.length))] : stand);
  const copy = (value: JsonValue): JsonValue => {
    if (Array.isArray(value)) return new Array<JsonValue>(value.length);
    if (value !== null && typeof value === 'object') return {};
    return value;
  };
  const out = copy(root);
  const work: Array<readonly [JsonValue, Container]> = [];
  if (out !== null && typeof out === 'object') work.push([root, out]);
  for (let item = work.pop(); item; item = work.pop()) {
    const [from, to] = item;
    if (Array.isArray(from)) {
      const list = to as JsonValue[];
      from.forEach((value, index) => {
        const made = copy(value);
        list[index] = made;
        if (made !== null && typeof made === 'object') work.push([value, made]);
      });
      continue;
    }
    const record = to as { [key: string]: JsonValue };
    for (const [stand, value] of Object.entries(from as { [key: string]: JsonValue })) {
      const made = copy(value);
      Object.defineProperty(record, keyOf(stand), { value: made, enumerable: true, writable: true, configurable: true });
      if (made !== null && typeof made === 'object') work.push([value, made]);
    }
  }
  return out;
}

/** JSON.parse, with every key read as it is written. Throws as JSON.parse does. */
export function parseJsonExactly(text: string): JsonValue {
  const parsed = JSON.parse(text) as JsonValue;
  if (!text.includes('\\')) return parsed;
  const { spans, escaped } = keySpans(text);
  if (!escaped) return parsed;
  const prefix = unusedPrefix(text);
  const keys: string[] = [];
  const parts: string[] = [];
  let at = 0;
  for (const [start, end] of spans) {
    parts.push(text.slice(at, start), JSON.stringify(`${prefix}${keys.length}`));
    keys.push(JSON.parse(text.slice(start, end)) as string);
    at = end;
  }
  parts.push(text.slice(at));
  return restoreKeys(JSON.parse(parts.join('')) as JsonValue, prefix, keys);
}
