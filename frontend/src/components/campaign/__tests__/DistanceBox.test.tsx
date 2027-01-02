/**
 * A box for a distance that may hold a decimal, with a point or a comma for
 * its mark (utils/typedDecimal.ts). What is typed stays as it is
 * typed, and is brought inside the limits when the box is left or Enter is
 * pressed. What the box says meanwhile is always inside them.
 */
import { useState } from 'react';
import { describe, it, expect } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import DistanceBox from '../DistanceBox';

let held: number;
let setHeld: (value: number) => void;
function Box({ start, step }: { start: number; step?: number }) {
  const [value, setValue] = useState(start);
  held = value;
  setHeld = setValue;
  return <DistanceBox value={value} onChange={setValue} min={0.1} max={1000} step={step} aria-label="Scale" />;
}
const box = () => screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Scale' });
/** Types a number a key at a time, from an empty box. */
const type = (text: string) => {
  fireEvent.change(box(), { target: { value: '' } });
  for (let i = 1; i <= text.length; i++) fireEvent.change(box(), { target: { value: text.slice(0, i) } });
};

describe('DistanceBox', () => {
  it.each([['0.5', 0.5], ['4.5', 4.5], ['0.25', 0.25], ['10', 10], ['12.75', 12.75]])('takes %s, typed a key at a time', (text, value) => {
    render(<Box start={5} />);
    type(text);
    expect(box().value).toBe(text);
    expect(held).toBe(value);
    fireEvent.blur(box());
    expect(box().value).toBe(String(value));
    expect(held).toBe(value);
  });

  it.each([['0', '0.1'], ['-3', '0.1'], ['2000', '1000'], ['2.349', '2.35']])('brings %s to %s when it is left, and not before', (text, kept) => {
    render(<Box start={5} />);
    fireEvent.change(box(), { target: { value: text } });
    expect(box().value).toBe(text);
    // A save made with the box still in use takes a number inside the limits.
    expect(held).toBe(Number(kept));
    fireEvent.blur(box());
    expect(box().value).toBe(kept);
  });

  it('does the same on Enter', () => {
    render(<Box start={5} />);
    fireEvent.change(box(), { target: { value: '2000' } });
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(box().value).toBe('1000');
  });

  it('leaves a number outside the limits alone when it is passed through', () => {
    render(<Box start={2000} />);
    fireEvent.focus(box());
    fireEvent.blur(box());
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(held).toBe(2000);
    expect(box().value).toBe('2000');
  });

  it('left empty goes back to what it held', () => {
    render(<Box start={7.5} />);
    type('12');
    fireEvent.change(box(), { target: { value: '' } });
    expect(held).toBe(7.5);
    fireEvent.blur(box());
    expect(box().value).toBe('7.5');
  });

  it.each([['2,5', 2.5], [',5', 0.5], ['0,25', 0.25], ['12,75', 12.75]])('takes %s, with a comma for its decimal mark', (text, value) => {
    render(<Box start={5} />);
    type(text);
    expect(box().value).toBe(text);
    expect(held).toBe(value);
    fireEvent.blur(box());
    expect(box().value).toBe(String(value));
    expect(held).toBe(value);
  });

  it.each(['blur', 'Enter'])('keeps the number in front of a decimal mark with nothing after it (%s)', (how) => {
    for (const text of ['2.', '2,']) {
      const { unmount } = render(<Box start={5} />);
      type(text);
      expect(held).toBe(2);
      if (how === 'blur') fireEvent.blur(box());
      else fireEvent.keyDown(box(), { key: 'Enter' });
      expect(box().value).toBe('2');
      expect(held).toBe(2);
      unmount();
    }
  });

  // A part of it was a number on the way, "1" or "2,50", and is not what was meant.
  it.each(['1,000', '2,500', '1e3', '12 ft', 'abc'])('goes back to what it held for %s, and says it cannot be read meanwhile', (text) => {
    render(<Box start={5} />);
    expect(box()).toBeValid();
    type(text);
    expect(box().value).toBe(text);
    expect(box()).toBeInvalid();
    expect(held).toBe(5);
    fireEvent.blur(box());
    expect(box().value).toBe('5');
    expect(box()).toBeValid();
    expect(held).toBe(5);
  });

  it('is not at fault while it is empty', () => {
    render(<Box start={5} />);
    fireEvent.change(box(), { target: { value: '' } });
    expect(box()).toBeValid();
  });

  it('gives a screen reader its number and its limits, and a phone the keys for a decimal', () => {
    render(<Box start={7.5} />);
    expect(box()).toHaveAttribute('aria-valuenow', '7.5');
    expect(box()).toHaveAttribute('aria-valuemin', '0.1');
    expect(box()).toHaveAttribute('aria-valuemax', '1000');
    expect(box()).toHaveAttribute('inputmode', 'decimal');
  });

  describe('the up and down arrow keys', () => {
    const press = (...keys: string[]) => {
      for (const key of keys) fireEvent.keyDown(box(), { key });
      return held;
    };

    it('change it by one, inside the limits', () => {
      render(<Box start={2.5} />);
      expect(press('ArrowUp')).toBe(3.5);
      expect(box().value).toBe('3.5');
      expect(press('ArrowDown', 'ArrowDown', 'ArrowDown')).toBe(0.5);
      expect(press('ArrowDown')).toBe(0.1);
      act(() => setHeld(1000));
      expect(press('ArrowUp')).toBe(1000);
    });

    it('go to the next whole step from the smallest where it has one', () => {
      render(<Box start={7.5} step={0.1} />);
      expect(press('ArrowUp')).toBe(7.6);
      act(() => setHeld(7.55));
      expect(press('ArrowUp')).toBe(7.6);
      act(() => setHeld(7.55));
      expect(press('ArrowDown')).toBe(7.5);
    });

    it('start from what is typed, or from what it held where that cannot be read', () => {
      render(<Box start={5} />);
      type('7,5');
      expect(press('ArrowUp')).toBe(8.5);
      type('1,000');
      expect(press('ArrowUp')).toBe(9.5);
      expect(box()).toBeValid();
    });

    it('are left alone with another key held', () => {
      render(<Box start={5} />);
      fireEvent.keyDown(box(), { key: 'ArrowUp', altKey: true });
      expect(held).toBe(5);
    });
  });

  it('shows a value set from outside it', () => {
    render(<Box start={5} />);
    type('0');
    act(() => setHeld(20));
    expect(box().value).toBe('20');
  });
});
