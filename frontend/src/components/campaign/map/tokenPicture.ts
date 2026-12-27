// ============================================
// The picture a token is drawn with, and the shape it is drawn as: what the
// token layers draw, and what a pointer is judged to be on.
// Pure: no React, no canvas.
// ============================================

import type { Position, Size, Token } from '@/types';
import { facing, turnedBox, turnOf, type Turn } from '@/utils/tokenRotation';

/** The token pictures this page has loaded, by token id (useTokenImages). */
export type TokenImages = ReadonlyMap<string, HTMLImageElement>;

/**
 * The cached art for a token, if the token has an address for it.
 *
 * The cache is keyed by token id, and the GM's holds the real art of every
 * token. A masked token arrives with no address under the same id, so the
 * address decides, not the cache; otherwise the GM's preview, the hover card
 * and the drag ghost would show the table a picture the player is not sent.
 */
export function cachedTokenImage(token: Pick<Token, 'id' | 'imageUrl'>, images: TokenImages): HTMLImageElement | undefined {
  return token.imageUrl ? images.get(token.id) : undefined;
}

/** Whether a token is drawn as its whole picture, a rectangle that turns with it. Any other is a circle, a letter in one where it has no picture. */
export const isWholePicture = (token: Pick<Token, 'id' | 'imageUrl' | 'displayMode'>, images: TokenImages): boolean =>
  token.displayMode === 'full-art' && cachedTokenImage(token, images) !== undefined;

/** What of a token says where on the map it is drawn, and as what. */
export type PlacedToken = Pick<Token, 'id' | 'imageUrl' | 'displayMode' | 'rotation' | 'position' | 'size'>;

/**
 * The turn of a token whose picture, as it is drawn, covers other ground than
 * its box does. Null for every other: a circle, and a picture that is upright
 * or, as wide as it is high, lies on its own box again.
 */
export function turnOffItsBox(token: PlacedToken, images: TokenImages): Turn | null {
  const degrees = facing(token.rotation);
  const onItsBox = degrees % (token.size.width === token.size.height ? 90 : 180) === 0;
  return onItsBox || !isWholePicture(token, images) ? null : turnOf(degrees);
}

/** The upright box a token put at a position is drawn in: its own, or the one its turned picture reaches to. */
export function drawnBox(token: Token, at: Position, images: TokenImages): { position: Position; size: Size } {
  if (!isWholePicture(token, images)) return { position: at, size: token.size };
  const size = turnedBox(token.size, token.rotation);
  return { position: { x: at.x + (token.size.width - size.width) / 2, y: at.y + (token.size.height - size.height) / 2 }, size };
}
