// ============================================
// Token layer — token images/placeholders, spirit + disposition rings,
// turn highlight, the selection ring, HP bars, hidden-token dots, hover
// outline, condition badges, and the drag ghost.
// Pure: no React, no component closures. Ownership checks arrive as a
// predicate; animation progress uses the caller-provided `now`.
// ============================================

import { TOKEN_HUES, HP_HUES, TEMP_HP_FILL, hpTier, hueColour, tokenKind } from '@/utils/tokenColours';
import type { Token } from '@/types';
import { TokenLayer, TokenType, TokenDisposition } from '@/types';
import type { CharacterHpInfo } from '@/utils/characterHp';
import { viewportGrid, type TokenAnimation, type Viewport } from './types';
import { isHex, tokenRectPx } from '../coords';
import { conditionAbbreviation, MAX_CONDITION_BADGES } from '@/utils/conditions';
import type { SystemEntry } from '@/game-systems/registry';
import { coveredTokens, isMiddleUnder, isTokenDowned, isTokenVisibleTo, visibleTokenHp, type StandingToken } from '../tokenHitTest';
import { cachedTokenImage, isWholePicture, type TokenImages } from '../tokenPicture';
import { facing, turnOf } from '@/utils/tokenRotation';

/** A badge code of one or two plain letters, digits or signs, drawn in the fixed width. */
const PLAIN_CODE = /^[\x21-\x7e]{1,2}$/;

/** How much of its opacity a token at zero hit points keeps. */
export const DOWNED_TOKEN_ALPHA = 0.45;

/** The held token's picture is drawn this faded, on its square or carried. */
const HELD_TOKEN_ALPHA = 0.6;

/** Whether the held token is drawn on the square it stands on. */
function heldOnOwnSquare(token: Token, drawnAt: { x: number; y: number } | null): boolean {
  return drawnAt !== null && drawnAt.x === token.position.x && drawnAt.y === token.position.y;
}

export interface TokenDrawState {
  tokens: readonly Token[];
  tokenImages: TokenImages;
  animatingTokens: ReadonlyMap<string, TokenAnimation>;
  /**
   * Where a token someone else is carrying is drawn (the store's `heldAt`).
   * Only its picture moves; everything else reads `token.position`.
   */
  heldAt: Readonly<Record<string, { x: number; y: number }>>;
  /** Timestamp for tween progress (Date.now() at frame time). */
  now: number;
  /** The token this page holds, drawn faded at `heldDrawnAt` and nowhere else. */
  draggedToken: Token | null;
  /**
   * The square the held token is drawn on (map/tokenHold.ts): under the
   * pointer carrying it, or its own square while none does.
   */
  heldDrawnAt: { x: number; y: number } | null;
  hoverTokenId: string | null;
  /** Player fog cells — tokens centered in unrevealed cells are hidden. */
  revealedCells: Set<number> | null;
  isGM: boolean;
  gmShowSpiritTokens: boolean;
  gmViewBothPlanes: boolean;
  spiritAccentColor: string;
  characterHpCache: Record<string, CharacterHpInfo>;
  /** True when the viewing user owns/controls this token (fog exemption). */
  isOwnToken: (token: Token) => boolean;
  /**
   * Token whose turn it is, from `initiative.state`. Null when combat is
   * inactive. An id matching no drawn token (map switched, token deleted,
   * token hidden from this viewer) simply draws nothing.
   */
  currentTurnTokenId: string | null;
  /** Turn-ring breath, 0 (tightest) to 1 (widest). Pass 0.5 for a static ring. */
  pulsePhase: number;
  /**
   * Token the user is pointing at from the initiative tracker. Gets a lighter,
   * static treatment than the turn ring, and can apply at the same time.
   */
  peekTokenId: string | null;
  /**
   * The token this page has selected (the store's `selectedTokenId`), which
   * the keyboard acts on. Ringed only where the token is drawn, so a token
   * this viewer cannot see shows nothing.
   */
  selectedTokenId: string | null;
  /**
   * The registry's entry for the campaign's game system, which a condition's
   * badge is drawn by (conditionAbbreviation): an installed package's code
   * once the page holds its definition. Left out, the built-in systems' codes.
   */
  conditionSystem?: SystemEntry;
  /**
   * The tokens a picture hides from this viewer (coveredTokens), where only
   * some of the map's are given and the picture may not be among them. Left
   * out, worked out from `tokens`.
   */
  covered?: ReadonlySet<string>;
}

// ── Turn highlight ──────────────────────────────────────────────────────────
// Fixed colors, deliberately not themed. The ring's whole job is to stay
// legible over an arbitrary user-uploaded map image, and a theme with a dark
// accent would put a dark core inside a dark casing and vanish on a dark map.
// Every other draw layer hardcodes for the same reason (disposition rings, HP
// bars, grid, walls, ruler).
//
// The casing is stroked first and wider, the core second and narrower on the
// same radius, giving a dark│gold│dark band — so one half always has an edge
// against whatever is underneath. Same trick as the wall endpoint nodes in
// drawWalls.ts.
const TURN_RING_CASING = 'rgba(0, 0, 0, 0.9)';
const TURN_RING_CORE = '#ffd166';
/** Screen-px from the token edge to the ring, at the two ends of the breath. */
const TURN_RING_GAP_MIN = 8;
const TURN_RING_GAP_RANGE = 3;
const TURN_RING_CASING_WIDTH = 6;
const TURN_RING_CORE_WIDTH = 3;

