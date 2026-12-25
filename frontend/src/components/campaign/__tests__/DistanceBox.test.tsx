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

  // Half a decimal is no number to some browsers, which then report an empty
  // box and bad input: "1," in Firefox in English, "2." in Chromium in
  // German. It was read as an empty box, and what the box held before came
  // back. jsdom reports an empty box and no bad input, so the test says it.
  describe('while the browser cannot read what is typed', () => {
    const report = (value: string, badInput: boolean) => {
      Object.defineProperty(box(), 'validity', { value: { badInput }, configurable: true });
      fireEvent.change(box(), { target: { value } });
    };

    it.each(['blur', 'Enter'])('keeps the last number it could, for a save and when it is left (%s)', (how) => {
      render(<Box start={5} />);
      report('2', false);
      report('', true);
      expect(held).toBe(2);
      if (how === 'blur') fireEvent.blur(box());
      else fireEvent.keyDown(box(), { key: 'Enter' });
      expect(box().value).toBe('2');
      expect(held).toBe(2);
    });

    it('goes on to the decimal once it is whole', () => {
      render(<Box start={5} />);
      report('1', false);
      report('', true);
      report('1.5', false);
      expect(held).toBe(1.5);
      fireEvent.blur(box());
      expect(box().value).toBe('1.5');
    });

    // ",5" typed into an emptied box, read as half in German and not at all in English.
    it('keeps what the box held before when nothing typed was a number', () => {
      render(<Box start={5} />);
      report('', false);
      report('', true);
      expect(held).toBe(5);
      fireEvent.blur(box());
      expect(box().value).toBe('5');
      expect(held).toBe(5);
    });

    it('reads ".5", as Chromium reports ",5" in German', () => {
      render(<Box start={5} />);
      report('', true);
      report('.5', false);
      expect(held).toBe(0.5);
    });
  });

  it('shows a value set from outside it', () => {
    render(<Box start={5} />);
    type('0');
    act(() => setHeld(20));
    expect(box().value).toBe('20');
  });
});
