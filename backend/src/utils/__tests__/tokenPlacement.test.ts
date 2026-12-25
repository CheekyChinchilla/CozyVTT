/**
 * Where and under what name a token placed with no drop position goes:
 * the nearest square its footprint fits on without touching another token
 * of its layer, and the name with a number when the map already has it.
 */

import { nearestFreePosition, numberedName } from '../tokenPlacement';

const map = { width: 10, height: 10 };
const one = { width: 1, height: 1 };
const at = (x: number, y: number, size = one, layer = 'token') => ({ position: { x, y }, size, layer });

describe('nearestFreePosition', () => {
  it.each([[0, 1], [-2, 1], [0.5, 0.5]])('counts a token stored with the size %p by %p as standing on its square', (width, height) => {
    expect(nearestFreePosition({ x: 5, y: 5 }, one, 'token', map, [at(5, 5, { width, height })])).not.toEqual({ x: 5, y: 5 });
  });

  it('keeps the square asked for when it is free', () => {
    expect(nearestFreePosition({ x: 5, y: 5 }, one, 'token', map, [])).toEqual({ x: 5, y: 5 });
  });

  it('steps to the nearest free square, a side before a corner', () => {
    const got = nearestFreePosition({ x: 5, y: 5 }, one, 'token', map, [at(5, 5)]);
    expect(Math.abs(got.x - 5) + Math.abs(got.y - 5)).toBe(1);
  });

  it('fills the squares around the start before going further out, never twice', () => {
    const placed = [at(5, 5)];
    for (let i = 0; i < 8; i++) {
      const next = nearestFreePosition({ x: 5, y: 5 }, one, 'token', map, placed);
      expect(placed.some((t) => t.position.x === next.x && t.position.y === next.y)).toBe(false);
      expect(Math.max(Math.abs(next.x - 5), Math.abs(next.y - 5))).toBe(1);
      placed.push(at(next.x, next.y));
    }
    const ninth = nearestFreePosition({ x: 5, y: 5 }, one, 'token', map, placed);
    expect(Math.max(Math.abs(ninth.x - 5), Math.abs(ninth.y - 5))).toBe(2);
  });

  it('keeps a large footprint clear of every token it would touch', () => {
    const got = nearestFreePosition({ x: 4, y: 4 }, { width: 2, height: 2 }, 'token', map, [at(5, 5)]);
    const overlaps = got.x < 6 && got.x + 2 > 5 && got.y < 6 && got.y + 2 > 5;
    expect(overlaps).toBe(false);
  });

  it('counts a large token already there as every square it covers', () => {
    const got = nearestFreePosition({ x: 3, y: 3 }, one, 'token', map, [at(2, 2, { width: 3, height: 3 })]);
    expect(got.x >= 5 || got.x < 2 || got.y >= 5 || got.y < 2).toBe(true);
  });

  it('is not blocked by a token on the other layer', () => {
    expect(nearestFreePosition({ x: 5, y: 5 }, one, 'token', map, [at(5, 5, one, 'spirit')])).toEqual({ x: 5, y: 5 });
  });

  it('pulls the start back onto the map first, as a placement does', () => {
    expect(nearestFreePosition({ x: 9, y: 9 }, { width: 2, height: 2 }, 'token', map, [])).toEqual({ x: 8, y: 8 });
  });

  it('stays at the start when no square is free', () => {
    const full = Array.from({ length: 100 }, (_, i) => at(i % 10, Math.floor(i / 10)));
    expect(nearestFreePosition({ x: 3, y: 4 }, one, 'token', map, full)).toEqual({ x: 3, y: 4 });
  });

  // On a map with no grid the start, and the tokens there, may be fractions.
  it('gives a whole square whatever fraction it starts from', () => {
    expect(nearestFreePosition({ x: 3.4, y: 4.6 }, one, 'token', map, [])).toEqual({ x: 3, y: 5 });
    expect(nearestFreePosition({ x: 8.9, y: 8.9 }, { width: 2, height: 2 }, 'token', map, [])).toEqual({ x: 8, y: 8 });
    const full = Array.from({ length: 100 }, (_, i) => at(i % 10, Math.floor(i / 10)));
    expect(nearestFreePosition({ x: 3.4, y: 4.6 }, one, 'token', map, full)).toEqual({ x: 3, y: 5 });
  });

  it('counts a token across two squares as standing on both', () => {
    const across = [at(4.5, 5)];
    for (const square of [{ x: 4, y: 5 }, { x: 5, y: 5 }]) {
      const got = nearestFreePosition(square, one, 'token', map, across);
      expect(got.y !== 5 || got.x + 1 <= 4.5 || got.x >= 5.5).toBe(true);
    }
    expect(nearestFreePosition({ x: 6, y: 5 }, one, 'token', map, across)).toEqual({ x: 6, y: 5 });
  });
});

describe('numberedName', () => {
  it('leaves a name the map does not have', () => {
    expect(numberedName('Goblin', ['Wolf', 'Goblin 2'])).toBe('Goblin');
  });

  it('numbers from 2, and from the next free number', () => {
    expect(numberedName('Goblin', ['Goblin'])).toBe('Goblin 2');
    expect(numberedName('Goblin', ['Goblin', 'Goblin 2'])).toBe('Goblin 3');
    expect(numberedName('Goblin', ['Goblin', 'Goblin 3'])).toBe('Goblin 2');
  });

  it('reads case and the spaces around a name as the same name', () => {
    expect(numberedName('goblin', [' Goblin '])).toBe('goblin 2');
  });

  it('numbers a numbered name on from its own name', () => {
    expect(numberedName('Goblin 2', ['Goblin', 'Goblin 2'])).toBe('Goblin 3');
  });

  it('keeps the name within 200 characters', () => {
    const long = 'x'.repeat(200);
    const got = numberedName(long, [long]);
    expect(got).toHaveLength(200);
    expect(got.endsWith(' 2')).toBe(true);
  });
});