// ── Tracker-hover highlight ─────────────────────────────────────────────────
// Same dark-casing trick so it survives any map, but deliberately quieter than
// the turn ring: white instead of gold, thinner, and never animated. It sits
// outside the turn ring's widest breath (which reaches +14) so a token that is
// both acting and hovered shows two distinct, non-overlapping rings.
//
// Paired with a slight wash over the token art itself: the ring says "over
// here", the brighten confirms *which* token when several are shoulder to
// shoulder and the rings start to crowd each other.
const PEEK_RING_CASING = 'rgba(0, 0, 0, 0.75)';
const PEEK_RING_CORE = 'rgba(255, 255, 255, 0.95)';
const PEEK_RING_GAP = 17;
const PEEK_RING_CASING_WIDTH = 4;
const PEEK_RING_CORE_WIDTH = 2;
const PEEK_WASH = 'rgba(255, 255, 255, 0.18)';

// ── Selection ring ──────────────────────────────────────────────────────────
// The token the keyboard acts on. The same dark casing, a cyan core and a
// dash, so it reads apart from the solid gold turn ring and the solid white
// tracker ring, and outside both of them, so a token that is acting, pointed
// at and selected shows three distinct rings. Static: it marks a choice, not
// something happening.
const SELECT_RING_CASING = 'rgba(0, 0, 0, 0.85)';
const SELECT_RING_CORE = '#4dd8ff';
const SELECT_RING_GAP = 23;
const SELECT_RING_CASING_WIDTH = 4;
const SELECT_RING_CORE_WIDTH = 2;
const SELECT_RING_DASH = [7, 4];

/**
 * Trace a token's outline, optionally inflated by `gap`: a circle for
 * pog/top-down, a rounded rect for full-art. `gap: 0` gives the token's own
 * shape, for clipping. Mirrors the hover-border branch below.
 */
function traceTokenOutline(
  ctx: CanvasRenderingContext2D,
  displayMode: string,
  gap: number,
  zoom: number,
  geom: TokenGeometry
): void {
  ctx.beginPath();
  if (displayMode === 'full-art') {
    const cornerRadius = Math.max(3, 3 / zoom) + gap;
    const x = geom.tokenX - gap;
    const y = geom.tokenY - gap;
    const w = geom.tokenWidth + gap * 2;
    const h = geom.tokenHeight + gap * 2;
    if (ctx.roundRect) {
      ctx.roundRect(x, y, w, h, cornerRadius);
    } else {
      ctx.rect(x, y, w, h);
    }
  } else {
    ctx.arc(geom.centerX, geom.centerY, geom.radius + gap, 0, Math.PI * 2);
  }
}

type TokenGeometry = { tokenX: number; tokenY: number; tokenWidth: number; tokenHeight: number; centerX: number; centerY: number; radius: number };

/** The selection ring around a token's outline, dashed, in screen pixels at any zoom. */
function drawSelectionRing(ctx: CanvasRenderingContext2D, displayMode: string, zoom: number, geom: TokenGeometry): void {
  const gap = SELECT_RING_GAP / zoom;
  ctx.save();
  ctx.setLineDash(SELECT_RING_DASH.map((d) => d / zoom));
  ctx.strokeStyle = SELECT_RING_CASING;
  ctx.lineWidth = SELECT_RING_CASING_WIDTH / zoom;
  traceTokenOutline(ctx, displayMode, gap, zoom, geom);
  ctx.stroke();
  ctx.strokeStyle = SELECT_RING_CORE;
  ctx.lineWidth = SELECT_RING_CORE_WIDTH / zoom;
  traceTokenOutline(ctx, displayMode, gap, zoom, geom);
  ctx.stroke();
  ctx.restore();
}

/** Turn what is drawn next to face `rotation` degrees, about a centre point. */
function turnAboutCentre(ctx: CanvasRenderingContext2D, rotation: number | undefined, centerX: number, centerY: number): void {
  const degrees = facing(rotation);
  if (degrees === 0) return;
  ctx.translate(centerX, centerY);
  ctx.rotate((degrees * Math.PI) / 180);
  ctx.translate(-centerX, -centerY);
}

/**
 * Colour of the lettered circle drawn for a token with no art.
 *
 * Exported because the hover panel shows the same placeholder, and a second
 * copy of this would drift into showing a different colour for the same token.
 */
export function placeholderColor(token: Token): string {
  // An obscured token reaches a player with no kind and no disposition, so it
  // lands on the neutral stone below by itself; the GM, who holds the real
  // fields, keeps seeing its own colour.
  const effectiveTypeForColor = token.type ?? (token.characterId ? TokenType.PLAYER : TokenType.NPC);
  return hueColour(TOKEN_HUES[tokenKind(effectiveTypeForColor, token.disposition)]);
}

