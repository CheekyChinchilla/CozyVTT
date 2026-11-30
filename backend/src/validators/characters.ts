// ============================================
// Character request-body schemas.
// Validate the body SHAPE with Zod; game-system-specific validation of the
// `data` sheet stays in validateCharacterData (it depends on the resolved
// gameSystem), so `data` is left as free-form JSON here. On failure the route
// returns the same { error, message } 400 shape it always has.
// ============================================

import { z } from 'zod';
import { DrawnWithChecksumSchema, GameSystemSchema, PackageVersionSchema, SavedOnGameSystemSchema } from './gameSystem';
import { MAX_TEMPORARY_HIT_POINTS } from '../utils/rules/hitPoints';
import { SHEET_NAME_MAX } from './game-systems/sheetLimits';

/** POST /api/characters */
export const CreateCharacterSchema = z.object({
  name: z.string().trim().min(1, 'Character name is required').max(SHEET_NAME_MAX, `Character name must be ${SHEET_NAME_MAX} characters or fewer`),
  data: z.any().optional(),
  tokenImageUrl: z.string().nullish(),
  gameSystem: GameSystemSchema.nullish(),
  campaignId: z.string().nullish(),
  // The version of the package a character file was exported under, which
  // labels the values the installed version has no place for.
  packageVersion: PackageVersionSchema.optional(),
});

/** PUT /api/characters/:id */
export const UpdateCharacterSchema = z.object({
  name: z.string().trim().min(1, 'Character name is required').max(SHEET_NAME_MAX, `Character name must be ${SHEET_NAME_MAX} characters or fewer`).optional(),
  data: z.any().optional(),
  tokenImageUrl: z.string().nullish(),
  // The game system the sheet was drawn on, and for a package the checksum
  // of the definition it was drawn with. When sent, a save drawn on a system
  // or a version the character is no longer on is refused (409
  // GAME_SYSTEM_CHANGED, or 400 for a system it was never on).
  gameSystem: SavedOnGameSystemSchema.nullish(),
  systemChecksum: DrawnWithChecksumSchema.optional(),
  // The character's `updatedAt` as the caller loaded it. When sent, the save
  // is refused with 409 if the character has changed since; left out, the
  // save goes ahead whatever happened in between.
  updatedAt: z.iso.datetime({ message: 'updatedAt must be the ISO timestamp the character was loaded with' }).optional(),
});

/** What `character.hp.temporary` answers a payload that is not a character's id and a number, and nothing else. */
export const TEMPORARY_HP_PAYLOAD_REFUSAL = 'characterId (string) and temporary (number) are required';
/** What it answers a number of temporary hit points a grant may not give. */
export const TEMPORARY_HP_AMOUNT_REFUSAL =
  `temporary must be a whole number of hit points from 1 to ${MAX_TEMPORARY_HIT_POINTS.toLocaleString('en-US')}`;

/** `character.hp.temporary`: the character, and the temporary hit points it takes in place of any it has. */
export const CharacterTemporaryHpSchema = z.strictObject(
  {
    characterId: z.uuid({ error: TEMPORARY_HP_PAYLOAD_REFUSAL }),
    temporary: z
      .number({ error: TEMPORARY_HP_AMOUNT_REFUSAL })
      .int({ error: TEMPORARY_HP_AMOUNT_REFUSAL })
      .min(1, { error: TEMPORARY_HP_AMOUNT_REFUSAL })
      .max(MAX_TEMPORARY_HIT_POINTS, { error: TEMPORARY_HP_AMOUNT_REFUSAL }),
  },
  { error: TEMPORARY_HP_PAYLOAD_REFUSAL }
);
