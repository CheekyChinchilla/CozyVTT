import { jsonRepeatedKeys, walkForRepeatedKeys } from '../jsonRepeatedKeys';

const WIDE = { maxDepth: 32, maxKeys: 10_000, listed: 1000 };
const repeats = (text: string, limits = WIDE): PropertyKey[][] => jsonRepeatedKeys(text, limits);

/** A random number generator that gives the same numbers every run. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('jsonRepeatedKeys', () => {
  it('finds a key written twice in one object, and says where', () => {
    expect(repeats('{"a":1,"a":2}')).toEqual([['a']]);
    expect(repeats('{"a":1,"b":2,"a":3}')).toEqual([['a']]);
    expect(repeats('{"x":{"a":1,"a":2}}')).toEqual([['x', 'a']]);
    expect(repeats('{"x":[{"k":1},{"k":1,"k":2}]}')).toEqual([['x', 1, 'k']]);
    expect(repeats('[[1,2],[3,[{"k":1},4,{"k":1,"j":2,"k":3}]]]')).toEqual([[1, 1, 2, 'k']]);
    expect(repeats(' {\n\t"a" : 1 ,\r\n "a" : 2 } ')).toEqual([['a']]);
  });

  it('finds a key repeated after a value that holds objects and lists of its own', () => {
    expect(repeats('{"a":{"x":[1,{"y":2}]},"b":[{"a":1}],"a":3}')).toEqual([['a']]);
    expect(repeats('{"a":"text","a":{"a":1}}')).toEqual([['a']]);
  });

  it('takes the same key in two objects for two keys', () => {
    expect(repeats('{"a":1,"b":{"a":2}}')).toEqual([]);
    expect(repeats('[{"a":1},{"a":2}]')).toEqual([]);
    expect(repeats('{"x":{"a":1},"y":{"a":2}}')).toEqual([]);
    expect(repeats('{"a":{"a":{"a":1}}}')).toEqual([]);
  });

  it('takes no text that is a value for a key', () => {
    expect(repeats('{"a":"a","b":"a"}')).toEqual([]);
    expect(repeats('["a","a","a"]')).toEqual([]);
    expect(repeats('{"a":["b","b"],"b":"b"}')).toEqual([]);
    expect(repeats('{"a":"\\",\\"a\\":1","b":"{\\"a\\":1,\\"a\\":2}"}')).toEqual([]);
  });

  it('compares keys as they are read: an escape and the character it stands for are one', () => {
    expect(repeats('{"a":1,"\\u0061":2}')).toEqual([['a']]);
    expect(repeats('{"\\u0061":1,"a":2}')).toEqual([['a']]);
    expect(repeats('{"\\u00e9":1,"\\u00E9":2}')).toEqual([['\u00e9']]);
    expect(repeats('{"\\n":1,"\\u000a":2}')).toEqual([['\n']]);
    expect(repeats('{"\\t":1,"\\u0009":2}')).toEqual([['\t']]);
    expect(repeats('{"\\r":1,"\\u000d":2}')).toEqual([['\r']]);
    expect(repeats('{"\\b":1,"\\u0008":2}')).toEqual([['\b']]);
    expect(repeats('{"\\f":1,"\\u000c":2}')).toEqual([['\f']]);
    expect(repeats('{"\\/":1,"/":2}')).toEqual([['/']]);
    expect(repeats('{"\\\\":1,"\\u005c":2}')).toEqual([['\\']]);
    expect(repeats('{"\\"":1,"\\u0022":2}')).toEqual([['"']]);
    expect(repeats('{"ab\\u0063d":1,"abcd":2}')).toEqual([['abcd']]);
  });

  it('reads a symbol written as two escapes as the symbol', () => {
    expect(repeats('{"\\ud83d\\udd25":1,"\u{1f525}":2}')).toEqual([['\u{1f525}']]);
    expect(repeats('{"\u{1f525}":1,"\\uD83D\\uDD25":2}')).toEqual([['\u{1f525}']]);
    // Each half alone is another key, and so are the halves the other way round.
    expect(repeats('{"\\ud83d":1,"\\udd25":2,"\\udd25\\ud83d":3,"\u{1f525}":4}')).toEqual([]);
    expect(repeats('{"\\ud83d":1,"\\ud83d":2}')).toEqual([['\ud83d']]);
  });

  it('keeps apart keys that look alike and are not the same', () => {
    expect(repeats('{"a":1,"A":2}')).toEqual([]);
    expect(repeats('{"a":1,"a ":2," a":3}')).toEqual([]);
    expect(repeats('{"1":1,"01":2,"1.0":3}')).toEqual([]);
    // One symbol, and a letter with a combining mark.
    expect(repeats('{"\u00e9":1,"e\u0301":2}')).toEqual([]);
    // The escape written out as text is six characters, and no escape.
    expect(repeats('{"a":1,"\\\\u0061":2}')).toEqual([]);
    expect(repeats('{"\\\\":1,"\\\\\\\\":2}')).toEqual([]);
    expect(repeats('{"":1," ":2}')).toEqual([]);
    expect(repeats('{"":1,"":2}')).toEqual([['']]);
  });

  it('reads a key that holds quotes, brackets, commas and colons', () => {
    expect(repeats('{"a,\\"b\\":{[":1,"c":2,"a,\\"b\\":{[":3}')).toEqual([['a,"b":{[']]);
    expect(repeats('{"}":1,"]":2,"}":3}')).toEqual([['}']]);
    expect(repeats('{"a\\\\":1,"b":2,"a\\\\":3}')).toEqual([['a\\']]);
  });

  it('takes the names every object answers to for keys like any other', () => {
    expect(repeats('{"__proto__":1,"constructor":2,"toString":3,"hasOwnProperty":4,"valueOf":5}')).toEqual([]);
    expect(repeats('{"__proto__":1,"__proto__":2}')).toEqual([['__proto__']]);
    expect(repeats('{"constructor":1,"toString":2,"constructor":3,"toString":4}')).toEqual([['constructor'], ['toString']]);
  });

  it('names a key once however often it is written, and each key of each object in the order they are met', () => {
    expect(repeats('{"a":1,"a":2,"a":3,"a":4}')).toEqual([['a']]);
    expect(repeats('{"b":{"c":1,"c":2},"a":1,"a":2,"b":3}')).toEqual([['b', 'c'], ['a'], ['b']]);
    expect(repeats('[{"a":1,"a":2},{"a":1,"a":2}]')).toEqual([[0, 'a'], [1, 'a']]);
  });

  it('lists no more than it is asked for', () => {
    const text = `[${Array.from({ length: 20 }, () => '{"a":1,"a":2}').join(',')}]`;
    expect(repeats(text, { ...WIDE, listed: 3 })).toEqual([[0, 'a'], [1, 'a'], [2, 'a']]);
  });

  it('holds no more keys of one object than the most it is given', () => {
    const keys = (count: number) => Array.from({ length: count }, (_, index) => `"k${index}":0`).join(',');
    const limits = { ...WIDE, maxKeys: 5 };
    // The fifth key is still held, so a repeat of it is found.
    expect(repeats(`{${keys(5)},"k4":1}`, limits)).toEqual([['k4']]);
    // The sixth is not: the object is wider than the most, which is the caller's to refuse.
    expect(repeats(`{${keys(6)},"k5":1}`, limits)).toEqual([]);
    expect(repeats(`{${keys(6)},"k0":1}`, limits)).toEqual([['k0']]);
    // The next object starts again.
    expect(repeats(`[{${keys(9)}},{"a":1,"a":2}]`, limits)).toEqual([[1, 'a']]);
  });

  it('keeps the keys of one level from one object to the next, and finds a repeat in each all the same', () => {
    const limits = { ...WIDE, maxKeys: 3 };
    expect(repeats('[{"a":1,"b":2,"c":3},{"a":1,"b":2,"c":3},{"a":1,"b":2,"a":3}]', limits)).toEqual([[2, 'a']]);
    // The second object leaves the level holding six keys, so the third starts from none.
    expect(repeats('[{"a":1,"b":2,"c":3},{"d":1,"e":2,"f":3},{"a":1,"a":2},{"d":1,"d":2}]', limits)).toEqual([[2, 'a'], [3, 'd']]);
    // An object inside does not disturb the one around it.
    expect(repeats('{"a":{"a":1,"b":{"a":2}},"b":[{"a":3}],"a":4}', limits)).toEqual([['a']]);
    expect(repeats('{"a":1,"b":{"a":1,"b":2,"c":3},"c":{"d":1,"e":2,"f":3},"x":{"g":1},"a":2}', limits)).toEqual([['a']]);
  });

  describe('holds', () => {
    const held = (text: string, limits: typeof WIDE): number => walkForRepeatedKeys(text, limits).mostKeysHeld;
    const object = (count: number, name: (index: number) => string, value = '0') =>
      `{${Array.from({ length: count }, (_, index) => `"${name(index)}":${value}`).join(',')}}`;

    it('one entry a key for rows that all write the same keys', () => {
      const rows = `[${Array.from({ length: 5000 }, () => object(40, (index) => `c${index}`)).join(',')}]`;
      expect(held(rows, { ...WIDE, maxKeys: 1100 })).toBe(40);
    });

    it('no more than the most keys of an object for one wider than that', () => {
      expect(held(object(50_000, (index) => `k${index}`), { ...WIDE, maxKeys: 1100 })).toBe(1100);
    });

    it('no more than twice the most keys of an object at one level, however many objects with keys of their own follow one another', () => {
      let next = 0;
      const rows = `[${Array.from({ length: 200 }, () => object(700, () => `k${next++}`)).join(',')}]`;
      const limits = { ...WIDE, maxKeys: 1100 };
      // 700, then 1,400, which is over the most, so the third object starts from none.
      expect(held(rows, limits)).toBe(1400);
      expect(held(rows, limits)).toBeLessThanOrEqual(2 * limits.maxKeys);
    });

    it('no more than twice the most keys of an object for each level, with every level full', () => {
      const limits = { maxDepth: 6, maxKeys: 50, listed: 10 };
      let next = 0;
      // A list of two objects of 50 keys of their own, the second holding the next such list, three deep: six levels.
      const level = (depth: number): string => {
        const first = object(50, () => `k${next++}`);
        const inner = depth < 2 ? `,"n":${level(depth + 1)}` : '';
        return `[${first},${object(49, () => `k${next++}`).slice(0, -1)}${inner}}]`;
      };
      const text = level(0);
      const most = held(text, limits);
      // Lists take every other level, so three levels hold objects.
      expect(most).toBe(3 * 100 - 1);
      expect(most).toBeLessThanOrEqual(limits.maxDepth * 2 * limits.maxKeys);
    });

    it('within its bound over text written at random', () => {
      const random = seeded(21);
      const pieces = ['{', '}', '[', ']', ',', ':', '"a"', '"b":', '"c":1', '"d"', '{"e":1', '"\\u0066":2', '1'];
      const limits = { maxDepth: 5, maxKeys: 3, listed: 1000 };
      for (let i = 0; i < 3000; i++) {
        const text = Array.from({ length: Math.floor(random() * 200) }, () => pieces[Math.floor(random() * pieces.length)]).join('');
        expect(held(text, limits)).toBeLessThanOrEqual(limits.maxDepth * 2 * limits.maxKeys);
      }
    });
  });

  it('goes no deeper than it is told, and gives up there', () => {
    const limits = { ...WIDE, maxDepth: 3 };
    expect(repeats('[[{"a":1,"a":2}]]', limits)).toEqual([[0, 0, 'a']]);
    expect(repeats('[[[{"a":1,"a":2}]]]', limits)).toEqual([]);
    // Closers with nothing open do not make room for more.
    expect(repeats(']]]]]]]][[[{"a":1,"a":2}]]]', limits)).toEqual([]);
    expect(repeats(`${'}'.repeat(100)}${'{"a":'.repeat(100)}1`, WIDE)).toEqual([]);
  });

  it('never throws and always ends, whatever the text', () => {
    const random = seeded(7);
    const pieces = ['{', '}', '[', ']', ',', ':', '"', '\\', '\\u', '\\u00', '\\ud83d', 'a', '1', ' ', '\n', '"a"', '"a":', 'true', '\u{1f525}', '\\"'];
    for (let i = 0; i < 5000; i++) {
      const text = Array.from({ length: Math.floor(random() * 40) }, () => pieces[Math.floor(random() * pieces.length)]).join('');
      expect(Array.isArray(repeats(text))).toBe(true);
    }
    const whole = '{"a":[1,{"b\\u0062":2,"bb":3}],"\\ud83d\\udd25":"x","a":4}';
    for (let cut = 0; cut <= whole.length; cut++) expect(Array.isArray(repeats(whole.slice(0, cut)))).toBe(true);
  });

  describe('over JSON written at random', () => {
    type Node =
      | { kind: 'leaf'; text: string }
      | { kind: 'list'; items: Node[] }
      | { kind: 'object'; members: [string, Node][] };

    // Few keys, so they repeat by chance; many of them near one another, or awkward to read.
    const KEYS = [
      'a', 'A', 'b', 'a ', 'ab', '', '0', '00', '\u00e9', 'e\u0301', '\u{1f525}', '\u{1f525}a', '\ud83d', '\udd25', '"', '\\', '/', '\n', '\t',
      'a"b', '{', '}', '[', ']', ',', ':', '__proto__', 'constructor', 'toString', 'k\\u0061', 'ka', 'u0061', '\\"', '\u2028', '\u0000',
    ];
    const LEAVES = ['0', '-1.5e3', 'true', 'false', 'null', '""', '"a"', '"\\"a\\":1,\\"a\\":2"', '"{[,:"', '"\\\\"', '"\\ud83d\\udd25"', '"\u00e9"'];
    const SHORT: Record<number, string> = { 0x22: '\\"', 0x5c: '\\\\', 0x2f: '\\/', 0x08: '\\b', 0x0c: '\\f', 0x0a: '\\n', 0x0d: '\\r', 0x09: '\\t' };

    function generator(seed: number, keyPool: readonly string[] = KEYS) {
      const random = seeded(seed);
      const pick = <T>(from: readonly T[]): T => from[Math.floor(random() * from.length)];
      const gap = (): string => pick(['', '', '', ' ', '\n', '\t', ' \r\n ']);
      const hex = (unit: number): string => {
        const digits = unit.toString(16).padStart(4, '0');
        return `\\u${random() < 0.5 ? digits : digits.toUpperCase()}`;
      };

      /** A key as JSON text, each character written plainly or as one of its escapes. */
      const written = (key: string): string => {
        let text = '"';
        for (const symbol of key) {
          const unit = symbol.charCodeAt(0);
          const lone = symbol.length === 1 && unit >= 0xd800 && unit <= 0xdfff;
          const mustEscape = unit === 0x22 || unit === 0x5c || unit < 0x20 || lone;
          const roll = random();
          if (!mustEscape && roll < 0.5) text += symbol;
          else if (symbol.length === 1 && SHORT[unit] !== undefined && roll < 0.8) text += SHORT[unit];
          else for (let i = 0; i < symbol.length; i++) text += hex(symbol.charCodeAt(i));
        }
        return `${text}"`;
      };

      const node = (depth: number, unique: boolean): Node => {
        const roll = random();
        if (depth >= 5 || roll < 0.3) return { kind: 'leaf', text: pick(LEAVES) };
        if (roll < 0.5) return { kind: 'list', items: Array.from({ length: Math.floor(random() * 4) }, () => node(depth + 1, unique)) };
        let keys = Array.from({ length: Math.floor(random() * 7) }, () => pick(keyPool));
        if (unique) keys = [...new Set(keys)];
        return { kind: 'object', members: keys.map((key) => [key, node(depth + 1, unique)]) };
      };

      const text = (value: Node): string => {
        if (value.kind === 'leaf') return value.text;
        if (value.kind === 'list') return `[${gap()}${value.items.map((item) => `${text(item)}${gap()}`).join(`,${gap()}`)}]`;
        return `{${gap()}${value.members.map(([key, item]) => `${written(key)}${gap()}:${gap()}${text(item)}${gap()}`).join(`,${gap()}`)}}`;
      };

      return { node, text, random };
    }

    /** Where each key is first repeated, in the order the text meets them: worked out from what was written, not from the text. */
    function expected(value: Node, path: PropertyKey[], found: PropertyKey[][]): void {
      if (value.kind === 'list') value.items.forEach((item, index) => expected(item, [...path, index], found));
      if (value.kind !== 'object') return;
      const seen = new Map<string, number>();
      for (const [key, item] of value.members) {
        const times = (seen.get(key) ?? 0) + 1;
        seen.set(key, times);
        if (times === 2) found.push([...path, key]);
        expected(item, [...path, key], found);
      }
    }

    const membersWritten = (value: Node): number => {
      if (value.kind === 'leaf') return 0;
      if (value.kind === 'list') return value.items.reduce((sum, item) => sum + membersWritten(item), 0);
      return value.members.reduce((sum, [, item]) => sum + 1 + membersWritten(item), 0);
    };

    /** How many keys of the text JSON.parse kept, but for those inside a value a later key of the same name replaced. */
    const membersKept = (value: unknown): number => {
      if (value === null || typeof value !== 'object') return 0;
      if (Array.isArray(value)) return value.reduce<number>((sum, item) => sum + membersKept(item), 0);
      return Object.keys(value).reduce((sum, key) => sum + 1 + membersKept((value as Record<string, unknown>)[key]), 0);
    };

    it('finds exactly the repeats that were written, where they were written', () => {
      let withRepeats = 0;
      let without = 0;
      for (let seed = 1; seed <= 4000; seed++) {
        const { node, text, random } = generator(seed);
        const value = node(0, random() < 0.4);
        const json = text(value);
        const wanted: PropertyKey[][] = [];
        expected(value, [], wanted);
        expect({ json, found: repeats(json) }).toEqual({ json, found: wanted });
        if (wanted.length > 0) withRepeats++;
        else without++;
      }
      // Both kinds were tried, in number.
      expect(withRepeats).toBeGreaterThan(500);
      expect(without).toBeGreaterThan(500);
    });

    /**
     * JSON.parse is trusted for a key only where no key of the run holds a
     * backslash: once it has read such a key, the JSON.parse of the Node
     * these tests run on can take a later key written with an escape for
     * it. Escapes are still written here, for every other character.
     */
    const NO_BACKSLASH = KEYS.filter((key) => !key.includes('\\'));

    it('says a key repeats exactly when JSON.parse keeps fewer keys than the text wrote', () => {
      let lost = 0;
      for (let seed = 5001; seed <= 9000; seed++) {
        const { node, text, random } = generator(seed, NO_BACKSLASH);
        const value = node(0, random() < 0.4);
        const json = text(value);
        // Every text is JSON, or the comparison says nothing.
        const kept = membersKept(JSON.parse(json));
        const wrote = membersWritten(value);
        expect(kept).toBeLessThanOrEqual(wrote);
        expect({ json, repeats: repeats(json).length > 0 }).toEqual({ json, repeats: kept < wrote });
        if (kept < wrote) lost++;
      }
      expect(lost).toBeGreaterThan(500);
    });

    it('reads each key as JSON.parse reads the same text as a value', () => {
      const { random } = generator(11);
      const escapeOf = (symbol: string): string => {
        let escapes = '';
        for (let at = 0; at < symbol.length; at++) escapes += `\\u${symbol.charCodeAt(at).toString(16).padStart(4, '0')}`;
        return escapes;
      };
      for (const key of KEYS) {
        for (let i = 0; i < 20; i++) {
          /** The key as JSON writes it, each character plainly where it may be and the coin says so. */
          const source = (plainly: () => boolean): string => [...key].map((symbol) => {
            const unit = symbol.charCodeAt(0);
            const mayBePlain = unit !== 0x22 && unit !== 0x5c && unit >= 0x20 && !(symbol.length === 1 && unit >= 0xd800 && unit <= 0xdfff);
            if (mayBePlain && plainly()) return symbol;
            return SHORT[unit] !== undefined && plainly() ? SHORT[unit] : escapeOf(symbol);
          }).join('');
          const [first, second] = [source(() => random() < 0.5), source(() => random() < 0.5)];
          expect(JSON.parse(`"${first}"`)).toBe(key);
          expect(JSON.parse(`"${second}"`)).toBe(key);
          expect(repeats(`{"${first}":1,"${second}":2}`)).toEqual([[key]]);
        }
      }
    });
  });
});
