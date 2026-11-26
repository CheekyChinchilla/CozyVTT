/**
 * A character's initiative as the page shows it: a system CozyVTT ships
 * answers by utils/rules/initiative.ts, and an installed package as its
 * table says (packageInitiative in utils/rules/packageInitiative.ts, which
 * the server's entry settles the roll by too) once the page holds its
 * definition. Until then, and for any other value, there is none, as for
 * no system, and the server rolls the default.
 *
 * This only says what the server will do; the server decides the roll.
 */

import type { SystemId } from '@/types';
import { resolveCharacterInitiative, type InitiativeResolution } from '@/utils/rules/initiative';
import { packageInitiative } from '@/utils/rules/packageInitiative';
import { systemEntry } from './registry';

export function characterInitiative(system: SystemId | null | undefined, data: unknown): InitiativeResolution | null {
  const entry = systemEntry(system);
  if (entry.kind !== 'package') return resolveCharacterInitiative(system, data);
  return entry.definition !== null && entry.sheet !== null ? packageInitiative(entry.definition, entry.sheet)(data) : null;
}
