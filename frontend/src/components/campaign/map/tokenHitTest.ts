// ============================================
// Token hit testing and square occupancy.
// Pure: no React, no canvas, no component closures. Decides which token a
// click acts on, and which tokens stand in the way of a move.
// ============================================

import type { Position, Token } from '@/types';
import { TokenLayer } from '@/types';
import type { CharacterHpInfo } from '@/utils/characterHp';
import { isOnTurned, type Turn } from '@/utils/tokenRotation';
import { footprintsOverlap, isHex, mapCells, onItsHexes, takesFractions, tokenFogCell, type CellsOfMap } from './coords';
import { turnOffItsBox, type PlacedToken, type TokenImages } from './tokenPicture';

/**
 * Whether a position falls inside a token's footprint: a whole square on a
 * map of squares, and the point itself on any other, as `positionAt`
 * (coords.ts) gives them.
 */
export function tokenCoversCell(token: Pick<Token, 'position' | 'size'>, gridX: number, gridY: number): boolean {
  return (
    gridX >= token.position.x &&
    gridX < token.position.x + token.size.width &&
    gridY >= token.position.y &&
    gridY < token.position.y + token.size.height
  );
}

/**
 * The hit points a token actually shows.
 *
 * A token bound to a character follows that character's sheet; the `hp` stored
 * on the token is a copy taken when it was placed and goes stale the moment the
 * sheet is edited. Unbound tokens — creature-library NPCs, objects — carry
 * their own and have no sheet to follow.
 */
export function effectiveTokenHp(
  token: Token,
  characterHpCache: Record<string, CharacterHpInfo>
): CharacterHpInfo | null {
  if (token.characterId) return characterHpCache[token.characterId] ?? token.hp ?? null;
  return token.hp ?? null;
}

/**
 * Whether a token is down — at zero hit points.
 *
 * A token tracking no hit points at all is never down. Most scenery and objects
 * have none, and counting those as bodies would let anyone stand on a closed
 * door.
 */
export function isTokenDowned(
  token: Token,
  characterHpCache: Record<string, CharacterHpInfo>
): boolean {
  const hp = effectiveTokenHp(token, characterHpCache);
  return hp !== null && hp.current <= 0;
}

/**
 * What a viewer is allowed to see of the map.
 *
 * `revealedCells` is null until fog data arrives, which means "show everything"
 * — the same convention the fog layer uses.
 */
export interface TokenVisibility {
  isGM: boolean;
  revealedCells: Set<number> | null;
  /** Players always see their own tokens; you know where you are. */
  isOwnToken: (token: Token) => boolean;
  /** GM-only view preference: spirit-layer tokens hidden from the canvas. */
  gmShowSpiritTokens: boolean;
  mapWidth: number;
  mapHeight: number;
}

/**
 * Whether this viewer can see a token at all.
 *
 * Written out here because the draw loop and the hover panel both need it and
 * used to disagree. Drawing skipped fogged tokens; hit testing did not, so the
 * lower-left panel happily named a creature standing in unrevealed dark that
 * the player could not see and had been given no other hint about. The
 * server leaves a token under fog out by the same square (centreCell), on a
 * lit map as well, so for a player this is the second layer.
 *
 * Deliberately excludes the dragged-token skip: that is a drawing concern (it
 * is drawn as a ghost instead), and a dragged token must stay hit-testable.
 */
export function isTokenVisibleTo(token: Token, view: TokenVisibility): boolean {
  // The server filters these out for players already; this is the safeguard.
  if (!token.visible && !view.isGM) return false;

  if (view.isGM) {
    if (!view.gmShowSpiritTokens && token.layer === TokenLayer.SPIRIT) return false;
    return true;
  }

  if (view.revealedCells && !view.isOwnToken(token)) {
    const cell = tokenFogCell({ cols: view.mapWidth, rows: view.mapHeight }, token.position, token.size);
    if (cell === null || !view.revealedCells.has(cell)) return false;
  }

  return true;
}

/**
 * The hit points a viewer is allowed to see on a token.
 *
 * A player token follows its character sheet, which every campaign member may
 * already read. An NPC's own hit points are the GM's to reveal, so they show
 * only when the GM has turned the bar on — or to the GM themselves.
 */
export function visibleTokenHp(
  token: Token,
  characterHpCache: Record<string, CharacterHpInfo>,
  isGM: boolean
): CharacterHpInfo | null {
  // The sheet, when it is loaded. A character's hit points are readable by
  // every campaign member already, so this needs no gate.
  const fromSheet = token.characterId ? characterHpCache[token.characterId] : undefined;
  if (fromSheet) return fromSheet;

  // Falling back to the token's own copy does NOT skip the gate. It briefly
  // did: a bound token whose character was not in the cache — the window before
  // the roster fetch returns, or a character no member holds — returned
  // `token.hp` outright, showing hit points a GM had chosen to keep hidden.
  if (!token.hp || token.hp.max <= 0) return null;
  return isGM || token.showHpBar ? token.hp : null;
}

/** Where a pointer is, for the tokens under it, and the pictures they are drawn with. */
export interface TokenPointer {
  /** Its position, as `positionAt` (coords.ts) gives it: a whole square on a map of squares. */
  position: Position;
  /** The very point it is at (exactPositionAt), on every kind of map. */
  point: Position;
  images: TokenImages;
}

