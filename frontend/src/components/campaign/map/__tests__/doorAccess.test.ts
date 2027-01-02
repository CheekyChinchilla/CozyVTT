/**
 * Which doors the map offers a viewer to open, close or point at.
 *
 * Doors were found by distance alone: a player could open one none of their
 * tokens could see, and a spectator was given the toggle, drawn at once on
 * their page, which the server then refused. The map now offers the GM every
 * door, a player only a door they can see (on a lit map, by the rule the
 * walls layer shows doors by), and a spectator none. The server checks the
 * same.
 */

import { describe, it, expect } from 'vitest';
import { doorOffered, offeredDoorAt, offeredDoorsInOrder } from '../doorAccess';
import type { WallSegment } from '@/types/walls';

const door: WallSegment = { id: 'd1', x1: 100, y1: 100, x2: 150, y2: 100, type: 'door-closed' };
const wall: WallSegment = { id: 'w1', x1: 300, y1: 100, x2: 400, y2: 100, type: 'wall' };
const walls = [door, wall];
const seesNothing = () => false;
const seesAll = () => true;

describe('offeredDoorAt', () => {
  it('offers the GM a door under the pointer, seen or not', () => {
    expect(offeredDoorAt(walls, 125, 102, 12, { role: 'GM', lightingEnabled: true, canSee: seesNothing })).toBe(door);
  });

  it('offers a player a door they can see, and not one they cannot, on a lit map', () => {
    expect(offeredDoorAt(walls, 125, 102, 12, { role: 'PLAYER', lightingEnabled: true, canSee: seesAll })).toBe(door);
    expect(offeredDoorAt(walls, 125, 102, 12, { role: 'PLAYER', lightingEnabled: true, canSee: seesNothing })).toBeUndefined();
  });

  it('asks whether the door\'s middle is seen', () => {
    const asked: Array<[number, number]> = [];
    offeredDoorAt(walls, 125, 102, 12, { role: 'PLAYER', lightingEnabled: true, canSee: (x, y) => { asked.push([x, y]); return true; } });
    expect(asked).toEqual([[125, 100]]);
  });

  // Under manual fog a door wholly under fog was the player's to open, and the
  // answer told them it was there. The door's middle is (125, 100): the
  // squares beside it are cells 22 and 42 on a 20-wide grid of 50 px squares.
  describe('under manual fog', () => {
    const grid = { fogCols: 20, fogRows: 20, cellPx: 50 };

    it('offers a player a door beside a revealed square, and not one wholly under fog', () => {
      const player = (revealed: number[]) => ({ role: 'PLAYER', lightingEnabled: false, canSee: seesAll, fog: { grid, isRevealed: (cell: number) => revealed.includes(cell) } });
      expect(offeredDoorAt(walls, 125, 102, 12, player([42]))).toBe(door);
      expect(offeredDoorAt(walls, 125, 102, 12, player([22]))).toBe(door);
      expect(offeredDoorAt(walls, 125, 102, 12, player([0, 41, 43]))).toBeUndefined();
    });

    it('offers the GM every door', () => {
      expect(offeredDoorAt(walls, 125, 102, 12, { role: 'GM', lightingEnabled: false, canSee: seesAll, fog: { grid, isRevealed: () => false } })).toBe(door);
    });
  });

  it('offers a player any door on a map without dynamic lighting', () => {
    expect(offeredDoorAt(walls, 125, 102, 12, { role: 'PLAYER', lightingEnabled: false, canSee: seesNothing })).toBe(door);
  });

  // Stored walls are JSON nothing checks: an end may be text or null, or give no number at all.
  describe('with ends stored as text', () => {
    const grid = { fogCols: 20, fogRows: 20, cellPx: 50 };
    const held: WallSegment = JSON.parse('{"id":"d1","x1":"100","y1":"100","x2":"150","y2":"100","type":"door-closed"}');
    const nowhere: WallSegment = { ...held, x1: JSON.parse('"left"') };

    it('offers a player the door where it is drawn, and no further off than one held in numbers', () => {
      const asked: Array<[number, number]> = [];
      const seer = { role: 'PLAYER', lightingEnabled: true, canSee: (x: number, y: number) => { asked.push([x, y]); return true; } };
      expect(offeredDoorAt([held], 125, 102, 12, seer)).toBe(held);
      expect(asked).toEqual([[125, 100]]);
      expect(offeredDoorAt([held], 125, 113, 12, seer)).toBeUndefined();
      const inFog = (cell: number) => ({ role: 'PLAYER', lightingEnabled: false, canSee: seesAll, fog: { grid, isRevealed: (at: number) => at === cell } });
      expect(offeredDoorAt([held], 125, 102, 12, inFog(42))).toBe(held);
      expect(offeredDoorAt([held], 125, 102, 12, inFog(41))).toBeUndefined();
    });

    it('offers a player no door with an end that gives no number', () => {
      const open = { grid, isRevealed: () => true };
      expect(doorOffered(nowhere, { role: 'PLAYER', lightingEnabled: false, canSee: seesAll })).toBe(false);
      expect(doorOffered(nowhere, { role: 'PLAYER', lightingEnabled: true, canSee: seesAll })).toBe(false);
      expect(doorOffered(nowhere, { role: 'PLAYER', lightingEnabled: false, canSee: seesAll, fog: open })).toBe(false);
      expect(offeredDoorAt([nowhere], 125, 100, 12, { role: 'GM', lightingEnabled: false, canSee: seesAll })).toBeUndefined();
    });
  });

  it('offers a spectator no door at all', () => {
    expect(offeredDoorAt(walls, 125, 102, 12, { role: 'SPECTATOR', lightingEnabled: false, canSee: seesAll })).toBeUndefined();
  });

  it('never offers a plain wall, or a door out of reach of the pointer', () => {
    expect(offeredDoorAt(walls, 350, 102, 12, { role: 'GM', lightingEnabled: false, canSee: seesAll })).toBeUndefined();
    expect(offeredDoorAt(walls, 125, 140, 12, { role: 'GM', lightingEnabled: false, canSee: seesAll })).toBeUndefined();
  });
});

