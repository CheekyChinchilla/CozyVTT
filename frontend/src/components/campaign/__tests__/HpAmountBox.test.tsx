/**
 * The number box beside the hit point buttons: a typed whole number applied
 * as damage or healing through the same call the buttons make.
 */

import { it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import HpAmountBox from '../HpAmountBox';

const box = () => screen.getByRole('textbox', { name: 'Hit points to change, Wren' }) as HTMLInputElement;

function show(onApply = vi.fn()) {
  render(<HpAmountBox label="Wren" onApply={onApply} />);
  return onApply;
}

it("says an installed game system's own word for hit points where it is given one", () => {
  render(<HpAmountBox label="Wren" words={{ short: 'Vigor', title: 'Vigor', text: 'Vigor' }} onApply={vi.fn()} />);
  expect(screen.getByRole('textbox', { name: 'Vigor to change, Wren' })).toHaveAttribute('placeholder', 'Vigor');
});

it("gives the box room for the whole of a longer word, and ends one it cannot hold at a cut", () => {
  render(<HpAmountBox label="Wren" words={{ short: 'Stamina', title: 'Stamina', text: 'Stamina' }} onApply={vi.fn()} />);
  const stamina = screen.getByRole('textbox', { name: 'Stamina to change, Wren' });
  expect(stamina.style.width).toBe('calc(7ch + 1.5rem)');
  expect(stamina).toHaveClass('min-w-16', 'max-w-full', 'text-ellipsis');
  expect(stamina).not.toHaveClass('w-16');
  expect(stamina).toHaveAttribute('title', 'Stamina');
});

it('keeps the box its own width for HP', () => {
  show();
  expect(box().style.width).toBe('');
  expect(box()).toHaveClass('w-16');
  expect(box()).not.toHaveAttribute('title');
});

it('says HP in the box where it is given no word', () => {
  show();
  expect(box()).toHaveAttribute('placeholder', 'HP');
});

it('applies what is typed as damage, negative, and empties the box', () => {
  const onApply = show();
  fireEvent.change(box(), { target: { value: '23' } });
  fireEvent.click(screen.getByRole('button', { name: 'Damage Wren' }));
  expect(onApply).toHaveBeenCalledWith(-23);
  expect(box().value).toBe('');
});

it('applies what is typed as healing, positive', () => {
  const onApply = show();
  fireEvent.change(box(), { target: { value: '8' } });
  fireEvent.click(screen.getByRole('button', { name: 'Heal Wren' }));
  expect(onApply).toHaveBeenCalledWith(8);
});

it('offers neither button until the box holds a whole number above zero', () => {
  const onApply = show();
  const damage = screen.getByRole('button', { name: 'Damage Wren' });
  const heal = screen.getByRole('button', { name: 'Heal Wren' });
  for (const typed of ['', '0', 'abc', '2.5', '-3']) {
    fireEvent.change(box(), { target: { value: typed } });
    expect(damage).toBeDisabled();
    expect(heal).toBeDisabled();
  }
  fireEvent.click(damage);
  expect(onApply).not.toHaveBeenCalled();
  fireEvent.change(box(), { target: { value: '1' } });
  expect(damage).not.toBeDisabled();
});

it('keeps the box and its buttons a finger can press', () => {
  show();
  for (const el of [box(), screen.getByRole('button', { name: 'Damage Wren' }), screen.getByRole('button', { name: 'Heal Wren' })]) {
    expect(el.className.split(/\s+/)).toContain('touch-target');
  }
});

it('keeps the box wide enough to read what is typed, moving the buttons to a line of their own on a narrow card', () => {
  const { container } = render(<HpAmountBox label="Wren" onApply={() => undefined} />);
  const box = screen.getByLabelText('Hit points to change, Wren');
  const classes = box.className.split(/\s+/);
  expect(classes).toContain('w-16');
  expect(classes).toContain('shrink-0');
  expect(classes).not.toContain('min-w-0');
  expect((container.firstElementChild as HTMLElement).className.split(/\s+/)).toContain('flex-wrap');
});
