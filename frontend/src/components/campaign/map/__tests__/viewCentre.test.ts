import { describe, it, expect, beforeEach } from 'vitest';
import { TokenLayer, type Token } from '@/types';
import { useGameStore } from '@/stores/gameStore';
import { autoPlacement, publishViewCentre, forgetViewCentre } from '../viewCentre';
import { droppedPosition, footprintsOverlap, mapCells } from '../coords';

const map = { id: 'map-a', width: 20, height: 12, gridType: 'square' } as const;
const ONE = { size: { width: 1, height: 1 } };

beforeEach(() => {
  forgetViewCentre('map-a');
  useGameStore.getState().setTokens([], 'map-a');
});

describe('autoPlacement', () => {
  it('starts from the middle of the map when no view has been published, and asks for a free square', () => {
    expect(autoPlacement(map, ONE)).toEqual({ position: { x: 10, y: 6 }, autoPlace: true });
  });

  it('starts from the square in the middle of the view', () => {
    publishViewCentre('map-a', { x: 3.9, y: 4.1 });
    expect(autoPlacement(map, ONE).position).toEqual({ x: 3, y: 4 });
  });

  it('keeps a view that has panned off the map on the map', () => {
    publishViewCentre('map-a', { x: -5, y: 40 });
    expect(autoPlacement(map, ONE).position).toEqual({ x: 0, y: 11 });
  });

  it('knows the view of each map apart, and forgets one that goes away', () => {
    publishViewCentre('map-a', { x: 3, y: 4 });
    expect(autoPlacement({ ...map, id: 'map-b' }, ONE).position).toEqual({ x: 10, y: 6 });
    forgetViewCentre('map-a');
    expect(autoPlacement(map, ONE).position).toEqual({ x: 10, y: 6 });
  });
});

describe.each(['hex-rows', 'hex-columns'] as const)('autoPlacement on a map of %s', (gridType) => {
  const hexes = { ...map, gridType };
  const cells = mapCells(hexes);
  const seen = { x: 6.3, y: 5.8 };
  const heron = (position: Token['position'], over: Partial<Token> = {}) => ({ id: 'heron', name: 'Heron', position, size: ONE.size, ...over }) as Token;

  it('sends the hex in the middle of the view, or of the map where no view is known', () => {
    expect(autoPlacement(hexes, ONE)).toEqual({ position: droppedPosition(cells, { x: 10, y: 6 }, ONE.size), autoPlace: true });
    publishViewCentre('map-a', seen);
    expect(autoPlacement(hexes, ONE)).toEqual({ position: droppedPosition(cells, seen, ONE.size), autoPlace: true });
  });

  it('sends one that shares no hex with a token there, for the size that is added', () => {
    publishViewCentre('map-a', seen);
    const there = heron(droppedPosition(cells, seen, ONE.size));
    useGameStore.getState().setTokens([there], 'map-a');
    for (const width of [1, 2, 3]) {
      const size = { width, height: width };
      const { position } = autoPlacement(hexes, { size });
      expect(footprintsOverlap(cells, { position, size }, there)).toBe(false);
      expect(position).toEqual(droppedPosition(cells, { x: position.x + width / 2, y: position.y + width / 2 }, size));
    }
  });

  it('asks only the tokens of its own layer, and of its own map', () => {
    publishViewCentre('map-a', seen);
    const under = droppedPosition(cells, seen, ONE.size);
    const spirit = heron(under, { layer: TokenLayer.SPIRIT });
    useGameStore.getState().setTokens([spirit], 'map-a');
    expect(autoPlacement(hexes, ONE).position).toEqual(under);
    expect(autoPlacement(hexes, { ...ONE, layer: TokenLayer.TOKEN }).position).toEqual(under);
    expect(autoPlacement(hexes, { ...ONE, layer: TokenLayer.SPIRIT }).position).not.toEqual(under);
    useGameStore.getState().setTokens([heron(under)], 'map-b');
    expect(autoPlacement(hexes, ONE).position).toEqual(under);
  });
});
