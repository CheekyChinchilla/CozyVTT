/**
 * The reason given for what cannot be done at the table is the one that
 * holds, and where several hold, the one to see to first: they only watch,
 * the session is paused or has ended, nothing reaches the table, it is not
 * theirs, it is the GM's to allow.
 */

import { describe, expect, it, vi } from 'vitest';
import {
  DRAW_PAUSED_REFUSAL, DRAW_SETTING_REFUSAL, DRAW_SPECTATOR_REFUSAL, MOVE_PAUSED_REFUSAL, MOVE_SPECTATOR_REFUSAL,
} from '../drawingRules';
import { NOT_YOURS_TO_MOVE, whyNotDraw, whyNotMeasure, whyNotMove, whyNotRoll, whyOffTable } from '../whyNot';

const signedOut = vi.hoisted(() => ({ now: false }));
vi.mock('@/services/signInEnded', () => ({ isSignedOut: () => signedOut.now }));

const DOWN = 'The connection to the table is down';

describe('why a token cannot be moved', () => {
  it.each([
    // role, session, off the table, theirs, the reason
    ['PLAYER', 'ACTIVE', null, true, null],
    ['PLAYER', 'ACTIVE', null, false, NOT_YOURS_TO_MOVE],
    ['PLAYER', 'ACTIVE', DOWN, true, DOWN],
    ['PLAYER', 'ACTIVE', DOWN, false, DOWN],
    ['PLAYER', 'PAUSED', null, true, MOVE_PAUSED_REFUSAL],
    ['PLAYER', 'INACTIVE', null, true, MOVE_PAUSED_REFUSAL],
    ['PLAYER', 'INACTIVE', null, false, MOVE_PAUSED_REFUSAL],
    ['PLAYER', 'INACTIVE', DOWN, false, MOVE_PAUSED_REFUSAL],
    ['PLAYER', undefined, null, true, null],
    ['SPECTATOR', 'ACTIVE', null, false, MOVE_SPECTATOR_REFUSAL],
    ['SPECTATOR', 'INACTIVE', DOWN, false, MOVE_SPECTATOR_REFUSAL],
    ['GM', 'INACTIVE', null, false, null],
    ['GM', 'ACTIVE', DOWN, false, DOWN],
  ] as const)('%s, session %s, off the table for %s, theirs %s: %s', (role, session, offTable, controls, reason) => {
    expect(whyNotMove({ role, session, offTable }, controls)).toBe(reason);
  });
});

describe('why nothing can be drawn', () => {
  it.each([
    // role, session, off the table, players may draw, the reason
    ['PLAYER', 'ACTIVE', null, true, null],
    ['PLAYER', 'ACTIVE', DOWN, true, DOWN],
    ['PLAYER', 'ACTIVE', null, false, DRAW_SETTING_REFUSAL],
    ['PLAYER', 'ACTIVE', DOWN, false, DOWN],
    ['PLAYER', 'PAUSED', null, true, DRAW_PAUSED_REFUSAL],
    ['PLAYER', 'INACTIVE', DOWN, false, DRAW_PAUSED_REFUSAL],
    ['SPECTATOR', 'INACTIVE', DOWN, false, DRAW_SPECTATOR_REFUSAL],
    ['GM', 'INACTIVE', null, false, null],
    ['GM', 'INACTIVE', DOWN, false, DOWN],
  ] as const)('%s, session %s, off the table for %s, players may draw %s: %s', (role, session, offTable, playersMayDraw, reason) => {
    expect(whyNotDraw({ role, session, offTable }, { playersMayDraw })).toBe(reason);
  });
});

describe('why the dice cannot be rolled', () => {
  it('is that they only watch, before anything of the connection', () => {
    expect(whyNotRoll({ role: 'SPECTATOR', offTable: DOWN })).toMatch(/^Spectators watch the dice/);
    expect(whyNotRoll({ role: 'PLAYER', offTable: DOWN })).toBe(DOWN);
    expect(whyNotRoll({ role: 'PLAYER', offTable: null })).toBeNull();
  });
});

describe('why the ruler measures nothing', () => {
  it('asks a player to place their token, and never a spectator, who has none to place', () => {
    expect(whyNotMeasure('PLAYER', false)).toMatch(/^Place your character token/);
    expect(whyNotMeasure('SPECTATOR', false)).toMatch(/spectators have none$/);
    expect(whyNotMeasure('PLAYER', true)).toBeNull();
    expect(whyNotMeasure('GM', false)).toBeNull();
  });
});

describe('why nothing reaches the table', () => {
  it('is the sign-in where that has ended, else the connection, and nothing while it holds', () => {
    expect(whyOffTable('connected', false)).toBeNull();
    for (const status of ['disconnected', 'connecting', 'error'] as const) expect(whyOffTable(status, false)).toBe(DOWN);
    signedOut.now = true;
    expect(whyOffTable('connected', true)).toBe('You are signed out');
    expect(whyOffTable('disconnected', true)).toBe('You are signed out');
    signedOut.now = false;
  });
});