/** Where a token the page does not hold is drawn this frame: carried by someone else, on its way, or where it stands. */
function drawnPlace(token: Token, state: Pick<TokenDrawState, 'heldAt' | 'animatingTokens' | 'now'>): { x: number; y: number } {
  const animation = state.animatingTokens.get(token.id);
  if (!animation) return state.heldAt[token.id] ?? token.position;
  const progress = Math.min((state.now - animation.startTime) / animation.duration, 1);
  const eased = 1 - Math.pow(1 - progress, 3);
  return {
    x: animation.fromX + (animation.toX - animation.fromX) * eased,
    y: animation.fromY + (animation.toY - animation.fromY) * eased,
  };
}

/** Where `drawTokens` draws a token this frame, the held one included; null when it draws it nowhere. */
export function tokenDrawnAt(token: Token, state: TokenDrawState): { x: number; y: number } | null {
  if (state.draggedToken?.id === token.id && !heldOnOwnSquare(token, state.heldDrawnAt)) return state.heldDrawnAt;
  return drawnPlace(token, state);
}

/** A token drawn this frame, and where. */
interface DrawnToken extends StandingToken {
  displayMode: string;
  geom: TokenGeometry;
  /** Half the width of its hit point bar and of the room for its badges, either side of its middle (footOf, asideOnHexes). */
  foot: number;
  /** Whether it is the held token, on its own square. */
  heldHere: boolean;
}

/** Whether a long picture is turned off the box it stands in, and its box lies beside it. */
const isTurnedAway = (turn: DrawnToken['turn']): boolean => turn !== null && Math.abs(turn.sin) > 1e-6;

/** Half the width of a token at its foot: its box's, or its circle's, which a picture turned off its box covers whichever way it faces. */
const footOf = (displayMode: string, turn: DrawnToken['turn'], { tokenWidth, radius }: TokenGeometry): number =>
  (displayMode === 'full-art' && !isTurnedAway(turn) ? tokenWidth / 2 : radius);

/** Every token this viewer can see, where it is drawn; the held one only while it is on its own square. */
function placedTokens(state: TokenDrawState, viewport: Viewport): DrawnToken[] {
  const grid = viewportGrid(viewport);
  // Who can see what — shared with hit testing, so the lower-left panel can no
  // longer name a token this viewer cannot see.
  const view = {
    isGM: state.isGM,
    revealedCells: state.revealedCells,
    isOwnToken: state.isOwnToken,
    gmShowSpiritTokens: state.gmShowSpiritTokens,
    mapWidth: viewport.mapWidth,
    mapHeight: viewport.mapHeight,
  };
  const placed: DrawnToken[] = [];
  for (const token of state.tokens) {
    if (!isTokenVisibleTo(token, view)) continue;

    // The held token is drawn here while it sits on its own square, faded,
    // with its rings, bar and badges; carried elsewhere it is the ghost.
    const heldHere = state.draggedToken?.id === token.id && heldOnOwnSquare(token, state.heldDrawnAt);
    if (state.draggedToken?.id === token.id && !heldHere) continue;

    // Grid coordinates → world coordinates. position is the bottom-left grid
    // cell; the token extends upward in grid-Y. See map/coords.ts.
    const { x: tokenX, y: tokenY, w: tokenWidth, h: tokenHeight } = tokenRectPx(grid, drawnPlace(token, state), token.size);
    const centerX = tokenX + tokenWidth / 2;
    const centerY = tokenY + tokenHeight / 2;
    const radius = Math.min(tokenWidth, tokenHeight) / 2;
    // Worked out here once: it is asked for every token drawn before this one.
    const turn = isWholePicture(token, state.tokenImages) ? turnOf(token.rotation) : null;
    const displayMode = token.displayMode || 'pog';
    const geom = { tokenX, tokenY, tokenWidth, tokenHeight, centerX, centerY, radius };
    placed.push({ token, displayMode, turn, geom, foot: footOf(displayMode, turn, geom), heldHere });
  }
  return placed;
}

/** The tokens a picture hides from this viewer, as they are drawn this frame. */
export const tokensCoveredNow = (state: TokenDrawState, viewport: Viewport): ReadonlySet<string> => coveredTokens(placedTokens(state, viewport), state);

/**
 * Whether the middle of a token is under one drawn after it, as that one is
 * drawn: a circle, or its whole picture turned to face its way. So a rider
 * covers a mount, and a creature the body it stands on. A token beside it
 * covers no more than its rim. The edge of a picture counts as under it: two
 * edge to edge hide what is under both.
 */
function isStoodOn(drawn: readonly DrawnToken[], index: number): boolean {
  const { centerX, centerY } = drawn[index].geom;
  for (let i = index + 1; i < drawn.length; i += 1) {
    const { turn, geom } = drawn[i];
    const across = centerX - geom.centerX;
    const down = centerY - geom.centerY;
    if (turn ? isMiddleUnder(drawn[index], drawn[i]) : across * across + down * down < geom.radius * geom.radius) return true;
  }
  return false;
}

/** What a position's rounding, to a thousandth of a cell, may put two tokens nearer or farther, with room to spare. */
const ROUNDED = 0.01;

