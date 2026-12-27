/**
 * Which way a token faces: whole degrees from 0 to 359, turned in steps.
 */

import { describe, it, expect } from 'vitest';
import { ROTATION_STEP, facing, isOnTurned, turned, turnedBox, turnOf } from '../tokenRotation';

describe('facing', () => {
  it('keeps whole degrees from 0 to 359', () => {
    expect(facing(90)).toBe(90);
    expect(facing(0)).toBe(0);
    expect(facing(359)).toBe(359);
  });

  it('wraps a full turn and more back into that range', () => {
    expect(facing(360)).toBe(0);
    expect(facing(405)).toBe(45);
    expect(facing(-45)).toBe(315);
  });

  it('rounds to a whole degree, and reads anything else as facing up', () => {
    expect(facing(44.6)).toBe(45);
    expect(facing(undefined)).toBe(0);
    expect(facing(Number.NaN)).toBe(0);
  });
});

describe('turned', () => {
  it('turns by one step either way, through north', () => {
    expect(ROTATION_STEP).toBe(45);
    expect(turned(0, ROTATION_STEP)).toBe(45);
    expect(turned(0, -ROTATION_STEP)).toBe(315);
    expect(turned(315, ROTATION_STEP)).toBe(0);
    expect(turned(undefined, ROTATION_STEP)).toBe(45);
  });
});

describe('turnedBox', () => {
  it('is the box itself facing up or down, and stood on end a quarter turn away', () => {
    for (const [degrees, width, height] of [[0, 5, 1], [180, 5, 1], [90, 1, 5], [270, 1, 5]] as const) {
      const box = turnedBox({ width: 5, height: 1 }, degrees);
      expect(box.width).toBeCloseTo(width);
      expect(box.height).toBeCloseTo(height);
    }
  });

  it('holds every corner of one turned aslant', () => {
    const { width, height } = turnedBox({ width: 5, height: 1 }, 45);
    expect(width).toBeCloseTo(6 / Math.SQRT2);
    expect(height).toBeCloseTo(6 / Math.SQRT2);
  });
});

describe('isOnTurned', () => {
  const long = { width: 5, height: 1 };
  /** Whether a point so far right of and below the middle of a 5 by 1 box is on it, turned so. */
  const on = (degrees: number, across: number, down: number) => isOnTurned(long, turnOf(degrees), across, down);

  it.each([
    ['facing up', 0, [2.4, 0.4], [0.4, 2.4]],
    ['a quarter turn away', 90, [0.4, 2.4], [2.4, 0.4]],
    ['a quarter turn the other way', 270, [0.4, -2.4], [-2.4, 0.4]],
    ['upside down', 180, [-2.4, 0.4], [0.4, -2.4]],
    // Clockwise: its right end goes down.
    ['aslant', 45, [1.6, 1.6], [1.6, -1.6]],
    ['aslant the other way', 315, [1.6, -1.6], [1.6, 1.6]],
  ])('is so of the ends of one %s, and not of where it is not', (_how, degrees, [x, y], [offX, offY]) => {
    expect(on(degrees, x, y)).toBe(true);
    expect(on(degrees, -x, -y)).toBe(true);
    expect(on(degrees, offX, offY)).toBe(false);
  });

  it.each([0, 90, 180, 270])('counts an edge at %s degrees, and nothing past it', (degrees) => {
    const [x, y] = degrees % 180 === 0 ? [2.5, 0.5] : [0.5, 2.5];
    for (const [across, down] of [[x, y], [-x, y], [x, -y], [-x, -y]]) expect(on(degrees, across, down)).toBe(true);
    expect(on(degrees, x + 0.001, 0)).toBe(false);
    expect(on(degrees, 0, y + 0.001)).toBe(false);
  });

  it('is so of nothing where a place cannot be read', () => {
    expect(on(45, Number.NaN, 0)).toBe(false);
  });
});
