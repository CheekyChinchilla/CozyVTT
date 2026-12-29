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

/** What is counted in one of two ways: as V8 keeps it, or as a limit on what is stored counts it. */
interface Counting {
  /** What a number, true, false or null takes beside its place. */
  plain: (value: unknown) => number;
  /** What tells the shape of an object with these keys from another's. */
  shape: (keys: readonly string[]) => string;
}

const AS_KEPT: Counting = {
  plain: (value) => (typeof value === 'number' && !isSmall(value) ? NUMBER : 0),
  shape: (keys) => JSON.stringify(keys),
};

const AS_STORED: Counting = {
  plain: (value) => (value === undefined ? 0 : NUMBER),
  shape: (keys) => JSON.stringify([...keys].sort()),
};

/** What a value takes beside its place where it has nothing further in it; null for one that has. */
function bytesOfOne(value: unknown, { plain }: Counting): number | null {
  if (typeof value === 'string') return TEXT + value.length * CHARACTER;
  if (typeof value !== 'object' || value === null) return plain(value);
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return BUFFER + value.byteLength;
  return null;
}

/** What an object with these keys takes, without what is in it. `shapes` are those met before in the same value. */
function bytesOfObject(keys: readonly string[], shapes: Set<string>, counting: Counting): number {
  const named = keys.filter((key) => !IS_NUMERIC_KEY.test(key));
  const bytes = OBJECT + (keys.length - named.length) * NUMERIC_KEY + named.length * (named.length > KEYS_IN_SHAPE ? KEY_IN_TABLE : KEY);
  if (named.length === 0) return bytes;
  const shape = counting.shape(named);
  if (shapes.has(shape)) return bytes;
  shapes.add(shape);
  return named.reduce((sum, key) => sum + KEY_OF_NEW_SHAPE + key.length * CHARACTER, bytes);
}

/** Walked with a list of its own, so data nested however deeply costs no stack. */
function bytesCounted(value: unknown, counting: Counting): number {
  let bytes = 0;
  const shapes = new Set<string>();
  const pending: object[] = [];
  const add = (item: unknown) => {
    const own = bytesOfOne(item, counting);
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
      bytes += bytesOfObject(Object.keys(holder), shapes, counting);
      for (const item of Object.values(holder)) add(item);
    }
  }
  return bytes;
}

export const bytesHeld = (value: unknown): number => bytesCounted(value, AS_KEPT);

/**
 * The same of JSON as it is once it has been stored and read again, for a limit
 * on what is stored. The database keeps the keys of an object in an order of its
 * own, and every number, true, false and null counts alike. So a change that
 * only puts another of those in the place of one never counts as more, and it
 * comes to the same whichever order its keys were sent in. Never less than
 * bytesHeld says of what is read.
 */
export const bytesOnceStored = (value: unknown): number => bytesCounted(value, AS_STORED);

/** What a change keeps of what it was sent with until it is made: that as it came, and the checked copy it is made from. */
export const bytesHeldByChange = (sent: unknown): number => 2 * bytesHeld(sent);
