import { useState } from 'react';
import { it, expect } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useFocusFirstLoaded } from '../useFocusFirstLoaded';

const button = (name: string) => screen.getByRole('button', { name });

function Parts() {
  const [rows, setRows] = useState(['rope']);
  const { listRef, loadingMore } = useFocusFirstLoaded(rows.length);
  const more = () => {
    loadingMore();
    setTimeout(() => setRows(['rope', 'lamp', 'cord']), 5);
  };
  return (
    <>
      <div ref={listRef}>{rows.map((row) => <div key={row}><button type="button">{row}</button></div>)}</div>
      {rows.length < 3 && <button type="button" onClick={more}>Load more</button>}
      <button type="button">Place all</button>
    </>
  );
}

async function loadMore(then = () => {}) {
  render(<Parts />);
  act(() => button('Load more').focus());
  fireEvent.click(button('Load more'));
  act(then);
  await screen.findByRole('button', { name: 'lamp' });
}

it('puts the keyboard on the first row that came, where a held key presses nothing', async () => {
  await loadMore();
  expect(button('lamp')).toHaveFocus();
  expect(fireEvent.keyDown(button('lamp'), { key: 'Enter', repeat: true })).toBe(false);
  expect(fireEvent.keyDown(button('lamp'), { key: 'Enter' })).toBe(true);
});

it('leaves the keyboard where the user has gone meanwhile', async () => {
  await loadMore(() => button('Place all').focus());
  expect(button('Place all')).toHaveFocus();
});
