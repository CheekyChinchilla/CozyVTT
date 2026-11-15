/**
 * The bar a sheet draws for a value that is spent and regained: the Horror
 * d100 sheet's Sanity, and a resource of an installed game system's sheet.
 *
 * It is filled as far as `value` goes towards `of`, from empty to full and
 * never past either end, and empty when there is nothing to measure
 * against. The bar carries no number: no one text colour reads on both the
 * fill and the track in every theme, so a sheet writes the number beside it.
 */

import React from 'react';

interface ResourceBarProps {
  /** How much there is. */
  value: number;
  /** What it is measured against: a full bar. */
  of: number;
  /** The fill's colour, a theme token's class. */
  fillClassName: string;
  /** The track's border colour, a theme token's class. */
  borderClassName: string;
}

/** How full the bar is, as a whole percentage from 0 to 100. */
export function resourceBarPercent(value: number, of: number): number {
  const ratio = of > 0 ? value / of : 0;
  return Math.max(0, Math.min(100, Math.round(ratio * 100)));
}

export const ResourceBar: React.FC<ResourceBarProps> = ({ value, of, fillClassName, borderClassName }) => (
  <div className={`relative w-full h-4 bg-ink/10 rounded-full overflow-hidden border ${borderClassName}`}>
    <div
      className={`absolute inset-y-0 left-0 ${fillClassName} transition-all duration-300 ease-out`}
      style={{ width: `${resourceBarPercent(value, of)}%` }}
    />
  </div>
);

export default ResourceBar;
