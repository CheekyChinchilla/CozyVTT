// This file holds material under the ORC License, beside CozyVTT's own code under the AGPL-3.0.
// See GAME_CONTENT_NOTICES.md for the notice and credits.

/**
 * statBlock.ts
 * The single definition of what a valid NPC stat block looks like.
 *
 * This schema previously existed as two near-identical copies — one in
 * tokenTemplates.ts and one in campaignImport.ts — while the creature routes,
 * which are the main authoring path, validated nothing at all beyond
 * `typeof statBlock === 'object'`. That gap is why a saving throw of +30 could
 * be stored against a commoner and then rolled as 1d20+30.
 *
 * The two original copies used different length limits, so those are parameters
 * rather than hardcoded: each caller keeps exactly the limits it had, and only
 * the genuinely new constraints (bounded save/skill bonuses, proficiency
 * metadata) are shared.
 */

import { z } from 'zod';
import { MAX_PROFICIENCY_BONUS } from '../utils/rules/fifthEdition';
import { STAT_BLOCK_LIMITS, statBlockNumberBounds } from './statBlockLimits';
import { normaliseGameSystem } from '../legacy/gameSystemAliases';
import { heldPackage } from '../game-systems/registry';

/**
 * Storage bounds for any save or skill bonus. A Horror d100 creature's
 * skills are percentages and have their own highest (statBlockNumberBounds).
 *
 * Deliberately wider than 5E needs. 5E tops out around +28 (a CR 30
 * creature with a +10 ability and expertise on a +9 proficiency bonus), but
 * Fantasy d20 runs much higher: its creature-building benchmarks put an
 * extreme skill at +33 by level 15 and higher still beyond that. A 5E-shaped
 * bound would silently reject legitimate high-level Fantasy d20 creatures.
 *
 * This is a backstop against absurd or hostile data, not a rules check. What
 * stops a commoner being given a +30 save is the editor deriving the value from
 * ability scores and challenge rating, plus the warning it shows on an override
 * that its stat block cannot support.
 */
export const MIN_STORED_BONUS = STAT_BLOCK_LIMITS.minBonus;
export const MAX_STORED_BONUS = STAT_BLOCK_LIMITS.maxBonus;

/**
 * Cap on how many saves or skills one stat block may carry.
 *
 * Comfortably above the eighteen 5E skills plus six saves so custom and
 * non-5E entries fit, while still bounding the size of the stored JSON.
 */
const MAX_BONUS_ENTRIES = STAT_BLOCK_LIMITS.maxBonusEntries;

/** Max length of a save or skill key. */
const MAX_KEY_LENGTH = STAT_BLOCK_LIMITS.maxBonusKeyLength;

/**
 * The most a stat block may hold, as stored (its JSON, in characters), and
 * how many keys it may carry that the schema does not name. Unknown keys pass
 * through so older stored blocks survive a round trip, and nothing bounded
 * them: a token could carry a megabyte under one made-up key, a map's tokens
 * are one JSON column, and every drag of any token on the map read it all.
 *
 * The largest SRD 5.1 creature the Creature Library seeds, the Vampire, is
 * about 6,000 characters stored, so 64 KB is ten times it.
 */
export const MAX_STAT_BLOCK_LENGTH = 64 * 1024;
export const MAX_EXTRA_STAT_BLOCK_KEYS = 20;

/** What a stat block holding `values` is refused with when nothing reads them. */
export const STAT_BLOCK_VALUES_REFUSED =
  'A stat block holds values only when it names an installed game system that describes creatures.';

/**
 * Whether `value` is an object made as JSON makes one: no list, and no
 * prototype but a plain object's own, of whichever realm made it (a copy
 * made by structuredClone may come from another), or none.
 */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === null || (typeof prototype === 'object' && Object.getPrototypeOf(prototype) === null);
}

/**
 * The schema of the values a creature of the package `gameSystem` keeps:
 * that of a package the registry holds with a `creatures` block, enabled
 * or not; null for a built-in system, no system, and any other package.
 */
function creatureValuesSchema(gameSystem: unknown): z.ZodType | null {
  const held = heldPackage(gameSystem);
  return held?.entry.creatures?.valuesSchema ?? null;
}

/**
 * Whether the server can check the values a stat block labelled `label`
 * keeps: only where the label names a package it holds with creatures. A
 * stat block keeping values under any other label (one of its campaign's
 * own package while the server has not loaded it, or one an older version
 * kept beside a 5E stat block as a key it did not name) keeps values that
 * nothing here reads, which a copy keeps as they are stored.
 */
