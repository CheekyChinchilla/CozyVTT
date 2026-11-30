/**
 * creatures.ts
 * Validation for the creature-template routes.
 *
 * These routes previously accepted anything: the only checks were that `name`
 * was a string and `statBlock` was an object, after which the whole stat block
 * was written to JSONB unread. That is how a saving throw of +30 could be stored
 * against a commoner — the editor offered an unbounded number field and nothing
 * downstream disagreed.
 *
 * The stat block itself validates against the shared definition in ./statBlock,
 * which is the same one token templates and campaign import use.
 */

import { z } from 'zod';
import { TOKEN_DISPOSITIONS, TOKEN_DISPLAY_MODES } from './tokens';
import { GAME_SYSTEM_NOT_SUPPORTED, isSupportedGameSystem } from '../game-systems';
import { heldPackage } from '../game-systems/registry';
import { normaliseGameSystem } from '../legacy/gameSystemAliases';
import { NpcStatBlockSchema } from './statBlock';
import { STAT_BLOCK_LIMITS } from './statBlockLimits';

const SizeSchema = z.object({
  width: z.number().int().min(1).max(10),
  height: z.number().int().min(1).max(10),
});

const DispositionSchema = z.enum(TOKEN_DISPOSITIONS);
const DisplayModeSchema = z.enum(TOKEN_DISPLAY_MODES);

/**
 * A creature's game system in a campaign on `campaignSystem`: one CozyVTT
 * ships (an older version's value read as its new one), or the package the
 * campaign is on while the registry holds it, enabled or not. Any other
 * value is refused with GAME_SYSTEM_NOT_SUPPORTED, another package the
 * server holds, a disabled one among them, as an id nobody installed is: a
 * creature row holds its package against removal, and the answer tells
 * nothing of which packages are installed.
 */
function creatureGameSystem(campaignSystem: string | null) {
  return z.preprocess(
    (value) => normaliseGameSystem(value) ?? value,
    z
      .string({ error: GAME_SYSTEM_NOT_SUPPORTED })
      .refine((value) => isSupportedGameSystem(value) || (value === campaignSystem && heldPackage(value) !== undefined), { error: GAME_SYSTEM_NOT_SUPPORTED }),
  );
}

/**
 * Fields shared by create and update, for a campaign on `campaignSystem`.
 * Kept separate so update can make every field optional without repeating
 * the constraints.
 */
const creatureFields = (campaignSystem: string | null) => ({
  gameSystem: creatureGameSystem(campaignSystem).nullable().optional(),
  challengeRating: z.string().max(STAT_BLOCK_LIMITS.maxChallengeRatingLength).nullable().optional(),
  creatureType: z.string().max(STAT_BLOCK_LIMITS.maxCreatureTypeLength).nullable().optional(),
  alignment: z.string().max(STAT_BLOCK_LIMITS.maxAlignmentLength).nullable().optional(),
  imageUrl: z.string().max(500).nullable().optional(),
  size: SizeSchema.optional(),
  disposition: DispositionSchema.optional(),
  displayMode: DisplayModeSchema.optional(),
});

/** A new creature's body, in a campaign on `campaignSystem`. */
export const createCreatureSchema = (campaignSystem: string | null) => z.object({
  name: z.string().trim().min(1, 'Creature name is required').max(STAT_BLOCK_LIMITS.maxNameLength),
  statBlock: NpcStatBlockSchema,
  ...creatureFields(campaignSystem),
});

/** A creature's changes, in a campaign on `campaignSystem`. */
export const updateCreatureSchema = (campaignSystem: string | null) => z
  .object({
    name: z.string().trim().min(1, 'Creature name cannot be empty').max(STAT_BLOCK_LIMITS.maxNameLength).optional(),
    statBlock: NpcStatBlockSchema.optional(),
    ...creatureFields(campaignSystem),
  })
  .refine((obj) => Object.keys(obj).length > 0, {
    message: 'At least one field must be provided',
  });

/** The two for a campaign with no game system. */
export const CreateCreatureSchema = createCreatureSchema(null);
export const UpdateCreatureSchema = updateCreatureSchema(null);

export type CreateCreatureInput = z.infer<typeof CreateCreatureSchema>;
export type UpdateCreatureInput = z.infer<typeof UpdateCreatureSchema>;
