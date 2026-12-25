/**
 * Prisma JSON accessors.
 *
 * These replace 61 `as any` casts at the database boundary, so what matters is
 * that they assert exactly what those casts asserted and nothing more. In
 * particular they must keep loading blobs written by earlier versions of the
 * app: a self-hosted instance upgrading with years of maps cannot have a typing
 * change reject its data.
 */

import { Prisma } from '@prisma/client';

import {
  changeTokens,
  jsonOrNull,
  readJsonArray,
  readJsonObject,
  readTokens,
  replaceToken,
  toJson,
  tokenPictures,
  withoutTokens,
} from './prisma-json';

describe('array columns', () => {
  const readers = [
    ['readTokens', readTokens],
    ['readJsonArray', readJsonArray],
  ] as const;

  it.each(readers)('%s returns the array as stored', (_name, read) => {
    const stored = [{ id: 'a', position: { x: 0, y: 0 } }, { id: 'b', position: { x: 1, y: 0 } }];
    expect(read(stored as never)).toEqual(stored);
  });

  // The call sites all used `Array.isArray(x) ? x : []`; these reproduce it.
  it.each(readers)('%s falls back to empty for a column never written', (_name, read) => {
    expect(read(null)).toEqual([]);
    expect(read(undefined)).toEqual([]);
  });

  it.each(readers)('%s falls back to empty for a non-array value', (_name, read) => {
    expect(read({} as never)).toEqual([]);
    expect(read('nonsense' as never)).toEqual([]);
    expect(read(42 as never)).toEqual([]);
  });

  it.each(readers)('%s keeps an empty array as empty', (_name, read) => {
    expect(read([] as never)).toEqual([]);
  });

  // Nothing past an id and a position is asked for: a row written by an older
  // version may be missing fields the current type declares, and it still has
  // to load.
  it('does not reject rows that predate a field', () => {
    const legacyToken = [{ id: 'old', name: 'Goblin', position: { x: 2, y: 3 } }]; // no displayMode, no statBlock
    expect(readTokens(legacyToken as never)).toEqual(legacyToken);
  });

  it('returns the stored array itself where nothing is asked of its entries', () => {
    const stored: unknown[] = [{ id: 'a' }];
    expect(readJsonArray(stored)).toBe(stored);
  });
});

// A map's list with entries that are no token between the ones that are.
describe("a map's token list", () => {
  const owl = { id: 'owl', position: { x: 1, y: 2 }, imageUrl: '/api/assets/tokens/owl', controlledBy: 'p1' };
  const fox = { id: 'fox', position: { x: 3, y: 4 } };
  const lost = { id: 'lost', imageUrl: '/api/assets/tokens/lost' };
  const stored = [null, owl, 'owl', 7, [fox], lost, { position: { x: 0, y: 0 } }, fox];

  it('is read as its tokens alone', () => {
    expect(readTokens(stored)).toEqual([owl, fox]);
  });

  it('is written back with everything else in its place', () => {
    expect(changeTokens(stored, (token) => ({ ...token, name: 'Seen' }))).toEqual(
      [null, { ...owl, name: 'Seen' }, 'owl', 7, [fox], lost, { position: { x: 0, y: 0 } }, { ...fox, name: 'Seen' }]);
    const [first] = readTokens([{ ...fox, name: 'Fox, asleep' }]);
    expect(replaceToken(stored, first)).toEqual([...stored.slice(0, -1), first]);
    expect(withoutTokens(stored, new Set(['owl', 'lost']))).toEqual([null, 'owl', 7, [fox], lost, { position: { x: 0, y: 0 } }, fox]);
  });

  it('names a picture by any entry that holds one', () => {
    expect(tokenPictures(stored)).toEqual([
      { imageUrl: '/api/assets/tokens/owl', controlledBy: 'p1' },
      { imageUrl: '/api/assets/tokens/lost', controlledBy: undefined },
    ]);
  });
});

describe('readJsonObject', () => {
  it('returns an indexable record', () => {
    expect(readJsonObject({ sections: [], name: 'x' } as never)).toEqual({ sections: [], name: 'x' });
  });

  it('returns null for null, arrays and primitives', () => {
    expect(readJsonObject(null)).toBeNull();
    expect(readJsonObject(undefined)).toBeNull();
    expect(readJsonObject([] as never)).toBeNull();
    expect(readJsonObject('text' as never)).toBeNull();
  });
});

describe('toJson', () => {
  it('passes the value through untouched', () => {
    const value = { tokens: [{ id: 'a' }], nested: { deep: true } };
    expect(toJson(value)).toBe(value);
  });

  it('does not clone, so a caller writing back what it read stores the same data', () => {
    const tokens = readJsonArray([{ id: 'a' }]);
    expect(toJson(tokens)).toBe(tokens);
  });
});

describe('jsonOrNull', () => {
  // Pre-existing helper, covered here because this file is now the home for the
  // JSON boundary and it had no tests of its own.
  it('passes a present value through', () => {
    const value = { ac: 15 };
    expect(jsonOrNull(value)).toBe(value);
  });

  it('maps null and undefined to the JSON null sentinel', () => {
    // Prisma needs `JsonNull` rather than a bare null to clear a JSON column.
    expect(jsonOrNull(null)).toBe(Prisma.JsonNull);
    expect(jsonOrNull(undefined)).toBe(Prisma.JsonNull);
  });

  it('keeps falsy values that are not null', () => {
    expect(jsonOrNull(0)).toBe(0);
    expect(jsonOrNull('')).toBe('');
    expect(jsonOrNull(false)).toBe(false);
  });
});
