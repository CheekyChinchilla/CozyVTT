/**
 * The game systems a character or campaign can be set to.
 *
 * Declared once, as the GameSystem enum in prisma/schema.prisma; this module
 * re-exports Prisma's so the rest of the backend imports it from one place.
 * What each system's sheet holds is decided by its Zod schema in
 * validators/game-systems/, and everything else the server knows about a
 * system is in its entry in registry.ts.
 *
 * Until 1.7.0 the enum held one value more, that of an unreleased system;
 * 1.7.0's migration gave its rows no system and dropped it, so every value
 * the enum holds is supported, and no stored row holds any other. Requests
 * may still name a system by the value an older version used
 * (legacy/gameSystemAliases.ts). isSupportedGameSystem tells a supported
 * system from any other value a request or a file gives.
 */
import { GameSystem } from '@prisma/client';
import { BUILT_IN_SYSTEM_IDS, type BuiltInSystemId } from '../utils/rules/systemRules';

export { GameSystem };

/** `true` when two unions hold the same members. */
type SameUnion<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

/**
 * The game systems a character, campaign, template or creature may be given:
 * the ones the rules file lists, which both projects share. The build fails
 * here when they are not exactly the values of the database's enum.
 */
export const SUPPORTED_GAME_SYSTEMS = BUILT_IN_SYSTEM_IDS satisfies
  SameUnion<BuiltInSystemId, GameSystem> extends true ? readonly GameSystem[] : never;

export type SupportedGameSystem = (typeof SUPPORTED_GAME_SYSTEMS)[number];

/** Whether `value` is one of the supported game systems. */
export function isSupportedGameSystem(value: unknown): value is SupportedGameSystem {
  return (SUPPORTED_GAME_SYSTEMS as readonly unknown[]).includes(value);
}

/**
 * What a request answers for a game system value that is not one of the
 * supported ones. It names no identifier and repeats nothing it was sent,
 * so no system's identifier, the unreleased one's included, reaches a
 * screen from a refusal.
 */
export const GAME_SYSTEM_NOT_SUPPORTED = 'CozyVTT does not support that game system.';
