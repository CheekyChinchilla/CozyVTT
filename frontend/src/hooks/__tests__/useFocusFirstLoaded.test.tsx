import { useState, type MouseEvent } from 'react';
import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useFocusFirstLoaded } from '../useFocusFirstLoaded';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const button = (name: string) => screen.getByRole('button', { name });

function Parts() {
  const [rows, setRows] = useState(['rope']);
  const { listRef, loadingMore } = useFocusFirstLoaded(rows.length);
  const more = ({ currentTarget }: MouseEvent<HTMLButtonElement>) => {
    loadingMore(currentTarget);
    setTimeout(() => setRows(['rope', 'lamp', 'cord']), 5);
  };
  return (
    <>
      <div ref={listRef}>{rows.map((row) => <div key={row}><button type="button">{row}</button></div>)}</div>
      {rows.length < 3 && <button type="button" onClick={more}>Load more</button>}
      <button type="button">Place all</button>
      <input aria-label="Search" />
    </>
  );
}

/** Presses Load more with `from` focused, does `then`, and has the rows come, with all that follows from them done. */
function loadMore(then = () => {}, from = () => button('Load more')) {
  render(<Parts />);
  act(() => from().focus());
  fireEvent.click(button('Load more'));
  act(then);
  act(() => { vi.advanceTimersByTime(5); });
  expect(button('lamp')).toBeInTheDocument();
}

it('puts the keyboard on the first row that came, where a held key presses nothing', () => {
  loadMore();
  expect(button('lamp')).toHaveFocus();
  expect(fireEvent.keyDown(button('lamp'), { key: 'Enter', repeat: true })).toBe(false);
  expect(fireEvent.keyDown(button('lamp'), { key: 'Enter' })).toBe(true);
});

it('leaves the keyboard where the user has gone meanwhile', () => {
  loadMore(() => button('Place all').focus());
  expect(button('Place all')).toHaveFocus();
});

// Assistive technology can press a button and leave the focus where it was.
it('leaves the keyboard in a box that had it all through the press', () => {
  const box = () => screen.getByRole('textbox', { name: 'Search' });
  loadMore(undefined, box);
  expect(box()).toHaveFocus();
});
