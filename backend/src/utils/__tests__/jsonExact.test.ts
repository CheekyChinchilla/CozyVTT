/**
 * parseJsonExactly reads every key as it is written, where JSON.parse in
 * some engines (Node 24, and Node 26 up to 26.11 at least) can read a key
 * written with an escape as one an earlier object held. Newer engines, Node
 * 26.13 among them, read every such key right, and the reader agrees.
 */

import { randomBytes } from 'crypto';
import { parseJsonExactly } from '../jsonExact';
import { timeBudget } from '../../__tests__/helpers/timeBudget';

// Wrapped so a test can choose the bytes the stand-in prefix is drawn from.
jest.mock('crypto', () => {
  const actual = jest.requireActual<typeof import('crypto')>('crypto');
  return { ...actual, randomBytes: jest.fn(actual.randomBytes) };
});
const randomBytesMock = randomBytes as unknown as jest.Mock<Buffer, [number]>;

/** `#k0##k1##k2#...` up to about `bytes` long: every short numbered prefix, one after another. */
function numberedPrefixes(bytes: number): string {
  const parts: string[] = [];
  let size = 0;
  for (let n = 0; size < bytes; n++) {
    const part = `#k${n}#`;
    parts.push(part);
    size += part.length;
  }
  return parts.join('');
}

/** An object with these keys, built so the next text meets them. */
function meet(keys: string[]): void {
  JSON.parse(JSON.stringify(Object.fromEntries(keys.map((k, i) => [k, i]))));
}

/**
 * Whether this runtime's JSON.parse misreads an escaped key: the case the
 * first test below reads, met here with keys of its own. Asked once, as the
 * file loads: after the 20,000 texts below an engine with the flaw can read
 * this one case right.
 */
const JSON_PARSE_MISREADS_ESCAPED_KEYS = (() => {
  meet(['flawCheck', '\\']);
  return Object.keys(JSON.parse('{"flawCheck":0,"\\u0061":1}') as object)[1] !== 'a';
})();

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

  it('reads 20,000 random texts of escaped keys as written, where JSON.parse misreads some on an engine with the flaw', () => {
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
    // Where JSON.parse has the flaw, the texts must reach it, or the test
    // proves nothing; where it reads the known case right, it reads them all.
    if (JSON_PARSE_MISREADS_ESCAPED_KEYS) expect(wrongByJsonParse).toBeGreaterThan(0);
    else expect(wrongByJsonParse).toBe(0);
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

describe('parseJsonExactly on large texts', () => {
  afterEach(() => {
    randomBytesMock.mockReset();
    randomBytesMock.mockImplementation(jest.requireActual<typeof import('crypto')>('crypto').randomBytes);
  });

  it('reads a 1 MB text full of numbered prefixes and one escaped key in under a second', () => {
    const value = numberedPrefixes(1024 * 1024);
    const text = `{"\\u0061":"${value}"}`;
    const started = performance.now();
    const parsed = parseJsonExactly(text);
    expect(performance.now() - started).toBeLessThan(timeBudget(1_000));
    expect(parsed).toEqual({ a: value });
  });

  it('reads a 10 MB text full of numbered prefixes and one escaped key in under 5 seconds', () => {
    const value = numberedPrefixes(10 * 1024 * 1024);
    const text = `{"\\u0061":"${value}"}`;
    const started = performance.now();
    const parsed = parseJsonExactly(text);
    expect(performance.now() - started).toBeLessThan(timeBudget(5_000));
    expect(parsed).toEqual({ a: value });
  }, 30_000);

  it('reads a 10 MB text of 500,000 escaped keys in under 5 seconds', () => {
    const keys = Array.from({ length: 500_000 }, (_, i) => `"\\u0061${i}":${i}`);
    const text = `{${keys.join(',')}}`;
    const started = performance.now();
    const parsed = parseJsonExactly(text) as Record<string, number>;
    expect(performance.now() - started).toBeLessThan(timeBudget(5_000));
    expect(Object.keys(parsed)).toHaveLength(500_000);
    expect(parsed.a499999).toBe(499_999);
  }, 30_000);

  it('reads a text that holds the prefix it draws first, as a key and as a value', () => {
    const drawn = Buffer.alloc(8, 0xab);
    const prefix = `#k${drawn.toString('hex')}#`;
    randomBytesMock.mockReturnValueOnce(drawn);
    const text = `{"${prefix}0":"${prefix}1","\\n":{"${prefix}1":2}}`;
    expect(parseJsonExactly(text)).toEqual({ [`${prefix}0`]: `${prefix}1`, '\n': { [`${prefix}1`]: 2 } });
  });

  it('reads a text that holds every prefix it draws, quickly, when the text is also full of numbered prefixes', () => {
    const drawn = Buffer.alloc(8, 0xcd);
    const prefix = `#k${drawn.toString('hex')}#`;
    randomBytesMock.mockReturnValue(drawn);
    const value = numberedPrefixes(1024 * 1024);
    const text = `{"${prefix}0":"${value}","\\n":{"#k0#":1,"${prefix}":2}}`;
    const started = performance.now();
    const parsed = parseJsonExactly(text);
    expect(performance.now() - started).toBeLessThan(timeBudget(1_000));
    expect(parsed).toEqual({ [`${prefix}0`]: value, '\n': { '#k0#': 1, [prefix]: 2 } });
    expect(randomBytesMock).toHaveBeenCalled();
  });
});
