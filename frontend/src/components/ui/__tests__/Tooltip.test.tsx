/**
 * A tooltip is on the page only while it shows.
 *
 * Hidden, it was still laid out, only transparent, so one beside the right
 * edge of the window made the whole page scroll sideways: 32 pixels on the
 * campaign page at any width, because of the header's last button. While it
 * showed it did so still.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import Tooltip from '../Tooltip';

afterEach(() => {
  vi.useRealTimers();
});

it('is on the page only while it shows', () => {
  vi.useFakeTimers();
  render(<Tooltip content="Hide session panel"><button>Panel</button></Tooltip>);
  const button = screen.getByRole('button', { name: 'Panel' });
  expect(screen.queryByRole('tooltip')).toBeNull();

  fireEvent.mouseEnter(button);
  act(() => { vi.advanceTimersByTime(400); });
  expect(screen.getByRole('tooltip').textContent).toBe('Hide session panel');
  expect(button.parentElement?.getAttribute('aria-describedby')).toBe(screen.getByRole('tooltip').id);

  fireEvent.mouseLeave(button);
  expect(screen.queryByRole('tooltip')).toBeNull();
});

describe('beside an edge of the window', () => {
  /** The bubble as the browser lays it out: `width` px round the middle of a button at `middle`, moved by its margin. */
  const showAt = (middle: number, width: number) => {
    vi.useFakeTimers();
    vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(1265);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return new DOMRect(middle - width / 2 + (parseFloat(this.style.marginLeft) || 0), 40, width, 24);
    });
    render(<Tooltip content="Hide session panel"><button>Panel</button></Tooltip>);
    fireEvent.focus(screen.getByRole('button', { name: 'Panel' }));
    act(() => { vi.advanceTimersByTime(400); });
    return screen.getByRole('tooltip').getBoundingClientRect();
  };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('is moved in from the right edge, so the page does not scroll', () => {
    expect(showAt(1237, 120).right).toBe(1257);
  });

  it('is moved in from the left edge', () => {
    expect(showAt(20, 120).left).toBe(8);
  });

  it('stays over the middle of its button elsewhere', () => {
    expect(showAt(600, 120).left).toBe(540);
  });
});
