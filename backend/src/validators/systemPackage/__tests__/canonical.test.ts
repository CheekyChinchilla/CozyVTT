import { createHash } from 'crypto';
import { canonicalJson, canonicalWithChecksum, definitionChecksum, packageChecksum, type JsonValue } from '../canonical';
import { PACKAGE_CHECKSUM_PATTERN } from '../../game-systems/sheetLimits';

describe('canonicalJson', () => {
  it('sorts the keys of every object and writes no whitespace', () => {
    expect(canonicalJson({ b: [1, { z: null, a: true }], a: 'x' })).toBe('{"a":"x","b":[1,{"a":true,"z":null}]}');
  });

  it('keeps the order of a list', () => {
    expect(canonicalJson([3, 1, 2])).toBe('[3,1,2]');
  });

  it('gives the same text whatever the key order', () => {
    const one = JSON.parse('{"name":"A","sheet":{"sections":[{"id":"a","title":"T"}],"nameField":"n"}}') as JsonValue;
    const other = JSON.parse('{ "sheet": { "nameField": "n", "sections": [ { "title": "T", "id": "a" } ] },\n "name": "A" }') as JsonValue;
    expect(canonicalJson(one)).toBe(canonicalJson(other));
  });

  it('writes a number one way however the file wrote it', () => {
    expect(canonicalJson(JSON.parse('[1.0, 1e0, 10e-1, -0, 0.50]') as JsonValue)).toBe('[1,1,1,0,0.5]');
  });

  it('leaves text as it is: two spellings of one letter stay two texts', () => {
    const composed = canonicalJson('\u00e9');
    const decomposed = canonicalJson('e\u0301');
    expect(composed).not.toBe(decomposed);
    expect(JSON.parse(composed)).toBe('\u00e9');
    expect(JSON.parse(decomposed)).toBe('e\u0301');
  });

  it('tells apart values that only look alike', () => {
    const texts = [1, '1', true, 'true', null, 'null', [], {}, [[]], [{}], '', { a: 1 }, { a: '1' }, [1, 2], [12], ['1,2']]
      .map((value) => canonicalJson(value as JsonValue));
    expect(new Set(texts).size).toBe(texts.length);
  });

  it('reads a key named like a built-in property as any other key', () => {
    const value = JSON.parse('{"toString":1,"constructor":2,"__proto__":3,"hasOwnProperty":4}') as JsonValue;
    expect(canonicalJson(value)).toBe('{"__proto__":3,"constructor":2,"hasOwnProperty":4,"toString":1}');
  });

  it('round-trips: parsing the canonical text gives the same canonical text', () => {
    const value: JsonValue = { z: ['a "quoted" \\ line\nbreak', 1.5e-7, -3], a: { y: false, x: null } };
    const text = canonicalJson(value);
    expect(canonicalJson(JSON.parse(text) as JsonValue)).toBe(text);
  });

  it('writes what a writer that sorts and joins the pieces writes, over values made at random', () => {
    /** The text worked out the slow way: every piece kept in a list, joined at the end. */
    const pieces = (value: JsonValue, parts: string[]): void => {
      if (value === null || typeof value !== 'object') {
        parts.push(JSON.stringify(value));
      } else if (Array.isArray(value)) {
        parts.push('[');
        value.forEach((item, index) => {
          if (index > 0) parts.push(',');
          pieces(item, parts);
        });
        parts.push(']');
      } else {
        parts.push('{');
        Object.keys(value).sort().forEach((key, index) => {
          if (index > 0) parts.push(',');
          parts.push(JSON.stringify(key), ':');
          pieces(value[key], parts);
        });
        parts.push('}');
      }
    };
    let state = 5;
    const random = (): number => {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const pick = <T>(from: readonly T[]): T => from[Math.floor(random() * from.length)];
    // Keys that are whole numbers come first in an object whatever order they were put in, and sort as text.
    const keys = ['a', 'b', 'B', '10', '9', '2', '01', '', 'toString', '__proto__', '\u00e9', 'e\u0301', '\u{1f525}', 'a"b', 'a\\b', '\n', 'zz', 'z'];
    const leaves: JsonValue[] = [null, true, false, 0, -0, 1, -1, 1.5, 1e21, 1e-7, 123456789012345680000, '', 'a', '"', '\\', '\n\t', '\u2028', '\u{1f525}', '\ud83d'];
    const value = (depth: number): JsonValue => {
      const roll = random();
      if (depth > 5 || roll < 0.35) return pick(leaves);
      if (roll < 0.6) return Array.from({ length: Math.floor(random() * 5) }, () => value(depth + 1));
      // Parsed from text, as a file's object is, so a key named __proto__ is a key of its own.
      const members = Array.from({ length: Math.floor(random() * 6) }, () => `${JSON.stringify(pick(keys))}:${JSON.stringify(value(depth + 1))}`);
      return JSON.parse(`{${members.join(',')}}`) as JsonValue;
    };
    for (let i = 0; i < 3000; i++) {
      const made = value(0);
      const parts: string[] = [];
      pieces(made, parts);
      expect(canonicalJson(made)).toBe(parts.join(''));
    }
  });

  it('refuses a number that is not finite, wherever it is', () => {
    for (const bad of [Infinity, -Infinity, NaN]) {
      expect(() => canonicalJson(bad)).toThrow(TypeError);
      expect(() => canonicalJson({ a: [1, { b: bad }] })).toThrow(TypeError);
    }
  });
});

describe('canonicalWithChecksum', () => {
  it('gives the canonical text and its checksum', () => {
    const value = { b: 1, a: [true] };
    expect(canonicalWithChecksum(value)).toEqual({ canonical: '{"a":[true],"b":1}', checksum: packageChecksum('{"a":[true],"b":1}') });
  });

  it('remembers the checksum for the object, as definitionChecksum does', () => {
    const value: { a: number } = { a: 1 };
    const { checksum } = canonicalWithChecksum(value);
    // Remembered: asked again once the object has changed, it is the checksum of what it was.
    value.a = 2;
    expect(definitionChecksum(value)).toBe(checksum);
    expect(definitionChecksum({ a: 2 })).not.toBe(checksum);
  });
});

describe('packageChecksum', () => {
  it('is the SHA-256 of the canonical text as UTF-8, in hex', () => {
    expect(packageChecksum('{}')).toBe('44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a');
    expect(packageChecksum('"\u00e9"')).toBe(createHash('sha256').update(Buffer.from('"\u00e9"', 'utf8')).digest('hex'));
  });

  // A character file names the checksum it was exported under, and the page refuses one that is not of this form.
  it('is what a character file is held to', () => {
    for (const text of ['{}', '"\u00e9"', '{"id":"harbour-tales"}']) expect(packageChecksum(text)).toMatch(PACKAGE_CHECKSUM_PATTERN);
  });
});
