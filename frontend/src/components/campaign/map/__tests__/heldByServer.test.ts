/**
 * What the server holds of a wall or light the page changed: what a refused
 * change is put back to. The tools that use it are in
 * MapCanvasWallLightCaps.test.tsx.
 */

import { describe, it, expect } from 'vitest';
import { HeldByServer, REFUSED } from '../heldByServer';

type Thing = { id: string; at: number };
const thing = (at: number): Thing => ({ id: 'a', at });

describe('HeldByServer', () => {
  it('says nothing is to be put back of a change that was stored', () => {
    const held = new HeldByServer<Thing>();
    held.sent('a', thing(1));
    expect(held.answered('a', thing(2))).toBeUndefined();
  });

  it('is the thing as it was before a change that was refused, null for one that was new', () => {
    const held = new HeldByServer<Thing>();
    held.sent('a', thing(1));
    expect(held.answered('a', REFUSED)).toEqual(thing(1));
    held.sent('a', null);
    expect(held.answered('a', REFUSED)).toBeNull();
  });

  it('waits for the last answer, and is then what the last change stored made it', () => {
    const held = new HeldByServer<Thing>();
    for (const at of [1, 2, 3]) held.sent('a', thing(at));
    expect(held.answered('a', REFUSED)).toBeUndefined();
    expect(held.answered('a', thing(3))).toBeUndefined();
    expect(held.answered('a', REFUSED)).toEqual(thing(3));
  });

  it('is as someone else has made it since, also where the change was stored after that', () => {
    const held = new HeldByServer<Thing>();
    held.sent('a', thing(1));
    held.heard('a', thing(9));
    expect(held.answered('a', REFUSED)).toEqual(thing(9));
    held.sent('a', thing(9));
    held.heard('a', null);
    expect(held.answered('a', thing(2))).toEqual(thing(2));
  });

  it('is as in a whole list that was sent since, or gone where it is not in it', () => {
    const held = new HeldByServer<Thing>();
    held.sent('a', thing(1));
    held.sent('b', { id: 'b', at: 1 });
    held.heardAll([thing(5)]);
    expect(held.answered('a', REFUSED)).toEqual(thing(5));
    expect(held.answered('b', REFUSED)).toBeNull();
  });

  it('knows nothing of a change sent before it was forgotten', () => {
    const held = new HeldByServer<Thing>();
    held.sent('a', thing(1));
    held.reset();
    expect(held.answered('a', REFUSED)).toBeUndefined();
  });
});
