/**
 * How many bytes a value takes in the server's memory: JSON as a client sent
 * it, or something made of the same kinds of value. A megabyte of text may take
 * twenty-eight once it is read, where it is lists inside lists, so what is held
 * is counted by what it became. Never less than V8 takes for it, whatever its
 * shape (bytesHeld.test.ts measures both), and up to three or four times as
 * much where V8 finds a shorter way: a limit may only err to that side.
 */

import { heapCosts } from './heapCosts';

const {
  OBJECT, KEY, KEY_OF_NEW_SHAPE, KEYS_IN_SHAPE, KEY_IN_TABLE, NUMERIC_KEY, IS_NUMERIC_KEY, LIST, SLOT, TABLE, ENTRY, BUFFER, TEXT, CHARACTER, NUMBER,
} = heapCosts;

const isSmall = (value: number): boolean => Number.isInteger(value) && Math.abs(value) < 2 ** 31 && !Object.is(value, -0);

/** What a value takes beside its place where it has nothing further in it; null for one that has. */
function bytesOfOne(value: unknown): number | null {
  if (typeof value === 'string') return TEXT + value.length * CHARACTER;
  if (typeof value === 'number') return isSmall(value) ? 0 : NUMBER;
  if (typeof value !== 'object' || value === null) return 0;
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return BUFFER + value.byteLength;
  return null;
}

/** What an object with these keys takes, without what is in it. `shapes` are those met before in the same value. */
function bytesOfObject(keys: readonly string[], shapes: Set<string>): number {
  const named = keys.filter((key) => !IS_NUMERIC_KEY.test(key));
  const bytes = OBJECT + (keys.length - named.length) * NUMERIC_KEY + named.length * (named.length > KEYS_IN_SHAPE ? KEY_IN_TABLE : KEY);
  if (named.length === 0) return bytes;
  const shape = JSON.stringify(named);
  if (shapes.has(shape)) return bytes;
  shapes.add(shape);
  return named.reduce((sum, key) => sum + KEY_OF_NEW_SHAPE + key.length * CHARACTER, bytes);
}

/** Walked with a list of its own, so data nested however deeply costs no stack. */
export function bytesHeld(value: unknown): number {
  let bytes = 0;
  const shapes = new Set<string>();
  const pending: object[] = [];
  const add = (item: unknown) => {
    const own = bytesOfOne(item);
    if (own !== null) bytes += own;
    else if (typeof item === 'object' && item !== null) pending.push(item);
  };
  add(value);
  for (let holder = pending.pop(); holder !== undefined; holder = pending.pop()) {
    if (Array.isArray(holder)) {
      bytes += LIST + holder.length * SLOT;
      for (const item of holder) add(item);
    } else if (holder instanceof Set || holder instanceof Map) {
      bytes += TABLE + holder.size * ENTRY;
      for (const [key, item] of holder.entries()) {
        add(key);
        if (item !== key) add(item);
      }
    } else {
      bytes += bytesOfObject(Object.keys(holder), shapes);
      for (const item of Object.values(holder)) add(item);
    }
  }
  return bytes;
}

/** What a change keeps of what it was sent with until it is made: that as it came, and the checked copy it is made from. */
export const bytesHeldByChange = (sent: unknown): number => 2 * bytesHeld(sent);
