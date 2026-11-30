/**
 * rules/packageInitiative.ts
 * How a game system package settles a character's initiative, as its
 * `table.initiative` says: a roll with the sheet's numbers in its
 * placeholders, the number a field holds, or nothing.
 *
 * ---------------------------------------------------------------------------
 * DUPLICATED FILE — these two copies must stay byte-for-byte identical:
 *   frontend/src/utils/rules/packageInitiative.ts
 *   backend/src/utils/rules/packageInitiative.ts
 * ---------------------------------------------------------------------------
 * The server's entry (game-systems/packageEntry.ts) settles a roll by this
 * file, and the page's roll picker shows what it will be by it, so the two
 * cannot disagree. It imports the dice parser, the package's sheet and type
 * and the shape of an initiative answer, by paths that are the same in both
 * projects, and nothing else. keepInStep.test.ts compares the two copies.
 */

import { parseDiceExpression } from '../dice-parser';
import type { InitiativeResolution } from './initiative';
import { diceFilled, type PackageSheet } from './packageSheet';
import type { PackageField, PackageSection, SystemPackage } from './packageDefinition';

type SheetPart = PackageField | Exclude<PackageSection, { type: 'group' }>;

/**
 * The furthest from zero an initiative a field gives may be: the largest
 * total the dice roller gives, which is the most a roll can put on the
 * tracker.
 */
export const PACKAGE_INITIATIVE_MAX = 2_147_483_647;

const isSheet = (data: unknown): data is Record<string, unknown> => typeof data === 'object' && data !== null && !Array.isArray(data);

/**
 * A package character's initiative, from its sheet, as `sheet` (the
 * package's formulas, read) works the numbers out. Null where the package
 * gives no rule, and where the sheet's numbers give no answer: a field
 * that holds no whole number the tracker can hold, a placeholder of the
 * roll with no number, or a roll past the dice roller's limits. Null rolls
 * the default, as for no game system.
 */
export function packageInitiative(definition: SystemPackage, sheet: PackageSheet): (data: unknown) => InitiativeResolution | null {
  const initiative = definition.table?.initiative;
  if (initiative === undefined || initiative.kind === 'none') return () => null;

  if (initiative.kind === 'field') {
    // What the value is called beside it, as a built-in system's "DEX 13".
    const field = definition.sheet.sections
      .flatMap((section): SheetPart[] => (section.type === 'group' ? section.fields : [section]))
      .find((part) => part.id === initiative.field);
    const named = field !== undefined && (field.type === 'number' || field.type === 'computed') ? field.label : initiative.field;
    return (data) => {
      if (!isSheet(data)) return null;
      const read = sheet.value(initiative.field, data);
      // A whole number the tracker can hold, as a roll's total is; zero has no sign.
      if (typeof read !== 'number' || !Number.isInteger(read) || Math.abs(read) > PACKAGE_INITIATIVE_MAX) return null;
      const value = read === 0 ? 0 : read;
      return { kind: 'fixed', value, label: `${named} ${value}` };
    };
  }

  return (data) => {
    if (!isSheet(data)) return null;
    // Each placeholder's number as the sheet's roll buttons read it, rounded
    // down. One with no number leaves no roll, as on the sheet: nothing
    // applies, and the default is rolled, never a 0 in its place.
    const values = sheet.over(data);
    const expression = diceFilled(initiative.expression, (placeholder) => values.placeholder(placeholder));
    if (expression === null) return null;
    try {
      parseDiceExpression(expression);
    } catch {
      // The sheet's numbers make a roll past the dice roller's limits.
      return null;
    }
    return { kind: 'roll', expression, label: expression };
  };
}
