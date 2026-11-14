/**
 * Character Templates Index
 * Unified interface for getting character templates for all game systems
 * Character Management
 */

import type { SupportedGameSystem } from '../../game-systems';
import { systemEntry } from '../../game-systems/registry';
import type { CharacterTemplate } from './types';

export type { CharacterTemplate };

/**
 * Get a specific template for a game system CozyVTT ships. A package's
 * starting sheets are its entry's (game-systems/registry.ts).
 * @param gameSystem - The game system
 * @param templateName - Optional template name (defaults to 'blank')
 * @returns The character template
 */
export function getCharacterTemplate(
  gameSystem: SupportedGameSystem,
  templateName?: string
): CharacterTemplate {
  const entry = systemEntry(gameSystem);
  if (entry.kind !== 'builtIn') throw new Error(`Unsupported game system: ${gameSystem}`);
  return entry.templates.get(templateName);
}

/**
 * Get a blank template for any game system
 * @param gameSystem - The game system
 * @returns The blank character template
 */
export function getBlankTemplate(gameSystem: SupportedGameSystem): CharacterTemplate {
  return getCharacterTemplate(gameSystem, 'blank');
}
