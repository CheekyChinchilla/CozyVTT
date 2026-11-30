/**
 * The defaults the reader writes into a package, so that what each package
 * means is written in it and never depends on the version reading it.
 *
 * A number field or number column takes whole numbers only unless it says
 * `"integer": false`. A package installed before that was the rule took
 * fractions where it said nothing, and is read by the rule it was installed
 * under. So the reader writes the key into every number that leaves it out:
 * `true` for a file being imported or updated, `false` for a package already
 * stored. A package the reader has accepted from a file therefore never
 * lacks the key, and a stored package that lacks it is one installed before
 * the rule.
 */

import type { PackageColumn, PackageCreatureSection, PackageField, PackageSection, SystemPackage } from './schema';

type NumberPart = Extract<PackageField | PackageColumn, { type: 'number' }>;

/** How a package is being read: as a file, or as a package already installed. */
export type PackageDefaults = 'file' | 'stored';

function writeInteger(part: NumberPart, as: PackageDefaults): void {
  if (part.integer === undefined) part.integer = as === 'file';
}

function writeInSection(section: PackageSection | PackageCreatureSection, as: PackageDefaults): void {
  if (section.type === 'group') {
    for (const field of section.fields) if (field.type === 'number') writeInteger(field, as);
  } else if (section.type === 'table') {
    for (const column of section.columns) if (column.type === 'number') writeInteger(column, as);
  }
}

/** Writes into `definition`, in place, each default it leaves out, by the rule `as` reads it under. */
export function writePackageDefaults(definition: SystemPackage, as: PackageDefaults): void {
  for (const section of definition.sheet.sections) writeInSection(section, as);
  for (const section of definition.creatures?.sections ?? []) writeInSection(section, as);
}
