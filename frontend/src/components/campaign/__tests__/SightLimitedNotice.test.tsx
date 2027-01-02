/**
 * The notice over a map on which the server gave up on somebody's sight: it
 * names the tokens and lights to the GM and says what puts it right.
 */

import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useGameStore } from '@/stores/gameStore';
import type { SightLimitedBroadcast } from '@/types/walls';

const h = vi.hoisted(() => ({
  map: { id: 'crypt', width: 20, height: 10, gridSize: 50, gridType: 'square', feetPerSquare: 5, distanceUnit: 'ft', distancePerCell: 5 } as const,
  role: 'GM',
}));
vi.mock('@/contexts/CampaignContext', () => ({ useCampaign: () => ({ currentMap: h.map, userRole: h.role }) }));

import SightLimitedNotice, { sightLimitedText } from '../SightLimitedNotice';

const store = () => useGameStore.getState();
const told = (tokens: string[], lights: Array<[number, number]> = [], mapId = 'crypt'): SightLimitedBroadcast => ({
  mapId, tokens: tokens.map((name) => ({ id: name, name })), lights: lights.map(([x, y], i) => ({ id: `l${i}`, x, y })),
});
const dismiss = () => screen.queryByRole('button', { name: 'Dismiss' });

beforeEach(() => {
  h.role = 'GM';
  store().clearGameState();
});

describe('what it says', () => {
  const WHY = 'Too many walls lie close together there or cross the whole map, or one player has too many tokens here. Use fewer walls, or move';
  const WHY_DARK = 'Too many walls lie close together there or cross the whole map. Use fewer walls, or move';
  it.each<[string, SightLimitedBroadcast, string]>([
    ['one token', told(['Mira']), `Mira sees nothing on this map. ${WHY} the token.`],
    ['several', told(['Mira', 'Tobin']), `Mira and Tobin see nothing on this map. ${WHY} the tokens.`],
    ['more than it names', told(['Mira', 'Tobin', 'Oda', 'Wren', 'Pip']), `Mira, Tobin, Oda and 2 more see nothing on this map. ${WHY} the tokens.`],
    ['a light, by the square the corner of the map calls it', told([], [[125, 60]]), `The light at (2, 8) lights nothing. ${WHY_DARK} the light.`],
    ['lights', told([], [[125, 60], [0, 0]]), `The lights at (2, 8) and (0, 9) light nothing. ${WHY_DARK} the lights.`],
    ['a token and a light', told(['Mira'], [[125, 60]]), `Mira sees nothing on this map. The light at (2, 8) lights nothing. ${WHY} them.`],
  ])('of %s', (_what, of, said) => {
    expect(sightLimitedText(of, h.map)).toBe(said);
  });

  it('puts a light where the map of hexes, or of none, puts it', () => {
    expect(sightLimitedText(told([], [[125, 60]]), { ...h.map, gridType: 'hex-rows' })).toMatch(/^The light at Row \d+, hex \d+ lights nothing\./);
    expect(sightLimitedText(told([], [[125, 60]]), { ...h.map, gridType: 'none' })).toContain('The light at 13 ft across, 6 ft down lights nothing.');
  });
});

it('is empty until the GM is told, and again once there is none left', () => {
  render(<SightLimitedNotice />);
  const region = screen.getByRole('status');
  expect(region).toBeEmptyDOMElement();
  act(() => { store().setSightLimited(told(['Mira'])); });
  expect(region).toHaveTextContent('Mira sees nothing on this map.');
  act(() => { store().setSightLimited(told([])); });
  expect(region).toBeEmptyDOMElement();
});

it('says nothing of a map that is not on screen, and keeps what it was told of the one that is', () => {
  render(<SightLimitedNotice />);
  act(() => { store().setSightLimited(told(['Mira'], [], 'village')); });
  expect(screen.getByRole('status')).toBeEmptyDOMElement();
  act(() => { store().setSightLimited(told(['Mira'])); });
  act(() => { store().setSightLimited(told([], [], 'village')); });
  expect(screen.getByRole('status')).toHaveTextContent('Mira sees nothing');
});

it('is gone from the page of a GM who gives the seat away', () => {
  h.role = 'PLAYER';
  store().setSightLimited(told(['Mira']));
  render(<SightLimitedNotice />);
  expect(screen.queryByRole('status')).toBeNull();
});

it('goes when it is put away, until the GM is told of others', () => {
  render(<SightLimitedNotice />);
  act(() => { store().setSightLimited(told(['Mira'])); });
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
  expect(screen.getByRole('status')).toBeEmptyDOMElement();
  act(() => { store().setSightLimited(told(['Mira', 'Tobin'])); });
  expect(dismiss()).toBeEnabled();
});
