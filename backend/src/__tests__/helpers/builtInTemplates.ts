/**
 * Every built-in character template of each game system, for the tests that
 * check them against the schemas and the rules. Read from the registry's
 * entries, so a system added there has its templates checked too.
 */

import type { SupportedGameSystem } from '../../game-systems';
import { builtInEntries } from '../../game-systems/registry';
import type { CharacterTemplate } from '../../utils/character-templates';

/** The built-in templates of one game system. */
export function builtInTemplates(gameSystem: SupportedGameSystem): CharacterTemplate[] {
  return builtInEntries().filter((entry) => entry.id === gameSystem).flatMap((entry) => entry.templates.all());
}

/** The built-in templates of every game system. */
export function allBuiltInTemplates(): CharacterTemplate[] {
  return builtInEntries().flatMap((entry) => entry.templates.all());
}
