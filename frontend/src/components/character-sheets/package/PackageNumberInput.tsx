/**
 * A number box of an installed game system's sheet, held to what the
 * server's schema takes for its field, column or resource part: a number
 * from its lowest to its highest, and whole where it must be.
 *
 * What is typed is kept while it is typed, so a number can be typed through
 * values on the way ("1" on the way to "18"), and the sheet takes it as soon
 * as it is one the field can hold. One outside that is not taken: the box
 * says what the field holds, and as it is left it moves to the nearest
 * number the field can hold. An emptied box holds no number, which a sheet
 * stores by leaving the key out. A stored number outside the bounds is
 * shown, and said to be outside, and kept until something is typed over it.
 * A host may drop what is typed (`dropTyped`), so the box shows the stored
 * value again while it keeps the focus, and may draw the line that says
 * what the field holds in a place of its own (`layout`).
 */

import React, { useId, useState, type ReactElement, type ReactNode } from 'react';
import { packageNumberFits, type PackageNumberBounds } from '@/utils/rules/packageSheet';

interface PackageNumberInputProps {
  /** The stored value; shown when it is a number. */
  value: unknown;
  bounds: PackageNumberBounds;
  /** Told each number the box takes, and undefined when it is emptied. */
  onChange: (value: number | undefined) => void;
  /** What a screen reader names the box, where no label names it. */
  'aria-label'?: string;
  id?: string;
  /** What the empty box shows as a hint, where it shows one. */
  placeholder?: string;
  className?: string;
  /**
   * Each time this changes, what is being typed is dropped and the box shows
   * `value` again, focus kept: a host whose change failed. Left out, what is
   * typed stays until the box is left.
   */
  dropTyped?: number;
  /**
   * Lays out the box and the line that says what the field holds, null
   * while the box needs none, for a host that draws that line in a place of
   * its own. Left out, the line is drawn straight after the box.
   */
  layout?: (box: ReactElement, hint: ReactElement | null) => ReactNode;
}

const writtenOut = (value: number) => value.toLocaleString('en-US', { maximumFractionDigits: 20 });

/** What a box with these bounds holds, in words. */
export function numberBoundsText(bounds: PackageNumberBounds): string {
  return `${bounds.integer ? 'A whole number' : 'A number'} from ${writtenOut(bounds.min)} to ${writtenOut(bounds.max)}`;
}

/** The number nearest `value` that the bounds take, or null where they take none. */
export function nearestNumber(value: number, bounds: PackageNumberBounds): number | null {
  const lowest = bounds.integer ? Math.ceil(bounds.min) : bounds.min;
  const highest = bounds.integer ? Math.floor(bounds.max) : bounds.max;
  const near = Math.min(Math.max(bounds.integer ? Math.round(value) : value, lowest), highest);
  return packageNumberFits(near, bounds) ? near : null;
}

const BLANK = /^\s*$/;

export const PackageNumberInput: React.FC<PackageNumberInputProps> = ({ value, bounds, onChange, 'aria-label': ariaLabel, id, placeholder, className, dropTyped, layout }) => {
  // What is being typed, with the dropTyped it was typed under; null while the box shows the stored value.
  const [typing, setTyping] = useState<{ text: string; under: number | undefined } | null>(null);
  const draft = typing !== null && typing.under === dropTyped ? typing.text : null;
  const setDraft = (text: string | null) => setTyping(text === null ? null : { text, under: dropTyped });
  const hintId = useId();
  const stored = typeof value === 'number' && Number.isFinite(value) ? value : null;
  const shown = draft ?? (stored === null ? '' : String(stored));
  const typedEmpty = draft !== null && BLANK.test(draft);
  const outside = draft !== null
    ? !typedEmpty && !packageNumberFits(Number(draft), bounds)
    : stored !== null && !packageNumberFits(stored, bounds);

  const handleChange = (text: string) => {
    setDraft(text);
    if (BLANK.test(text)) {
      if (value !== undefined) onChange(undefined);
      return;
    }
    const typed = Number(text);
    if (packageNumberFits(typed, bounds)) onChange(typed);
  };

  const handleBlur = () => {
    if (draft === null) return;
    setDraft(null);
    if (BLANK.test(draft)) return;
    const typed = Number(draft);
    if (!Number.isFinite(typed)) return;
    const near = nearestNumber(typed, bounds);
    // Focus passing through a box that holds a number is not an edit.
    if (near !== null && near !== stored) onChange(near);
  };

  const box = (
    <input
      type="number"
      id={id}
      aria-label={ariaLabel}
      aria-invalid={outside || undefined}
      aria-describedby={outside ? hintId : undefined}
      inputMode={bounds.integer && bounds.min >= 0 ? 'numeric' : 'decimal'}
      step={bounds.integer ? 1 : 'any'}
      min={bounds.min}
      max={bounds.max}
      value={shown}
      placeholder={placeholder}
      onChange={(event) => handleChange(event.target.value)}
      onBlur={handleBlur}
      className={className}
    />
  );
  const hint = outside ? (
    <span id={hintId} className="block mt-1 text-xs text-danger-ink">
      {numberBoundsText(bounds)}
    </span>
  ) : null;

  if (layout) return <>{layout(box, hint)}</>;
  return (
    <>
      {box}
      {hint}
    </>
  );
};
