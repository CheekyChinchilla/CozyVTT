/**
 * Who may see a dice roll in the roll list.
 *
 * The server already scopes secret rolls, in both the live socket path and the
 * history endpoint. These pin the client's second line of defence: if someone
 * else's secret roll ever reaches the browser, the panel must not draw it.
 *
 * The "show secret rolls" preference is tested alongside precisely because the
 * two must not be confused — one decides what a viewer is entitled to, the
 * other only tidies their own panel.
 */

import { describe, it, expect } from 'vitest';
import { fromToken, mayDisplayRoll, secretRoll, visibleRolls, type RollVisibility } from '../secretRolls';

const ME = 'user-me';
const THEM = 'user-them';

const roll = (over: Partial<RollVisibility> = {}): RollVisibility => ({
  userId: THEM,
  secret: false,
  ...over,
});

describe('mayDisplayRoll', () => {
  describe('a public roll', () => {
    it.each([
      ['a player', false],
      ['the GM', true],
    ])('is shown to %s', (_label, isGM) => {
      expect(mayDisplayRoll(roll(), ME, isGM)).toBe(true);
    });
  });

  describe('a secret roll', () => {
    it('is shown to the person who made it', () => {
      expect(mayDisplayRoll(roll({ userId: ME, secret: true }), ME, false)).toBe(true);
    });

    // The GM receives these deliberately, for audit and dispute resolution.
    it('is shown to the GM', () => {
      expect(mayDisplayRoll(roll({ userId: THEM, secret: true }), ME, true)).toBe(true);
    });

    // The case this function exists for.
    it('is not shown to another player', () => {
      expect(mayDisplayRoll(roll({ userId: THEM, secret: true }), ME, false)).toBe(false);
    });

    // Fails closed: an unidentified viewer is not the roller.
    it('is not shown when the viewer is unknown', () => {
      expect(mayDisplayRoll(roll({ userId: THEM, secret: true }), undefined, false)).toBe(false);
    });
  });
});

describe('visibleRolls', () => {
  const rolls = [
    roll({ userId: ME, secret: false }),
    roll({ userId: ME, secret: true }),
    roll({ userId: THEM, secret: false }),
    roll({ userId: THEM, secret: true }),
  ];

  it("gives a player everything but another player's secret", () => {
    const shown = visibleRolls(rolls, ME, false, true);
    expect(shown).toHaveLength(3);
    expect(shown.some((r) => r.userId === THEM && r.secret)).toBe(false);
  });

  it('gives the GM every roll', () => {
    expect(visibleRolls(rolls, ME, true, true)).toHaveLength(4);
  });

  // The preference tidies the viewer's own panel and nothing else.
  it('drops secret rolls when the viewer turns them off', () => {
    const shown = visibleRolls(rolls, ME, false, false);
    expect(shown).toHaveLength(2);
    expect(shown.every((r) => !r.secret)).toBe(true);
  });

  it('drops them for the GM too when the GM turns them off', () => {
    expect(visibleRolls(rolls, ME, true, false)).toHaveLength(2);
  });

  // Turning the preference ON must never reveal what permission denies.
  it('never shows another player a secret roll, whatever the preference', () => {
    for (const showSecret of [true, false]) {
      const shown = visibleRolls(rolls, ME, false, showSecret);
      expect(shown.some((r) => r.userId === THEM && r.secret)).toBe(false);
    }
  });

  it('preserves order', () => {
    const ordered = [
      roll({ userId: ME, secret: false }),
      roll({ userId: ME, secret: true }),
      roll({ userId: ME, secret: false }),
    ];
    expect(visibleRolls(ordered, ME, false, true)).toEqual(ordered);
  });

  it('returns nothing for an empty list', () => {
    expect(visibleRolls([], ME, false, true)).toEqual([]);
  });
});


describe('the token a roll is made from', () => {
  it('is named with its map, for the server to decide who hears the roll', () => {
    expect(fromToken('lich', 'map-1')).toEqual({ tokenId: 'lich', mapId: 'map-1' });
  });

  it('makes a secret roll where the map is not known, since the server cannot decide', () => {
    expect(fromToken('lich', null)).toEqual({ secret: true });
    expect(fromToken('lich', undefined)).toEqual({ secret: true });
  });
});

describe('whether a roll from a sheet or a roll picker is sent secret', () => {
  it('is where the place it is made says so, or the roll does: one of a part of a package\'s sheet for the GM alone', () => {
    expect(secretRoll(false, undefined)).toEqual({});
    expect(secretRoll(false, false)).toEqual({});
    expect(secretRoll(true, undefined)).toEqual({ secret: true });
    expect(secretRoll(false, true)).toEqual({ secret: true });
    expect(secretRoll(true, true)).toEqual({ secret: true });
  });
});
