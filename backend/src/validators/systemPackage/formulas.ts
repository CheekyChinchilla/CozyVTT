/**
 * The formula stage of reading a game system package, run once every other
 * check has passed: every formula read, every name in one found, no circle
 * among them, nothing for the GM only read from a part that is not, and no
 * text, and nothing that can only be true or false, where a roll or the
 * table needs a number.
 *
 * The formulas are read by utils/rules/packageSheet.ts, the file both
 * projects hold, so a package this stage accepts is one the page can work
 * out too. What that file refuses is passed on with its reason; its place
 * is written by the reader's own path writer (issues.ts). What a roll's
 * dice read is looked at here, where the dice texts are found (parts.ts).
 *
 * A package's creatures are a sheet of their own, read by
 * utils/rules/packageCreatures.ts, which gives each issue its place in the
 * creatures block.
 */

import { buildPackageSheet, dicePlaceholders, type PackageSheet } from '../../utils/rules/packageSheet';
import { buildCreatureSheet } from '../../utils/rules/packageCreatures';
import { Issues, PACKAGE_ISSUES_LISTED, type PackageIssue, type PackagePath } from './issues';
import { creatureDice, packageDice, type PackageDice } from './parts';
import type { PackageInitiative } from '../../utils/rules/packageDefinition';
import type { SystemPackage } from './schema';

export type PackageFormulasResult =
  | { ok: true; sheet: PackageSheet }
  | { ok: false; issues: PackageIssue[] };

/**
 * The package's formulas read into a sheet, or the issues that refuse them,
 * at most PACKAGE_ISSUES_LISTED. `definition` has passed every earlier
 * check (check.ts). `stored` reads an installed package (readStoredPackage):
 * a placeholder or initiative field that can only come to true or false
 * is not refused there, and gives no number.
 */
export function checkFormulas(definition: SystemPackage, { stored = false }: { stored?: boolean } = {}): PackageFormulasResult {
  const issues = new Issues();
  const built = buildPackageSheet(definition, { issues: PACKAGE_ISSUES_LISTED, stored });
  if (!built.ok) {
    for (const { path, reason } of built.issues) issues.add(path, reason);
    return { ok: false, issues: issues.found };
  }
  const { sheet } = built;
  checkNumbers(sheet, packageDice(definition), definition.table?.initiative, ['table', 'initiative', 'field'], issues, stored);

  const creature = buildCreatureSheet(definition, { issues: PACKAGE_ISSUES_LISTED, stored });
  if (creature !== null && !creature.ok) {
    for (const { path, reason } of creature.issues) issues.add(path, reason);
    return { ok: false, issues: issues.found };
  }
  if (creature !== null) {
    checkNumbers(creature.sheet, creatureDice(definition), definition.creatures?.initiative, ['creatures', 'initiative', 'field'], issues, stored);
  }
  return issues.found.length > 0 ? { ok: false, issues: issues.found } : { ok: true, sheet };
}

/**
 * A number where a roll or initiative needs one: no placeholder, and no
 * initiative field, that can come to text or can only come to true or false.
 * A row roll's placeholder may name a computed column of its own row, which
 * is asked of the sheet with its table.
 */
function checkNumbers(
  sheet: PackageSheet, dice: readonly PackageDice[], initiative: PackageInitiative | undefined, initiativePath: PackagePath, issues: Issues,
  stored: boolean,
): void {
  // A roll adds its placeholders up, and a text, true or false is no number to add.
  for (const { path, source, table } of dice) {
    for (const placeholder of dicePlaceholders(source)) {
      const what = table?.columns.some((column) => column.id === placeholder && column.type === 'computed') === true ? 'computed column' : 'computed field';
      if (sheet.mayBeText(placeholder, table?.id)) issues.add(path, `{${placeholder}} is a ${what} that can come to text, and a roll needs a number.`);
      else if (!stored && !sheet.mayBeNumber(placeholder, table?.id)) issues.add(path, `{${placeholder}} is a ${what} that can only come to true or false, and a roll needs a number.`);
    }
  }
  if (initiative?.kind !== 'field') return;
  if (sheet.mayBeText(initiative.field)) {
    issues.add(initiativePath, 'This names a computed field that can come to text, and initiative needs a number.');
  } else if (!stored && !sheet.mayBeNumber(initiative.field)) {
    issues.add(initiativePath, 'This names a computed field that can only come to true or false, and initiative needs a number.');
  }
}