export function checksCreatureValues(label: unknown): boolean {
  return creatureValuesSchema(normaliseGameSystem(label) ?? label) !== null;
}

export interface StatBlockSchemaOptions {
  /** Max entries in each of traits/actions/bonusActions/reactions/legendaryActions. */
  maxListEntries: number;
  /** Max length of an action or trait name. */
  maxNameLength: number;
  /** Max length of an action or trait description. */
  maxDescriptionLength: number;
  /** Max length of the speed string. */
  maxSpeedLength: number;
  /** Max length of the whole stat block as stored, in JSON characters. Unbounded when absent. */
  maxStoredLength?: number;
  /** Max keys the schema does not name. Unbounded when absent. */
  maxExtraKeys?: number;
}

/**
 * A map of save or skill keys to bonuses.
 *
 * Keys are not enumerated here on purpose: the stat block is shared across game
 * systems, and 5E's six ability saves, Fantasy d20's Fortitude/Reflex/Will
 * and any custom skill all have to fit. Which keys are *offered* is the editor's
 * job; this layer's job is to make the stored numbers sane.
 */
const bonusRecordOf = (value: z.ZodNumber) =>
  z
    .record(z.string().trim().min(1).max(MAX_KEY_LENGTH), value)
    .refine((record) => Object.keys(record).length <= MAX_BONUS_ENTRIES, {
      message: `At most ${MAX_BONUS_ENTRIES} entries are allowed`,
    });

const bonusRecordSchema = bonusRecordOf(z.number().int().min(MIN_STORED_BONUS).max(MAX_STORED_BONUS));

/**
 * Skills, bounded by game system in the stat block's own check
 * (statBlockNumberBounds): a Horror d100 skill is a percentage.
 */
const skillRecordSchema = bonusRecordOf(z.number());

/**
 * The six scores, bounded by game system in the stat block's own check
 * (statBlockNumberBounds): a Horror d100 creature keeps its
 * characteristics here, POW in Wisdom's slot and CHA in Charisma's.
 */
const abilitiesSchema = z.object({
  str: z.number(),
  dex: z.number(),
  con: z.number(),
  int: z.number(),
  wis: z.number(),
  cha: z.number(),
});
type AbilityKey = keyof z.infer<typeof abilitiesSchema>;
const ABILITY_KEYS = Object.keys(abilitiesSchema.shape) as AbilityKey[];

/** Report a value's issues against `schema` at `path` in the stat block. */
function checkNumber(ctx: z.RefinementCtx, schema: z.ZodNumber, value: number, path: (string | number)[]): void {
  const result = schema.safeParse(value);
  if (result.success) return;
  for (const issue of result.error.issues) ctx.addIssue({ ...issue, path: [...path, ...issue.path] });
}

/**
 * How proficient a creature is in a save or skill.
 * 'custom' marks a bonus that is set explicitly rather than derived.
 */
export const ProficiencyLevelSchema = z.enum(['none', 'proficient', 'expertise', 'custom']);

const proficiencyLevelRecordSchema = z
  .record(z.string().trim().min(1).max(MAX_KEY_LENGTH), ProficiencyLevelSchema)
  .refine((record) => Object.keys(record).length <= MAX_BONUS_ENTRIES, {
    message: `At most ${MAX_BONUS_ENTRIES} entries are allowed`,
  });

/**
 * Proficiency metadata — the source of truth for a derived bonus.
 *
 * Optional throughout, which is what keeps this backward compatible: a stat
 * block with no proficiency metadata (every creature stored before this change,
 * including every seeded SRD monster) keeps its stored totals verbatim and is
 * read as legacy data rather than being recomputed.
 */
const proficienciesSchema = z.object({
  /**
   * Overrides the proficiency bonus that would be derived from challenge
   * rating. For the rare published monster whose printed values do not match
   * the CR table, and for homebrew.
   */
  bonusOverride: z.number().int().min(0).max(MAX_PROFICIENCY_BONUS).optional(),
  saves: proficiencyLevelRecordSchema.optional(),
  skills: proficiencyLevelRecordSchema.optional(),
});

/**
 * Build an NPC stat block schema with caller-specific length limits.
 *
 * `.passthrough()` is preserved from both original copies so unknown keys on
 * existing stored stat blocks survive a round trip rather than being stripped.
 */
