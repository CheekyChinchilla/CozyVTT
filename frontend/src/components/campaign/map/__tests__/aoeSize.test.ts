/**
 * The sizes the spell area tool offers, by the map's scale: its presets, the
 * smallest it takes, and what a size becomes on another map.
 */
import { describe, it, expect } from 'vitest';
import type { DistanceUnit } from '@/utils/rules/mapGrid';
import { areaOnScale, areaSizes } from '../aoeSize';

describe('the sizes offered', () => {
  it.each<[number, DistanceUnit, number[], number, number]>([
    [5, 'ft', [10, 15, 20, 30, 60], 5, 5],
    [10, 'ft', [20, 30, 40, 60, 120], 5, 5],
    [2.5, 'ft', [5, 7.5, 10, 15, 30], 2.5, 5],
    [1.5, 'm', [3, 4.5, 6, 9, 18], 1.5, 1.5],
    [2, 'm', [4, 6, 8, 12, 24], 2, 2],
    [6, 'mi', [12, 18, 24, 36, 72], 6, 6],
    [0.1, 'km', [0.2, 0.3, 0.4, 0.6, 1.2], 0.1, 0.1],
  ])('at %d %s a square are 2, 3, 4, 6 and 12 of them', (perCell, unit, presets, smallest, lineWidth) => {
    expect(areaSizes({ perCell, unit })).toMatchObject({ presets, smallest, lineWidth });
  });
});

describe('a size on another map', () => {
  const feet = (perCell: number) => ({ perCell, unit: 'ft' }) as const;
  const metres = (perCell: number) => ({ perCell, unit: 'm' }) as const;

  it('keeps its number where the unit is the same', () => {
    expect(areaOnScale({ shape: 'line', size: 30, width: 10 }, feet(5), feet(10))).toEqual({ shape: 'line', size: 30, width: 10 });
    expect(areaOnScale({ shape: 'cone', size: 5 }, feet(5), feet(20))).toEqual({ shape: 'cone', size: 5 });
  });

  it("is raised to the map's smallest", () => {
    expect(areaOnScale({ shape: 'line', size: 1.5, width: 1.5 }, metres(1.5), metres(2))).toEqual({ shape: 'line', size: 2, width: 2 });
  });

  it("starts again at four squares' worth where the unit is another, the shape kept", () => {
    expect(areaOnScale({ shape: 'line', size: 30, width: 10 }, feet(5), metres(1.5))).toEqual({ shape: 'line', size: 6 });
    expect(areaOnScale({ shape: 'cube', size: 9 }, metres(1.5), feet(5))).toEqual({ shape: 'cube', size: 20 });
  });
});
