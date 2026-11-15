/**
 * parseJsonExactly reads every key as it is written, where JSON.parse can
 * read a key written with an escape as one an earlier object held.
 */

import { parseJsonExactly } from '../jsonExact';

/** An object with these keys, built so the next text meets them. */
function meet(keys: string[]): void {
  JSON.parse(JSON.stringify(Object.fromEntries(keys.map((k, i) => [k, i]))));
}

describe('parseJsonExactly', () => {
  it('reads an escaped key as itself after an object of the same keys held a backslash there', () => {
    meet(['exactOne', '\\']);
    const text = '{"exactOne":0,"\\u0061":1}';
    expect(Object.keys(parseJsonExactly(text) as object)).toEqual(['exactOne', 'a']);
  });

  it('reads a longer escaped key as itself after an object held its first characters', () => {
    meet(['exactTwo', 'a\\']);
    expect(Object.keys(parseJsonExactly('{"exactTwo":0,"a\\n":1}') as object)).toEqual(['exactTwo', 'a\n']);
  });

  it('agrees with JSON.parse on 20,000 random texts of escaped keys, and JSON.parse misreads some of them', () => {
    const pieces = ['a', 'b', '\\\\', '\\u005c', '\\u0061', '\\/', '\\n', '\\"', 'é', '\\u00e9', '\\t', '1', '\\u0031', '__proto__', '\\u005f_proto__', ':', ' '];
    let seed = 7;
    const next = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
    const key = () => Array.from({ length: 1 + next(5) }, () => pieces[next(pieces.length)]).join('');
    let wrongByJsonParse = 0;
    for (let i = 0; i < 20_000; i++) {
      const objects = Array.from({ length: 2 + next(4) }, () => Array.from({ length: 1 + next(3) }, key));
      const text = `[${objects.map((o) => `{${o.map((k, j) => `"${k}" : {"n":${j}}`).join(',')}}`).join(',')}]`;
      // What each object should hold: each key read on its own, the last value kept.
      const want = objects.map((o) => {
        const m = new Map<string, number>();
        o.forEach((k, j) => m.set(JSON.parse(`"${k}"`) as string, j));
        return m;
      });
      const holds = (got: unknown) => (got as Array<Record<string, { n: number }>>).every((g, i) =>
        Object.keys(g).length === want[i].size && [...want[i]].every(([k, n]) => Object.prototype.hasOwnProperty.call(g, k) && g[k].n === n));
      expect(holds(parseJsonExactly(text))).toBe(true);
      if (!holds(JSON.parse(text))) wrongByJsonParse++;
    }
    // The test means nothing if the parser it guards against reads them all right.
    expect(wrongByJsonParse).toBeGreaterThan(0);
  });

  it('keeps the last value of a key written twice, in the place JSON.parse gives it, a number key included', () => {
    expect(parseJsonExactly('{"b":1,"\\u0031":2,"1":3,"\\u0062":4}')).toEqual(JSON.parse('{"b":1,"1":2,"1":3,"b":4}'));
    expect(Object.keys(parseJsonExactly('{"b":1,"\\u0031":2,"1":3,"\\u0062":4}') as object)).toEqual(['1', 'b']);
  });

  it('makes __proto__ an own key and leaves the prototype alone', () => {
    const value = parseJsonExactly('{"\\u005f_proto__":{"polluted":true}}') as Record<string, unknown>;
    expect(Object.prototype.hasOwnProperty.call(value, '__proto__')).toBe(true);
    expect(Object.getPrototypeOf(value)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('refuses what JSON.parse refuses, a bad escape in a key included', () => {
    for (const text of ['{"\\q":1}', '{"a\\u12":1}', '{"\\n":1', '{"\\n" 1}', '']) {
      expect(() => JSON.parse(text)).toThrow(SyntaxError);
      expect(() => parseJsonExactly(text)).toThrow(SyntaxError);
    }
  });

  it('leaves string values as JSON.parse reads them, a value that looks like a key included', () => {
    const text = '{"k":"\\u0061:","l":["\\"x\\":",":"],"\\n":"\\\\"}';
    expect(parseJsonExactly(text)).toEqual({ k: 'a:', l: ['"x":', ':'], '\n': '\\' });
  });

  it('reads a text nested 100,000 deep with an escaped key', () => {
    const depth = 100_000;
    const text = `${'['.repeat(depth)}{"\\n":1}${']'.repeat(depth)}`;
    let value = parseJsonExactly(text);
    for (let i = 0; i < depth; i++) value = (value as unknown[])[0] as typeof value;
    expect(value).toEqual({ '\n': 1 });
  });

  it('answers a text with no escaped key with what JSON.parse answers', () => {
    for (const text of ['{"a":[1,{"b":"\\n"}]}', '[]', '"x"', '3', 'null']) expect(parseJsonExactly(text)).toEqual(JSON.parse(text));
  });
});