/** Whether a point is on a token's picture, turned as it is drawn. */
const isOnPicture = ({ position, size }: PlacedToken, turn: Turn, at: Position): boolean =>
  isOnTurned(size, turn, at.x - position.x - size.width / 2, position.y + size.height / 2 - at.y);

/**
 * How a token is judged to be under a pointer. Each way is asked of every
 * token before the next is tried, so the first that finds one decides.
 *
 * A token is its box, or the turned picture it is drawn as (turnOffItsBox).
 *
 * The boxes of two tokens on neighbouring hexes overlap, so on a map of hexes
 * one that stands on a hex is first judged by the hexes it covers, as the
 * corner of the map names the hex under the pointer, and only then by what is
 * drawn at the point. On a map of squares it is what is drawn there first: a
 * turned picture is over parts of squares. Where nothing is, a square whose
 * middle a picture is over is its own to the corners, as every token's is.
 */
function waysUnder(map: CellsOfMap, { position, point, images }: TokenPointer): Array<(token: PlacedToken) => boolean> {
  const cells = mapCells(map);
  const drawnHere = (token: PlacedToken): boolean => {
    const turn = turnOffItsBox(token, images);
    return turn ? isOnPicture(token, turn, point) : tokenCoversCell(token, position.x, position.y);
  };
  if (isHex(cells.type)) return [(token) => onItsHexes(cells, token, position, turnOffItsBox(token, images)) ?? drawnHere(token), drawnHere];
  if (takesFractions(cells.type)) return [drawnHere];
  const middle = { x: position.x + 0.5, y: position.y + 0.5 };
  return [drawnHere, (token) => {
    const turn = turnOffItsBox(token, images);
    return turn !== null && isOnPicture(token, turn, middle);
  }];
}

/**
 * The topmost of the tokens `takes` accepts that a pointer is on (waysUnder).
 * Array order is z-order, so this walks backwards.
 */
function topmostAt(tokens: readonly Token[], pointer: TokenPointer, map: CellsOfMap, takes: (token: Token) => boolean): Token | null {
  for (const isUnder of waysUnder(map, pointer)) {
    for (let i = tokens.length - 1; i >= 0; i--) if (isUnder(tokens[i]) && takes(tokens[i])) return tokens[i];
  }
  return null;
}

/**
 * The token a click here should act on: the topmost drawn under the pointer.
 *
 * `view` filters to what the caller can actually see; omit it only where
 * visibility has already been decided.
 */
export function pickTokenAt(
  tokens: readonly Token[],
  pointer: TokenPointer,
  map: CellsOfMap,
  view?: TokenVisibility
): Token | null {
  return topmostAt(tokens, pointer, map, (token) => (view ? isTokenVisibleTo(token, view) : token.visible));
}

/**
 * The topmost token under the pointer that `canMove` accepts.
 *
 * Taking the topmost token outright is what lost players their tokens: an NPC
 * standing on the same square is drawn later, so the hit test returned the NPC,
 * the caller's permission check rejected it, and the click did nothing — while
 * the player's own token sat underneath, unreachable and hidden. Looking past
 * what the caller cannot move means your own token is always still yours to
 * pick up, whatever is standing on it.
 */
export function pickMovableTokenAt(
  tokens: readonly Token[],
  pointer: TokenPointer,
  map: CellsOfMap,
  canMove: (token: Token) => boolean,
  view?: TokenVisibility
): Token | null {
  return topmostAt(tokens, pointer, map, (token) => (view ? isTokenVisibleTo(token, view) : token.visible) && canMove(token));
}

/** Whether the pointer is on this token, as a click that picks it up finds it. */
export function isPointerOn(token: PlacedToken, pointer: TokenPointer, map: CellsOfMap): boolean {
  return waysUnder(map, pointer).some((isUnder) => isUnder(token));
}

/**
 * Tokens standing where `moving` is trying to end up.
 *
 * The rules are blunt about this (SRD 5.1, "Moving Around Other
 * Creatures"): "Whether a creature is a friend or an enemy, you can't willingly
 * end your move in its space." A token at zero hit points is treated as no
 * longer holding its space, so a body can be stood on — that part is a house
 * choice rather than something the rules spell out.
 *
 * The GM is exempt. Stacking tokens on purpose (a rider on a mount, a swarm,
 * scenery being arranged) is ordinary GM work, so nothing blocks them.
 *
 * What counts as in its space is the map's to say (`footprintsOverlap` in
 * coords.ts): sharing a square on a map of squares or a hex on one of hexes,
 * and overlapping by more than a little on one with no grid.
 *
 * Only the same layer counts: a spirit-realm token does not block a token on
 * the material one. Hidden tokens are skipped as well, and deliberately so —
 * this runs on the client, where a player has never been sent them. Enforcing
 * the same rule on the server would turn a refused move into a way to probe for
 * invisible creatures, which is exactly the kind of leak the server-side token
 * filter exists to prevent.
 */
export function blockingTokensAt(
  tokens: readonly Token[],
  moving: Token,
  target: { x: number; y: number },
  characterHpCache: Record<string, CharacterHpInfo>,
  { isGM, map }: { isGM: boolean; map: CellsOfMap }
): Token[] {
  if (isGM) return [];
  const footprint = { position: target, size: moving.size };
  const cells = mapCells(map);

  return tokens.filter((token) => {
    if (token.id === moving.id) return false;
    if (!token.visible) return false;
    if (token.layer !== moving.layer) return false;
    if (isTokenDowned(token, characterHpCache)) return false;
    return footprintsOverlap(cells, footprint, token);
  });
}
