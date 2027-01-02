/**
 * The position a map takes, for every kind of map and whatever is sent: the
 * one question each write of a token's position asks (utils/mapTokens.ts).
 */

import { positionOnMap, type PositionProblem } from '../mapTokens';

const on = (gridType: string, x: unknown, y: unknown, size: { width: number; height: number } | null = null) =>
  positionOnMap({ gridType, width: 10, height: 6 }, { x, y }, size);

type Row = [unknown, unknown, { x: number; y: number }, PositionProblem | null];

// A type this version does not list is one of squares, as everywhere else (gridTypeOf).
describe.each(['square', 'a type of a later version'])('a map of squares, of the type %s', (type) => {
  it.each<Row>([
    [3, 4, { x: 3, y: 4 }, null],
    [0, 0, { x: 0, y: 0 }, null],
    [9, 5, { x: 9, y: 5 }, null],
    [3.5, 4, { x: 4, y: 4 }, { reason: 'whole', side: 'x' }],
    [3.49, 4.5, { x: 3, y: 5 }, { reason: 'whole', side: 'x' }],
    [9.7, 5.7, { x: 9, y: 5 }, { reason: 'whole', side: 'x' }],
    [10, 0, { x: 9, y: 0 }, { reason: 'outside', side: 'x' }],
    [0, -1, { x: 0, y: 0 }, { reason: 'outside', side: 'y' }],
    [-3, 1.5, { x: 0, y: 2 }, { reason: 'whole', side: 'y' }],
  ])('at %p, %p', (x, y, position, problem) => {
    expect(on(type, x, y)).toEqual({ position, problem });
  });
});

describe.each(['none', 'hex-rows', 'hex-columns'])('a map of the type %s', (type) => {
  it.each<Row>([
    [3, 4, { x: 3, y: 4 }, null],
    [3.5, 4.25, { x: 3.5, y: 4.25 }, null],
    [3.12345, 4, { x: 3.123, y: 4 }, null],
    [3.0004, 0.0001, { x: 3, y: 0 }, null],
    [9.4, 5.9999, { x: 9, y: 5 }, null],
    [-0.5, 0, { x: 0, y: 0 }, { reason: 'outside', side: 'x' }],
    [0, 6, { x: 0, y: 5 }, { reason: 'outside', side: 'y' }],
  ])('at %p, %p', (x, y, position, problem) => {
    expect(on(type, x, y)).toEqual({ position, problem });
  });
});

describe.each(['square', 'none'])('on a %s map', (type) => {
  it.each([NaN, Infinity, -Infinity, '3', null, undefined, [3], { x: 3 }, true])('%p is no position, and what is stored for it is one', (value) => {
    expect(on(type, value, 4)).toEqual({ position: { x: 0, y: 4 }, problem: { reason: 'number', side: 'x' } });
    expect(on(type, 4, value)).toEqual({ position: { x: 4, y: 0 }, problem: { reason: 'number', side: 'y' } });
    expect(on(type, 99, value).problem).toEqual({ reason: 'number', side: 'y' });
  });

  it('a stored token with no position at all gets one', () => {
    for (const sent of [null, undefined, {}]) {
      expect(positionOnMap({ gridType: type, width: 10, height: 6 }, sent, null).position).toEqual({ x: 0, y: 0 });
    }
  });

  it('keeps the whole footprint inside, and one larger than the map at its corner', () => {
    expect(on(type, 9, 5, { width: 3, height: 2 })).toEqual({ position: { x: 7, y: 4 }, problem: null });
    expect(on(type, 4, 5, { width: 12, height: 12 })).toEqual({ position: { x: 0, y: 0 }, problem: null });
  });

  // What a list written before sizes were checked, or edited by hand, may hold.
  it.each<[Parameters<typeof positionOnMap>[2], { x: number; y: number }]>([
    [{}, { x: 9, y: 5 }],
    [{ width: 'wide', height: null }, { x: 9, y: 5 }],
    [{ width: NaN, height: Infinity }, { x: 9, y: 5 }],
    [{ width: 0, height: -4 }, { x: 9, y: 5 }],
    [{ width: 3 }, { x: 7, y: 5 }],
    [{ width: 1.5, height: 0.5 }, { x: 8, y: 5 }],
    [null, { x: 9, y: 5 }],
  ])('counts a side of the size %j that is no size as one cell, and part of a cell as the whole of it', (size, position) => {
    expect(positionOnMap({ gridType: type, width: 10, height: 6 }, { x: 9, y: 5 }, size)).toEqual({ position, problem: null });
  });

  it.each([1e300, -1e300, Number.MAX_VALUE, Number.MIN_VALUE, -Number.MIN_VALUE, -0])('%p comes to a finite position inside', (value) => {
    const { position } = on(type, value, value);
    for (const [side, last] of [[position.x, 9], [position.y, 5]]) {
      expect(Number.isFinite(side)).toBe(true);
      expect(Object.is(side, -0)).toBe(false);
      expect(side).toBeGreaterThanOrEqual(0);
      expect(side).toBeLessThanOrEqual(last);
    }
  });
});
