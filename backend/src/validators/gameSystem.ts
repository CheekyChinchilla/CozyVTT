import { z } from 'zod';
import { GAME_SYSTEM_NOT_SUPPORTED, SUPPORTED_GAME_SYSTEMS, isSupportedGameSystem } from '../game-systems';
import { heldPackage } from '../game-systems/registry';
import { normaliseGameSystem } from '../legacy/gameSystemAliases';

/**
 * A game system CozyVTT ships, by its value or by the value an older
 * version gave it (legacy/gameSystemAliases.ts), which is read as the new
 * one. Any other value is refused with GAME_SYSTEM_NOT_SUPPORTED, in place
 * of the list of the identifiers it would take. What takes no package
 * reads a system with this: a creature, a campaign archive, and the check
 * that a package's id is no built-in system's.
 */
export const BuiltInGameSystemSchema = z.preprocess(
  (value) => normaliseGameSystem(value) ?? value,
  z.enum(SUPPORTED_GAME_SYSTEMS, { error: GAME_SYSTEM_NOT_SUPPORTED }),
);

/**
 * A game system a request may name for a campaign, a character or a
 * character template: one CozyVTT ships, as above, or the id of a package
 * the registry holds, enabled or not. Anything else, of any type or length,
 * is refused with GAME_SYSTEM_NOT_SUPPORTED: the id of a package that is
 * not installed, or that could not be loaded, is answered as any other
 * unknown value is.
 *
 * Whether a held package may be chosen is the route's to decide, since it
 * depends on what the request makes: a disabled one only by a character
 * that joins a campaign already on it (`systemIsOffered` in
 * game-systems/registry.ts).
 */
export const GameSystemSchema = z.preprocess(
  (value) => normaliseGameSystem(value) ?? value,
  z
    .string({ error: GAME_SYSTEM_NOT_SUPPORTED })
    .refine((value) => isSupportedGameSystem(value) || heldPackage(value) !== undefined, { error: GAME_SYSTEM_NOT_SUPPORTED }),
);
