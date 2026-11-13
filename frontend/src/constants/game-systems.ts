/**
 * Game Systems Constants
 * Display labels, descriptions, and form options for game systems, each read
 * from the system's entry in the registry (game-systems/registry.ts), which
 * is where a label, a tint or a description is written.
 */

import type { CampaignMap, GameSystem } from '../types';
import { NO_SYSTEM, builtInEntries, isKnownSystem, perSystem, type SystemTint } from '../game-systems/registry';

/**
 * Display labels for each game system
 */
export const GAME_SYSTEM_LABELS: Record<GameSystem, string> = perSystem((entry) => entry.label);

/**
 * Short display labels for each game system
 */
export const GAME_SYSTEM_SHORT_LABELS: Record<GameSystem, string> = perSystem((entry) => entry.shortLabel);

/**
 * The tint each system's badge is drawn in, wherever a system is labelled.
 */
export const GAME_SYSTEM_TINTS: Record<GameSystem, SystemTint> = perSystem((entry) => entry.tint);

/**
 * Descriptions for each game system
 */
export const GAME_SYSTEM_DESCRIPTIONS: Record<GameSystem, string> = perSystem((entry) => entry.description);

/**
 * Options array for form selects
 */
export interface GameSystemOption {
  value: GameSystem;
  label: string;
  shortLabel: string;
  description: string;
}

export const GAME_SYSTEM_OPTIONS: GameSystemOption[] = builtInEntries().map((entry) => ({
  value: entry.id,
  label: entry.label,
  shortLabel: entry.shortLabel,
  description: entry.description,
}));

/**
 * Get display label for a game system
 * @param gameSystem - The game system enum value
 * @param useShort - Whether to use short label (default: false)
 * @returns The display label
 */
export function getGameSystemLabel(
  gameSystem: GameSystem | null,
  useShort: boolean = false
): string {
  if (!gameSystem) {
    return 'No System Selected';
  }
  return useShort
    ? GAME_SYSTEM_SHORT_LABELS[gameSystem]
    : GAME_SYSTEM_LABELS[gameSystem];
}

/**
 * Whether `code` names a game system this build knows. A character or
 * campaign stored with the value of a system CozyVTT no longer supports
 * names one it does not, as can a file made on another instance.
 */
export function isGameSystem(code: unknown): code is GameSystem {
  return isKnownSystem(code);
}

/**
 * Whether a character, template or campaign has a game system this build
 * knows, or none: what can be edited, used or published as a template. The
 * value of a system CozyVTT no longer supports is neither, and its sheet is
 * shown read-only.
 */
export function isSupportedOrNoSystem(code: unknown): boolean {
  return !code || isGameSystem(code);
}

/** What a character, template or campaign with no game system is called. */
export const FLEXIBLE_SYSTEM_LABEL = NO_SYSTEM.label;

/** What a game system code this build does not know is called, wherever a system is named. */
export const UNSUPPORTED_SYSTEM_LABEL = 'Unsupported system';

/** The line over the sheet of a character whose game system this build does not know. */
export const UNSUPPORTED_SYSTEM_NOTICE =
  'This character was made for a game system CozyVTT no longer supports. Its data is kept; you can export or delete it.';

/** The same line over a template's sheet: a template has no Export. */
export const UNSUPPORTED_SYSTEM_TEMPLATE_NOTICE =
  'This template was made for a game system CozyVTT no longer supports. Its data is kept; you can delete it.';

/**
 * The name to show for a character's or campaign's game system: its label,
 * Flexible for none, and Unsupported system for a code this build does not know.
 */
export function gameSystemName(gameSystem: GameSystem | string | null | undefined): string {
  if (!gameSystem) return FLEXIBLE_SYSTEM_LABEL;
  return isGameSystem(gameSystem) ? GAME_SYSTEM_LABELS[gameSystem] : UNSUPPORTED_SYSTEM_LABEL;
}

/**
 * A campaign's game system as the app plays it: none for a code this build
 * does not know, so such a campaign's creature library, rolls and initiative
 * are those of a campaign with no system.
 */
export function playedGameSystem(gameSystem: GameSystem | string | null | undefined): GameSystem | null {
  return isGameSystem(gameSystem) ? gameSystem : null;
}

/**
 * The line under a diagonal rule in a map's settings: the systems whose
 * default the rule is, by their short labels. Null for a rule that is no
 * system's default.
 */
export function diagonalRuleNote(rule: CampaignMap['diagonalRule']): string | null {
  const systems = builtInEntries().filter((entry) => entry.diagonalRule === rule).map((entry) => entry.shortLabel);
  return systems.length > 0 ? `${systems.join(', ')} default` : null;
}
