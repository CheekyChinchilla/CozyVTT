/**
 * TokenRotationField
 * Which way a token faces, in Edit Token: whole degrees clockwise from the top
 * of its picture. The map's token menu turns it in steps; this box sets an
 * exact value. It saves on blur or Enter, so typing "135" is one save.
 */

import { useEffect, useId, useRef, useState } from 'react';
import { facing } from '@/utils/tokenRotation';

interface TokenRotationFieldProps {
  /** The token's stored rotation. */
  value: number | undefined;
  /** The new facing, from 0 to 359, when it differs from `value`. */
  onCommit: (degrees: number) => void;
}

/** The facing typed, from 0 to 359, or null for no number. */
function degreesFrom(raw: string): number | null {
  const typed = Number(raw);
  return raw.trim() === '' || !Number.isFinite(typed) ? null : facing(typed);
}

// Not kept here: the form it is a part of keeps it.
export default function TokenRotationField({ value, onCommit }: TokenRotationFieldProps) {
  const shown = facing(value);
  const boxId = useId();
  const [draft, setDraft] = useState(String(shown));
  // What is being typed stays when the token is changed on another screen,
  // until it says which way the token faces, which is no change to it.
  const typing = useRef<string | null>(null);
  useEffect(() => {
    if (typing.current !== null && degreesFrom(typing.current) !== shown) return;
    typing.current = null;
    setDraft(String(shown));
  }, [shown]);

  const commit = () => {
    typing.current = null;
    const degrees = degreesFrom(draft);
    if (degrees === null) { setDraft(String(shown)); return; }
    setDraft(String(degrees));
    if (degrees !== shown) onCommit(degrees);
  };

  return (
    <div>
      <label htmlFor={boxId} className="text-xs text-stone-gray font-medium block mb-1">
        Facing <span className="font-normal">(degrees)</span>
      </label>
      <input
        id={boxId}
        type="number"
        step={15}
        value={draft}
        onChange={(e) => {
          typing.current = degreesFrom(e.target.value) === shown ? null : e.target.value;
          setDraft(e.target.value);
        }}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') commit(); }}
        aria-label="Facing in degrees clockwise"
        className="input-cozy input-cozy-number w-full text-sm"
      />
      <p className="text-[10px] text-stone-gray mt-1">
        Turns the token's picture clockwise: 0 is as uploaded, 90 a quarter turn right. Right-click the token on the map to turn it in steps of 45.
      </p>
    </div>
  );
}
