// ============================================
// DistanceBox
// A number box for a distance in the map's unit, which may hold a decimal:
// a map's scale in Create Map and Edit Map, and a spell area's size and
// width. What is typed stays as typed ("0." on the way to "0.5") until the
// box is left or Enter is pressed, and is then brought inside the limits, to
// two decimal places. `onChange` is told at every key, always of a number
// inside the limits, so a save made with the box still in use is a good one.
// ============================================

import { useEffect, useRef, useState, type InputHTMLAttributes } from 'react';
import { toHundredths } from '@/utils/distance';

interface DistanceBoxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'onChange' | 'onBlur' | 'onKeyDown' | 'min' | 'max'> {
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}

export default function DistanceBox({ value, min, max, onChange, step = 'any', ...input }: DistanceBoxProps) {
  const [draft, setDraft] = useState(String(value));
  // What the box holds once it is left empty, and what `onChange` was last told.
  const settled = useRef(value);
  const told = useRef(value);

  // A value from outside, as a preset gives, takes the place of what was typed.
  useEffect(() => {
    if (value === told.current) return;
    told.current = value;
    settled.current = value;
    setDraft(String(value));
  }, [value]);

  /**
   * The number typed, inside the limits; what the box held before for an
   * empty box. Text the browser cannot read as a number yet, such as "2." or
   * "1," on the way to a decimal, it reports as empty and as bad input: the
   * last number it could read stands meanwhile.
   */
  const read = ({ value: raw, validity }: HTMLInputElement): number => {
    if (validity.badInput) return told.current;
    const typed = raw.trim() === '' ? NaN : Number(raw);
    return Number.isFinite(typed) ? Math.min(max, Math.max(min, toHundredths(typed))) : settled.current;
  };
  const tell = (next: number) => {
    told.current = next;
    if (next !== value) onChange(next);
  };
  const commit = (box: HTMLInputElement) => {
    const next = read(box);
    settled.current = next;
    setDraft(String(next));
    tell(next);
  };

  return (
    <input
      {...input}
      type="number"
      inputMode="decimal"
      min={min}
      max={max}
      step={step}
      value={draft}
      onChange={(e) => {
        setDraft(e.target.value);
        tell(read(e.target));
      }}
      onBlur={(e) => commit(e.currentTarget)}
      onKeyDown={(e) => { if (e.key === 'Enter') commit(e.currentTarget); }}
    />
  );
}
