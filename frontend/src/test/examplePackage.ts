/**
 * The example game system package (fixtures/examplePackage.json, the same
 * file as the server's: keepInStep.test.ts compares them) and the rows the
 * server lists it by, for tests that need an installed package.
 */
import exampleText from './fixtures/examplePackage.json?raw';
import type { ListedGameSystem } from '@/types';
import type { SystemPackage } from '@/utils/rules/packageDefinition';

/** A fresh copy of the example package, as the server sends its definition. */
export function examplePackage(): SystemPackage {
  // Read from its text, as the page reads the server's answer: the file is one the server's reader accepts.
  const definition: SystemPackage = JSON.parse(exampleText);
  return definition;
}

/** The example package's id. */
export const EXAMPLE_ID = 'brine-and-bellows';

/** A checksum the tests hold the example by; the page only compares them. */
export const EXAMPLE_CHECKSUM = 'a'.repeat(64);

/** The rows of the three built-in systems, as GET /api/game-systems lists them. */
export const BUILT_IN_ROWS: readonly ListedGameSystem[] = ['FIFTH_EDITION', 'FANTASY_D20', 'HORROR_D100'].map((id) => ({
  id, builtIn: true, name: null, version: null, checksum: null, licence: null, description: null, tint: null,
}));

/** The example package's row in the list, with `change` made to it. */
export function exampleRow(change: Partial<ListedGameSystem> = {}): ListedGameSystem {
  const definition = examplePackage();
  return {
    id: EXAMPLE_ID,
    builtIn: false,
    name: definition.name,
    version: definition.version,
    checksum: EXAMPLE_CHECKSUM,
    licence: { name: definition.licence.name, notice: definition.licence.notice ?? null },
    description: definition.description ?? null,
    tint: definition.tint ?? null,
    ...change,
  };
}
