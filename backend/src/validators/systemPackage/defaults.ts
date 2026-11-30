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

import type { JsonValue } from './canonical';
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

/** A number written as JSON in as few characters as give it back exactly. */
function shortestNumber(value: number): string {
  const plain = JSON.stringify(value + 0);
  const exponential = /^(-?)(\d)(?:\.(\d+))?e([+-]\d+)$/.exec(value.toExponential());
  if (exponential === null) return plain;
  const [, sign, first, rest = '', power] = exponential;
  const digits = `${first}${rest}`.replace(/0+$/, '') || '0';
  const candidates = [plain, `${sign}${digits}e${Number(power) - (digits.length - 1)}`];
  if (rest !== '') candidates.push(`${sign}${first}.${rest}e${Number(power)}`);
  let best = plain;
  for (const candidate of candidates) if (candidate.length < best.length && Number(candidate) === value) best = candidate;
  return best;
}

function writtenShort(value: JsonValue): string {
  if (typeof value === 'number') return shortestNumber(value);
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(writtenShort).join(',')}]`;
  return `{${Object.keys(value).map((key) => `${JSON.stringify(key)}:${writtenShort(value[key])}`).join(',')}}`;
}

/**
 * A package as a campaign archive carries it: the definition with each
 * default it holds as a file's import would write it left out (`integer:
 * true`), and every number in its shortest form, with no white space. An
 * import reads it back to the same definition and checksum. For a package
 * this version imported, its text is never longer than the file that was
 * imported, so it is within the size a package file may be. A stored
 * definition that says `integer: false` keeps it, and means what it did.
 */
export function archivedPackageText(definition: SystemPackage): string {
  const copy = JSON.parse(JSON.stringify(definition)) as SystemPackage;
  const leaveOut = (section: PackageSection | PackageCreatureSection): void => {
    const numbers: NumberPart[] = section.type === 'group'
      ? section.fields.filter((field): field is NumberPart => field.type === 'number')
      : section.type === 'table' ? section.columns.filter((column): column is NumberPart => column.type === 'number') : [];
    for (const part of numbers) if (part.integer === true) delete part.integer;
  };
  copy.sheet.sections.forEach(leaveOut);
  copy.creatures?.sections.forEach(leaveOut);
  return writtenShort(copy as unknown as JsonValue);
}
