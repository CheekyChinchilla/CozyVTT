/**
 * Small helpers the Game Systems tab writes its sentences with: a number
 * with its noun, and a list of things in words.
 */

/** A number with its noun, the one form for 1 and the other for any other number. */
export const count = (n: number, one: string, many: string): string => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** The entries as one phrase: "a", "a and b", "a, b and c". */
export function joinAnd(entries: readonly string[]): string {
  if (entries.length <= 1) return entries.join('');
  return `${entries.slice(0, -1).join(', ')} and ${entries[entries.length - 1]}`;
}

/** What is counted, in words: "5 characters and 1 character template". A kind with none is left out; empty where every kind has none. */
export function countList(kinds: readonly (readonly [number, string, string])[]): string {
  return joinAnd(kinds.filter(([n]) => n > 0).map(([n, one, many]) => count(n, one, many)));
}
