/**
 * HpAmountBox
 * A number box with Damage and Heal beside a set of hit point buttons: the
 * amount typed is applied as that many hit points lost or gained, by the
 * same call the ±1, 5 and 10 buttons make. The box takes a whole number;
 * what is too big, or refused otherwise, is answered as the buttons' own
 * changes are (the server decides, and the host shows what it answers).
 */

import { useState } from 'react';
import Button from '@/components/ui/Button';
import { HIT_POINT_WORDS, shownWord, type HitPointWords } from '@/game-systems/hitPointWords';

interface HpAmountBoxProps {
  /** Whose hit points these are, as the box is named for a screen reader. */
  label: string;
  /** What the hit points are called (game-systems/hitPointWords): "HP", or an installed game system's own word. */
  words?: HitPointWords;
  /** Called with a negative delta for Damage and a positive one for Heal, the same as a button's. */
  onApply: (delta: number) => void;
  className?: string;
}

/** The longest amount typed: six digits, one more than the server allows, so it is the server that refuses a number too big. */
const MAX_DIGITS = 6;

/** The longest word the box holds at its own width, on a phone's larger type as well. */
const FITS_OWN_WIDTH = 4;

// Not kept here: it is one number, sent as it is entered.
export default function HpAmountBox({ label, words = HIT_POINT_WORDS, onApply, className = '' }: HpAmountBoxProps) {
  const [typed, setTyped] = useState('');
  const amount = /^\d+$/.test(typed) ? Number.parseInt(typed, 10) : 0;
  // A longer word is given its own length beside the padding, up to the
  // row's width; the buttons wrap under a box that takes the row.
  const word = shownWord(words.short);
  const letters = Array.from(word).length;
  const roomy = letters > FITS_OWN_WIDTH;

  const apply = (sign: -1 | 1) => {
    if (amount < 1) return;
    onApply(sign * amount);
    setTyped('');
  };

  return (
    <div className={`flex flex-wrap items-center gap-1 ${className}`}>
      <input
        // No shared limit: it is a number.
        type="text"
        inputMode="numeric"
        autoComplete="off"
        maxLength={MAX_DIGITS}
        value={typed}
        onChange={(e) => setTyped(e.target.value.trim())}
        placeholder={word}
        title={roomy ? words.short : undefined}
        style={roomy ? { width: `calc(${letters}ch + 1.5rem)` } : undefined}
        aria-label={`${words.text.charAt(0).toUpperCase()}${words.text.slice(1)} to change, ${label}`}
        className={`input-cozy touch-target ${roomy ? 'min-w-16 max-w-full text-ellipsis' : 'w-16'} shrink-0 px-2 py-1 text-center text-xs`}
      />
      <Button type="button" variant="danger" size="sm" disabled={amount < 1} aria-label={`Damage ${label}`} onClick={() => apply(-1)} className="text-xs">
        Damage
      </Button>
      <Button type="button" variant="secondary" size="sm" disabled={amount < 1} aria-label={`Heal ${label}`} onClick={() => apply(1)} className="text-xs">
        Heal
      </Button>
    </div>
  );
}
