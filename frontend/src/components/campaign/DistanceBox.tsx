// ============================================
// DistanceBox
// A number box for a distance in the map's unit, which may hold a decimal:
// a map's scale in Create Map and Edit Map, and a spell area's size and
// width. What is typed stays as typed ("0." on the way to "0.5") until the
// box is left or Enter is pressed, and is then brought inside the limits, to
// two decimal places. `onChange` is told at every key, always of a number
// inside the limits, so a save made with the box still in use is a good one.
//
// It is a text box: a browser's number box takes the decimal mark of its own
// language alone, and gives a number nobody typed for the other. Here either
// mark is one (utils/typedDecimal.ts). Text that cannot be read marks the box
// as invalid, and the number is the one from before it was typed. To a
// screen reader and the arrow keys it is still a box for a number.
// ============================================

import { useEffect, useRef, useState, type InputHTMLAttributes } from 'react';
import { toHundredths } from '@/utils/distance';
import { typedDecimal } from '@/utils/typedDecimal';

interface DistanceBoxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'onChange' | 'onBlur' | 'onKeyDown' | 'min' | 'max' | 'step'> {
  value: number;
  min: number;
  max: number;
  /** What an arrow key changes it by, in whole steps from `min`. Left out, by `nudge` from where it is. */
  step?: number;
  /** What an arrow key changes it by from where it is, with no `step`. */
  nudge?: number;
  onChange: (value: number) => void;
}

// Not kept here: it is one number, sent as it is entered.
export default function DistanceBox({ value, min, max, onChange, step, nudge = 1, ...input }: DistanceBoxProps) {
  const [draft, setDraft] = useState(String(value));
  // What the box holds once it is left with no number in it, and what `onChange` was last told.
  const settled = useRef(value);
  const told = useRef(value);
  // Whether anything was typed since the box was last settled. Focus passing
  // through is not an edit: a stored number outside the limits stays as it is.
  const typed = useRef(false);

  // A value from outside, as a preset gives, takes the place of what was typed.
  useEffect(() => {
    if (value === told.current) return;
    told.current = value;
    settled.current = value;
    setDraft(String(value));
  }, [value]);

  const within = (number: number) => Math.min(max, Math.max(min, toHundredths(number)));
  /** The number typed, inside the limits; what the box held before for text that says none, and for an empty box. */
  const read = (text: string): number => {
    const typed = typedDecimal(text);
    return typed === null ? settled.current : within(typed);
  };
  const tell = (next: number) => {
    told.current = next;
    if (next !== value) onChange(next);
  };
  const settle = (next: number) => {
    typed.current = false;
    settled.current = next;
    setDraft(String(next));
    tell(next);
  };
  const settleTyped = (text: string) => { if (typed.current) settle(read(text)); };
  const stepped = (from: number, by: 1 | -1): number => {
    if (step === undefined) return within(from + by * nudge);
    // To a thousandth of a step, so 7.5 is a whole number of steps of 0.1.
    const steps = Math.round(((from - min) / step) * 1000) / 1000;
    return within(min + (by === 1 ? Math.floor(steps) + 1 : Math.ceil(steps) - 1) * step);
  };

  return (
    <input
      // No shared limit: it is a number.
      {...input}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      role="spinbutton"
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-invalid={(draft.trim() !== '' && typedDecimal(draft) === null) || undefined}
      value={draft}
      onChange={(e) => {
        typed.current = true;
        setDraft(e.target.value);
        tell(read(e.target.value));
      }}
      onBlur={(e) => settleTyped(e.currentTarget.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') settleTyped(e.currentTarget.value);
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
        if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
        e.preventDefault();
        settle(stepped(read(e.currentTarget.value), e.key === 'ArrowUp' ? 1 : -1));
      }}
    />
  );
}
