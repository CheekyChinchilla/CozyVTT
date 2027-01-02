/**
 * How many bytes JSON text comes to in the server's memory once it is read,
 * counted on the text before anything reads it: ten megabytes of brackets, a
 * few kilobytes packed, would take three hundred. Never less than V8 takes for
 * it, as bytesHeld.ts counts a value.
 */

import { randomInt } from 'crypto';
import { heapCosts } from './heapCosts';

const { OBJECT, KEY, KEY_OF_NEW_SHAPE, KEYS_IN_SHAPE, KEY_IN_TABLE, NUMERIC_KEY, IS_NUMERIC_KEY, LIST, SLOT, TEXT, NUMBER } = heapCosts;

const [SPACE, QUOTE, BACKSLASH, COMMA, MINUS] = [0x20, 0x22, 0x5c, 0x2c, 0x2d];
const [OPEN_LIST, CLOSE_LIST, OPEN_OBJECT, CLOSE_OBJECT] = [0x5b, 0x5d, 0x7b, 0x7d];
const isDigit = (c: number): boolean => c >= 0x30 && c <= 0x39;
/** A whole number of so many digits always has room in its place. */
const DIGITS_IN_PLACE = 9;

/** The keys an object has had so far, in their order, as one number. Mixed by numbers nobody outside knows, so that no two orders can be made up to come to the same. */
const [MIX_A, MIX_B] = [randomInt(2 ** 31) * 2 + 1, randomInt(2 ** 31) * 2 + 1];
type Shape = readonly [number, number];
const NO_KEYS: Shape = [randomInt(2 ** 32), randomInt(2 ** 32)];

/** The text from `start`, just past its opening quote: where it ends, and what it is made of. */
function textFrom(json: string, start: number): { end: number; isWide: boolean; isEscaped: boolean } {
  let [i, isWide, isEscaped] = [start, false, false];
  for (; i < json.length; i += 1) {
    const c = json.charCodeAt(i);
    if (c === QUOTE) break;
    if (c > 0xff) isWide = true;
    if (c === BACKSLASH) {
      isEscaped = true;
      i += 1;
      if (json[i] === 'u') isWide = true;
    }
  }
  return { end: i, isWide, isEscaped };
}

export interface TextCounted {
  /** Counts the next of the text, which may end after any value, comma or bracket and nowhere else. */
  take(json: string): void;
  bytes(): number;
}

/**
 * A count of text that comes in pieces. Text with a key in it that is written
 * with an escape is read twice over (jsonExact.ts). It counts no further once
 * it is past `atMost`.
 */
export function countOnceRead(atMost = Infinity): TextCounted {
  let bytes = 0;
  let hasEscapedKey = false;
  const shapes = new Set<number>();
  /** The object or list it is in, and those around it. */
  const around: Array<{ isObject: boolean; keys: number; shape: Shape; isAtKey: boolean }> = [];
  const counted = (): number => (hasEscapedKey ? 2 * bytes : bytes);

  const addKey = (json: string, start: number, end: number, isWide: boolean) => {
    const holder = around[around.length - 1];
    holder.isAtKey = false;
    if (end - start <= 10 && IS_NUMERIC_KEY.test(json.slice(start, end))) {
      bytes += NUMERIC_KEY;
      return;
    }
    let [a, b] = holder.shape;
    // With its quotes, so that two keys are not one longer one.
    for (let i = start - 1; i <= end; i += 1) {
      const c = json.charCodeAt(i) + 1;
      a = Math.imul(a ^ c, MIX_A);
      a ^= a >>> 15;
      b = Math.imul(b + c, MIX_B);
      b ^= b >>> 13;
    }
    holder.shape = [a, b];
    holder.keys += 1;
    bytes += holder.keys > KEYS_IN_SHAPE ? KEY_IN_TABLE : KEY;
    if (holder.keys === KEYS_IN_SHAPE + 1) bytes += KEYS_IN_SHAPE * (KEY_IN_TABLE - KEY);
    const shape = (a >>> 0) * 2 ** 21 + (b >>> 11);
    if (shapes.has(shape)) return;
    shapes.add(shape);
    bytes += KEY_OF_NEW_SHAPE + (end - start) * (isWide ? 2 : 1);
  };

  /** The number that begins at `start`: where its last character is. */
  const addNumber = (json: string, start: number): number => {
    let isInPlace = json.charCodeAt(start) !== MINUS;
    let i = start;
    while (i + 1 < json.length) {
      const next = json.charCodeAt(i + 1);
      if (next === COMMA || next === CLOSE_LIST || next === CLOSE_OBJECT || next <= SPACE) break;
      if (!isDigit(next)) isInPlace = false;
      i += 1;
    }
    if (!isInPlace || i - start >= DIGITS_IN_PLACE) bytes += NUMBER;
    return i;
  };

  return {
    bytes: counted,
    take(json) {
      for (let i = 0; i < json.length && counted() <= atMost; i += 1) {
        const c = json.charCodeAt(i);
        if (c === QUOTE) {
          const { end, isWide, isEscaped } = textFrom(json, i + 1);
          if (around.at(-1)?.isAtKey) {
            addKey(json, i + 1, end, isWide);
            hasEscapedKey ||= isEscaped;
          } else {
            bytes += TEXT + (end - i) * (isWide ? 2 : 1);
          }
          i = end;
        } else if (c === OPEN_OBJECT || c === OPEN_LIST) {
          const isObject = c === OPEN_OBJECT;
          // A list's first place, where it has one: the others come with a comma.
          bytes += isObject ? OBJECT : LIST + SLOT;
          around.push({ isObject, keys: 0, shape: NO_KEYS, isAtKey: isObject });
        } else if (c === CLOSE_OBJECT || c === CLOSE_LIST) {
          around.pop();
        } else if (c === COMMA) {
          const holder = around.at(-1);
          if (holder?.isObject) holder.isAtKey = true;
          else bytes += SLOT;
        } else if (c === MINUS || isDigit(c)) {
          i = addNumber(json, i);
        }
      }
    },
  };
}

/** What `json` comes to, or some number past `atMost`. */
export function bytesOnceRead(json: string, atMost = Infinity): number {
  const count = countOnceRead(atMost);
  count.take(json);
  return count.bytes();
}
