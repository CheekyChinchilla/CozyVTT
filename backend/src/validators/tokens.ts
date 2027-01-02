/**
 * The shapes a map token stores.
 *
 * These were declared inside `validators/tokenTemplates.ts` and used only there,
 * so a token *template* was validated while a token placed on a map was not:
 * `POST /maps/:id/tokens` did `hp: tokenData.hp || null` and wrote whatever
 * arrived straight into the JSON column. Anything at all could be stored, and
 * the sheet then rendered it — HP written in the character-sheet shape came out
 * as "8/undefined" on every reader.
 *
 * Validation is the real boundary, since types are erased at runtime. One
 * declaration here, imported by both.
 */

import { z } from 'zod';
import { NpcStatBlockSchema } from './statBlock';
import { TOKEN_LIMITS } from './tokenLimits';
import { firstIssueMessage } from './issueMessages';
import { fieldSentence } from '../utils/rules/fieldInWords';
import { MAX_TEMPORARY_HIT_POINTS } from '../utils/rules/hitPoints';

/**
 * The kinds, dispositions and display modes a token may have. The token
 * routes check against these and the campaign importer falls back to a
 * default outside them; both read them from here.
 */
export const TOKEN_TYPES = ['player', 'npc', 'object'] as const;
export const TOKEN_DISPOSITIONS = ['friendly', 'neutral', 'hostile'] as const;
export const TOKEN_DISPLAY_MODES = ['pog', 'top-down', 'full-art'] as const;

/**
 * What every route that takes a token's picture answers for one that is not
 * an asset uploaded as a token picture: a token's, a token template's, a
 * creature's, a character's or a character template's.
 */
export const TOKEN_IMAGE_NOT_A_TOKEN_PICTURE_MESSAGE = 'The token image must be a token picture from the asset library.';

/**
 * What a token's temporary hit points are refused with where its stat
 * block is read as a system that keeps none (creatureTemporaryHitPoints in
 * game-systems/registry.ts): more than the token holds now.
 */
export const TOKEN_NO_TEMPORARY_HIT_POINTS = "This creature's game system keeps no temporary hit points.";

/** What a token is refused with when the person it is given to is not one of the campaign's players. */
export const TOKEN_CONTROLLER_NOT_A_PLAYER = 'The person this token is given to is not a player in this campaign';

const TokenSideSchema = z.number().int().min(TOKEN_LIMITS.minSideCells).max(TOKEN_LIMITS.maxSideCells);

/** How many squares a token covers, across and up. */
export const TokenSizeSchema = z.object({
  width: TokenSideSchema,
  height: TokenSideSchema,
});

/**
 * A token's hit points.
 *
 * `{current, max, temp}` — deliberately not the character sheet's
 * `{current, maximum, temporary}`. They describe different things and every
 * token reader uses these names; the mismatch is exactly what went unnoticed.
 */
export const TokenHpSchema = z.object({
  current: z.number().int().min(0).max(99999),
  max: z.number().int().min(1).max(99999),
  temp: z.number().int().min(0).max(MAX_TEMPORARY_HIT_POINTS),
});

/**
 * Conditions on a token.
 *
 * Free text rather than an enum: a GM may track something the rules do not name,
 * and homebrew is not worth blocking. Bounded so the column cannot be used as
 * storage, and blanks dropped so an empty chip cannot appear on the map.
 */
export const TokenConditionsSchema = z
  .array(z.string().trim().min(1).max(TOKEN_LIMITS.maxConditionLength))
  .max(TOKEN_LIMITS.maxConditions)
  .transform((conditions) => conditions.filter((c) => c.length > 0));

/**
 * Darkvision, in grid squares: how far a token makes things out with no light.
 * 0 means none. It never limits how far a lit thing can be noticed. The cap
 * matches the token templates, which share this schema.
 */
export const TokenSightRadiusSchema = z.number().min(0).max(200);

/** Arbitrary per-token data. Bounded, since nothing reads it structurally. */
export const TokenMetadataSchema = z.record(z.string(), z.unknown()).refine(
  (value) => JSON.stringify(value).length <= 8000,
  { message: 'Token metadata is too large (8KB maximum)' }
);

/** What a position that is no finite number, or a fraction on a map of squares, answers after its side is named. */
export const POSITION_NOT_A_NUMBER = 'must be a number';
export const POSITION_NOT_WHOLE = 'must be a whole number of squares';

/**
 * Where a token is asked to stand, in cells from the map's bottom-left
 * corner: two finite numbers. Rebuilt from x and y, so nothing that arrives
 * beside them is stored: a player may move their own token, and the stored
 * position goes to every member on each map fetch. Whether the map takes it
 * is positionOnMap's question (utils/mapTokens.ts), asked under the map's
 * lock, since whole squares, the edges and the footprint are the map's.
 */
export const TokenPositionSchema = z.object({
  x: z.number(POSITION_NOT_A_NUMBER),
  y: z.number(POSITION_NOT_A_NUMBER),
});

/** Which way a token faces, in degrees. */
export const TokenRotationSchema = z.number().min(0).max(360);

// The same caps the token templates apply to the same fields.
const TokenNameSchema = z.string().max(TOKEN_LIMITS.maxNameLength);
const TokenNotesSchema = z.string().max(TOKEN_LIMITS.maxNotesLength);
const TokenImageUrlSchema = z.string().max(500);
const IdSchema = z.uuid();

