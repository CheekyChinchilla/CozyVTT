import { describe, it, expect } from 'vitest';
import { carriedDistance, carriedSquare, heldDrawnAt, releaseHeldToken } from '../tokenHold';

describe('releaseHeldToken', () => {
  it('names the square the token was picked up from, not wherever the cursor went', () => {
    const held = { id: 'tok-1', position: { x: 8, y: 6 } };
    expect(releaseHeldToken(held, 'map-1')).toEqual({ tokenId: 'tok-1', mapId: 'map-1', x: 8, y: 6 });
  });
});

describe('where a held token is drawn', () => {
  const map = { width: 10, height: 8, gridType: 'square' as const };
  const one = { position: { x: 3, y: 4 }, size: { width: 1, height: 1 } };
  const big = { position: { x: 3, y: 4 }, size: { width: 2, height: 2 } };

  // A finger lifted, or a pen out of range: nothing is carrying it, and it
  // stays drawn where it stands.
  it('is its own square while no pointer carries it', () => {
    expect(heldDrawnAt(one, null, map)).toEqual({ x: 3, y: 4 });
    expect(heldDrawnAt(big, null, map)).toEqual({ x: 3, y: 4 });
  });

  it("is the carrying pointer's square less the square of the token it was taken by", () => {
    // Taken by its top-right square, (4, 5), and carried to (7, 2).
    expect(heldDrawnAt(big, { square: { x: 7, y: 2 }, offset: { x: 1, y: 1 } }, map)).toEqual({ x: 6, y: 1 });
    expect(heldDrawnAt(one, { square: { x: 0, y: 7 }, offset: { x: 0, y: 0 } }, map)).toEqual({ x: 0, y: 7 });
  });

  // Taken by its top-right square near the left or bottom edge, or by its
  // bottom-left square near the right or top edge, a two-square token would
  // hang half off the map.
  it.each([
    ['left', { x: 0, y: 3 }, { x: 1, y: 1 }, { x: 0, y: 2 }],
    ['bottom', { x: 4, y: 0 }, { x: 1, y: 1 }, { x: 3, y: 0 }],
    ['right', { x: 9, y: 3 }, { x: 0, y: 0 }, { x: 8, y: 3 }],
    ['top', { x: 4, y: 7 }, { x: 0, y: 0 }, { x: 4, y: 6 }],
  ])('keeps a two-square token whole on the map at the %s edge', (_edge, square, offset, drawn) => {
    expect(heldDrawnAt(big, { square, offset }, map)).toEqual(drawn);
    expect(carriedSquare({ square, offset }, big.size, map)).toEqual(drawn);
  });
});

// The readout in the map's lower left while a token is held: from the square
// it was picked up from to the square it would be put down on.
describe('how far a held token has come', () => {
  const map = { width: 10, height: 8, feetPerSquare: 5, distancePerCell: null, distanceUnit: 'ft' as const, diagonalRule: 'flat' as const, gridType: 'square' as const };
  const one = { position: { x: 3, y: 4 }, size: { width: 1, height: 1 } };
  const big = { position: { x: 3, y: 4 }, size: { width: 2, height: 2 } };

  it('is nothing while no pointer carries it, as after a tap that took it up', () => {
    expect(carriedDistance(one, null, map)).toEqual({ squares: 0, distance: 0, unit: 'ft' });
  });

  it('runs from its own square to where it would be put down', () => {
    expect(carriedDistance(one, { square: { x: 6, y: 2 }, offset: { x: 0, y: 0 } }, map)).toEqual({ squares: 3, distance: 15, unit: 'ft' });
    // Taken by its top-right square and carried to (7, 2): it would stand on (6, 1).
    expect(carriedDistance(big, { square: { x: 7, y: 2 }, offset: { x: 1, y: 1 } }, map)).toEqual({ squares: 3, distance: 15, unit: 'ft' });
  });

  it("prices diagonals by the map's rule and its Grid Scale", () => {
    const carrier = { square: { x: 6, y: 1 }, offset: { x: 0, y: 0 } };
    expect(carriedDistance(one, carrier, { ...map, diagonalRule: 'alternating' })).toEqual({ squares: 3, distance: 20, unit: 'ft' });
    expect(carriedDistance(one, carrier, { ...map, feetPerSquare: 10, diagonalRule: 'alternating' })).toEqual({ squares: 3, distance: 40, unit: 'ft' });
  });

  it('stops where the token is kept whole on the map', () => {
    expect(carriedDistance(big, { square: { x: 9, y: 4 }, offset: { x: 0, y: 0 } }, map)).toEqual({ squares: 5, distance: 25, unit: 'ft' });
  });
});

describe('how far a held token has come on a map of hexes', () => {
  const map = { width: 20, height: 15, feetPerSquare: 5, distancePerCell: null, distanceUnit: 'ft' as const, diagonalRule: 'flat' as const, gridType: 'hex-rows' as const };
  const one = { width: 1, height: 1 };
  const middle = { x: 0.5, y: 0.5 };
  const hexes = (n: number) => ({ squares: null, hexes: n, distance: n * 5, unit: 'ft' });

  it('is the hexes from the one it stands on to the one under the pointer', () => {
    const held = { position: { x: 3, y: 10.459 }, size: one };
    expect(carriedDistance(held, null, map)).toEqual(hexes(0));
    expect(carriedDistance(held, { square: { x: 3.7, y: 11.2 }, offset: middle }, map)).toEqual(hexes(0));
    expect(carriedDistance(held, { square: { x: 6.2, y: 11.7 }, offset: middle }, map)).toEqual(hexes(3));
  });

  // Left between hexes when the map was changed to them: its card names a hex, and that is where it starts.
  it('starts from the hex a token off the hexes is counted from', () => {
    const between = { position: { x: 3, y: 11.009 }, size: one };
    expect(carriedDistance(between, null, map)).toEqual(hexes(0));
    expect(carriedDistance(between, { square: { x: 3.5, y: 11.509 }, offset: middle }, map)).toEqual(hexes(0));
    expect(carriedDistance(between, { square: { x: 4.5, y: 10.9 }, offset: middle }, map)).toEqual(hexes(1));
  });
});
