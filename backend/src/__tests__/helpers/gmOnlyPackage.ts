/**
 * A game system package with three parts for the GM only, each of a
 * different kind (a text, a resource and a table), and its registry entry,
 * for the tests of what is kept from everyone but the GM.
 */

import type { Prisma } from '@prisma/client';
import { bytesOf, exampleCopy, push, put } from '../../validators/systemPackage/__fixtures__/refused/cases';
import { readSystemPackage } from '../../validators/systemPackage';
import { packageEntry } from '../../game-systems/packageEntry';
import type { PackageSystemEntry } from '../../game-systems/registry';

/** The keys of the sheet that are the GM's alone, in the order the package writes them. */
export const GM_ONLY_KEYS = ['tools', 'gm_notes', 'favour'] as const;

/** The change to the example package that makes its tools table and a new resource for the GM only, beside its GM's notes. */
export function withGmOnlyParts(pkg: ReturnType<typeof exampleCopy>): void {
  put(pkg, 'sheet.sections.5.gmOnly', true);
  push(pkg, 'sheet.sections', { id: 'favour', type: 'resource', title: 'Favour owed', max: 5, gmOnly: true });
}

/**
 * The entry of the example package with its tools table and a new resource
 * for the GM only, beside its GM's notes. `id` names it, for a test that
 * stores a row of its own.
 */
export function gmOnlyPackageEntry(id?: string): PackageSystemEntry {
  const pkg = exampleCopy();
  if (id !== undefined) put(pkg, 'id', id);
  withGmOnlyParts(pkg);
  const read = readSystemPackage(bytesOf(pkg));
  if (!read.ok) throw new Error(`refused: ${JSON.stringify(read.issues)}`);
  const made = packageEntry(read.definition);
  if (!made.ok) throw new Error(`refused: ${JSON.stringify(made.issues)}`);
  return made.entry;
}

/** What the GM wrote on a sheet of that package. */
export const GM_ONLY_VALUES = {
  tools: [{ id: 'row-1', tool: 'Skeleton key', condition: 'fine', edge: 3 }],
  gm_notes: 'Owes the harbour master a season of pilotage',
  favour: { current: 2 },
} as const;

/** What every reader of the sheet is sent. */
export const OPEN_VALUES = {
  name: 'Maren Tolk',
  grit: 40,
  knack: 65,
  nerve: 55,
  stamina: { current: 6 },
  story: 'Born on the tide flats',
} as const;

/** A sheet of that package as stored, with the GM's parts written. */
export function gmOnlySheet(): Prisma.JsonObject {
  return JSON.parse(JSON.stringify({ ...OPEN_VALUES, ...GM_ONLY_VALUES })) as Prisma.JsonObject;
}
