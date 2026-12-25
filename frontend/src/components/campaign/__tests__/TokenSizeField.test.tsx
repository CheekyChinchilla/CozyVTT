/**
 * The one control for a token's size, which Edit Token and the Token Manager
 * share.
 *
 * The Token Manager lit a button by the width alone, so a token 2 squares
 * wide and 1 high would have read as Large. A size is lit only when both its
 * sides match, and one that is none of the three has a button of its own.
 */

import { useState } from 'react';
import { it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import TokenSizeField from '../TokenSizeField';

type Size = { width: number; height: number };

function Harness({ start, onChange }: { start: Size; onChange: (size: Size) => void }) {
  const [size, setSize] = useState(start);
  return (
    <>
      <h3 id="size-label">Size</h3>
      <TokenSizeField value={size} onChange={(next) => { onChange(next); setSize(next); }} labelledBy="size-label" />
    </>
  );
}

function show(start: Size) {
  const onChange = vi.fn();
  render(<Harness start={start} onChange={onChange} />);
  return onChange;
}

const names = () => screen.getAllByRole('button').map((b) => b.textContent);
const lit = () => screen.getAllByRole('button').filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.textContent);

it.each([
  [{ width: 1, height: 1 }, 'Small/Med 1×1'],
  [{ width: 2, height: 2 }, 'Large 2×2'],
  [{ width: 3, height: 3 }, 'Huge 3×3'],
])('lights the button of %o, and offers the three sizes alone', (size, name) => {
  show(size);
  expect(names()).toEqual(['Small/Med 1×1', 'Large 2×2', 'Huge 3×3']);
  expect(lit()).toEqual([name]);
});

it.each([
  [{ width: 2, height: 1 }, 'Other 2×1'],
  [{ width: 1, height: 3 }, 'Other 1×3'],
  [{ width: 4, height: 4 }, 'Other 4×4'],
])('shows %o under Other, and lights nothing else', (size, name) => {
  show(size);
  expect(names()).toEqual(['Small/Med 1×1', 'Large 2×2', 'Huge 3×3', name]);
  expect(lit()).toEqual([name]);
});

it('keeps the size under Other to go back to after another is chosen', async () => {
  const onChange = show({ width: 4, height: 2 });
  await userEvent.click(screen.getByRole('button', { name: 'Large 2×2' }));
  expect(lit()).toEqual(['Large 2×2']);
  await userEvent.click(screen.getByRole('button', { name: 'Other 4×2' }));
  expect(lit()).toEqual(['Other 4×2']);
  expect(onChange.mock.calls).toEqual([[{ width: 2, height: 2 }], [{ width: 4, height: 2 }]]);
});

it('changes nothing when the lit size is pressed again', async () => {
  const onChange = show({ width: 2, height: 2 });
  await userEvent.click(screen.getByRole('button', { name: 'Large 2×2' }));
  expect(onChange).not.toHaveBeenCalled();
});

it('is a labelled group a keyboard can use', async () => {
  const onChange = show({ width: 1, height: 1 });
  expect(screen.getByRole('group', { name: 'Size' })).toBeInTheDocument();
  await userEvent.tab();
  await userEvent.tab();
  expect(screen.getByRole('button', { name: 'Large 2×2' })).toHaveFocus();
  await userEvent.keyboard('{Enter}');
  expect(onChange).toHaveBeenCalledWith({ width: 2, height: 2 });
});
