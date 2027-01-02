/**
 * Asset URL Utilities
 * Ensures all asset URLs use the full path format: /api/assets/{type}/{uuid}
 */

import { PICTURE_VERSION_QUERY } from '../validators/assetLimits';

/**
 * Check if a string is a valid UUID
 */
function isUUID(str: string): boolean {
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  return uuidRegex.test(str);
}

/**
 * Normalize an asset URL to the full path format
 * If the input is already a full path, return it as-is
 * If the input is just a UUID, prepend the appropriate path
 *
 * @param url - The asset URL (either UUID or full path)
 * @param assetType - The type of asset ('maps', 'tokens', 'avatars', 'audio')
 * @returns The normalized full path URL
 *
 * @example
 * normalizeAssetUrl('bc5f19c0-158b-4330-a5cc-6133666a4fec', 'maps')
 * // => '/api/assets/maps/bc5f19c0-158b-4330-a5cc-6133666a4fec'
 *
 * normalizeAssetUrl('/api/assets/maps/bc5f19c0-158b-4330-a5cc-6133666a4fec', 'maps')
 * // => '/api/assets/maps/bc5f19c0-158b-4330-a5cc-6133666a4fec'
 */
export function normalizeAssetUrl(url: string | null | undefined, assetType: 'maps' | 'tokens' | 'avatars' | 'audio'): string | null {
  // Handle null/undefined
  if (url === null || url === undefined) {
    return null;
  }

  // If already a full path, return as-is
  if (url.startsWith('/api/assets/')) {
    return url;
  }

  // If it's a UUID, prepend the path
  if (isUUID(url)) {
    return `/api/assets/${assetType}/${url}`;
  }

  // If it's neither, assume it's a UUID and prepend anyway
  // (this handles cases where the UUID check might fail but it's still valid)
  return `/api/assets/${assetType}/${url}`;
}

/** What an asset's address holds: its folder, and the id after it. The database reads one by this too (services/assetUsage.ts). */
export const ASSET_ADDRESS = '/api/assets/(?:maps|tokens|avatars|audio|documents)/([^/?#]+)';
const ADDRESS_OF_ASSET = new RegExp(ASSET_ADDRESS);

/**
 * Pull the asset id out of a stored URL.
 *
 * Accepts either form the app stores — a bare UUID or a full
 * `/api/assets/{type}/{uuid}` path — and returns null when the string is
 * neither. Needed wherever the server has to look the asset row up rather than
 * just serve the URL back, e.g. to check its scope. A token's picture is read
 * from its map's JSON, which nothing checks as it is read, so anything but
 * text names no asset either.
 *
 * @example
 * extractAssetId('/api/assets/tokens/bc5f19c0-158b-4330-a5cc-6133666a4fec')
 * // => 'bc5f19c0-158b-4330-a5cc-6133666a4fec'
 */
export function extractAssetId(url: unknown): string | null {
  if (typeof url !== 'string') return null;

  if (isUUID(url)) return url;

  const match = url.match(ADDRESS_OF_ASSET);
  if (match && isUUID(match[1])) return match[1];

  return null;
}

/**
 * An address that points at this server: a path, relative or not. Stored as
 * a picture, it is requested by every viewer's browser with their session,
 * so the only such addresses a record may hold are an asset's own.
 */
export function isSameOriginPath(url: string): boolean {
  return !/^[a-z][a-z0-9+.-]*:/i.test(url) && (url.startsWith('/') || url.includes('..') || url.includes('\\'));
}

/**
 * A map picture's address with its version: a drawn map's picture is
 * written over in place (PUT /api/assets/:id/picture), and the map is given
 * the address with a new version each time, so every viewer's browser asks
 * for the new picture.
 */
export function mapPictureAddress(assetId: string, version: number): string {
  return `/api/assets/maps/${assetId}?v=${version}`;
}

/** What follows the `?` of an address, or null for one with none: a map picture's version. */
const queryOf = (url: string): string | null => (url.includes('?') ? url.slice(url.indexOf('?') + 1) : null);

/**
 * Whether an address sent for a map's picture names the picture the map has:
 * the same asset at the same version, in whichever form each address is. An
 * older map holds the asset's id alone. One sent with no version is that
 * asset's picture as it is; one sent with a version the map does not hold is
 * a picture saved over the one before (mapPictureAddress).
 */
export function isSamePicture(sent: string, held: string): boolean {
  if (sent === held) return true;
  const id = extractAssetId(sent);
  if (id === null || id !== extractAssetId(held)) return false;
  return queryOf(sent) === null || queryOf(sent) === queryOf(held);
}

/** Exactly `/api/assets/{dir}/{uuid}` for one of the asset directories. */
const EXACT_ASSET_ADDRESS = /^\/api\/assets\/(?:maps|tokens|avatars|audio|documents)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Exactly `/api/assets/{dir}/{uuid}` for one of the asset directories, and
 * nothing more, but for a map picture's version (PICTURE_VERSION_QUERY, as
 * mapPictureAddress writes it), which names the same asset.
 */
export function isExactAssetAddress(url: string): boolean {
  const query = url.indexOf('?');
  if (query === -1) return EXACT_ASSET_ADDRESS.test(url);
  const address = url.slice(0, query);
  return PICTURE_VERSION_QUERY.test(url.slice(query)) && /^\/api\/assets\/maps\//i.test(address) && EXACT_ASSET_ADDRESS.test(address);
}
