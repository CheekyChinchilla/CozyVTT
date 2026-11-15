/**
 * The choices of a select on an installed game system's sheet: each of the
 * package's options by its label, and "Not chosen" first, which leaves the
 * sheet storing none. The sheet stores the chosen option's id. A stored id
 * the package does not offer shows as not chosen, and is kept until
 * another is chosen.
 *
 * An option's label is its text; each is told apart by its place in the
 * list, so no id of the package is written into the page.
 */

import React from 'react';
import type { PackageOption } from '@/utils/rules/packageDefinition';

interface OptionSelectProps {
  options: readonly PackageOption[];
  /** The stored value. */
  value: unknown;
  /** Told the chosen option's id, and undefined for none. */
  onChange: (id: string | undefined) => void;
  id?: string;
  /** What a screen reader names the box, where no label names it. */
  'aria-label'?: string;
  className?: string;
}

/** What "Not chosen" is told apart by. */
const NONE = '';

export const OptionSelect: React.FC<OptionSelectProps> = ({ options, value, onChange, id, 'aria-label': ariaLabel, className }) => {
  const chosen = typeof value === 'string' ? options.findIndex((option) => option.id === value) : -1;
  return (
    <select
      id={id}
      aria-label={ariaLabel}
      value={chosen === -1 ? NONE : String(chosen)}
      onChange={(event) => {
        const place = event.target.value === NONE ? -1 : Number(event.target.value);
        onChange(Number.isInteger(place) ? options[place]?.id : undefined);
      }}
      className={className}
    >
      <option value={NONE}>Not chosen</option>
      {options.map((option, index) => (
        <option key={index} value={String(index)}>{option.label}</option>
      ))}
    </select>
  );
};
