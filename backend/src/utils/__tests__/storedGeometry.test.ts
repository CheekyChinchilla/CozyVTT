/**
 * What a number in a map's stored walls and lights is read as.
 *
 * The lists are JSON nothing checks as they are read. A wall blocks sight by
 * arithmetic on its ends, so an end is read as arithmetic reads it: one that
 * stood somewhere goes on standing there, whatever form it is stored in.
 */

import { lightAsRead, sightRadiusInCells, storedNumber, wallEnds } from '../storedGeometry';
import { computeVisibility, isPointVisible } from '../raycasting';
import type { WallSegment } from '../../types/walls';

const NONE = NaN;
const FORMS: [string, number][] = [
  ['400', 400], ['"400"', 400], ['" 400 "', 400], ['"0x10"', 16], ['"4e2"', 400],
  ['null', 0], ['""', 0], ['" "', 0], ['false', 0], ['true', 1],
  ['[400]', 400], ['["400"]', 400], ['[null]', 0], ['[]', 0],
  ['"left"', NONE], ['"400px"', NONE], ['[1,2]', NONE], ['{}', NONE], ['{"valueOf":1}', NONE], ['{"toString":"x"}', NONE],
  ['[{"toString":"x"}]', NONE], ['[[400]]', NONE],
];

it.each(FORMS)('reads %s as %d', (held, read) => {
  expect(storedNumber(JSON.parse(held))).toBe(read);
});

it('reads a field that is missing as no number', () => {
  expect(storedNumber(undefined)).toBe(NONE);
});

it.each(FORMS)('a wall with its left end stored as %s hides what is behind it only where that is a number', (held, read) => {
  // A wall along y = 600 to the right of its left end, seen from below, and a point above it.
  const wall: WallSegment = { id: 'w', type: 'wall', x1: JSON.parse(held), y1: 600, x2: 1300, y2: 600 };
  const seen = isPointVisible({ x: 800, y: 300 }, computeVisibility({ x: 800, y: 900 }, [wall], 1400, 1400, 0));
  expect(wallEnds(wall)?.x1 ?? NONE).toBe(read);
  expect(seen).toBe(Number.isNaN(read));
});

it('reads a sight radius the same way, and one that gives no number as none', () => {
  expect(['"12"', '[12]', '[]', '[1,2]', '{"valueOf":12}', '-3'].map((held) => sightRadiusInCells(JSON.parse(held)))).toEqual([12, 12, 0, 0, 0, 0]);
});

it('reads a light as on only where that is stored as true, and off otherwise', () => {
  const lamp = { id: 'l', x: 10, y: 10, brightRadius: 1, dimRadius: 2, color: '#ffcc66', enabled: true };
  for (const light of [lamp, { ...lamp, enabled: false }]) expect(lightAsRead(light)).toBe(light);
  for (const held of ['"false"', '"true"', '1', 'null', '{}']) {
    expect(lightAsRead({ ...lamp, enabled: JSON.parse(held) })).toEqual({ ...lamp, enabled: false });
  }
});

it.each<[string, string, { brightRadius: number; dimRadius: number }]>([
  ['2', '5', { brightRadius: 2, dimRadius: 5 }],
  ['2', 'null', { brightRadius: 2, dimRadius: 2 }],
  ['2', '0', { brightRadius: 2, dimRadius: 2 }],
  ['2', '"0"', { brightRadius: 2, dimRadius: 2 }],
  ['2', '{}', { brightRadius: 2, dimRadius: 2 }],
  ['4', '1', { brightRadius: 4, dimRadius: 1 }],
  ['0', 'null', { brightRadius: 0, dimRadius: 0 }],
  ['0', '0', { brightRadius: 0, dimRadius: 0 }],
  ['null', '0', { brightRadius: 0, dimRadius: 0 }],
  ['null', 'null', { brightRadius: 0, dimRadius: 3 }],
])('reads a bright radius of %s and a dim one of %s as ones that end', (bright, dim, read) => {
  const lamp = { id: 'l', x: 10, y: 10, color: '#ffcc66', enabled: true };
  expect(lightAsRead({ ...lamp, brightRadius: JSON.parse(bright), dimRadius: JSON.parse(dim) })).toEqual({ ...lamp, ...read });
});
