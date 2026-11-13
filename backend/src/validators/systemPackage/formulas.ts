/**
 * The formula stage of reading a game system package, run once every other
 * check has passed: every formula read, every name in one found, no circle
 * among them, nothing for the GM only read from a part that is not, and no
 * text where a roll or the table needs a number.
 *
 * The formulas are read by utils/rules/packageSheet.ts, the file both
 * projects hold, so a package this stage accepts is one the page can work
 * out too. What that file refuses is passed on with its reason; its place
 * is written by the reader's own path writer (issues.ts). What a roll's
 * dice read is looked at here, where the dice texts are found (parts.ts).
 */

import { buildPackageSheet, type PackageSheet } from '../../utils/rules/packageSheet';
import { Issues, PACKAGE_ISSUES_LISTED, type PackageIssue } from './issues';
import { dicePlaceholders, packageDice } from './parts';
import type { SystemPackage } from './schema';

export type PackageFormulasResult =
  | { ok: true; sheet: PackageSheet }
  | { ok: false; issues: PackageIssue[] };

/**
 * The package's formulas read into a sheet, or the issues that refuse them,
 * at most PACKAGE_ISSUES_LISTED. `definition` has passed every earlier
 * check (check.ts).
 */
export function checkFormulas(definition: SystemPackage): PackageFormulasResult {
  const issues = new Issues();
  const built = buildPackageSheet(definition, { issues: PACKAGE_ISSUES_LISTED });
  if (!built.ok) {
    for (const { path, reason } of built.issues) issues.add(path, reason);
    return { ok: false, issues: issues.found };
  }
  const { sheet } = built;

  // A roll adds its placeholders up, and a text is no number to add.
  for (const { path, source } of packageDice(definition)) {
    for (const placeholder of dicePlaceholders(source)) {
      if (sheet.mayBeText(placeholder)) issues.add(path, `{${placeholder}} is a computed field that can come to text, and a roll needs a number.`);
    }
  }
  const initiative = definition.table?.initiative;
  if (initiative?.kind === 'field' && sheet.mayBeText(initiative.field)) {
    issues.add(['table', 'initiative', 'field'], 'This names a computed field that can come to text, and initiative needs a number.');
  }
  return issues.found.length > 0 ? { ok: false, issues: issues.found } : { ok: true, sheet };
}
