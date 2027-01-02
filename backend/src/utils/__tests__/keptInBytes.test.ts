/** What is kept because it may be asked for again takes so many bytes together and no more. */

import { keptInBytes } from '../keptInBytes';

/** Keeps things by name, and says which are there still. */
function shelf(atMostBytes: number) {
  const kept = keptInBytes({ atMostBytes });
  const there = new Set<string>();
  const put = (name: string, bytes: number) => {
    there.add(name);
    return kept.keep(bytes, () => { there.delete(name); });
  };
  return { put, there: () => [...there].join(' '), bytes: () => kept.bytes() };
}

it('lets go of what was kept first, once all of it takes more than there is room for', () => {
  const { put, there, bytes } = shelf(100);
  put('a', 40);
  put('b', 40);
  expect([there(), bytes()]).toEqual(['a b', 80]);
  put('c', 30);
  expect([there(), bytes()]).toEqual(['b c', 70]);
  put('d', 95);
  expect([there(), bytes()]).toEqual(['d', 95]);
});

it('keeps the newest whatever it takes, and that alone', () => {
  const { put, there, bytes } = shelf(100);
  put('a', 10);
  put('large', 500);
  expect([there(), bytes()]).toEqual(['large', 500]);
  put('b', 10);
  expect([there(), bytes()]).toEqual(['b', 10]);
});

it('counts one no more that was taken out, or let go, and takes it out once', () => {
  const { put, there, bytes } = shelf(100);
  const forgetA = put('a', 60);
  const forgetB = put('b', 30);
  forgetB();
  forgetB();
  expect(bytes()).toBe(60);
  put('c', 80);
  expect(there()).toBe('b c');
  forgetA();
  expect(bytes()).toBe(80);
});
