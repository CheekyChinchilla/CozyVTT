/**
 * A roll of an installed game system's sheet as the dice roller is asked
 * it: the package's dice text, with the number each placeholder stands for
 * on the sheet written in its place, and what the dice log calls it. A
 * roll whose pool the sheet leaves with no dice rolls its zeroPool in their
 * place, under the same name.
 *
 * A placeholder that stands for no number on the sheet leaves the roll
 * with nothing to roll (a number with a fraction is rounded down), and so does a text the dice roller would
 * refuse once filled; the sheet then offers no roll there, never a broken
 * expression. The placeholders are found, and the number each stands for
 * is read, by the shared rules (utils/rules/packageSheet.ts), as the
 * server's package reader and initiative find and read them.
 *
 * A roll is named by the package, and its target goes after the name, as
 * a Horror d100 roll's chance does ("Climb - target: 45"), so the table
 * can compare the total with it; nothing judges the roll.
 */

import { MAX_ROLL_PURPOSE_LENGTH } from '@/constants/diceLimits';
import { diceExpressionProblem } from '@/utils/diceExpression';
import { countsSuccesses } from '@/utils/dice-parser';
import { diceFilled, dicePlaceholderUses, packageRowRolls, rollFilled, type PackageReset, type PackageSheet, type PackageSheetValues } from '@/utils/rules/packageSheet';
import type { PackageComputedField, PackageNumberField, PackageRoll, PackageTableSection, SystemPackage } from '@/utils/rules/packageDefinition';
import type { CharacterRolls, RollGroup } from '@/utils/characterRolls';
import { STANDARD_ROLL_MODE_LABELS } from '@/game-systems/entry';
import { isSheetObject, numberText, ownKeys, partsShown, tableRows, type TableRow } from './sheetValues';

/** The dice text with each placeholder's number in its place; null when one stands for none (diceFilled, as initiative fills it). */
export const filledDice = diceFilled;

/**
 * What a roll button rolls: the roll's dice filled, or its zeroPool where
 * every number of dice the dice take from the sheet comes to 0 or less
 * (rollFilled), when the dice roller takes it; null otherwise.
 */
export function rollExpression(roll: Pick<PackageRoll, 'dice' | 'zeroPool'>, valueOf: (reference: string) => number | null): string | null {
  const filled = rollFilled(roll, valueOf);
  return filled !== null && diceExpressionProblem(filled) === null ? filled : null;
}

/** `name` up to `limit` characters, and cut there otherwise, at a whole character, with "…" in what is cut. */
function cutTo(name: string, limit: number): string {
  if (name.length <= limit) return name;
  let kept = '';
  for (const character of name) {
    if (kept.length + character.length > limit - 1) break;
    kept += character;
  }
  return `${kept}…`;
}

/**
 * A roll's name as the server takes it: the name itself up to the longest
 * purpose a roll carries, and cut there otherwise, at a whole character,
 * with "…" in what is cut. A name the package and the sheet make up, such
 * as a row's roll and the row, can be longer than the server stores.
 */
export function rollPurpose(name: string): string {
  return cutTo(name, MAX_ROLL_PURPOSE_LENGTH);
}

/**
 * The most a roll mode adds to a roll's name: applyRollMode puts the
 * mode's name after it in brackets, " (Disadvantage)" the longest. A
 * package's roll modes take the standard names.
 */
export const ROLL_MODE_ROOM = Math.max(
  ` (${STANDARD_ROLL_MODE_LABELS.advantage})`.length,
  ` (${STANDARD_ROLL_MODE_LABELS.disadvantage})`.length,
);

/**
 * What the dice log calls a package roll: its name, then the number it is
 * held against where it has one ("Climb - target: 45"). The name is cut to
 * leave room for the target and for a roll mode's name, so the whole is
 * never longer than the server takes, and the target is never cut.
 */
