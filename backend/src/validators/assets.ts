/**
 * What an upload may say about itself, beside the file: its name,
 * description and tags.
 *
 * These are listed to every member of a campaign, or to everyone for a
 * global asset, so they are held to the limits the typed-document route
 * already has. A field sent twice arrives as a list and is refused.
 */

import path from 'path';
import { z } from 'zod';
import { ASSET_LIMITS, DRAWN_MAP_TAG, DRAWN_MAP_TAG_REFUSAL } from './assetLimits';
import { cutText } from '../utils/cutText';
import { firstIssueMessage } from './issueMessages';

export const MAX_ASSET_NAME_LENGTH = ASSET_LIMITS.maxNameLength;
const MAX_ASSET_DESCRIPTION_LENGTH = ASSET_LIMITS.maxDescriptionLength;
const MAX_ASSET_TAGS = ASSET_LIMITS.maxTags;
const MAX_ASSET_TAG_LENGTH = ASSET_LIMITS.maxTagLength;
/** The longest file name kept as the asset's original name: what a file system allows in one name. */
export const MAX_ORIGINAL_NAME_LENGTH = 255;

const text = (field: string) => z.string({ error: `Send the ${field} once, as text.` });

/**
 * Tags as an asset keeps them: each split at its commas and trimmed, empty
 * ones dropped, each kept once. An upload sends them as one comma-separated
 * text, and a campaign archive as a list.
 */
export function tidyTags(tags: readonly string[]): string[] {
  return [...new Set(tags.flatMap((tag) => tag.split(',')).map((tag) => tag.trim()).filter(Boolean))];
}

/** Whether a tag is the one kept for the pictures Paint makes, in any case. */
export function isDrawnMapTag(tag: string): boolean {
  return tag.toLowerCase() === DRAWN_MAP_TAG;
}

export { DRAWN_MAP_TAG_REFUSAL };

/**
 * A picture Paint made, which a save writes over in place: a map picture
 * carrying exactly DRAWN_MAP_TAG, as the web app reads it. Any case of the
 * tag is refused on upload and dropped on import, so no other picture
 * carries it.
 */
export function isDrawnPicture(asset: { type: string; tags: readonly string[] }): boolean {
  return asset.type === 'MAP' && asset.tags.includes(DRAWN_MAP_TAG);
}

/**
 * Whether an upload of `type` at `scope` may carry the tags it sends: the
 * drawn-map tag only on a campaign map picture, which only the campaign's GM
 * may place (canPlaceAssetAtScope), as Paint's own upload is.
 */
export function tagsAllowedOn(tags: readonly string[], type: string, scope: string): boolean {
  return (type === 'MAP' && scope === 'CAMPAIGN') || !tags.some(isDrawnMapTag);
}

/**
 * Comma-separated tags as one list, tidied. A form holding U+0000 never
 * reaches here: the upload route refuses it once the form is read
 * (middleware/nulCharacter.ts).
 */
const tagList = text('tags')
  .transform((raw) => tidyTags([raw]))
  .pipe(
    z
      .array(z.string().max(MAX_ASSET_TAG_LENGTH, `Each tag must be ${MAX_ASSET_TAG_LENGTH} characters or fewer`))
      .max(MAX_ASSET_TAGS, `An asset can have at most ${MAX_ASSET_TAGS} tags`)
  );

export const UploadMetadataSchema = z.object({
  name: text('name')
    .trim()
    .max(MAX_ASSET_NAME_LENGTH, `The asset name must be ${MAX_ASSET_NAME_LENGTH} characters or fewer`)
    .optional(),
  description: text('description')
    .trim()
    .max(MAX_ASSET_DESCRIPTION_LENGTH, `The asset description must be ${MAX_ASSET_DESCRIPTION_LENGTH} characters or fewer`)
    .optional(),
  tags: tagList.optional(),
});

export interface UploadMetadata {
  /** Empty when none was given, and the file's own name is used. */
  name: string;
  description: string | null;
  tags: string[];
}

/** Read an upload's name, description and tags from its form fields. */
export function parseUploadMetadata(body: unknown): { ok: true; value: UploadMetadata } | { ok: false; message: string } {
  const parsed = UploadMetadataSchema.safeParse(body ?? {});
  if (!parsed.success) {
    return { ok: false, message: firstIssueMessage(parsed.error, 'Invalid upload details') };
  }
  return {
    ok: true,
    value: {
      name: parsed.data.name ?? '',
      description: parsed.data.description || null,
      tags: parsed.data.tags ?? [],
    },
  };
}

/** The longest part after a file name's last dot, in characters, taken as its extension. */
export const MAX_EXTENSION_LENGTH = 20;

/**
 * A file name cut to at most `max` characters, keeping its extension, so a
 * name typed as the asset's own, or taken from a very long file name, stays
 * something every list can show.
 */
export function shortenFileName(name: string, max: number): string {
  if (name.length <= max) return name;
  const ext = path.extname(name);
  if (ext.length === 0 || ext.length > MAX_EXTENSION_LENGTH) return cutText(name, max);
  return `${cutText(name.slice(0, name.length - ext.length), max - ext.length)}${ext}`;
}

/**
 * The name an asset downloads under. Before 1.5.4 multer read an upload's
 * file name as latin1, so a name with accented letters was stored as its
 * UTF-8 bytes, one character each: "café.png" as "cafÃ©.png". Express 4 sent
 * that name as those bytes, which browsers read as UTF-8; Express 5 writes it
 * out properly, so such a name is read back as UTF-8 here. A name that is not
 * such a run of bytes, as every name stored since is, is returned as it is.
 */
export function downloadNameOf(stored: string): string {
  const codes = Array.from(stored, (c) => c.codePointAt(0) ?? 0);
  if (!codes.some((c) => c >= 0x80) || codes.some((c) => c > 0xff)) return stored;
  const bytes = Buffer.from(stored, 'latin1');
  const read = bytes.toString('utf8');
  return Buffer.from(read, 'utf8').equals(bytes) ? read : stored;
}