/**
 * The tokens of a map of hexes, each with its foot drawn in where the foot of
 * one beside it would cross it. The hexes of two large tokens fit into each
 * other, so their boxes overlap though they share no hex: two of 2 by 2 cells
 * stand 1.5 cells apart on rows. The wider of two feet gives way, down to the
 * other's width, and from there both do. None is drawn in to less than one
 * cell: what is nearer than that stands above or below, or on the token.
 */
function asideOnHexes(drawn: readonly DrawnToken[], state: TokenDrawState, cellPx: number): DrawnToken[] {
  const bottomOf = ({ geom }: DrawnToken) => geom.centerY + geom.tokenHeight / 2;
  const least = (0.5 - ROUNDED) * cellPx;
  const marked = drawn.filter(({ token }) => (token.conditions?.length ?? 0) > 0 || visibleTokenHp(token, state.characterHpCache, state.isGM) !== null);
  return drawn.map((one) => {
    if (one.foot <= cellPx / 2) return one;
    let { foot } = one;
    for (const other of marked) {
      if (other === one || Math.abs(bottomOf(other) - bottomOf(one)) > (0.5 + ROUNDED) * cellPx) continue;
      const apart = Math.abs(other.geom.centerX - one.geom.centerX);
      const room = Math.max(apart - other.foot, apart / 2);
      if (room >= least) foot = Math.min(foot, room);
    }
    return foot === one.foot ? one : { ...one, foot };
  });
}

/** A row of badges at its full size: each badge's width past the codes' own, and the room between two. */
const BADGE_SHAPES = [{ width: 19, gap: 2.5 }, { width: 17, gap: 2 }] as const;
/** How high a badge is at its full size. */
const BADGE_HEIGHT = 13;
/** The room kept clear at the ends of a row, both together, so that the rows of two tokens side by side stay apart. */
const BADGE_MARGIN = 4;

/** A row of badges as it is drawn: how many codes it shows, and its measures in map pixels. */
interface BadgeRow { shown: number; scale: number; width: number; gap: number }

/**
 * How many of a token's condition codes its row of badges shows, the rest
 * counted in one more badge, and how far the row is shrunk to keep within the
 * token: `across` it, and `high`, half its height, the outline included.
 * Anything wider or higher covers the badges, bars and pictures of the tokens
 * around it. Closer badges are tried before a code is left out, and a code is
 * left out before the badges get too small to read. Null where not one badge
 * can be read in the room there is: hovering the token names its conditions.
 */
function fitBadges(past: readonly number[], conditions: number, room: { unit: number; zoom: number; across: number; high: number }): BadgeRow | null {
  const { unit, zoom, across, high } = room;
  const upright = high / ((BADGE_HEIGHT + 1) * unit);
  // The 13 screen pixels a badge has at 1x zoom and below: nine tenths of
  // them, where two still fit a square of 50 map pixels at 75% zoom, or eight
  // for a badge on its own.
  const readable = Math.min(1, 1 / zoom);
  for (let shown = past.length; shown >= 0; shown -= 1) {
    const badges = shown + (conditions > shown ? 1 : 0);
    const codes = past.slice(0, shown).reduce((sum, more) => sum + more, 0);
    for (const { width, gap } of BADGE_SHAPES) {
      const row = codes + (badges * width + (badges - 1) * gap + 1) * unit;
      const scale = Math.min(1, upright, (across - BADGE_MARGIN * unit) / row);
      if (scale >= (badges > 1 ? 0.9 : 0.8) * readable - 1e-9) return { shown, scale, width: width * unit * scale, gap: gap * unit * scale };
    }
  }
  return null;
}

/** A token's hit point bar, under its foot. */
function drawTokenBar(ctx: CanvasRenderingContext2D, { token, displayMode, geom, foot }: DrawnToken, state: TokenDrawState, zoom: number): void {
  const { tokenY, tokenHeight, centerX, centerY, radius } = geom;

  // HP bar — NPC tokens use token.hp (GM-controlled visibility); player
  // tokens follow the character sheet. Shared with the hover panel so the
  // two cannot disagree about what a viewer may see.
  const hpSource = visibleTokenHp(token, state.characterHpCache, state.isGM);
  if (hpSource) {
    const pct = Math.max(0, Math.min(1, hpSource.current / hpSource.max));
    const barW = foot * 2;
    const barH = Math.max(4, Math.round(5 / zoom));
    const barX = centerX - foot;
    const barY = (displayMode === 'full-art' ? tokenY + tokenHeight : centerY + radius) + Math.round(3 / zoom);

    // Background track
    ctx.fillStyle = 'rgba(15, 15, 15, 0.8)';
    ctx.beginPath();
    if (ctx.roundRect) {
      ctx.roundRect(barX, barY, barW, barH, 2 / zoom);
    } else {
      ctx.rect(barX, barY, barW, barH);
    }
    ctx.fill();

    // HP fill
    const hpColor = hueColour(HP_HUES[hpTier(pct)]);
    if (pct > 0) {
      ctx.fillStyle = hpColor;
      ctx.beginPath();
      if (ctx.roundRect) {
        ctx.roundRect(barX, barY, Math.max(2 / zoom, barW * pct), barH, 2 / zoom);
      } else {
        ctx.rect(barX, barY, Math.max(2 / zoom, barW * pct), barH);
      }
      ctx.fill();
    }

    // Temp HP overlay (light blue)
    if (hpSource.temp > 0) {
      const tempPct = Math.min(1, hpSource.temp / hpSource.max);
      ctx.fillStyle = TEMP_HP_FILL;
      ctx.beginPath();
      if (ctx.roundRect) {
        ctx.roundRect(barX + barW * (1 - tempPct), barY, barW * tempPct, barH, 2 / zoom);
      } else {
        ctx.rect(barX + barW * (1 - tempPct), barY, barW * tempPct, barH);
      }
      ctx.fill();
    }
  }
}

