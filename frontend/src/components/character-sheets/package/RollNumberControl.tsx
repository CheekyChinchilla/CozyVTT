/**
 * The control of a number that goes back after a roll (`"afterRoll":
 * "reset"`), such as "Extra dice", where a roll is made: on a character's
 * sheet or a creature's stat block, and in the Roll... menu. One fewer, the
 * number in a box that takes typing, one more; a group named for the field,
 * each button named for it too ("One more: Extra dice").
 *
 * It shows the value it is handed, and says each number wanted to its host,
 * which shows it at once and saves it to a character (useRollNumbers) or
 * holds it for a creature's next roll (useCreatureRollNumbers). The box is the
 * editor's (PackageNumberInput): a number the field cannot hold is not taken,
 * and moves to the nearest one as the box is left; an emptied box holds no
 * number, and shows the field's starting value as a hint, which a roll reads
 * it as. Where a change fails, the box shows the stored number again, over
 * anything typed, and keeps the focus (`failures`). A button counts from
 * the number shown, or from that starting value for an empty box, and goes
 * no further than the field's bounds: at a bound
 * it is marked unavailable and keeps the keyboard's focus. On the phone
 * layout each button is 44 px or more each way, and the box is 44 px tall
 * and never narrower than 40.
 *
 * It fits a narrow place, such as a sheet's cell of three columns beside a
 * roll button: the box narrows from 64 px to 40, and where even that does
 * not fit the parts wrap onto another line, never drawn over each other.
 * The line that says what the field holds is drawn under the whole control,
 * as wide as the control, so it moves none of its parts.
 */

import React, { useId } from 'react';
import { Minus, Plus } from 'lucide-react';
import type { PackageNumberField } from '@/utils/rules/packageDefinition';
import { packageNumberBounds, packageNumberStoredOr, packageNumberWhenEmpty } from '@/utils/rules/packageSheet';
import { useCompactLayout } from '@/contexts/LayoutContext';
import { PackageNumberInput, nearestNumber } from './PackageNumberInput';
import { numberText, storedNumber } from './sheetValues';

/** How a number wanted was asked for: a button's step, which a screen reader is told, or typing in the box, which it hears already. */
export type RollNumberChangedBy = 'step' | 'type';

interface RollNumberControlProps {
  field: PackageNumberField;
  /** The field's stored value, as the sheet shows it. */
  value: unknown;
  /** Told each number wanted, and null for an emptied box. */
  onChange: (value: number | null, by: RollNumberChangedBy) => void;
  /** Shows the field's label above the control, where nothing else names it on the screen. */
  showLabel?: boolean;
  /** How many changes of the field have failed: each shows `value` in the box again, over anything typed. */
  failures?: number;
}

const STEP = 'touch-target inline-flex items-center justify-center shrink-0 p-1.5 rounded-md border border-moss-green/30 bg-paper/60 text-ink-secondary hover:bg-paper/80 transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand aria-disabled:opacity-40 aria-disabled:cursor-not-allowed';
const BOX = 'w-16 basis-10 grow min-w-10 max-w-16 px-2 py-1 text-base text-center bg-paper text-ink border border-ink/20 rounded-md focus:outline-hidden focus:ring-2 focus:ring-brand aria-invalid:border-danger input-cozy-number';

export const RollNumberControl: React.FC<RollNumberControlProps> = ({ field, value, onChange, showLabel = false, failures }) => {
  const compact = useCompactLayout();
  const labelId = useId();
  const bounds = packageNumberBounds(field);
  const whenEmpty = packageNumberWhenEmpty(field);
  // What the box holds, or what an empty one reads as.
  const from = storedNumber(packageNumberStoredOr(value, whenEmpty)) ?? 0;
  const lowest = bounds.integer ? Math.ceil(bounds.min) : bounds.min;
  const highest = bounds.integer ? Math.floor(bounds.max) : bounds.max;
  const fewerOff = from <= lowest;
  const moreOff = from >= highest;
  const step = (by: 1 | -1, off: boolean) => {
    if (off) return;
    const next = nearestNumber(from + by, bounds);
    if (next !== null) onChange(next, 'step');
  };
  const size = compact ? ' min-h-11 min-w-11' : '';

  return (
    <div
      role="group"
      {...(showLabel ? { 'aria-labelledby': labelId } : { 'aria-label': field.label })}
      className="min-w-0"
    >
      {showLabel && <div id={labelId} className="text-xs text-warm-gray mb-1 wrap-anywhere">{field.label}</div>}
      <PackageNumberInput
        value={value}
        bounds={bounds}
        onChange={(next) => onChange(next ?? null, 'type')}
        aria-label={field.label}
        placeholder={whenEmpty === null ? undefined : numberText(whenEmpty)}
        className={`${BOX}${compact ? ' min-h-11' : ''}`}
        dropTyped={failures}
        layout={(box, hint) => (
          <>
            <div className="flex flex-wrap items-start gap-1.5">
              <button type="button" aria-label={`One fewer: ${field.label}`} aria-disabled={fewerOff || undefined} onClick={() => step(-1, fewerOff)} className={`${STEP}${size}`}>
                <Minus className="w-4 h-4" aria-hidden="true" />
              </button>
              {box}
              <button type="button" aria-label={`One more: ${field.label}`} aria-disabled={moreOff || undefined} onClick={() => step(1, moreOff)} className={`${STEP}${size}`}>
                <Plus className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
            {/* Under the whole control, as wide as it is and adding no width of its own, wrapping between words. */}
            {hint && <div className="contain-inline-size wrap-break-word">{hint}</div>}
          </>
        )}
      />
    </div>
  );
};

export default RollNumberControl;