describe('offeredDoorsInOrder', () => {
  const at = (id: string, x: number, y: number, type: WallSegment['type'] = 'door-closed'): WallSegment => ({ id, x1: x - 25, y1: y, x2: x + 25, y2: y, type });
  const far = at('far', 900, 900);
  const right = at('right', 500, 100, 'door-open');
  const left = at('left', 100, 100, 'door-locked');
  const all = [far, wall, right, left];
  const ids = (viewer: Parameters<typeof offeredDoorsInOrder>[1], from: { x: number; y: number } | null) =>
    offeredDoorsInOrder(all, viewer, from).map(({ door: d }) => d.id);
  const gm = { role: 'GM', lightingEnabled: true, canSee: seesNothing };

  it('goes by row from the top, then from the left, with nowhere to measure from', () => {
    expect(ids(gm, null)).toEqual(['left', 'right', 'far']);
  });

  it('puts the nearest first, with each door\'s middle', () => {
    expect(ids(gm, { x: 800, y: 800 })).toEqual(['far', 'right', 'left']);
    expect(offeredDoorsInOrder(all, gm, { x: 800, y: 800 })[0].middle).toEqual({ x: 900, y: 900 });
  });

  it('lists only the doors a player can see, and none for a spectator', () => {
    expect(ids({ role: 'PLAYER', lightingEnabled: true, canSee: (x) => x < 600 }, null)).toEqual(['left', 'right']);
    expect(ids({ role: 'SPECTATOR', lightingEnabled: false, canSee: seesAll }, null)).toEqual([]);
  });

  it('leaves out a door with no place on the map', () => {
    const nowhere: WallSegment = { ...left, id: 'nowhere', x1: JSON.parse('{}') };
    expect(offeredDoorsInOrder([nowhere, right], gm, null).map(({ door: d }) => d.id)).toEqual(['right']);
  });
});
