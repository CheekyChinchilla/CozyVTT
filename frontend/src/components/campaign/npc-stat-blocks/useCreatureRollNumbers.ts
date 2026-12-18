/**
 * Changing a creature's numbers that go back after a roll (`"afterRoll":
 * "reset"` on a `number` field of a package's `creatures`) where its roll is
 * made: its Roll... menu and its stat block's roll buttons. The counterpart
 * of a character's useRollNumbers, with no save.
 *
 * A number changed is held here, by the menu or the stat block that shows
 * it, and nowhere else: what is drawn and rolled reads the stat block's
 * values with it in place (`data`), so the dice listed and the roll made
 * follow it. Once a roll that read it has been made (`rolled`) it is let go,
 * and the field shows the stat block's own number again: the one it holds,
 * or the field's starting value where it holds none. Closing the menu or
 * the stat block lets every change go.
 *
 * Nothing is ever written: not the stat block, not the token, not the
 * creature. A stat block is saved whole, so a save made here could undo a
 * change made to it meanwhile; there is none to make.
 */

import { useMemo, useState } from 'react';
import type { PackageNumberField, SystemPackage } from '@/utils/rules/packageDefinition';
import { packageNumberStoredOr, type PackageReset } from '@/utils/rules/packageSheet';
import { numberChangeSaid, rollNumberField, rollNumberStored } from '@/components/character-sheets/package/resetAfterRoll';
import { withNumbersShown, type RollNumbers } from '@/components/character-sheets/package/rollNumbers';
import { numberText, ownKeys, storedNumber } from '@/components/character-sheets/package/sheetValues';

interface CreatureRollNumbersOptions {
  /** The creature as a package of its own (creatureSheetDefinition); null where its package or its creatures are not held. */
  definition: SystemPackage | null;
  /** The values the stat block keeps. */
  values: unknown;
  /** Tells a screen reader a number a button changed ("Extra dice set to 2"), or one a roll let go ("Extra dice set back to 1"). */
  say: (text: string) => void;
}

/** What a creature's menu or stat block draws and rolls from, the numbers it offers, and what it tells once a roll is made. */
export interface CreatureRollNumbers {
  /** The stat block's values with each number changed here in place. */
  readonly data: unknown;
  /** The numbers offered; null where the creature's package is not held. */
  readonly numbers: RollNumbers | null;
  /** Tells that a roll that read `resets` (PackageSheet's `resets`) has been made: each goes back to the stat block's number. */
  readonly rolled: (resets: readonly PackageReset[]) => void;
}

export function useCreatureRollNumbers({ definition, values, say }: CreatureRollNumbersOptions): CreatureRollNumbers {
  // The number shown for each field changed, by its id: null for an empty box.
  const [shown, setShown] = useState<ReadonlyMap<string, number | null>>(new Map());
  // Only a field that is still such a number of the creature is read in its place.
  const held = useMemo(() => {
    if (definition === null) return new Map<string, number | null>();
    return new Map([...shown].filter(([id]) => rollNumberField(definition, id, true) !== null));
  }, [definition, shown]);
  const data = useMemo(() => withNumbersShown(values, held), [values, held]);

  if (definition === null) return { data, numbers: null, rolled: () => undefined };

  // A stat block is the GM's already, and a creature marks no part for the GM alone.
  const ownField = (field: PackageNumberField) => rollNumberField(definition, field.id, true) === field;
  const numbers: RollNumbers = {
    offers: ownField,
    change: (field, value, by) => {
      if (!ownField(field)) return;
      const next = rollNumberStored(field, value);
      if (next === undefined) return;
      setShown((before) => new Map(before).set(field.id, next));
      if (by === 'step') say(numberChangeSaid(field.label, next));
    },
  };

  const rolled = (resets: readonly PackageReset[]) => {
    const going = resets.filter(({ field }) => held.has(field));
    if (going.length === 0) return;
    setShown((before) => {
      const after = new Map(before);
      for (const { field } of going) after.delete(field);
      return after;
    });
    const stored = ownKeys(values);
    say(going.flatMap(({ field, value }) => {
      const part = rollNumberField(definition, field, true);
      const back = storedNumber(packageNumberStoredOr(stored.get(field), value));
      return part === null || back === null ? [] : [`${part.label} set back to ${numberText(back)}`];
    }).join('; '));
  };

  return { data, numbers, rolled };
}
