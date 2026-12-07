/**
 * Toast placement and legibility.
 *
 * Reported from a live game: the message shown when a move onto an occupied
 * square is refused appeared at the bottom of the screen, cut off and
 * unreadable.
 *
 * The component was fine. The map wrapped it in a positioning div carrying
 * `-translate-x-1/2`, and a transform makes that div the containing block for
 * `position: fixed` descendants — so the toast anchored to a zero-width element
 * at the bottom of the map rather than the viewport, and `max-w-md` measured
 * against the same sliver and wrapped the text into a column a few characters
 * wide. `pointer-events-none` on the wrapper disabled the close button too.
 *
 * jsdom does no layout, so none of that can be caught by measuring. What is
 * pinned here is the contract the wrapper broke: this component places itself
 * against the viewport, and callers must render it bare.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Toast from '../Toast';

const noop = () => {};

describe('Toast', () => {
  it('shows the message it was given', () => {
    render(<Toast show message="Goblin Sniper is already standing there." onClose={noop} />);
    expect(screen.getByText('Goblin Sniper is already standing there.')).toBeInTheDocument();
  });

  // A see-through tint was hard to read over a sheet's header on a phone.
  it('draws each kind of message on a solid colour, so it reads over a map or a sheet', () => {
    for (const [type, tone] of [['success', 'toast-success'], ['error', 'toast-danger'], ['warning', 'toast-warning'], ['info', 'toast-info']] as const) {
      const { unmount } = render(<Toast show type={type} message="Saved" onClose={noop} />);
      const card = screen.getByRole('alert');
      expect(card.className).toContain(tone);
      expect(card.className).not.toMatch(/glass-panel|bg-[a-z]+\/\d+/);
      unmount();
    }
  });

  it('renders nothing when not shown', () => {
    render(<Toast show={false} message="Hidden" onClose={noop} />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  // The contract a wrapper must not interfere with. `fixed` only means "the
  // viewport" while no ancestor has a transform, filter or containment, so a
  // caller that wraps this in a positioned div silently moves it elsewhere.
  it('positions itself against the viewport, needing no wrapper', () => {
    render(<Toast show message="Placed" onClose={noop} />);
    const positioned = screen.getByRole('alert').parentElement!;
    expect(positioned.className).toContain('fixed');
    expect(positioned.className).toContain('top-4');
    expect(positioned.className).toContain('right-[calc(1rem_+_var(--scroll-lock-gap,0px))]');
  });

  it('wraps a long message instead of truncating it', () => {
    const long =
      'Dire Rat Swarm is already standing there, and so is everything else that ' +
      'happens to be crowded onto this particular square of the battlemap.';
    render(<Toast show message={long} onClose={noop} />);

    const text = screen.getByText(long);
    expect(text.className).toContain('wrap-break-word');
    expect(text.className).not.toContain('truncate');
    expect(text.className).not.toContain('whitespace-nowrap');
  });

  it('can be dismissed', async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<Toast show message="Dismiss me" onClose={onClose} />);

    await user.click(screen.getByRole('button', { name: 'Close notification' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('announces itself to a screen reader', () => {
    render(<Toast show message="Announced" onClose={noop} />);
    const alert = screen.getByRole('alert');
    expect(alert).toHaveAttribute('aria-live', 'assertive');
  });
});

// A page that hands the toast a new close function each time it draws (the
// Asset Library did) restarted its timer on every draw, so it stayed up for as
// long as the page kept drawing.
describe('Toast timing', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('closes after its own time, however often its page draws', () => {
    vi.useFakeTimers();
    const closed = vi.fn();
    const { rerender } = render(<Toast show message="Uploaded" onClose={() => closed()} duration={5000} />);
    vi.advanceTimersByTime(3000);
    rerender(<Toast show message="Uploaded" onClose={() => closed()} duration={5000} />);
    vi.advanceTimersByTime(2100);
    expect(closed).toHaveBeenCalledTimes(1);
  });
});

describe('Toast on a touch screen', () => {
  // The close button was the 16-pixel cross alone.
  it('has a close button big enough for a finger, with its cross in the middle', () => {
    render(<Toast show message="Saved" onClose={noop} />);

    expect(screen.getByRole('button', { name: 'Close notification' }).className.split(/\s+/))
      .toEqual(expect.arrayContaining(['touch-target', 'inline-flex', 'items-center', 'justify-center']));
  });
});

// Placed 16 px from the right, a long message was as wide as the screen left
// it and met a phone's left edge. It now keeps 16 px from both edges, and is
// at most 448 px wide wherever that fits, as before.
describe('Toast on a phone', () => {
  it('keeps 16 px from both edges of a narrow screen', () => {
    render(<Toast show message="Placed" onClose={noop} />);
    const classes = screen.getByRole('alert').parentElement?.className.split(/\s+/) ?? [];
    expect(classes).toContain('max-w-[min(28rem,calc(100vw-2rem))]');
    expect(classes).not.toContain('max-w-md');
  });
});
