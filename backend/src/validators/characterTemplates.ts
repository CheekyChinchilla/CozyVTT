// ============================================
// Character template request-body schemas.
//
// Same split as validators/characters.ts: Zod checks the body SHAPE here, and
// the sheet itself is checked by validateCharacterData in the route once the
// gameSystem is known. `data` is therefore free-form JSON at this layer.
// ============================================

import { z } from 'zod';
import { DrawnWithChecksumSchema, GameSystemSchema, PackageVersionSchema, SavedOnGameSystemSchema } from './gameSystem';
import { SHEET_NAME_MAX, TEMPLATE_DESCRIPTION_MAX } from './game-systems/sheetLimits';

/** POST /api/character-templates */
export const CreateCharacterTemplateSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Template name is required')
    .max(SHEET_NAME_MAX, `Template name must be ${SHEET_NAME_MAX} characters or fewer`),
  description: z.string().trim().max(TEMPLATE_DESCRIPTION_MAX, `Description must be ${TEMPLATE_DESCRIPTION_MAX.toLocaleString('en-US')} characters or fewer`).nullish(),
  data: z.any().optional(),
  tokenImageUrl: z.string().max(500).nullish(),
  gameSystem: GameSystemSchema.nullish(),
  // As a character's.
  packageVersion: PackageVersionSchema.optional(),
});

/** What a save sends to be checked against, which changes nothing of the template by itself. */
const SAVE_GUARDS: ReadonlySet<string> = new Set(['updatedAt', 'gameSystem', 'systemChecksum']);

/** PUT /api/character-templates/:id */
export const UpdateCharacterTemplateSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Template name cannot be empty')
      .max(SHEET_NAME_MAX, `Template name must be ${SHEET_NAME_MAX} characters or fewer`)
      .optional(),
    description: z.string().trim().max(TEMPLATE_DESCRIPTION_MAX).nullish(),
    data: z.any().optional(),
    tokenImageUrl: z.string().max(500).nullish(),
    // The game system the sheet was drawn on, and for a package the checksum
    // of the definition it was drawn with, as a character's save sends them.
    gameSystem: SavedOnGameSystemSchema.nullish(),
    systemChecksum: DrawnWithChecksumSchema.optional(),
    // The template's `updatedAt` as the caller loaded it. When sent, the save
    // is refused with 409 if the template has changed since; left out, the
    // save goes ahead whatever happened in between.
    updatedAt: z.iso.datetime({ message: 'updatedAt must be the ISO timestamp the template was loaded with' }).optional(),
  })
  .refine((obj) => Object.keys(obj).some((key) => !SAVE_GUARDS.has(key)), {
    message: 'At least one field must be provided',
  });

export type CreateCharacterTemplateInput = z.infer<typeof CreateCharacterTemplateSchema>;
export type UpdateCharacterTemplateInput = z.infer<typeof UpdateCharacterTemplateSchema>;