export function createNpcStatBlockSchema(options: StatBlockSchemaOptions) {
  const nameDescPairSchema = z.object({
    name: z.string().max(options.maxNameLength),
    description: z.string().max(options.maxDescriptionLength),
  });

  const listSchema = z.array(nameDescPairSchema).max(options.maxListEntries).optional();

  const shape = {
    ac: z.number().int().min(0).max(99),
    // Optional: stat blocks created before HP tracking have neither field
    hpMax: z.number().int().min(1).max(STAT_BLOCK_LIMITS.maxHitPoints).optional(),
    hitDice: z.string().max(STAT_BLOCK_LIMITS.maxHitDiceLength).optional(),
    speed: z.string().max(options.maxSpeedLength),
    // TODO(creatures): a Horror d100 creature has eight characteristics
    // and this stat block six slots, so SIZ and EDU have nowhere to go; its
    // skills are percentages kept in the bonus record. A Horror d100
    // creature model with all eight is the fix (docs/FUTURE_FEATURES.md,
    // Known issues).
    abilities: abilitiesSchema,
    // Attribute modifiers, for systems that print modifiers rather than
    // scores. Fantasy d20 stat blocks give "Str +4" with no underlying
    // score, so deriving one would be an invention.
    attributeModifiers: z
      .object({
        str: z.number().int().min(-10).max(20),
        dex: z.number().int().min(-10).max(20),
        con: z.number().int().min(-10).max(20),
        int: z.number().int().min(-10).max(20),
        wis: z.number().int().min(-10).max(20),
        cha: z.number().int().min(-10).max(20),
      })
      .optional(),
    // Creature level, for systems that rate creatures by level rather than
    // challenge rating. Fantasy d20 runs -1 to 25.
    level: z.number().int().min(-1).max(30).optional(),
    savingThrows: bonusRecordSchema.optional(),
    skills: skillRecordSchema.optional(),
    proficiencies: proficienciesSchema.optional(),
    damageVulnerabilities: z.string().max(STAT_BLOCK_LIMITS.maxDetailLength).optional(),
    damageResistances: z.string().max(STAT_BLOCK_LIMITS.maxDetailLength).optional(),
    damageImmunities: z.string().max(STAT_BLOCK_LIMITS.maxDetailLength).optional(),
    conditionImmunities: z.string().max(STAT_BLOCK_LIMITS.maxDetailLength).optional(),
    senses: z.string().max(STAT_BLOCK_LIMITS.maxDetailLength).optional(),
    languages: z.string().max(STAT_BLOCK_LIMITS.maxDetailLength).optional(),
    challengeRating: z.string().max(STAT_BLOCK_LIMITS.maxChallengeRatingLength).optional(),
    xp: z.number().int().min(0).optional(),
    traits: listSchema,
    actions: listSchema,
    bonusActions: listSchema,
    reactions: listSchema,
    legendaryActions: listSchema,
    creatureType: z.string().max(STAT_BLOCK_LIMITS.maxCreatureTypeLength).optional(),
    alignment: z.string().max(STAT_BLOCK_LIMITS.maxAlignmentLength).optional(),
    // The system the stat block's numbers are on. One an older version
    // named is stored as its new value; any other text is kept as given.
    // A package's id is held to the campaign's own before this check, where
    // the stat block is written (services/statBlockInCampaign.ts).
    gameSystem: z
      .string()
      .max(50)
      .optional()
      .transform((named) => normaliseGameSystem(named) ?? named),
    notes: z.string().max(STAT_BLOCK_LIMITS.maxNotesLength).optional(),
    // A creature of a game system package keeps its numbers and texts here,
    // by the ids of the package's creature parts. Taken as an object here and
    // held to the package after (below): never read as a record, which would
    // copy every key the request sent into a new object.
    values: z.custom<Record<string, unknown>>(isPlainObject, { message: 'Values must be an object.' }).optional(),
  };
  const named = new Set(Object.keys(shape));

  return z
    .object(shape)
    .passthrough()
    .superRefine((block, ctx) => {
      // Scores and skills, by the game system the stat block names.
      const bounds = statBlockNumberBounds(block.gameSystem);
      const score = z.number().int().min(bounds.minScore).max(bounds.maxScore);
      const skill = z.number().int().min(bounds.minSkill).max(bounds.maxSkill);
      for (const key of ABILITY_KEYS) checkNumber(ctx, score, block.abilities[key], ['abilities', key]);
      for (const [key, value] of Object.entries(block.skills ?? {})) checkNumber(ctx, skill, value, ['skills', key]);

      const extra = Object.keys(block).filter((key) => !named.has(key));
      if (options.maxExtraKeys !== undefined && extra.length > options.maxExtraKeys) {
        ctx.addIssue({
          code: 'custom',
          message: `Stat block has ${extra.length} fields it does not use (at most ${options.maxExtraKeys} are kept)`,
        });
      }
      if (options.maxStoredLength !== undefined && JSON.stringify(block).length > options.maxStoredLength) {
        ctx.addIssue({
          code: 'custom',
          message: `Stat block is too large (${Math.round(options.maxStoredLength / 1024)} KB maximum)`,
        });
      }
    })
    // A creature's values are held to the package the stat block names, which
    // keeps only its creature parts: a computed field, any other key and a
    // key named for what every object has are left out of what is stored.
    .transform((block, ctx) => {
      if (block.values === undefined) return block;
      const schema = creatureValuesSchema(block.gameSystem);
      if (schema === null) {
        ctx.issues.push({ code: 'custom', message: STAT_BLOCK_VALUES_REFUSED, path: ['values'], input: block.values });
        return z.NEVER;
      }
      const values = schema.safeParse(block.values);
      if (!values.success) {
        // Each issue as the values' schema gave it (its code, origin and
        // limit), under `values`, so a caller that cuts what is too long (the
        // campaign importer) can cut it here too. A parsed issue no longer
        // carries the type of its input, which a raw one is typed by.
        for (const issue of values.error.issues) {
          const raw: z.core.$ZodRawIssue = { ...issue, path: ['values', ...issue.path] } as z.core.$ZodRawIssue;
          ctx.issues.push(raw);
        }
        return z.NEVER;
      }
      return { ...block, values: values.data as Record<string, unknown> };
    });
}

