/**
 * What a character's and a creature's numbers that go back after a roll
 * (`"afterRoll": "reset"`) share where the roll is made: the shape of what a
 * host offers (RollNumbers, which RollNumberControl asks), the sheet or the
 * stat block as the numbers shown make it, and which of them a menu offers
 * above its rolls. A character's host saves each change (useRollNumbers); a
 * creature's holds it for its next roll and writes nothing
 * (useCreatureRollNumbers).
 */

import { useState } from 'react';
import type { CharacterRolls } from '@/utils/characterRolls';
import type { PackageNumberField, SystemPackage } from '@/utils/rules/packageDefinition';
import { isSheetObject } from './sheetValues';
import { withKey } from './sheetEdits';
import type { RollNumberChangedBy } from './RollNumberControl';

/** The numbers that go back after a roll a reader may change where a roll is made, as a sheet, a stat block or a menu offers them. */
export interface RollNumbers {
  /** Whether the reader is offered the control of `field`: a number that goes back after a roll, a character's for the GM alone only for the GM. */
  offers: (field: PackageNumberField) => boolean;
  /** Shows `value` for `field` at once: a character's host saves it, a creature's holds it for the next roll. */
  change: (field: PackageNumberField, value: number | null, by: RollNumberChangedBy) => void;
  /** How many changes of `field` have failed, each putting the stored number back in its box; a creature's never do. */
  failures: (field: PackageNumberField) => number;
}

/**
 * `stored`, a sheet or a stat block's values, with each number of `shown`
 * in place of its own, by the field's id: an empty box (null) holds no
 * number, so its key is taken away. `stored` itself where nothing is shown;
 * a new object otherwise, `stored` left as it was.
 */
export function withNumbersShown(stored: unknown, shown: ReadonlyMap<string, number | null>): unknown {
  if (shown.size === 0) return stored;
  let sheet: Record<string, unknown> = isSheetObject(stored) ? { ...stored } : {};
  for (const [field, value] of shown) sheet = withKey(sheet, field, value ?? undefined);
  return sheet;
}

/**
 * The numbers a Roll... menu offers above its rolls: those that go back
 * after a roll that a roll it lists reads (a roll option's `resets`) and
 * that `numbers` offers, in the order `definition` lists them; none where
 * `numbers` or `definition` is null. One offered stays offered while the
 * menu is open, so the roll a number puts out of reach can be brought back.
 */
export function useRollNumbersOffered(definition: SystemPackage | null, rolls: CharacterRolls | null, numbers: RollNumbers | null): PackageNumberField[] {
  const listed = new Set((rolls?.groups ?? []).flatMap((group) => group.rolls.flatMap((option) => (option.resets ?? []).map(({ field }) => field))));
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set());
  const offered: PackageNumberField[] = numbers === null || definition === null ? [] : definition.sheet.sections.flatMap((section) => (
    section.type === 'group' ? section.fields.filter((field): field is PackageNumberField => field.type === 'number' && (listed.has(field.id) || kept.has(field.id)) && numbers.offers(field)) : []
  ));
  if (offered.some((field) => !kept.has(field.id))) setKept(new Set([...kept, ...offered.map((field) => field.id)]));
  return offered;
}
