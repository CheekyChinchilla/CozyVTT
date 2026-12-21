/**
 * Changing a character's numbers that go back after a roll where the roll is
 * made, the sheet and the Roll... menu both: the one copy of what a change
 * does, which RollNumberControl asks for.
 *
 * A number changed is shown at once, and everything drawn from the sheet,
 * a roll's dice and whether it can be made, reads the number shown, so the
 * roll made straight after a change rolls it, and its reset is handed the
 * sheet as it read it. The change is saved to the character
 * (changeRollNumber, in the queue the resets use); while a save is on its
 * way the number shown is the one wanted. Once the last change of a field
 * has an answer, the field shows the character as the host holds it: as
 * the save answered it, which the host is told (`onOutcome`), or as it was
 * where the save failed, which the host is told too, to say so; the
 * control's box then shows that number, over anything typed (`failures`),
 * and the screen reader's line no longer says the number asked for.
 *
 * Offered only where the host says the reader may save the character (it
 * passes `onOutcome`) and the game system's definition is held; the server
 * checks the save as it checks any. A field for the GM alone is offered to
 * the GM only.
 */

import { useMemo, useRef, useState } from 'react';
import type { Character } from '@/types';
import { changeRollNumber, numberChangeSaid, rollNumberField, rollNumberStored, type ResetOutcome, type RollResets } from './resetAfterRoll';
import { withNumbersShown, type RollNumbers } from './rollNumbers';

interface RollNumbersOptions {
  /** The character, as the host holds it; null while it loads. */
  character: Pick<Character, 'id' | 'data'> | null;
  /** The entry of its game system with its definition held; null for any other system, and while the definition loads. */
  entry: RollResets['entry'] | null;
  /** Whether the reader is the GM of the character's campaign, from the campaign role. */
  readerIsGm: boolean;
  /**
   * Hears how each save went: the character as the server answered it, or
   * what to say of a failure. Absent for a reader who may not save the
   * character, who is offered nothing.
   */
  onOutcome?: (outcome: ResetOutcome) => void;
  /** Tells a screen reader a number a button changed ("Extra dice set to 2"), and nothing once a change fails. */
  say: (text: string) => void;
}

/** The sheet with the numbers shown, and the numbers offered; null where none are. */
export function useRollNumbers({ character, entry, readerIsGm, onOutcome, say }: RollNumbersOptions): { data: unknown; numbers: RollNumbers | null } {
  // The number shown for each field changed, by its id, while its save is on its way: null for an empty box.
  const [shown, setShown] = useState<ReadonlyMap<string, number | null>>(new Map());
  // How many changes of each field have no answer yet.
  const waiting = useRef(new Map<string, number>());
  // How many changes of each field have failed, which the control's box hears to show the stored number again.
  const [failed, setFailed] = useState<ReadonlyMap<string, number>>(new Map());
  const stored = character?.data;

  const data = useMemo(() => withNumbersShown(stored, shown), [stored, shown]);

  if (character === null || entry === null || onOutcome === undefined) return { data, numbers: null };
  const { definition } = entry;
  const id = character.id;

  const forget = (field: string) => setShown((before) => {
    if (!before.has(field)) return before;
    const after = new Map(before);
    after.delete(field);
    return after;
  });

  const numbers: RollNumbers = {
    offers: (field) => rollNumberField(definition, field.id, readerIsGm) === field,
    change: (field, value, by) => {
      if (rollNumberField(definition, field.id, readerIsGm) !== field) return;
      const next = rollNumberStored(field, value);
      if (next === undefined) return;
      waiting.current.set(field.id, (waiting.current.get(field.id) ?? 0) + 1);
      setShown((before) => new Map(before).set(field.id, next));
      if (by === 'step') say(numberChangeSaid(field.label, next));
      void changeRollNumber({ character: { id }, entry, field: field.id, value: next, readerIsGm }).then((outcome) => {
        const left = (waiting.current.get(field.id) ?? 1) - 1;
        if (left > 0) waiting.current.set(field.id, left);
        else waiting.current.delete(field.id);
        // A failure puts the stored number back; otherwise the last answer does, the host holding the character as saved.
        if (outcome.kind === 'failed' || left === 0) forget(field.id);
        // A failure no longer says the number asked for: the host says the failure.
        if (outcome.kind === 'failed') {
          setFailed((before) => new Map(before).set(field.id, (before.get(field.id) ?? 0) + 1));
          say('');
        }
        if (outcome.kind !== 'none') onOutcome(outcome);
      });
    },
    failures: (field) => failed.get(field.id) ?? 0,
  };
  return { data, numbers };
}