/**
 * Limits for stat blocks authored in the app (creature library, token
 * templates). Matches what tokenTemplates.ts enforced before consolidation.
 * A campaign import holds stat blocks to these too, cutting text and lists
 * down to them, so anything imported can be placed and saved.
 */
export const AUTHORING_STAT_BLOCK_LIMITS: StatBlockSchemaOptions = {
  maxListEntries: STAT_BLOCK_LIMITS.maxListEntries,
  maxNameLength: STAT_BLOCK_LIMITS.maxEntryNameLength,
  maxDescriptionLength: STAT_BLOCK_LIMITS.maxEntryDescriptionLength,
  maxSpeedLength: STAT_BLOCK_LIMITS.maxSpeedLength,
  maxStoredLength: MAX_STAT_BLOCK_LENGTH,
  maxExtraKeys: MAX_EXTRA_STAT_BLOCK_KEYS,
};

/** Stat block schema for content authored in the app. */
export const NpcStatBlockSchema = createNpcStatBlockSchema(AUTHORING_STAT_BLOCK_LIMITS);

export type NpcStatBlockInput = z.infer<typeof NpcStatBlockSchema>;

/**
 * A stored stat block as a copy of it is stored (a creature duplicated, a
 * token template copied to another campaign). It is checked as a stat block
 * a request sends is: when it passes, the copy holds what the check keeps.
 * A block stored before a check existed may not pass it, and is still
 * copied, as it is stored, but without `values` its package refuses.
 * Values nothing here can check (checksCreatureValues) are copied exactly
 * as stored, beside the rest as the check keeps it. What is no object
 * holds no values, and is copied as it is.
 */
export function storedStatBlockCopy(statBlock: unknown): unknown {
  if (statBlock === null || statBlock === undefined) return statBlock;
  if (isPlainObject(statBlock) && Object.prototype.hasOwnProperty.call(statBlock, 'values') && !checksCreatureValues(statBlock.gameSystem)) {
    const { values, ...rest } = statBlock;
    const checked = NpcStatBlockSchema.safeParse(rest);
    return { ...(checked.success ? checked.data : rest), values };
  }
  const parsed = NpcStatBlockSchema.safeParse(statBlock);
  if (parsed.success) return parsed.data;
  if (!isPlainObject(statBlock)) return statBlock;
  const copy: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(statBlock)) if (key !== 'values') copy[key] = value;
  return copy;
}
