/**
 * The game systems CozyVTT ships. A character or campaign can be set to one
 * of them or to a game system package an administrator installed, which the
 * registry holds beside them (registry.ts); the names here are of the
 * shipped ones alone.
 *
 * Declared once, as BUILT_IN_SYSTEM_IDS in utils/rules/systemRules.ts, which
 * both projects share; GameSystem here names each by its stored value, so
 * the rest of the backend imports it from one place. What each system's
 * sheet holds is decided by its Zod schema in validators/game-systems/, and
 * everything else the server knows about a system is in its entry in
 * registry.ts.
 *
 * In the database a game system is a row of InstalledGameSystem, and a
 * campaign, a character, a template and a creature name one by its id, so
 * what a row holds is text: `string | null`, not this type. Every system has
 * its row: the migration that made the table inserts them, and
 * ensureBuiltInSystems (services/builtInSystems.ts) inserts any that is
 * missing before the server listens.
 *
 * Requests may still name a system by the value an older version used
 * (legacy/gameSystemAliases.ts). isSupportedGameSystem tells a system
 * CozyVTT ships from any other value a request, a file or a row gives, an
 * installed package's id among them; what a request may name is
 * validators/gameSystem.ts.
 */
import { BUILT_IN_SYSTEM_IDS, type BuiltInSystemId } from '../utils/rules/systemRules';

/** Each built-in system under its own stored value: `GameSystem.<ID>` is `'<ID>'`. */
export const GameSystem = Object.freeze(
  Object.fromEntries(BUILT_IN_SYSTEM_IDS.map((id) => [id, id]))
) as { readonly [Id in BuiltInSystemId]: Id };

export type GameSystem = BuiltInSystemId;

/**
 * The game systems a character, campaign, template or creature may be given:
 * the ones the rules file lists.
 */
export const SUPPORTED_GAME_SYSTEMS: readonly GameSystem[] = BUILT_IN_SYSTEM_IDS;

export type SupportedGameSystem = (typeof SUPPORTED_GAME_SYSTEMS)[number];

/** Whether `value` is one of the game systems CozyVTT ships. */
export function isSupportedGameSystem(value: unknown): value is SupportedGameSystem {
  return (SUPPORTED_GAME_SYSTEMS as readonly unknown[]).includes(value);
}

/**
 * What a request answers for a game system value it may not name: one that
 * is neither a system CozyVTT ships nor an installed package the request
 * may choose. It names no identifier and repeats nothing it was sent, so
 * no system's identifier, the unreleased one's included, reaches a screen
 * from a refusal, and a disabled package is answered as one that is not
 * installed.
 */
export const GAME_SYSTEM_NOT_SUPPORTED = 'CozyVTT does not support that game system.';

/**
 * What a request answers, with 503, for a character or template of an
 * installed game system the server cannot read at the moment
 * (`systemIsHeld` in registry.ts): its sheet is neither sent nor changed.
 */
export const GAME_SYSTEM_NOT_AVAILABLE = 'This game system is not available on this server right now.';