/**
 * Check the fields of a token payload.
 *
 * Each field is optional, so a partial update is checked only on what it
 * actually carries. `null` is accepted where a token records having none:
 * `hp`, `statBlock`, `sightRadius`, `notes`, `imageUrl`, `initiative`, and
 * the three ids.
 *
 * Returns the parsed values rather than the raw ones, so callers store what the
 * schema produced — a trimmed condition list, a position that is only its
 * square — instead of what arrived. The routes used to type-check a few
 * fields by hand and store the rest as sent: a player could keep any extra
 * keys beside a position's x and y and any value at all as a rotation, and a
 * GM's `visible: 'false'` was a truthy string that showed everyone a token
 * they believed hidden.
 */
export type TokenShapes = {
  hp?: z.infer<typeof TokenHpSchema> | null;
  size?: z.infer<typeof TokenSizeSchema>;
  conditions?: string[];
  metadata?: Record<string, unknown>;
  statBlock?: unknown;
  sightRadius?: number | null;
  obscured?: boolean;
  position?: z.infer<typeof TokenPositionSchema>;
  rotation?: number;
  visible?: boolean;
  showHpBar?: boolean;
  initiative?: number | null;
  controlledBy?: string | null;
  characterId?: string | null;
  creatureTemplateId?: string | null;
  name?: string;
  notes?: string | null;
  imageUrl?: string | null;
};

export function validateTokenShapes(
  body: unknown
): { ok: true; value: TokenShapes } | { ok: false; message: string } {
  const payload = (body ?? {}) as Record<string, unknown>;
  const value: TokenShapes = {};

  const check = <T>(field: string, schema: z.ZodType<T>, nullable = false):
    | { failed: string }
    | { parsed: T | null | undefined } => {
    const raw = payload[field];
    if (raw === undefined) return { parsed: undefined };
    if (raw === null) {
      if (nullable) return { parsed: null };
      return { failed: fieldSentence(`token.${field}`, 'must not be null') };
    }
    const result = schema.safeParse(raw);
    if (!result.success) return { failed: firstIssueMessage(result.error, 'Invalid token', `token.${field}`) };
    return { parsed: result.data };
  };

  const hp = check('hp', TokenHpSchema, true);
  if ('failed' in hp) return { ok: false, message: hp.failed };
  value.hp = hp.parsed;

  const size = check('size', TokenSizeSchema);
  if ('failed' in size) return { ok: false, message: size.failed };
  if (size.parsed) value.size = size.parsed;

  const conditions = check('conditions', TokenConditionsSchema);
  if ('failed' in conditions) return { ok: false, message: conditions.failed };
  if (conditions.parsed) value.conditions = conditions.parsed;

  const metadata = check('metadata', TokenMetadataSchema);
  if ('failed' in metadata) return { ok: false, message: metadata.failed };
  if (metadata.parsed) value.metadata = metadata.parsed;

  const statBlock = check('statBlock', NpcStatBlockSchema, true);
  if ('failed' in statBlock) return { ok: false, message: statBlock.failed };
  value.statBlock = statBlock.parsed;

  const sightRadius = check('sightRadius', TokenSightRadiusSchema, true);
  if ('failed' in sightRadius) return { ok: false, message: sightRadius.failed };
  value.sightRadius = sightRadius.parsed;

  const obscured = check('obscured', z.boolean());
  if ('failed' in obscured) return { ok: false, message: obscured.failed };
  if (obscured.parsed !== undefined) value.obscured = obscured.parsed ?? undefined;

  const position = check('position', TokenPositionSchema);
  if ('failed' in position) return { ok: false, message: position.failed };
  if (position.parsed) value.position = position.parsed;

  const rotation = check('rotation', TokenRotationSchema);
  if ('failed' in rotation) return { ok: false, message: rotation.failed };
  if (rotation.parsed !== undefined) value.rotation = rotation.parsed ?? undefined;

  const visible = check('visible', z.boolean());
  if ('failed' in visible) return { ok: false, message: visible.failed };
  if (visible.parsed !== undefined) value.visible = visible.parsed ?? undefined;

  const showHpBar = check('showHpBar', z.boolean());
  if ('failed' in showHpBar) return { ok: false, message: showHpBar.failed };
  if (showHpBar.parsed !== undefined) value.showHpBar = showHpBar.parsed ?? undefined;

  const initiative = check('initiative', z.number(), true);
  if ('failed' in initiative) return { ok: false, message: initiative.failed };
  if (initiative.parsed !== undefined) value.initiative = initiative.parsed;

  for (const field of ['controlledBy', 'characterId', 'creatureTemplateId'] as const) {
    const id = check(field, IdSchema, true);
    if ('failed' in id) return { ok: false, message: id.failed };
    if (id.parsed !== undefined) value[field] = id.parsed;
  }

  const name = check('name', TokenNameSchema);
  if ('failed' in name) return { ok: false, message: name.failed };
  if (name.parsed !== undefined) value.name = name.parsed ?? undefined;

  const notes = check('notes', TokenNotesSchema, true);
  if ('failed' in notes) return { ok: false, message: notes.failed };
  if (notes.parsed !== undefined) value.notes = notes.parsed;

  const imageUrl = check('imageUrl', TokenImageUrlSchema, true);
  if ('failed' in imageUrl) return { ok: false, message: imageUrl.failed };
  if (imageUrl.parsed !== undefined) value.imageUrl = imageUrl.parsed;

  return { ok: true, value };
}

/**
 * Moving tokens to another map of the campaign, all in one step. Token ids
 * are whatever the map stores (older maps hold ids that are not UUIDs). One
 * sent more than once is one token, moved and told of once.
 */
export const MoveTokensSchema = z.object({
  tokenIds: z.array(z.string().min(1).max(100)).min(1).max(500).transform((ids) => [...new Set(ids)]),
  targetMapId: z.uuid(),
});