export function packageRollName(name: string, target: number | null): string {
  const after = target === null ? '' : ` - target: ${numberText(target)}`;
  return `${cutTo(name, MAX_ROLL_PURPOSE_LENGTH - ROLL_MODE_ROOM - after.length)}${after}`;
}

/** A roll a package's sheet offers. */
export interface PackageSheetRoll {
  /** The dice as the dice roller is asked them, every placeholder filled. */
  readonly expression: string;
  /** The roll's own name, within what the server takes: its label, or the field's or the row's. */
  readonly name: string;
  /** The roll's label as the package writes it, which a button shows where a row has several rolls; null where it gives none. */
  readonly label: string | null;
  /** The number it is held against; null where it has none, or that comes to no number. */
  readonly target: number | null;
  /** What the dice log calls it: the name, then the target. */
  readonly purpose: string;
  /**
   * Whether it is a roll of a part for the GM alone, sent as a secret roll
   * wherever it is made: its name and dice carry that part's numbers, and
   * the dice log goes to the whole table.
   */
  readonly secret: boolean;
  /**
   * Whether a roll mode may change it: false where its dice take a number
   * of dice or a die's size from the sheet, whether its dice or its
   * zeroPool is rolled, and where they count successes. Such a roll is
   * rolled as written, since a pool of one d20 would otherwise be rolled
   * twice.
   */
  readonly rollMode: boolean;
  /**
   * Where the package writes the roll, as PackageSheet's `resets` and
   * `rollTarget` name it: the field's id, or the table's and the roll's
   * place among the table's rolls for each row (0 for a field's).
   */
  readonly part: string;
  readonly at: number;
}

/**
 * Whether a roll mode may change a roll of `dice`: none takes its number of
 * dice or its die's size from the sheet, and none counts successes. A
 * zeroPool is written only beside dice that take their number from the
 * sheet, so a roll that has one never takes a mode.
 */
function takesRollMode(dice: string): boolean {
  if (countsSuccesses(dice)) return false;
  return (dicePlaceholderUses(dice) ?? []).every(({ use }) => use === 'number');
}

function sheetRoll(
  roll: PackageRoll, place: { part: string; at: number }, name: string, target: number | null, secret: boolean, valueOf: (reference: string) => number | null,
): PackageSheetRoll | null {
  const expression = rollExpression(roll, valueOf);
  if (expression === null) return null;
  return {
    expression, name: rollPurpose(name), label: roll.label ?? null, target, purpose: packageRollName(name, target), secret, rollMode: takesRollMode(roll.dice), ...place,
  };
}

/** A field's roll, named by its label or the field's; null where the field has none or the sheet cannot roll it. */
export function fieldRoll(field: PackageNumberField | PackageComputedField, values: PackageSheetValues): PackageSheetRoll | null {
  const roll = field.roll;
  if (roll === undefined) return null;
  return sheetRoll(roll, { part: field.id, at: 0 }, roll.label ?? field.label, values.rollTarget(field.id), field.gmOnly === true, (reference) => values.placeholder(reference));
}

/**
 * The roll at `at` of a table's rolls for each row (packageRowRolls), for
 * one row: it reads the number and computed columns of that row, is named
 * by the roll's label and the row ("Attack: Adze"), or the row alone where
 * it has no label, and is held against its own target. Null where the row
 * cannot be found or the sheet cannot roll it.
 */
function rowRollAt(section: PackageTableSection, roll: PackageRoll, at: number, row: TableRow, values: PackageSheetValues): PackageSheetRoll | null {
  const ref = row.ref;
  if (ref === null) return null;
  const name = roll.label === undefined ? row.name : `${roll.label}: ${row.name}`;
  return sheetRoll(roll, { part: section.id, at }, name, values.rollTarget(section.id, ref.row, at), section.gmOnly === true, (reference) => values.placeholder(reference, ref));
}

/**
 * A table row's first roll: its `rowRoll`, or the first of its `rowRolls`
 * (rowRollAt); null where the table has none, the row cannot be found or
 * the sheet cannot roll it.
 */
