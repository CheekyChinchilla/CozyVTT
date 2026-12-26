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
 * maps must keep loading them. A map's tokens, walls and lights are the
 * exception, and only so far as every reader needs: an entry that is none at
 * all is passed over (isToken, isWall, isLight), and where a wall or a light
 * is, and how far it lights, is read as the numbers it gives (wallAsRead,
 * lightAsRead).
 *
 * What they buy is a single named place per shape. When a blob's structure is
 * eventually worth validating, there is one function to add it to rather than
 * sixty scattered assertions.
 */

import { Prisma } from '@prisma/client';
import type { FogState, LightSource, WallSegment } from '../types/walls';
import { MAX_FOG_CELLS } from '../validators/mapLimits';
import { lightAsRead, storedNumber, wallAsRead } from './storedGeometry';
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
 * Whether an entry of a map's stored wall or light list is one: any object.
 * No more is asked, an id included: an older map's wall blocks sight without
 * one, and a wall passed over would show a player what stands behind it.
 */
export const isWall = (entry: unknown): entry is WallSegment => typeof entry === 'object' && entry !== null && !Array.isArray(entry);
export const isLight = (entry: unknown): entry is LightSource => typeof entry === 'object' && entry !== null && !Array.isArray(entry);

/**
 * The walls or the lights on a map, in the order stored. Every reader of
 * either list goes through these, as through `readTokens` for the tokens, and
 * is given where each one is as the numbers it is read as (wallAsRead,
 * lightAsRead).
 */
export function readWalls(stored: unknown): WallSegment[] {
  return readJsonArray(stored).filter(isWall).map(wallAsRead);
}
export function readLights(stored: unknown): LightSource[] {
  return readJsonArray(stored).filter(isLight).map(lightAsRead);
}

/**
 * Whether a square of a stored fog or explored grid is open: stored as true,
 * or as the 1 or "true" a program may have written for it. Nothing else shows
 * a player what is under it. Every write stores true or false.
 */
const isOpenSquare = (square: unknown): boolean => square === true || square === 1 || square === 'true';

/** A stored grid as it is held, its squares unread, or null where it is no grid. */
function storedGrid(stored: unknown): { fogCols: number; fogRows: number; cellPx: number; squares: unknown[] } | null {
  if (typeof stored !== 'object' || stored === null) return null;
  const { fogCols, fogRows, cellPx, revealed }: { [K in keyof FogState]?: unknown } = stored;
  if (!Array.isArray(revealed)) return null;
  return { fogCols: storedNumber(fogCols), fogRows: storedNumber(fogRows), cellPx: storedNumber(cellPx), squares: revealed };
}

/**
 * A map's fog, or a player's explored areas, as every reader has it, or null
 * where what is stored is no grid. Its columns, rows and cell size are read
 * as a wall's ends are (storedNumber), and its squares by isOpenSquare.
 */
export function readFog(stored: unknown): FogState | null {
  const grid = storedGrid(stored);
  if (!grid) return null;
  const { squares, ...size } = grid;
  return { ...size, revealed: squares.map(isOpenSquare) };
}

/** Whether a grid is a map's: one square for each of its cells. Any other is read as fully hidden. */
export function isGridOf(grid: { fogCols: number; fogRows: number }, squares: number, map: { width: number; height: number }): boolean {
  return grid.fogCols === map.width && grid.fogRows === map.height && squares === map.width * map.height;
}

/**
 * Whether a square of a map's stored fog is revealed, asked one square at a
 * time: what readFog and loadFogState answer of it, without reading the rest
 * of the grid, which on the largest map is a quarter of a million squares.
 * A map too large for fog (MAX_FOG_CELLS) has none revealed: its page is sent
 * no fog, and hides every square.
 */
export function revealedSquares(stored: unknown, map: { width: number; height: number }): (square: number) => boolean {
  const grid = storedGrid(stored);
  if (!grid || grid.squares.length > MAX_FOG_CELLS || !isGridOf(grid, grid.squares.length, map)) return () => false;
  return (square) => isOpenSquare(grid.squares[square]);
}

/**
 * A stored wall or light list for an archive: every entry in its place, each
 * wall or light as it is read, and one that is neither as it is, so an import
 * can count what it leaves out.
 */
export function wallEntriesAsRead(stored: unknown): unknown[] {
  return readJsonArray(stored).map((entry) => (isWall(entry) ? wallAsRead(entry) : entry));
}
export function lightEntriesAsRead(stored: unknown): unknown[] {
  return readJsonArray(stored).map((entry) => (isLight(entry) ? lightAsRead(entry) : entry));
}

/** Whether a stored wall or light list's entry is the one with this id. */
const hasId = (entry: unknown, id: string): boolean => (isWall(entry) || isLight(entry)) && entry.id === id;

/**
 * A map's stored wall or light list, to be written back, with `item` in the
 * place of the first it holds under that id. An entry that is neither stays
 * as it is stored and in its place, as in a write of the tokens.
 */
export function replaceStored(stored: unknown, item: WallSegment | LightSource): unknown[] {
  const list = [...readJsonArray(stored)];
  const at = list.findIndex((entry) => hasId(entry, item.id));
  if (at !== -1) list[at] = item;
  return list;
}

/** The stored wall or light list without those under `id`. */
export function withoutStored(stored: unknown, id: string): unknown[] {
  return readJsonArray(stored).filter((entry) => !hasId(entry, id));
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
