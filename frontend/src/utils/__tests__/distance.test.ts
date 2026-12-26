/**
 * A distance on a map in words, in the map's own unit: with no trailing
 * zero, and none of the long tail a decimal sum is held with.
 */
import { describe, it, expect } from 'vitest';
import type { DistanceUnit } from '@/utils/rules/mapGrid';
import { distanceText, straightDistance, toHundredths } from '../distance';

describe('distanceText', () => {
  it.each<[number, DistanceUnit, string]>([
    [15, 'ft', '15 ft'],
    [3 * 1.5, 'm', '4.5 m'],
    [4 * 1.5, 'm', '6 m'],
    [3 * 0.1, 'km', '0.3 km'],
    [3 * 0.25, 'km', '0.75 km'],
    [12 * 0.55, 'mi', '6.6 mi'],
    [3 * 2.55, 'm', '7.65 m'],
  ])('writes %d %s as "%s"', (distance, unit, words) => {
    expect(distanceText(distance, unit)).toBe(words);
  });
});

describe('toHundredths', () => {
  it('leaves nothing past two decimal places', () => {
    expect([3 * 0.1, 3.3000000000000003 - 1.1, 4.499999999, 5].map(toHundredths)).toEqual([0.3, 2.2, 4.5, 5]);
  });
});

describe('straightDistance', () => {
  it.each<[number, DistanceUnit, number]>([
    [17.09, 'ft', 17],
    [17.5, 'ft', 18],
    [5.13, 'm', 5.1],
    [22.86, 'm', 22.9],
    [18, 'mi', 18],
    [0.25, 'km', 0.3],
  ])('takes %d %s as %d: whole in feet, to one place in the others', (distance, unit, shown) => {
    expect(straightDistance(distance, unit)).toBe(shown);
  });

  it('takes a half up however the sum is held', () => {
    // 1.1 squares of 5 ft, 14.7 of them, and 0.7 of 1.5 m.
    expect([straightDistance(1.1 * 5, 'ft'), straightDistance(14.7 * 5, 'ft'), straightDistance(0.7 * 1.5, 'm')]).toEqual([6, 74, 1.1]);
  });
});