export function rowRoll(section: PackageTableSection, row: TableRow, values: PackageSheetValues): PackageSheetRoll | null {
  const [roll] = packageRowRolls(section);
  return roll === undefined ? null : rowRollAt(section, roll, 0, row, values);
}

/**
 * Every roll of a table row, in the order the package lists them: its
 * `rowRoll`, or each of its `rowRolls` (rowRollAt). A roll the sheet cannot
 * make on this row, for want of a number, is left out, and the others are
 * kept. Each target is worked out once, so a row costs one formula for each
 * of its rolls that has a target, and no more.
 */
export function rowRolls(section: PackageTableSection, row: TableRow, values: PackageSheetValues): PackageSheetRoll[] {
  return packageRowRolls(section).flatMap((roll, at) => rowRollAt(section, roll, at, row, values) ?? []);
}

/** The fields a roll sets back once the table has made it (PackageSheet's `resets`), as a roll option holds them: none where it sets back none. */
function resetsOf(sheet: PackageSheet, roll: PackageSheetRoll): { resets?: readonly PackageReset[] } {
  const resets = sheet.resets(roll.part, roll.at);
  return resets.length === 0 ? {} : { resets };
}

/** What the roll picker shows for a roll: its name, its dice and its target ("Climb (1d100, target: 45)"). */
function pickerLabel(roll: PackageSheetRoll): string {
  return `${roll.name} (${roll.expression}${roll.target === null ? '' : `, target: ${numberText(roll.target)}`})`;
}

/**
 * Every roll the sheet of a character of an installed package offers, for
 * the roll picker: a group for each section with rolls, under the
 * section's title, in the order the package lists them, each roll named
 * as the sheet's button names it, a row's several rolls one after
 * another. A part for the GM alone is listed as
 * the sheet draws it (partsShown): every one for the campaign's GM
 * (`readerIsGm`), and for anyone else only where the server sent it. A
 * roll of such a part is marked secret, for the host to send to
 * the GM alone. Where the package allows advantage a roll may take a roll
 * mode, which changes only a roll that starts with one d20 (applyRollMode),
 * unless its dice take a number of dice or a die's size from the sheet or
 * count successes. A roll that reads a number that goes back after a roll
 * names it (`resets`), for the picker to set back once the roll is made.
 */
export function packageCharacterRolls(definition: SystemPackage, sheet: PackageSheet, data: unknown, readerIsGm: boolean): CharacterRolls {
  const stored = ownKeys(data);
  const values = sheet.over(isSheetObject(data) ? data : {});
  const shown = partsShown(definition, stored, readerIsGm);
  const supportsAdvantage = definition.dice?.advantage === true;
  const groups: RollGroup[] = [];
  for (const section of definition.sheet.sections) {
    // Each roll with what it is among the section's: its field, or its row (by the row's id where it has one) and its place in the row.
    let rolls: { roll: PackageSheetRoll; key: string }[] = [];
    if (section.type === 'group') {
      rolls = section.fields.filter(shown).flatMap((field) => {
        const roll = field.type === 'number' || field.type === 'computed' ? fieldRoll(field, values) : null;
        return roll === null ? [] : [{ roll, key: `field:${field.id}` }];
      });
    } else if (section.type === 'table' && shown(section)) {
      rolls = tableRows(section, stored).flatMap((row) => rowRolls(section, row, values).map((roll) => ({ roll, key: `row:${row.ref?.row ?? `#${row.key}`}:${roll.at}` })));
    }
    if (rolls.length === 0) continue;
    groups.push({
      title: section.title,
      key: section.id,
      rolls: rolls.map(({ roll, key }) => ({
        key,
        label: pickerLabel(roll),
        expression: roll.expression,
        purpose: roll.purpose,
        supportsAdvantage: supportsAdvantage && roll.rollMode,
        ...(roll.secret ? { secret: true } : {}),
        ...resetsOf(sheet, roll),
      })),
    });
  }
  return { abilities: [], skills: [], savingThrows: [], combat: [], hitDice: [], groups };
}
