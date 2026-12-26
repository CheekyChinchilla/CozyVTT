/**
 * What the dock shows where the map is too low for all of it.
 *
 * With the AoE panel up on a phone on its side, a note pushed the Preview
 * controls off the foot of the screen, and a token's details were cut to a
 * strip a few pixels tall. A part now shows whole or not at all, the ones
 * that must stay first, and one left out can have a smaller one in its place.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import DockParts, { type DockPart } from '../DockParts';

const HEIGHTS: Record<string, number> = { note: 34, controls: 44, card: 78, carried: 30 };

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return HEIGHTS[this.getAttribute('data-dock-part') ?? ''] ?? 0;
  });
});
afterEach(() => { vi.restoreAllMocks(); });

const part = (name: string, rank: number, more: Partial<DockPart> = {}): DockPart => ({ name, rank, content: <button type="button">{name}</button>, ...more });
const PARTS = [part('note', 1), part('carried', 3, { insteadOf: 'card' }), part('controls', 0), part('card', 2)];
const shown = () => screen.queryAllByRole('button').map((b) => b.textContent);

describe('DockParts', () => {
  // Three parts and two gaps of 8: 34 + 44 + 78 + 16.
  it.each([
    [null, ['note', 'controls', 'card']],
    [172, ['note', 'controls', 'card']],
    [171, ['note', 'carried', 'controls']],
    [124, ['note', 'carried', 'controls']],
    [123, ['note', 'controls']],
    [86, ['note', 'controls']],
    [85, ['carried', 'controls']],
    [81, ['controls']],
    [20, ['controls']],
  ])('in %s pixels shows %j, each whole', (room, expected) => {
    render(<div className="pointer-events-none"><DockParts parts={PARTS} room={room} /></div>);
    expect(shown()).toEqual(expected);
  });

  // Hidden, not taken out, so its height is known when there is room again,
  // and out of reach of the keyboard and a screen reader meanwhile.
  it('shows a part again once there is room', () => {
    const { rerender } = render(<DockParts parts={PARTS} room={90} />);
    expect(screen.getByText('card')).not.toBeVisible();
    expect(screen.getByText('card').parentElement!.className.split(' ')).toContain('absolute');
    rerender(<DockParts parts={PARTS} room={400} />);
    expect(shown()).toEqual(['note', 'controls', 'card']);
  });

  it('counts only the parts there are', () => {
    render(<DockParts parts={[null, part('controls', 0), part('card', 2)]} room={130} />);
    expect(shown()).toEqual(['controls', 'card']);
  });
});
