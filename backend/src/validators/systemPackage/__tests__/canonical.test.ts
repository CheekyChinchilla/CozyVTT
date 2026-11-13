import { createHash } from 'crypto';
import { canonicalJson, packageChecksum, type JsonValue } from '../canonical';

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
});

describe('packageChecksum', () => {
  it('is the SHA-256 of the canonical text as UTF-8, in hex', () => {
    expect(packageChecksum('{}')).toBe('44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a');
    expect(packageChecksum('"\u00e9"')).toBe(createHash('sha256').update(Buffer.from('"\u00e9"', 'utf8')).digest('hex'));
  });
});
