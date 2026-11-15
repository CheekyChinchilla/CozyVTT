/**
 * The choices of a select on an installed game system's sheet: each of the
 * package's options by its label, and "Not chosen" first, which leaves the
 * sheet storing none. The sheet stores the chosen option's id.
 *
 * A stored value the package does not offer (an option a later version of
 * the package dropped) shows as "(no longer offered)" and is kept until
 * another is chosen. It cannot be chosen again: the server refuses a save
 * holding it, so choosing "Not chosen" or an option has to be a change.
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
/** What a stored value the package does not offer is told apart by. */
const NOT_OFFERED = 'not-offered';

export const OptionSelect: React.FC<OptionSelectProps> = ({ options, value, onChange, id, 'aria-label': ariaLabel, className }) => {
  const chosen = typeof value === 'string' ? options.findIndex((option) => option.id === value) : -1;
  const notOffered = value !== undefined && chosen === -1;
  const selected = chosen !== -1 ? String(chosen) : notOffered ? NOT_OFFERED : NONE;
  return (
    <select
      id={id}
      aria-label={ariaLabel}
      value={selected}
      onChange={(event) => {
        const picked = event.target.value;
        if (picked === NOT_OFFERED) return;
        const place = picked === NONE ? -1 : Number(picked);
        onChange(Number.isInteger(place) ? options[place]?.id : undefined);
      }}
      className={className}
    >
      <option value={NONE}>Not chosen</option>
      {notOffered && <option value={NOT_OFFERED} disabled>(no longer offered)</option>}
      {options.map((option, index) => (
        <option key={index} value={String(index)}>{option.label}</option>
      ))}
    </select>
  );
};
