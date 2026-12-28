/**
 * About how many bytes a value takes in the server's memory: JSON as a client
 * sent it, or something made of the same kinds of value. A text of a million
 * bytes may take twenty times that once it is read, where it is made of empty
 * objects, so what is held is counted by what it became. A little over what
 * V8 takes for most, and near enough for a limit.
 */

/** An object with nothing in it, and each key's share of one, which may have a shape no other has. */
const OBJECT = 56;
const KEY = 32;
/** A list, a set or a buffer with nothing in it, and one place in a list. */
const LIST = 32;
const SLOT = 8;
/** A text with nothing in it, and a character of one. */
const TEXT = 24;
const CHARACTER = 2;
/** A number that is not a small whole one, which goes in its place. */
const NUMBER = 16;

/** What a value takes beside its place where it has nothing further in it; null for one that has. */
function bytesOfOne(value: unknown): number | null {
  if (typeof value === 'string') return TEXT + value.length * CHARACTER;
  if (typeof value === 'number') return Number.isInteger(value) && Math.abs(value) < 2 ** 31 ? 0 : NUMBER;
  if (typeof value !== 'object' || value === null) return 0;
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return LIST + value.byteLength;
  return null;
}

/** Walked with a list of its own, so data nested however deeply costs no stack. */
export function bytesHeld(value: unknown): number {
  let bytes = 0;
  const pending: object[] = [];
  const add = (item: unknown) => {
    const own = bytesOfOne(item);
    if (own !== null) bytes += own;
    else if (typeof item === 'object' && item !== null) pending.push(item);
  };
  add(value);
  for (let holder = pending.pop(); holder !== undefined; holder = pending.pop()) {
    if (Array.isArray(holder) || holder instanceof Set) {
      bytes += LIST;
      for (const item of holder) {
        bytes += SLOT;
        add(item);
      }
    } else {
      bytes += OBJECT;
      for (const item of Object.values(holder)) {
        bytes += KEY;
        add(item);
      }
    }
  }
  return bytes;
}
