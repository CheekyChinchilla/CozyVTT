/**
 * One text for one game system package, and its checksum.
 *
 * Two files that differ only in the order of their keys, their whitespace or
 * the way they write a number (1.0 for 1) hold the same package, and get the
 * same canonical text and so the same checksum. Text is left exactly as the
 * file has it: no Unicode normalisation, so two spellings of one letter are
 * two different packages.
 */

import { createHash } from 'crypto';

/** A value as JSON.parse gives one. */
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

function write(value: JsonValue, parts: string[]): void {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    parts.push(JSON.stringify(value));
  } else if (typeof value === 'number') {
    // JSON has no way to write these, and JSON.stringify writes null in
    // their place, which would give two different values one text.
    if (!Number.isFinite(value)) throw new TypeError('A number that is not finite has no canonical text');
    parts.push(JSON.stringify(value));
  } else if (Array.isArray(value)) {
    parts.push('[');
    value.forEach((item, index) => {
      if (index > 0) parts.push(',');
      write(item, parts);
    });
    parts.push(']');
  } else {
    parts.push('{');
    // Own keys only, in code unit order, so the text does not depend on the
    // order the file wrote them in.
    Object.keys(value).sort().forEach((key, index) => {
      if (index > 0) parts.push(',');
      parts.push(JSON.stringify(key), ':');
      write(value[key], parts);
    });
    parts.push('}');
  }
}

/**
 * `value` as JSON with the keys of every object sorted and no whitespace.
 *
 * It walks as deep as the value nests, so it is given what the package
 * reader has already held to its nesting limit. A number that is not finite
 * throws; the reader refuses a file holding one before it gets here.
 */
export function canonicalJson(value: JsonValue): string {
  const parts: string[] = [];
  write(value, parts);
  return parts.join('');
}

/** The SHA-256 of a package's canonical text, in hex. */
export function packageChecksum(canonical: string): string {
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

/** The checksum worked out for each package object, so it is worked out once. */
const checksums = new WeakMap<object, string>();

/**
 * The checksum of a package held in memory: that of its canonical text, as
 * the reader gives for the file it came from. It is worked out from the
 * package itself and remembered for that object, so a caller cannot hand in
 * a checksum that is another package's, and asking again costs nothing. A
 * package is not changed once it is read; one that is has the checksum of
 * what it was. Throws for a value that has no canonical text.
 */
export function definitionChecksum(definition: object): string {
  const known = checksums.get(definition);
  if (known !== undefined) return known;
  const checksum = packageChecksum(canonicalJson(definition as JsonValue));
  checksums.set(definition, checksum);
  return checksum;
}
