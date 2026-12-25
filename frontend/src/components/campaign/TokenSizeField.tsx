/**
 * TokenSizeField
 * How many squares a token covers, as Edit Token, the Token Manager and the
 * creature form offer it: three sizes, and Other for one that is none of
 * them. A size is lit only where both its sides match. The form draws the
 * label and names it here.
 */

import { useState } from 'react';
import { TOKEN_LIMITS } from '@/constants/tokenLimits';
import type { Size } from '@/types';
import { sizeInCells } from '@/utils/tokenCentre';

const SIZES: readonly { name: string; size: Size }[] = [
  { name: 'Small/Med', size: { width: 1, height: 1 } },
  { name: 'Large', size: { width: 2, height: 2 } },
  { name: 'Huge', size: { width: 3, height: 3 } },
];

const same = (a: Size, b: Size) => a.width === b.width && a.height === b.height;
const listed = (size: Size) => SIZES.some((one) => same(one.size, size));
/** Whether the server takes the size: one an older version stored can be larger than it does now. */
const taken = ({ width, height }: Size) => Math.max(width, height) <= TOKEN_LIMITS.maxSideCells;

interface TokenSizeFieldProps {
  /** The size as stored; a side that cannot be read is one square, as everywhere. */
  value: Size;
  /** The size chosen, when it differs from `value`. */
  onChange: (size: Size) => void;
  /** The id of the form's label for it. */
  labelledBy: string;
  /** The id of a line saying more, where the form has one. */
  describedBy?: string;
  /**
   * Each choice is saved as it is made. A size over the limit, once changed,
   * is then no longer the stored one and the server would refuse it, so it is
   * not offered again; a form saved later can still leave it as stored.
   */
  savesAtOnce?: boolean;
}

export default function TokenSizeField({ value, onChange, labelledBy, describedBy, savesAtOnce = false }: TokenSizeFieldProps) {
  const current = sizeInCells(value);
  // The last size shown that is none of the three, kept so it can be gone back
  // to while the form is open.
  const [kept, setKept] = useState<Size | null>(null);
  if (!listed(current) && (!savesAtOnce || taken(current)) && !(kept && same(kept, current))) setKept(current);
  const other = listed(current) ? kept : current;
  const offered = other ? [...SIZES, { name: 'Other', size: other }] : SIZES;

  return (
    <div role="group" aria-labelledby={labelledBy} aria-describedby={describedBy} className="flex gap-2">
      {offered.map(({ name, size }) => {
        const chosen = same(size, current);
        return (
          <button
            key={name}
            type="button"
            aria-pressed={chosen}
            onClick={() => { if (!chosen) onChange(size); }}
            className={`flex-1 min-w-0 py-1.5 text-center text-xs rounded-cozy border transition-all ${
              chosen
                ? 'border-moss-green bg-moss-green/10 text-brand-ink font-semibold'
                : 'border-moss-green/20 hover:border-moss-green/40 text-stone-gray'
            }`}
          >
            <span className="block">{name}</span>{' '}
            <span className="block text-[10px] opacity-60">{size.width}×{size.height}</span>
          </button>
        );
      })}
    </div>
  );
}
