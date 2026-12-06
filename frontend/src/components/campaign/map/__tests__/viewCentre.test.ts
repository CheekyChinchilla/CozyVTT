import { describe, it, expect, beforeEach } from 'vitest';
import { autoPlacement, publishViewCentre, forgetViewCentre } from '../viewCentre';

const map = { id: 'map-a', width: 20, height: 12 };

beforeEach(() => forgetViewCentre('map-a'));

describe('autoPlacement', () => {
  it('starts from the middle of the map when no view has been published, and asks for a free square', () => {
    expect(autoPlacement(map)).toEqual({ position: { x: 10, y: 6 }, autoPlace: true });
  });

  it('starts from the square in the middle of the view', () => {
    publishViewCentre('map-a', { x: 3, y: 4 });
    expect(autoPlacement(map).position).toEqual({ x: 3, y: 4 });
  });

  it('keeps a view that has panned off the map on the map', () => {
    publishViewCentre('map-a', { x: -5, y: 40 });
    expect(autoPlacement(map).position).toEqual({ x: 0, y: 11 });
  });

  it('knows the view of each map apart, and forgets one that goes away', () => {
    publishViewCentre('map-a', { x: 3, y: 4 });
    expect(autoPlacement({ ...map, id: 'map-b' }).position).toEqual({ x: 10, y: 6 });
    forgetViewCentre('map-a');
    expect(autoPlacement(map).position).toEqual({ x: 10, y: 6 });
  });
});