/** The GM's signs on a token, its hover border and its condition badges. */
function drawTokenMarks(ctx: CanvasRenderingContext2D, one: DrawnToken, state: TokenDrawState, zoom: number): void {
  const { token, displayMode, geom } = one;
  const { isGM } = state;
  const { tokenX, tokenY, tokenWidth, tokenHeight, centerX, centerY, radius } = geom;

  // Hidden token indicator (GM-only small red dot)
  if (!token.visible && isGM) {
    const dotRadius = Math.max(4, 4 / zoom);
    ctx.fillStyle = 'rgba(239, 68, 68, 0.9)';
    ctx.beginPath();
    if (displayMode === 'full-art') {
      ctx.arc(tokenX + tokenWidth - dotRadius * 2, tokenY + dotRadius * 2, dotRadius, 0, Math.PI * 2);
    } else {
      ctx.arc(centerX + radius * 0.6, centerY - radius * 0.6, dotRadius, 0, Math.PI * 2);
    }
    ctx.fill();
  }

  // Obscured indicator (GM-only small "?" badge). The GM sees the token as
  // it is, so this badge is the only sign that the table sees a shape.
  if (token.obscured && isGM) {
    const badgeRadius = Math.max(5, 5 / zoom);
    const bx = displayMode === 'full-art' ? tokenX + badgeRadius * 2 : centerX - radius * 0.6;
    const by = displayMode === 'full-art' ? tokenY + badgeRadius * 2 : centerY - radius * 0.6;
    ctx.fillStyle = 'rgba(124, 58, 237, 0.9)';
    ctx.beginPath();
    ctx.arc(bx, by, badgeRadius, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = `bold ${Math.max(8, badgeRadius * 1.4)}px 'Inter', system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    ctx.fillText('?', bx, by + badgeRadius * 0.05);
  }

  // Hover border
  if (state.hoverTokenId === token.id) {
    ctx.strokeStyle = '#4a90e2';
    ctx.lineWidth = 3 / zoom;
    ctx.beginPath();
    if (displayMode === 'full-art') {
      const cornerRadius = Math.max(3, 3 / zoom);
      if (ctx.roundRect) {
        ctx.roundRect(tokenX - 2 / zoom, tokenY - 2 / zoom, tokenWidth + 4 / zoom, tokenHeight + 4 / zoom, cornerRadius);
      } else {
        ctx.rect(tokenX - 2 / zoom, tokenY - 2 / zoom, tokenWidth + 4 / zoom, tokenHeight + 4 / zoom);
      }
    } else {
      ctx.arc(centerX, centerY, radius + 2 / zoom, 0, Math.PI * 2);
    }
    ctx.stroke();
  }

  drawTokenBadges(ctx, one, state, zoom);
}

/**
 * A token's condition badges: amber pills in the lower half of the token.
 *
 * Two letters rather than one: a single initial cannot tell Paralyzed from
 * Poisoned, Petrified or Prone, nor Incapacitated from Invisible, which is
 * most of what a player needs to read off an enemy at a glance. The row keeps
 * within the token (fitBadges): what does not fit, and any beyond four,
 * collapse into a "+N" pill. Hovering the token names them all in full.
 *
 * Above the token it lay on the one there, over that one's own badges. The
 * hit point bar of the token above reaches into the upper half on hexes.
 */
function drawTokenBadges(ctx: CanvasRenderingContext2D, { token, displayMode, geom, turn, foot }: DrawnToken, state: TokenDrawState, zoom: number): void {
  if (!token.conditions || token.conditions.length === 0) return;
  const { tokenHeight, centerX, centerY, radius } = geom;
  const conditionSystem = state.conditionSystem;
  const codes: string[] = token.conditions.slice(0, MAX_CONDITION_BADGES)
    .map((c) => (conditionSystem ? conditionAbbreviation(String(c), conditionSystem) : conditionAbbreviation(String(c))));

  // The size a badge has where there is room: as many map pixels above 1x
  // zoom, and as many screen pixels below it, as the rings and the bar have.
  const unit = Math.max(1, 1 / zoom);
  const fullH = BADGE_HEIGHT * unit;
  const fullW = BADGE_SHAPES[0].width * unit;
  const fontOf = (height: number) => `bold ${height * 0.62}px 'Inter', system-ui, sans-serif`;
  ctx.font = fontOf(fullH);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // A package's code may be up to four characters, and any code may be
  // wider than two letters (two emoji): its badge widens to hold it, to
  // at most twice the fixed width, and its text is squeezed to fit inside.
  // A code of one or two plain letters, which every built-in code is,
  // keeps the fixed width and is drawn as it always was. Each entry is
  // the width a badge has past the fixed one, null where it is fixed.
  const extra: (number | null)[] = codes.map((code) => (PLAIN_CODE.test(code)
    ? null
    : Math.min(fullW, Math.max(0, ctx.measureText(code).width + fullH * 0.6 - fullW))));

  // The lower half of the token's box, or, for a long picture turned off it,
  // of the square about the middle that the picture covers whichever way it faces.
  const high = displayMode === 'full-art' && !isTurnedAway(turn) ? tokenHeight / 2 : radius;
  const row = fitBadges(extra.map((more) => more ?? 0), token.conditions.length, { unit, zoom, across: foot * 2, high });
  if (!row) return;
  const { shown, scale, width: badgeW, gap } = row;
  const labels = codes.slice(0, shown);
  if (shown < token.conditions.length) labels.push(`+${token.conditions.length - shown}`);

  const badgeH = fullH * scale;
  const outline = unit * scale;
  const fontSize = badgeH * 0.62;
  const padding = badgeH * 0.6;
  if (scale < 1) ctx.font = fontOf(badgeH);
  const past = (ci: number) => (ci < shown ? (extra[ci] ?? 0) * scale : 0);
  const totalW = labels.length * badgeW + (labels.length - 1) * gap + labels.reduce((sum, _label, ci) => sum + past(ci), 0);
  const startX = centerX - totalW / 2;
  // Clear of the stripe along the foot of a Full Art token, where the half has room for both.
  const stripe = displayMode === 'full-art' ? Math.min(Math.max(3, 3 / zoom), Math.max(0, high - badgeH - outline)) : 0;
  const badgeY = centerY + high - stripe - outline / 2 - badgeH;

  let before = 0;
  labels.forEach((label, ci) => {
    const bx = startX + ci * (badgeW + gap) + before;
    const width = badgeW + past(ci);
    before += past(ci);

    ctx.beginPath();
    if (ctx.roundRect) {
      ctx.roundRect(bx, badgeY, width, badgeH, badgeH / 2);
    } else {
      ctx.rect(bx, badgeY, width, badgeH);
    }
    // The count of conditions not shown, the badge after the shown ones,
    // is quieter than a condition: it is a count, not something
    // happening to the creature. A condition's code may start with "+"
    // too ("+2 AC"), so the count is told apart by its place.
    const isCount = ci >= shown;
    ctx.fillStyle = isCount
      ? 'rgba(120, 113, 108, 0.95)'
      : 'rgba(245, 158, 11, 0.96)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(41, 33, 20, 0.55)';
    ctx.lineWidth = outline;
    ctx.stroke();

    // Dark ink on amber rather than white: at this size white on amber is
    // the low-contrast pairing that made the old badges hard to read.
    ctx.fillStyle = isCount ? '#f5f5f4' : '#2b2115';
    const textX = bx + width / 2;
    const textY = badgeY + badgeH / 2 + fontSize * 0.04;
    if (isCount || extra[ci] === null) ctx.fillText(label, textX, textY);
    else ctx.fillText(label, textX, textY, Math.max(1, width - padding / 2));
  });
}

/**
 * Draws every token the viewer is shown, one over another in the map's order,
 * and then the marks of each, so those of a token stay readable where a later
 * one beside it reaches over its rim. The marks of a token another stands on
 * are drawn with it, and covered like the rest of it. For a player a token
 * under a whole picture is not drawn at all (coveredTokens).
 */
export function drawTokens(
  ctx: CanvasRenderingContext2D,
  state: TokenDrawState,
  viewport: Viewport
): void {
  const { zoom } = viewport;
  const grid = viewportGrid(viewport);
  const { isGM } = state;

  const placed = placedTokens(state, viewport);
  const covered = state.covered ?? coveredTokens(placed, state);
  const shown = placed.filter(({ token }) => !covered.has(token.id));
  const drawn = isHex(grid.type) ? asideOnHexes(shown, state, grid.cellPx) : shown;
  const heldDrawn = placed.some(({ heldHere }) => heldHere);

  const beside: DrawnToken[] = [];
  drawn.forEach((one, index) => {
    const { token, displayMode, geom, heldHere } = one;
    const { tokenX, tokenY, tokenWidth, tokenHeight, centerX, centerY, radius } = geom;

    // The cache is keyed by id, so it can hold art for a token this view
    // receives without an address: the GM's preview of an obscured token. The
    // address decides whether art is drawn, not the cache.
    const tokenImg = cachedTokenImage(token, state.tokenImages);

    // Hidden tokens shown to GM at 50% opacity
    const isHiddenFromPlayers = !token.visible;

    ctx.save();
    if (isHiddenFromPlayers && isGM) {
      ctx.globalAlpha = 0.5;
    }
    // Spirit tokens seen by GM get reduced alpha so they don't overwhelm material tokens
    if (isGM && token.layer === TokenLayer.SPIRIT) {
      ctx.globalAlpha = state.gmViewBothPlanes ? 0.80 : 1.0;
    }
    // A token at zero hit points is drawn faded. It still marks where the body
    // fell, but reads as scenery rather than a combatant — which matches what
    // movement allows, since a downed token no longer holds its square.
    // Multiplied in rather than assigned, so a hidden or spirit-layer token
    // keeps its own reduction as well.
    if (isTokenDowned(token, state.characterHpCache)) {
      ctx.globalAlpha *= DOWNED_TOKEN_ALPHA;
    }
    if (heldHere) ctx.globalAlpha *= HELD_TOKEN_ALPHA;
    // Which way the token faces: its picture, or its letter, turns about its
    // centre. The restore below undoes it, so the rings, the hit point bar
    // and the badges drawn after stay upright. An obscured token reaches a
    // player facing up (utils/tokenMask).
    turnAboutCentre(ctx, token.rotation, centerX, centerY);

    if (tokenImg) {
      // === DRAW TOKEN IMAGE ===
      if (displayMode === 'full-art') {
        // Full-art: rectangular, no clipping — full image with alpha transparency
        const cornerRadius = Math.max(3, 3 / zoom);
        ctx.beginPath();
        if (ctx.roundRect) {
          ctx.roundRect(tokenX, tokenY, tokenWidth, tokenHeight, cornerRadius);
        } else {
          ctx.rect(tokenX, tokenY, tokenWidth, tokenHeight);
        }
        ctx.clip();
        ctx.drawImage(tokenImg, tokenX, tokenY, tokenWidth, tokenHeight);
      } else {
        // Pog and Top-down: circular clip
        ctx.beginPath();
        ctx.arc(centerX, centerY, radius, 0, Math.PI * 2);
        ctx.clip();
        ctx.drawImage(tokenImg, tokenX, tokenY, tokenWidth, tokenHeight);
      }
    } else {
      // === PLACEHOLDER ICON (colored-letter circle) ===
      ctx.beginPath();
      ctx.arc(centerX, centerY, radius, 0, Math.PI * 2);
      ctx.fillStyle = placeholderColor(token);
      ctx.fill();

      // Draw initial letter
      const initial = (token.name || '?').charAt(0).toUpperCase();
      const fontSize = Math.max(12, radius * 1.0);
      ctx.font = `bold ${fontSize}px 'Inter', system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(initial, centerX, centerY + fontSize * 0.04);
    }
    ctx.restore();

    const isPeeked = state.peekTokenId === token.id;

    // Tracker-hover wash — lifts the token art itself. Filled on the token's
    // own outline, so it never bleeds onto the map or a neighbouring token.
    if (isPeeked) {
      traceTokenOutline(ctx, displayMode, 0, zoom, geom);
      ctx.fillStyle = PEEK_WASH;
      ctx.fill();
    }

    // Turn highlight — the acting combatant during initiative.
    // Drawn FIRST among the decorations so the disposition ring, HP bar and
    // condition badges all layer over it, and drawn INSIDE this loop so it
    // inherits the visibility guards above: a token hidden or fogged from
    // this viewer is skipped before reaching here, so the ring can never
    // betray the position of an NPC the players cannot see.
    if (state.currentTurnTokenId === token.id) {
      const gap = (TURN_RING_GAP_MIN + TURN_RING_GAP_RANGE * state.pulsePhase) / zoom;

      ctx.strokeStyle = TURN_RING_CASING;
      ctx.lineWidth = TURN_RING_CASING_WIDTH / zoom;
      traceTokenOutline(ctx, displayMode, gap, zoom, geom);
      ctx.stroke();

      ctx.strokeStyle = TURN_RING_CORE;
      ctx.lineWidth = TURN_RING_CORE_WIDTH / zoom;
      traceTokenOutline(ctx, displayMode, gap, zoom, geom);
      ctx.stroke();
    }

    // Tracker-hover ring — outside the turn ring, so both can coexist.
    if (isPeeked) {
      const gap = PEEK_RING_GAP / zoom;

      ctx.strokeStyle = PEEK_RING_CASING;
      ctx.lineWidth = PEEK_RING_CASING_WIDTH / zoom;
      traceTokenOutline(ctx, displayMode, gap, zoom, geom);
      ctx.stroke();

      ctx.strokeStyle = PEEK_RING_CORE;
      ctx.lineWidth = PEEK_RING_CORE_WIDTH / zoom;
      traceTokenOutline(ctx, displayMode, gap, zoom, geom);
      ctx.stroke();
    }

    // Selection ring, outside the other two, inside the loop for the same
    // reason as the turn ring: only a token this viewer can see is ringed.
    if (state.selectedTokenId === token.id) {
      drawSelectionRing(ctx, displayMode, zoom, geom);
    }

    // Spirit-layer ring for GM (dashed accent-colored outline)
    if (isGM && token.layer === TokenLayer.SPIRIT) {
      ctx.strokeStyle = state.spiritAccentColor;
      ctx.lineWidth = 3 / zoom;
      ctx.setLineDash([5 / zoom, 3 / zoom]);
      ctx.beginPath();
      if (displayMode === 'full-art') {
        const cornerRadius = Math.max(3, 3 / zoom);
        if (ctx.roundRect) {
          ctx.roundRect(tokenX - 3 / zoom, tokenY - 3 / zoom, tokenWidth + 6 / zoom, tokenHeight + 6 / zoom, cornerRadius);
        } else {
          ctx.rect(tokenX - 3 / zoom, tokenY - 3 / zoom, tokenWidth + 6 / zoom, tokenHeight + 6 / zoom);
        }
      } else {
        ctx.arc(centerX, centerY, radius + 3 / zoom, 0, Math.PI * 2);
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Disposition ring (NPC tokens) — pog: solid ring; top-down: subtle ring;
    // full-art: bottom border stripe
    const effectiveType = token.type ?? (token.characterId ? TokenType.PLAYER : TokenType.NPC);
    if (effectiveType === TokenType.NPC && token.disposition) {
      const ringColor = hueColour(
        token.disposition === TokenDisposition.HOSTILE  ? TOKEN_HUES.hostile :
        token.disposition === TokenDisposition.FRIENDLY ? TOKEN_HUES.friendly :
                                                          TOKEN_HUES.neutral
      );
      if (displayMode === 'full-art') {
        const stripeH = Math.max(3, 3 / zoom);
        ctx.fillStyle = ringColor;
        ctx.fillRect(tokenX, tokenY + tokenHeight - stripeH, tokenWidth, stripeH);
      } else if (displayMode === 'pog') {
        const ringWidth = Math.max(3, 3 / zoom);
        ctx.strokeStyle = ringColor;
        ctx.lineWidth = ringWidth;
        ctx.beginPath();
        ctx.arc(centerX, centerY, radius + ringWidth / 2, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        const ringWidth = Math.max(1.5, 1.5 / zoom);
        ctx.strokeStyle = ringColor;
        ctx.lineWidth = ringWidth;
        ctx.globalAlpha = 0.6;
        ctx.beginPath();
        ctx.arc(centerX, centerY, radius + ringWidth / 2, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha = 1.0;
      }
    }

    if (isStoodOn(drawn, index)) {
      drawTokenMarks(ctx, one, state, zoom);
      drawTokenBar(ctx, one, state, zoom);
    } else beside.push(one);
  });
  for (const one of beside) drawTokenMarks(ctx, one, state, zoom);
  // The bars last: one reaches into the token below it, where on hexes that one's badges may be.
  for (const one of beside) drawTokenBar(ctx, one, state, zoom);

  // The held token as a faded ghost under the pointer carrying it, with the
  // square it was taken by under the pointer. On its own square (nothing
  // carries it: a finger has lifted, a pen is out of range; or the pointer
  // is over that square) the loop above drew it, decorations and all.
  if (state.draggedToken && state.heldDrawnAt && !heldDrawn) {
    const draggedToken = state.draggedToken;
    const tokenImg = cachedTokenImage(draggedToken, state.tokenImages);
    const { x: ghostX, y: ghostY, w: ghostW, h: ghostH } = tokenRectPx(grid, state.heldDrawnAt, draggedToken.size);
    const ghostCX = ghostX + ghostW / 2;
    const ghostCY = ghostY + ghostH / 2;
    const ghostR = Math.min(ghostW, ghostH) / 2;
    const ghostDisplayMode = draggedToken.displayMode || 'pog';

    ctx.save();
    ctx.globalAlpha = HELD_TOKEN_ALPHA;
    // Carried facing the way it faces now: the token as the store has it, so
    // a turn while it is held shows on the ghost. The held copy is the token
    // as it was picked up.
    const live = state.tokens.find((t) => t.id === draggedToken.id) ?? draggedToken;
    turnAboutCentre(ctx, live.rotation, ghostCX, ghostCY);

    if (tokenImg) {
      if (ghostDisplayMode === 'full-art') {
        const cr = Math.max(3, 3 / zoom);
        ctx.beginPath();
        if (ctx.roundRect) { ctx.roundRect(ghostX, ghostY, ghostW, ghostH, cr); } else { ctx.rect(ghostX, ghostY, ghostW, ghostH); }
        ctx.clip();
        ctx.drawImage(tokenImg, ghostX, ghostY, ghostW, ghostH);
      } else {
        ctx.beginPath();
        ctx.arc(ghostCX, ghostCY, ghostR, 0, Math.PI * 2);
        ctx.clip();
        ctx.drawImage(tokenImg, ghostX, ghostY, ghostW, ghostH);
      }
    } else {
      // Ghost placeholder
      ctx.beginPath();
      ctx.arc(ghostCX, ghostCY, ghostR, 0, Math.PI * 2);
      ctx.fillStyle = placeholderColor(draggedToken);
      ctx.fill();
      const initial = (draggedToken.name || '?').charAt(0).toUpperCase();
      const fontSize = Math.max(12, ghostR * 1.0);
      ctx.font = `bold ${fontSize}px 'Inter', system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(initial, ghostCX, ghostCY + fontSize * 0.04);
    }

    ctx.restore();

    if (state.selectedTokenId === draggedToken.id) {
      drawSelectionRing(ctx, ghostDisplayMode, zoom, {
        tokenX: ghostX, tokenY: ghostY, tokenWidth: ghostW, tokenHeight: ghostH, centerX: ghostCX, centerY: ghostCY, radius: ghostR,
      });
    }
  }
}
