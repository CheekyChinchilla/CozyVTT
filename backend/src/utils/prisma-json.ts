/**
 * prisma-json.ts
 * Bridges validated payloads into Prisma's JSON column types, and reads them
 * back out again.
 *
 * Zod produces object types whose optional properties are `T | undefined`,
 * which Prisma's InputJsonValue does not accept even though the value
 * serialises fine — `undefined` keys simply vanish. The write helpers make that
 * conversion explicit and one-line rather than scattering casts through routes.
 *
 * The read helpers exist for the same reason in the other direction: Prisma
 * types a JSON column as `JsonValue`, which matches none of the shapes this app
 * stores, so call sites reached for `as any` to get at them.
 *
 * ---------------------------------------------------------------------------
 * The read helpers assert exactly what those casts asserted — no more.
 * ---------------------------------------------------------------------------
 * They deliberately do **not** validate. Each reproduces the
 * `Array.isArray(x) ? x : []` guard the call sites already used and then asserts
 * the element type, because that is what the previous code did. Validating here
 * would reject rows written by earlier versions of the app and turn a typing
 * change into a data migration — a self-hosted instance upgrading with years of
 * maps must keep loading them. Tokens are the one exception, and only so far as
 * every reader needs: an entry that is no token at all is passed over (isToken).
 *
 * What they buy is a single named place per shape. When a blob's structure is
 * eventually worth validating, there is one function to add it to rather than
 * sixty scattered assertions.
 */

import { Prisma } from '@prisma/client';
import type { Token } from '../websocket/shared';

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

/** Convert a validated value to a Prisma JSON input, mapping null/undefined to JSON null. */
export function jsonOrNull(value: unknown): Prisma.InputJsonValue | typeof Prisma.JsonNull {
  return value == null ? Prisma.JsonNull : (value as Prisma.InputJsonValue);
}

/**
 * Convert a value that is known to be present into a Prisma JSON input.
 * Use where the schema guarantees the field exists (a required stat block).
 */
export function toJson(value: unknown): Prisma.InputJsonValue {
  return value as Prisma.InputJsonValue;
}

/**
 * Whether a value is one a JSON column holds: null, true or false, a finite
 * number, text, or a list or plain object of those. A checked way to treat a
 * value built from a column's own value as one, where a cast would only
 * assert it.
 */
export function isJsonValue(value: unknown): value is Prisma.JsonValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(isJsonValue);
  if (typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return false;
  return Object.values(value).every(isJsonValue);
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

/** What Prisma hands back from a `Json` column. */
type JsonColumn = Prisma.JsonValue | null | undefined;

/**
 * Whether an entry of a map's stored token list is a token: an object with an
 * id and a position, which is what every reader takes it by. Its other fields
 * are asserted, as everywhere here.
 */
export function isToken(entry: unknown): entry is Token {
  return typeof entry === 'object' && entry !== null
    && 'id' in entry && typeof entry.id === 'string'
    && 'position' in entry && typeof entry.position === 'object' && entry.position !== null;
}

/**
 * The tokens on a map, in the order stored. Every reader of a map's list goes
 * through here, so an entry that is no token (a null, text) can neither stop
 * one nor reach a page.
 *
 * Never what is written back: that would drop those entries for good. A write
 * starts from the stored list, with `changeTokens`, `replaceToken` or
 * `withoutTokens`, below.
 */
export function readTokens(value: unknown): Token[] {
  return readJsonArray(value).filter(isToken);
}

/**
 * A map's stored token list, to be written back, with each token as `change`
 * leaves it. An entry that is no token (isToken) stays as it is stored and in
 * its place, as it does in every write below: no write of a token is a reason
 * to lose what else the list holds.
 */
export function changeTokens(stored: unknown, change: (token: Token) => Token): unknown[] {
  return readJsonArray(stored).map((entry) => (isToken(entry) ? change(entry) : entry));
}

/**
 * The pictures a map's stored token list names, each with who controls the
 * token, by every entry that names one, a token (isToken) or not. Whether a
 * picture is in use is asked of the whole list: one deleted because the entry
 * naming it could not be read would be gone for good.
 */
export function tokenPictures(stored: unknown): Array<{ imageUrl: string; controlledBy: unknown }> {
  return readJsonArray(stored).flatMap((entry) =>
    typeof entry === 'object' && entry !== null && 'imageUrl' in entry && typeof entry.imageUrl === 'string'
      ? [{ imageUrl: entry.imageUrl, controlledBy: 'controlledBy' in entry ? entry.controlledBy : undefined }]
      : []);
}

/** The stored list with `token` in the place of the one it holds under that id. */
export function replaceToken(stored: unknown, token: Token): unknown[] {
  let placed = false;
  return changeTokens(stored, (held) => {
    if (placed || held.id !== token.id) return held;
    placed = true;
    return token;
  });
}

/** The stored list without the tokens `gone` names. */
export function withoutTokens(stored: unknown, gone: ReadonlySet<string>): unknown[] {
  return readJsonArray(stored).filter((entry) => !isToken(entry) || !gone.has(entry.id));
}

/**
 * A JSON array column whose elements have no declared shape — map annotations,
 * for instance. Elements come back as `unknown`, so a reader has to check what
 * it found. Anything that is not an array becomes `[]`, `null` included, which
 * is what a column holds before it is first written. The stored array itself
 * is returned, not a copy.
 */
export function readJsonArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/**
 * A JSON object column as an indexable record, or null.
 *
 * For blobs with no declared shape — a character sheet, a saved session state,
 * a token's metadata. Values come back as `unknown`, so a reader has to check
 * what it found; that is the difference from the `as any` this replaces, which
 * let any property be read off any of them.
 */
export function readJsonObject(value: JsonColumn): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
