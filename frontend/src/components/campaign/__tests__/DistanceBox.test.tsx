/**
 * A box for a distance that may hold a decimal. What is typed stays as it is
 * typed, and is brought inside the limits when the box is left or Enter is
 * pressed. What the box says meanwhile is always inside them.
 */
import { useState } from 'react';
import { describe, it, expect } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import DistanceBox from '../DistanceBox';

let held: number;
let setHeld: (value: number) => void;
function Box({ start }: { start: number }) {
  const [value, setValue] = useState(start);
  held = value;
  setHeld = setValue;
  return <DistanceBox value={value} onChange={setValue} min={0.1} max={1000} aria-label="Scale" />;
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

  it('left empty goes back to what it held', () => {
    render(<Box start={7.5} />);
    type('12');
    fireEvent.change(box(), { target: { value: '' } });
    expect(held).toBe(7.5);
    fireEvent.blur(box());
    expect(box().value).toBe('7.5');
  });

  it('shows a value set from outside it', () => {
    render(<Box start={5} />);
    type('0');
    act(() => setHeld(20));
    expect(box().value).toBe('20');
  });
});
