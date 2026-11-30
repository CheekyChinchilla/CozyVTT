import { z } from 'zod';
import { GAME_SYSTEM_NOT_SUPPORTED, SUPPORTED_GAME_SYSTEMS, isSupportedGameSystem } from '../game-systems';
import { heldPackage } from '../game-systems/registry';
import { normaliseGameSystem } from '../legacy/gameSystemAliases';
import { PACKAGE_CHECKSUM_PATTERN, PACKAGE_ID_PATTERN, PACKAGE_VERSION_PATTERN } from './game-systems/sheetLimits';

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

/**
 * The game system a save of a character or a character template names as
 * the one its sheet was drawn on: one CozyVTT ships, or any value a
 * package's id can be, held or not. A page that opened the sheet before an
 * administrator removed its package names a package the registry no longer
 * holds, and the route answers that save as one made before the change.
 * Anything else is refused with GAME_SYSTEM_NOT_SUPPORTED.
 */
export const SavedOnGameSystemSchema = z.preprocess(
  (value) => normaliseGameSystem(value) ?? value,
  z
    .string({ error: GAME_SYSTEM_NOT_SUPPORTED })
    .refine((value) => isSupportedGameSystem(value) || PACKAGE_ID_PATTERN.test(value), { error: GAME_SYSTEM_NOT_SUPPORTED }),
);

/** The checksum of the package definition a save's sheet was drawn with, as GET /api/game-systems lists it. */
export const DrawnWithChecksumSchema = z
  .string()
  .regex(PACKAGE_CHECKSUM_PATTERN, 'systemChecksum must be the checksum GET /api/game-systems lists the package by');

/** The version of a package a character file names, which labels the values the installed version has no place for. */
export const PackageVersionSchema = z
  .string()
  .regex(PACKAGE_VERSION_PATTERN, 'packageVersion must be three numbers of up to five digits with dots between them, such as 1.0.0');

/**
 * What a page asks before it sends a campaign archive, to learn whether the
 * import would refuse its game system: the manifest's `gameSystem` (any
 * text up to the manifest's own limit, as the import is the one to judge
 * it) and, where the archive carries a package file, its version.
 */
export const ImportSystemCheckSchema = z.object({
  gameSystem: z.string().max(50),
  packageVersion: PackageVersionSchema.optional(),
});
