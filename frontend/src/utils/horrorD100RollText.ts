// This file holds material under the ORC License, beside CozyVTT's own code under the AGPL-3.0.
// See GAME_CONTENT_NOTICES.md for the notice and credits.

/**
 * How a Horror d100 roll is written: what the roll picker lists and what the
 * dice log calls it. A character's sheet, a character's roll picker and a
 * creature's Roll... all write a roll through these, so the same roll reads
 * the same wherever it is made. A characteristic roll is made at five times
 * the characteristic and names it; every roll carries the chance it is held
 * against as a percentage, which the table compares the total with.
 */

export interface RollText {
  /** What the roll picker lists. */
  readonly label: string;
  /** What the dice log calls the roll. */
  readonly purpose: string;
}

/** A characteristic roll: "Effort (STR×5, target: 60%)", and "Effort (STR×5) — target: 60%" in the dice log. */
export function horrorD100CharacteristicRollText(roll: string, characteristic: string, target: number): RollText {
  return {
    label: `${roll} (${characteristic}×5, target: ${target}%)`,
    purpose: `${roll} (${characteristic}×5) — target: ${target}%`,
  };
}

/** A skill roll: "Spot — target: 45%", in the roll picker and the dice log alike. */
export function horrorD100SkillRollText(name: string, target: number): RollText {
  const purpose = `${name} — target: ${target}%`;
  return { label: purpose, purpose };
}
